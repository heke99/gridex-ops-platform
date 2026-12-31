-- OPS 1b. One receipt, review and hold per open portal request. No market messages.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- A historical receipt becomes available to the normal email worker as soon as we
-- commit. The unattended rollout is approved only for an empty backfill.
-- A separate supervised backfill must have reviewed the exact row versions
-- on this connection. Never accept a count alone or a stale snapshot.
LOCK TABLE public.customer_legal_records IN SHARE ROW EXCLUSIVE MODE;
DO $gate$
BEGIN
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed'
      OR pg_catalog.row_security_active('public.customer_legal_records'::regclass) THEN
    RAISE EXCEPTION 'portal_withdrawal_snapshot_unverified';
  END IF;
  IF pg_catalog.to_regclass('pg_temp.gridex_79168_reviewed') IS NULL THEN
    IF EXISTS (SELECT FROM public.customer_legal_records
        WHERE kind='withdrawal_request' AND closed_at IS NULL AND details->>'channel'='portal') THEN
      RAISE EXCEPTION 'portal_withdrawal_backfill_review_required';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_class
        WHERE oid=pg_catalog.to_regclass('pg_temp.gridex_79168_reviewed')
          AND relnamespace=pg_catalog.pg_my_temp_schema() AND relkind='r' AND relpersistence='t'
          AND pg_catalog.pg_get_userbyid(relowner)=CURRENT_USER) THEN
      RAISE EXCEPTION 'portal_withdrawal_snapshot_unverified';
    END IF;
    IF EXISTS (
      SELECT FROM (
        SELECT id, xmin AS revision, ctid AS location FROM public.customer_legal_records
        WHERE kind='withdrawal_request' AND closed_at IS NULL AND details->>'channel'='portal'
      ) live FULL JOIN ONLY pg_temp.gridex_79168_reviewed reviewed USING (id)
      WHERE live.id IS NULL OR reviewed.id IS NULL OR live.revision IS DISTINCT FROM reviewed.revision
        OR live.location IS DISTINCT FROM reviewed.location
    ) THEN
      RAISE EXCEPTION 'portal_withdrawal_backfill_changed';
    END IF;
  END IF;
END
$gate$;

-- Stop on pre-existing duplicates. Never silently close a legal record.
CREATE UNIQUE INDEX customer_legal_records_open_withdrawal_uidx
  ON public.customer_legal_records(company_id, contract_id)
  WHERE kind='withdrawal_request' AND closed_at IS NULL AND contract_id IS NOT NULL;

CREATE FUNCTION gridex_case_confirmation.portal_hold_v1(r public.customer_legal_records)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
  c public.customer_contracts%ROWTYPE;
  card uuid := r.customer_id;
  parent uuid;
  visited uuid[] := '{}';
  location uuid;
  meter uuid;
  work_id uuid;
  receipt text := r.details->>'receiptReference';
  refs jsonb;
BEGIN
  IF r.contract_id IS NULL OR coalesce(receipt,'') !~ '^ANGER-[0-9A-F]{8}$' THEN
    RAISE EXCEPTION 'portal_withdrawal_invalid_record' USING ERRCODE='23514';
  END IF;
  -- A historical contract stays on the old card. Main only permits new cases
  -- on the primary card. Require the exact same evidence as the portal reader.
  LOOP
    SELECT merged_into_customer_id INTO parent FROM public.customers
      WHERE company_id=r.company_id AND id=card FOR SHARE;
    IF NOT FOUND OR card=ANY(visited) THEN
      RAISE EXCEPTION 'portal_withdrawal_customer_unverified' USING ERRCODE='23514';
    END IF;
    EXIT WHEN parent IS NULL;
    visited:=array_append(visited,card);
    card:=parent;
  END LOOP;
  IF card<>r.customer_id AND NOT (r.customer_id=ANY(public.gridex_merged_read_ids_v1(r.company_id,ARRAY[card]))) THEN
    RAISE EXCEPTION 'portal_withdrawal_customer_unverified' USING ERRCODE='23514';
  END IF;

  -- Same lock order as customer card withdrawal: customer, agreement key, agreement row.
  PERFORM pg_advisory_xact_lock(hashtextextended(r.company_id::text||':'||r.contract_id::text,0));
  SELECT * INTO c FROM public.customer_contracts
    WHERE company_id=r.company_id AND customer_id=r.customer_id AND id=r.contract_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'portal_withdrawal_contract_not_found' USING ERRCODE='23514';
  END IF;

  -- Never copy an unverified site from a historical contract to a new card.
  SELECT s.id INTO location FROM public.customer_sites s
    WHERE s.company_id=r.company_id AND s.customer_id=card AND s.id=coalesce(c.site_id,c.customer_site_id)
      AND (c.customer_site_id IS NULL OR c.customer_site_id=s.id) FOR SHARE;
  SELECT m.id INTO meter FROM public.metering_points m
    WHERE m.company_id=r.company_id AND m.customer_id=card AND m.id=c.metering_point_id
      AND ((c.site_id IS NULL AND c.customer_site_id IS NULL)
        OR (m.site_id=location AND (m.customer_site_id IS NULL OR m.customer_site_id=location))) FOR SHARE;
  IF c.metering_point_id IS NOT NULL AND meter IS NULL THEN location:=NULL; END IF;

  refs:=jsonb_build_object('legalRecordId',r.id,'receiptReference',receipt,'receivedChannel','portal',
    'scopeType','contract','scopeId',r.contract_id,'contractId',r.contract_id,'pendingStaffDecision',true);
  INSERT INTO public.customer_cases(company_id,customer_id,customer_contract_id,site_id,metering_point_id,
    case_type,status,priority,title,source,withdrawal_requested_at,withdrawal_deadline_at,
    cancellation_status,billing_manual_review,next_action,metadata,created_by,updated_by)
  VALUES(r.company_id,card,r.contract_id,location,meter,'withdrawal','action_required','high',
    'Begäran om ånger via Mina sidor','customer_portal_withdrawal_v1',r.created_at,c.withdrawal_deadline_at,
    'manual_review',true,'Vi granskar din begäran och återkommer med besked.',refs,r.created_by,r.created_by)
  RETURNING id INTO work_id;

  -- Use a contract-specific task even when a meter is already known.
  INSERT INTO public.customer_operation_tasks(company_id,customer_id,site_id,metering_point_id,
    task_type,status,priority,title,description,metadata,created_by,updated_by)
  VALUES(r.company_id,card,CASE WHEN meter IS NULL THEN location END,meter,
    'portal_contract_withdrawal_review','open','high','Pröva kundens ånger',
    'Kontrollera ångerinformation och pågående byte innan leverans.',
    refs||jsonb_build_object('customerCaseId',work_id),r.created_by,r.created_by);
  INSERT INTO public.customer_case_events(company_id,customer_id,customer_case_id,event_type,message,payload,created_by)
  VALUES(r.company_id,card,work_id,'portal_withdrawal_received','Ånger mottagen via Mina sidor.',refs,r.created_by);
  INSERT INTO gridex_case_confirmation.withdrawal_intents(case_id,company_id,customer_id)
  VALUES(work_id,r.company_id,card);
END
$fn$;

CREATE FUNCTION gridex_case_confirmation.portal_hold_insert_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
  PERFORM gridex_case_confirmation.portal_hold_v1(NEW);
  RETURN NEW;
END
$fn$;
CREATE TRIGGER portal_hold_insert AFTER INSERT ON public.customer_legal_records FOR EACH ROW
  WHEN (NEW.kind='withdrawal_request' AND NEW.closed_at IS NULL AND NEW.details->>'channel'='portal')
  EXECUTE FUNCTION gridex_case_confirmation.portal_hold_insert_v1();

-- Guard preparation too, including a request queued before the withdrawal.
-- Do not suppress incoming confirmations, cancellation or status reconciliation.
CREATE FUNCTION gridex_case_confirmation.portal_hold_switch_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
  agreement uuid;
BEGIN
  FOR agreement IN SELECT DISTINCT k FROM unnest(ARRAY[NEW.contract_id,NEW.customer_contract_id,
      nullif(NEW.metadata->>'contract_id','')::uuid]) k WHERE k IS NOT NULL ORDER BY k
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id::text||':'||agreement::text,0));
    IF EXISTS (SELECT FROM public.customer_legal_records r
        WHERE r.company_id=NEW.company_id AND r.contract_id=agreement AND r.closed_at IS NULL
          AND r.kind='withdrawal_request' AND r.details->>'channel'='portal') THEN
      RAISE EXCEPTION 'portal_withdrawal_switch_on_hold' USING ERRCODE='23514';
    END IF;
  END LOOP;
  RETURN NEW;
END
$fn$;
CREATE TRIGGER portal_hold_switch BEFORE INSERT OR UPDATE OF status,contract_id,customer_contract_id,company_id,metadata
  ON public.supplier_switch_requests FOR EACH ROW WHEN (NEW.status IN ('ready','queued','prepared','processing'))
  EXECUTE FUNCTION gridex_case_confirmation.portal_hold_switch_v1();
REVOKE ALL ON FUNCTION gridex_case_confirmation.portal_hold_v1(public.customer_legal_records),
  gridex_case_confirmation.portal_hold_insert_v1(), gridex_case_confirmation.portal_hold_switch_v1()
  FROM PUBLIC,anon,authenticated,service_role;

-- Extend the current publisher in place. Keep the existing staff path, role,
-- retention, recipient, payload, outbox deduplication and audit checks.
DO $patch$
DECLARE
  target regprocedure:='public.gridex_publish_withdrawal_confirmation_v1(uuid,uuid,jsonb)'::regprocedure;
  definition text:=pg_get_functiondef(target);
  source_anchor text:=$a$AND work.source='customer_card_contract_withdrawal_v1' FOR SHARE;$a$;
  mail_anchor text:=$a$mail_key:='tenant-email:'$a$;
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
      IS DISTINCT FROM 'e5d970d4cdef30d305c1e3fa55416daf3cfa4a2f6e9fa719b32a7fd9b477fa16'
     OR strpos(definition,source_anchor)=0 OR strpos(definition,mail_anchor)=0 THEN
    RAISE EXCEPTION 'withdrawal_confirmation_predecessor_changed';
  END IF;
  definition:=replace(definition,source_anchor,$code$AND work.source IN
      ('customer_card_contract_withdrawal_v1','customer_portal_withdrawal_v1') FOR SHARE;$code$);
  EXECUTE replace(definition,mail_anchor,$code$DECLARE
     receipt_line text;
   BEGIN
     IF EXISTS (SELECT FROM public.customer_cases w WHERE w.id=q.case_id AND w.company_id=q.company_id
        AND w.customer_id=q.customer_id AND w.source='customer_portal_withdrawal_v1') THEN
       SELECT 'Mottaget '||to_char(r.created_at AT TIME ZONE 'Europe/Stockholm','YYYY-MM-DD HH24:MI:SS')
              ||' svensk tid. Kvittonummer '||(r.details->>'receiptReference')||'.'
         INTO STRICT receipt_line
         FROM public.customer_cases w JOIN public.customer_legal_records r
           ON r.company_id=w.company_id AND r.contract_id=w.customer_contract_id
          AND r.id=(w.metadata->>'legalRecordId')::uuid AND r.created_at=w.withdrawal_requested_at
          AND r.details->>'receiptReference'=w.metadata->>'receiptReference'
         WHERE w.company_id=q.company_id AND w.customer_id=q.customer_id AND w.id=q.case_id
           AND r.kind='withdrawal_request' AND r.details->>'channel'='portal'
           AND r.details->>'receiptReference' ~ '^ANGER-[0-9A-F]{8}$'
           AND r.customer_id=ANY(public.gridex_merged_read_ids_v1(q.company_id,ARRAY[q.customer_id]))
         FOR SHARE OF r;
       p_payload:=p_payload||jsonb_build_object('html','<p>'||receipt_line||'</p>'||(p_payload->>'html'),
          'text',receipt_line||E'\n'||coalesce(p_payload->>'text',''));
     END IF;
   END;
   $code$||mail_anchor);
END
$patch$;

DO $backfill$
DECLARE
  item public.customer_legal_records%ROWTYPE;
BEGIN
  FOR item IN SELECT * FROM public.customer_legal_records
      WHERE kind='withdrawal_request' AND closed_at IS NULL AND details->>'channel'='portal'
      ORDER BY created_at,id FOR UPDATE
  LOOP
    PERFORM gridex_case_confirmation.portal_hold_v1(item);
  END LOOP;
END
$backfill$;
COMMIT;
