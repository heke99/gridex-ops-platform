-- 25.12c. Every series is answered within 30 minutes also when a person must
-- decide. A series that is received but may not be used yet gets its positive
-- APERAK at once, and never a second reply. A value that cannot be stored is
-- answered with UTILTS-ERR when a person has decided that.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE gridex_e66_intake.received_deliveries (
  source_id uuid NOT NULL REFERENCES gridex_e66_intake.work(source_id),
  transaction_id text NOT NULL,
  series_id uuid NOT NULL,
  contract_hash text NOT NULL,
  reason text NOT NULL,
  actor_id uuid NOT NULL,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (source_id,transaction_id)
);
ALTER TABLE gridex_e66_intake.received_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_e66_intake.received_deliveries FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER received_deliveries_immutable BEFORE UPDATE OR DELETE ON gridex_e66_intake.received_deliveries
  FOR EACH ROW EXECUTE FUNCTION gridex_utilts_binding.immutable_v1();

ALTER TABLE gridex_e66_intake.delivery_decisions ADD COLUMN reply_code text,
  DROP CONSTRAINT delivery_decisions_decision_check,
  ADD CONSTRAINT delivery_decisions_decision_check CHECK (decision IN ('retry','close','reject')),
  ADD CONSTRAINT delivery_decisions_reply_code_check CHECK ((decision='reject')=(reply_code IS NOT NULL)
    AND (reply_code IS NULL OR reply_code IN ('E10','E14','E50','E55')));

-- A person has decided that the values of this series cannot be stored. It
-- stays as history and never decides anything about a later file.
CREATE FUNCTION gridex_e66_intake.rejected_series_v1(p_company uuid,p_series uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT EXISTS(SELECT FROM gridex_e66_intake.delivery_decisions d WHERE (d.company_id,d.series_id,d.decision)=(p_company,p_series,'reject'))
$$;
CREATE INDEX delivery_decisions_rejected_series_idx ON gridex_e66_intake.delivery_decisions(company_id,series_id) WHERE decision='reject';

-- The series is saved as received and has no other error. True when its
-- positive APERAK may go before the values are used:
--  * every value is stored and only the use of them waits for a person,
--  * a newer file for the same hours was received first,
--  * it corrects an older registration time and only our own check remains.
-- The same registration time with another value, and a point whose customer
-- has changed, are never answered here.
CREATE FUNCTION gridex_e66_intake.receive_before_use_v1(
  w gridex_e66_intake.work,p_transaction text,p_reason text,p_actor uuid
) RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  k gridex_utilts_binding.contracts;
  own public.meter_reading_series;
  stored boolean;
BEGIN
  SELECT c.* INTO k FROM gridex_utilts_binding.contracts c
    JOIN public.ediel_ack_transaction_results a
      ON (a.company_id,a.environment,a.source_message_id,a.source_transaction_id,a.persisted_series_id)
        =(c.company_id,c.environment,c.source_message_id,c.transaction_id,c.series_id)
    WHERE (c.company_id,c.environment,c.source_message_id)=(w.company_id,w.environment,w.source_id)
      AND c.transaction_id=coalesce(p_transaction,(SELECT q.transaction_id FROM gridex_e66_intake.qualified q WHERE q.source_id=w.source_id))
      AND (a.disposition,a.planned_response_type,a.persistence_status)=('accepted','positive_aperak','persisted')
      AND a.response_message_id IS NULL;
  IF NOT FOUND OR EXISTS(SELECT FROM gridex_e66_intake.delivery_decisions d WHERE d.source_id=w.source_id AND d.decision<>'retry'
      AND (d.transaction_id IS NULL OR d.transaction_id=k.transaction_id)) THEN RETURN false; END IF;
  IF EXISTS(SELECT FROM gridex_e66_intake.received_deliveries r WHERE (r.source_id,r.transaction_id)=(w.source_id,k.transaction_id))
  THEN RETURN true; END IF;
  SELECT * INTO STRICT own FROM public.meter_reading_series s WHERE (s.company_id,s.id)=(w.company_id,k.series_id);
  stored:=p_transaction IS NULL AND w.phase IN ('readiness','complete')
    AND gridex_e66_intake.request_upgrade_state_v1(w.source_id) IN ('matched_basis','unmatched')
    AND EXISTS(SELECT FROM gridex_e66_metering_stage.jobs j
      WHERE (j.source_id,j.contract_hash,j.observation_count,j.next_ordinal)
          =(w.source_id,k.contract_hash,jsonb_array_length(k.contract->'observations'),jsonb_array_length(k.contract->'observations'))
        AND j.observation_count=(SELECT count(*) FROM gridex_e66_metering_stage.effects e WHERE e.source_id=w.source_id));
  IF NOT stored AND p_reason NOT IN ('e66_newer_file_pending','e66_newer_value_missing') AND NOT (
      p_reason IN ('utilts_consumption_correction_ancestry_invalid','utilts_consumption_correction_head_ambiguous',
        'utilts_consumption_correction_binding_invalid','utilts_consumption_existing_metering_conflict')
      AND (SELECT max(coalesce(h.latest_update_date,h.registration_date))<coalesce(own.latest_update_date,own.registration_date)
        FROM public.meter_reading_series h WHERE h.company_id=w.company_id AND h.id<>own.id AND h.message_code='E66'
          AND NOT gridex_e66_intake.rejected_series_v1(h.company_id,h.id)
          AND h.external_metering_point_id=own.external_metering_point_id
          AND h.period_start<own.period_end AND h.period_end>own.period_start) IS TRUE)
  THEN RETURN false; END IF;
  INSERT INTO gridex_e66_intake.received_deliveries(source_id,transaction_id,series_id,contract_hash,reason,actor_id)
    VALUES(w.source_id,k.transaction_id,k.series_id,k.contract_hash,p_reason,p_actor) ON CONFLICT DO NOTHING;
  RETURN true;
END $$;

CREATE FUNCTION gridex_e66_intake.received_before_use_v1(
  p_company uuid,p_environment text,p_source uuid,p_transaction text,p_hash text,p_contract_hash text
) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT EXISTS(SELECT FROM gridex_e66_intake.received_deliveries r JOIN gridex_e66_intake.work w USING(source_id)
    WHERE (w.company_id,w.environment,w.source_id,w.payload_sha256,r.transaction_id,r.contract_hash)
      =(p_company,p_environment,p_source,p_hash,p_transaction,p_contract_hash))
$$;

-- When the reply must be sent, from the same rule and the same time of receipt
-- as the case text. Null when the rule is not readable.
CREATE FUNCTION gridex_e66_intake.reply_due_v1(p_source uuid) RETURNS timestamptz
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE received timestamptz;
BEGIN
  SELECT least(m.message_received_at,e.received_at,m.created_at) INTO received FROM public.ediel_messages m
    LEFT JOIN public.inbound_email_messages e ON (e.company_id,e.environment,e.id)=(m.company_id,m.environment,m.inbound_email_message_id)
    WHERE m.id=p_source;
  IF gridex_ediel_rules.param('ACK-FRIST-30MIN','enhet',received)#>>'{}'<>'minuter' THEN RETURN NULL; END IF;
  RETURN received+make_interval(mins=>(gridex_ediel_rules.param('ACK-FRIST-30MIN','langd',received)#>>'{}')::integer);
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

-- Runs when the step commits, for a series that a step has set aside.
CREATE FUNCTION gridex_e66_intake.receive_waiting_delivery_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ide text:=to_jsonb(NEW)->>'transaction_id';
BEGIN
  IF ide IS NULL OR EXISTS(SELECT FROM gridex_e66_intake.point_delivery_holds h
      WHERE (h.source_id,h.transaction_id)=(NEW.source_id,ide) AND h.resolved_at IS NULL AND h.closed_at IS NULL) THEN
    PERFORM gridex_e66_intake.receive_before_use_v1(w,ide,NEW.reason,NEW.actor_id) FROM gridex_e66_intake.work w WHERE w.source_id=NEW.source_id;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER receive_waiting_delivery AFTER INSERT OR UPDATE ON gridex_e66_intake.point_delivery_holds
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gridex_e66_intake.receive_waiting_delivery_v1();
CREATE CONSTRAINT TRIGGER receive_waiting_delivery AFTER INSERT OR UPDATE ON gridex_e66_intake.delivery_failures
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gridex_e66_intake.receive_waiting_delivery_v1();

-- The case of a series that has no reply yet is urgent and shows the time.
CREATE FUNCTION gridex_e66_intake.show_reply_due_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  ide text:=NEW.extracted_identifiers->>'transactionId';
  due timestamptz;
BEGIN
  IF NOT EXISTS(SELECT FROM gridex_e66_intake.work w WHERE (w.company_id,w.environment,w.source_id)=(NEW.company_id,NEW.environment,NEW.source_message_id))
    OR EXISTS(SELECT FROM gridex_e66_intake.received_deliveries r WHERE r.source_id=NEW.source_message_id AND r.transaction_id=coalesce(ide,r.transaction_id))
    OR EXISTS(SELECT FROM public.ediel_ack_transaction_results a
      WHERE (a.company_id,a.environment,a.source_message_id)=(NEW.company_id,NEW.environment,NEW.source_message_id)
        AND a.source_transaction_id=coalesce(ide,a.source_transaction_id) AND a.finalized_at IS NOT NULL) THEN RETURN NULL; END IF;
  due:=gridex_e66_intake.reply_due_v1(NEW.source_message_id);
  UPDATE public.ediel_unresolved_items i SET severity='critical',extracted_identifiers=i.extracted_identifiers||jsonb_build_object('replyDueAt',due),
      reason=i.reason||CASE WHEN position('Svaret på filen ska sändas' IN i.reason)>0 THEN ''
        ELSE coalesce(' Svaret på filen ska sändas senast '||to_char(due AT TIME ZONE 'Europe/Stockholm','YYYY-MM-DD "kl." HH24.MI')||'.',
          ' Svaret på filen ska sändas inom 30 minuter från att den kom.') END
    WHERE i.id=NEW.id AND i.status IN ('open','manual_review','in_review') AND NOT i.extracted_identifiers ? 'replyDueAt';
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER show_e66_reply_due AFTER INSERT OR UPDATE ON public.ediel_unresolved_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.source_message_id IS NOT NULL AND NEW.status='open' AND NOT NEW.extracted_identifiers ? 'replyDueAt'
    AND (NEW.extracted_identifiers ? 'transactionId' OR NEW.extracted_identifiers->>'reason' IN ('e66_delivery_failed','metering_ownership_changed')))
  EXECUTE FUNCTION gridex_e66_intake.show_reply_due_v1();

-- Received or decided series without a reply. The caller drafts and finalizes
-- the one reply. The transport step sends it after the CONTRL as usual.
CREATE FUNCTION public.gridex_e66_waiting_replies_v1(
  p_environment text,p_mailboxes uuid[],p_company uuid,p_actor uuid,p_limit integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF coalesce(current_setting('role',true),'')<>'service_role' THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501'; END IF;
  IF p_environment IS NULL OR p_environment NOT IN ('test','production') OR p_actor IS NULL OR p_mailboxes IS NULL
    OR cardinality(p_mailboxes)>100 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
  THEN RAISE EXCEPTION 'e66_reply_scope_required' USING ERRCODE='22023'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('sourceId',x.source_id,'companyId',x.company_id,'transactionId',x.transaction_id,'code',x.code)
      ORDER BY x.decided_at,x.source_id,x.transaction_id),'[]') FROM (
    SELECT w.source_id,w.company_id,p.transaction_id,p.code,p.decided_at FROM gridex_e66_intake.work w JOIN (
        SELECT r.source_id,r.transaction_id,NULL::text code,r.received_at decided_at FROM gridex_e66_intake.received_deliveries r
        UNION ALL SELECT d.source_id,coalesce(d.transaction_id,q.transaction_id),d.reply_code,d.decided_at
          FROM gridex_e66_intake.delivery_decisions d LEFT JOIN gridex_e66_intake.qualified q USING(source_id) WHERE d.decision='reject') p USING(source_id)
      JOIN public.ediel_ack_transaction_results a ON (a.company_id,a.environment,a.source_message_id,a.source_transaction_id)
        =(w.company_id,w.environment,w.source_id,p.transaction_id)
      JOIN public.ediel_messages m ON (m.company_id,m.id)=(w.company_id,w.source_id)
    WHERE w.environment=p_environment AND w.mailbox_id=ANY(p_mailboxes) AND (p_company IS NULL OR w.company_id=p_company)
      AND a.finalized_at IS NULL AND a.planned_response_type=CASE WHEN p.code IS NULL THEN 'positive_aperak' ELSE 'utilts_err' END
      -- A positive reply is only sent when the file asks for one. A negative one always is.
      AND (p.code IS NOT NULL OR EXISTS(SELECT FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(m.raw_payload)) t
        WHERE t->>'tag'='BGM' AND t#>>'{elements,4,0}'='AB'))
      AND public.gridex_actor_has_company_permission(p_actor,w.company_id,'metering.write')
      -- A claim lasts 60 seconds. When its step has already failed, nobody works with the file.
      AND (w.lease_until IS NULL OR w.lease_until<=clock_timestamp() OR EXISTS(SELECT FROM gridex_e66_intake.delivery_failures f
        WHERE f.source_id=w.source_id AND f.last_at>=w.lease_until-interval '60 seconds'))
      AND NOT EXISTS(SELECT FROM gridex_e66_intake.stopped_sources s WHERE s.source_id=w.source_id)
    ORDER BY p.decided_at,w.source_id,p.transaction_id LIMIT p_limit) x);
END $$;

-- UTILTS & APERAK, appendix 2. The code follows from what the company knows
-- about the point today. A period that already has another value is not a
-- wrong period. E14 is used only when no other code fits.
CREATE FUNCTION gridex_e66_intake.unstorable_code_v1(p_company uuid,p_contract jsonb,p_cause text) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT CASE WHEN p.id IS NULL THEN 'E10'
    WHEN p.grid_owner_id::text IS DISTINCT FROM p_contract#>>'{metering,gridOwnerId}' THEN 'E55'
    WHEN p_cause IS DISTINCT FROM 'utilts_consumption_correction_not_newer'
      AND NOT EXISTS(SELECT FROM jsonb_array_elements(p_contract->'observations') o WHERE gridex_utilts_binding.e66_assignment_v1(
      p_company,p.id,(o->>'periodStart')::timestamptz,(o->>'periodEnd')::timestamptz)->>'periodId' IS NOT NULL) THEN 'E50'
    ELSE 'E14' END
  FROM (SELECT 1) one LEFT JOIN public.metering_points p ON (p.company_id,p.id)=(p_company,(p_contract#>>'{metering,meteringPointId}')::uuid)
$$;

-- What the page shows about the reply. A code is present only when a person
-- may still answer that the values cannot be stored.
CREATE FUNCTION gridex_e66_intake.stuck_reply_v1(p_company uuid,p_source uuid,p_transaction text,p_cause text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT coalesce((SELECT jsonb_build_object(
      'answered',a.finalized_at IS NOT NULL OR EXISTS(SELECT FROM gridex_e66_intake.received_deliveries r
        WHERE (r.source_id,r.transaction_id)=(p_source,k.transaction_id)),
      'replyDueAt',CASE WHEN a.finalized_at IS NULL THEN gridex_e66_intake.reply_due_v1(p_source) END,
      'rejectCode',CASE WHEN a.disposition='accepted' AND a.finalized_at IS NULL AND a.response_message_id IS NULL
          AND NOT EXISTS(SELECT FROM gridex_e66_intake.received_deliveries r WHERE (r.source_id,r.transaction_id)=(p_source,k.transaction_id))
          -- An hour that only repeats a stored value belongs to the file that stated it first.
          AND NOT EXISTS(SELECT FROM public.metering_values v WHERE (v.company_id,v.source_ediel_message_id,v.source_transaction_reference)=(p_company,p_source,k.transaction_id))
        THEN gridex_e66_intake.unstorable_code_v1(p_company,k.contract,p_cause) END)
    FROM gridex_utilts_binding.contracts k
    JOIN public.ediel_ack_transaction_results a ON (a.company_id,a.environment,a.source_message_id,a.source_transaction_id)
      =(k.company_id,k.environment,k.source_message_id,k.transaction_id)
    WHERE (k.company_id,k.source_message_id)=(p_company,p_source)
      AND k.transaction_id=coalesce(p_transaction,(SELECT q.transaction_id FROM gridex_e66_intake.qualified q WHERE q.source_id=p_source))),
    '{"answered":false,"replyDueAt":null,"rejectCode":null}')
$$;

-- The person decides that the values cannot be stored. The shown code must
-- still be the right one. No value of the series may be stored, and a series
-- with a positive reply never gets another one.
CREATE FUNCTION public.gridex_reject_stuck_e66_v1(
  p_company uuid,p_source uuid,p_transaction text,p_actor uuid,p_code text,p_note text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
  k gridex_utilts_binding.contracts;
  item jsonb;
  note text:=nullif(btrim(p_note),'');
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' OR public.canonical_actor_is_platform_admin(p_actor) IS NOT TRUE
    OR public.gridex_actor_has_company_permission(p_actor,p_company,'metering.write') IS NOT TRUE
  THEN RAISE EXCEPTION 'e66_decision_forbidden' USING ERRCODE='42501'; END IF;
  IF p_code IS NULL OR note IS NULL OR length(note)>1000 THEN RAISE EXCEPTION 'e66_decision_invalid' USING ERRCODE='22023'; END IF;
  PERFORM gridex_utilts_binding.lock_storage_graph_v1();
  SELECT * INTO w FROM gridex_e66_intake.work x WHERE (x.company_id,x.source_id)=(p_company,p_source) FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF w.lease_until>clock_timestamp() THEN RETURN 'busy'; END IF;
  SELECT r INTO item FROM jsonb_array_elements(public.gridex_list_stuck_e66_v1(p_company,p_actor)) r
    WHERE r->>'sourceId'=p_source::text AND r->>'transactionId' IS NOT DISTINCT FROM p_transaction;
  IF item IS NULL THEN RETURN 'not_found'; END IF;
  IF (item->>'answered')::boolean THEN RETURN 'already_answered'; END IF;
  IF item->>'rejectCode' IS NULL THEN RETURN 'values_stored'; END IF;
  IF item->>'rejectCode'<>p_code THEN RETURN 'code_changed'; END IF;
  SELECT c.* INTO STRICT k FROM gridex_utilts_binding.contracts c WHERE (c.company_id,c.environment,c.source_message_id)=(p_company,w.environment,p_source)
    AND c.transaction_id=coalesce(p_transaction,(SELECT q.transaction_id FROM gridex_e66_intake.qualified q WHERE q.source_id=p_source));

  INSERT INTO gridex_e66_intake.delivery_decisions(company_id,source_id,transaction_id,series_id,decision,reply_code,note,actor_id)
    VALUES(p_company,p_source,p_transaction,k.series_id,'reject',p_code,note,p_actor);
  UPDATE public.ediel_ack_transaction_results a SET disposition='processability_rejected',processability_result='negative',
      planned_response_type='utilts_err',persistence_status='not_applicable',persisted_series_id=NULL,
      issue_codes=ARRAY['UTILTS_E66_NOT_STORABLE'],updated_at=clock_timestamp()
    WHERE (a.company_id,a.environment,a.source_message_id,a.source_transaction_id)=(p_company,w.environment,p_source,k.transaction_id)
      AND a.finalized_at IS NULL AND a.response_message_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'e66_decision_invalid' USING ERRCODE='22023'; END IF;
  -- The older version applies again. Nothing may wait for the rejected one.
  UPDATE public.meter_reading_series s SET is_current=false WHERE (s.company_id,s.id)=(p_company,k.series_id) AND s.is_current;
  IF FOUND THEN
    UPDATE public.meter_reading_series s SET is_current=true FROM public.meter_reading_series own
      WHERE (own.company_id,own.id)=(p_company,k.series_id) AND (s.company_id,s.id)=(p_company,own.supersedes_series_id);
  END IF;
  -- A point that the company no longer has must not stop the reply about it.
  UPDATE public.ediel_messages m SET metering_point_id=NULL WHERE (m.company_id,m.id)=(p_company,p_source) AND m.metering_point_id IS NOT NULL
    AND NOT EXISTS(SELECT FROM public.metering_points p WHERE (p.company_id,p.id)=(p_company,m.metering_point_id));
  IF p_transaction IS NOT NULL THEN
    INSERT INTO gridex_e66_intake.point_rejections(source_id,transaction_id,rejection)
      VALUES(p_source,p_transaction,jsonb_build_object('scope','transaction','codes',jsonb_build_array(p_code)));
    UPDATE gridex_e66_intake.point_delivery_holds h SET closed_at=clock_timestamp() WHERE (h.source_id,h.transaction_id)=(p_source,p_transaction);
    UPDATE gridex_e66_intake.point_deliveries d SET normalized_at=clock_timestamp()
      WHERE d.source_id=p_source AND d.normalized_at IS NULL AND NOT EXISTS(
        SELECT FROM gridex_e66_intake.mixed_accepted_transactions a
        LEFT JOIN gridex_e66_metering_stage.mixed_normalization_receipts n USING(source_id,transaction_id)
        LEFT JOIN gridex_e66_intake.point_delivery_holds h USING(source_id,transaction_id)
        WHERE a.source_id=p_source AND n.source_id IS NULL AND h.closed_at IS NULL);
    UPDATE gridex_e66_intake.work SET ready_at=clock_timestamp(),lease_actor=NULL,lease_token=NULL,lease_until=NULL WHERE source_id=p_source;
  ELSE
    UPDATE gridex_e66_intake.work SET phase='closed',lease_actor=NULL,lease_token=NULL,lease_until=NULL WHERE source_id=p_source;
    DELETE FROM gridex_e66_intake.delivery_failures f WHERE f.source_id=p_source;
  END IF;
  UPDATE public.ediel_unresolved_items i SET status='resolved',resolved_at=clock_timestamp(),updated_at=clock_timestamp(),
      resolved_by=p_actor,resolution_status='closed_with_reason',resolution_notes=note
    WHERE (i.company_id,i.environment,i.source_message_id)=(p_company,w.environment,p_source)
      AND i.extracted_identifiers->>'transactionId' IS NOT DISTINCT FROM p_transaction
      AND (p_transaction IS NOT NULL OR i.extracted_identifiers->>'reason' IN ('e66_delivery_failed','metering_ownership_changed'))
      AND i.status IN ('open','manual_review','in_review');
  INSERT INTO public.ediel_message_events(company_id,ediel_message_id,event_type,event_status,message,payload,created_by)
    VALUES(p_company,p_source,'validated','warning','En handläggare avgjorde att mätvärdena inte kan lagras. Serien besvaras med UTILTS-ERR '||p_code||'.',
      jsonb_strip_nulls(jsonb_build_object('reason','e66_not_storable','transactionId',p_transaction,'code',p_code)),p_actor);
  RETURN 'ok';
END $$;

-- The functional errors of a reply that a person has decided. Null for every other reply.
CREATE FUNCTION gridex_e66_intake.decided_rejection_facet_v1(p_source public.ediel_messages,p_wire jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT CASE WHEN count(*)=jsonb_array_length(p_wire#>'{refs,TN}') THEN jsonb_build_object('version','1',
      'sourcePayloadHash',encode(sha256(convert_to(p_source.raw_payload,'UTF8')),'hex'),'transactions',jsonb_agg(jsonb_build_object(
        'transactionId',t.ide,'errors',jsonb_build_array(jsonb_build_object('code',d.reply_code,'referenceQualifier','TN','referenceNumber',t.ide))))) END
  FROM jsonb_array_elements_text(p_wire#>'{refs,TN}') t(ide)
  JOIN gridex_e66_intake.delivery_decisions d ON (d.company_id,d.source_id,d.decision)=(p_source.company_id,p_source.id,'reject')
    AND t.ide=coalesce(d.transaction_id,(SELECT q.transaction_id FROM gridex_e66_intake.qualified q WHERE q.source_id=p_source.id))
$$;

REVOKE ALL ON FUNCTION gridex_e66_intake.rejected_series_v1(uuid,uuid),
  gridex_e66_intake.receive_before_use_v1(gridex_e66_intake.work,text,text,uuid),
  gridex_e66_intake.received_before_use_v1(uuid,text,uuid,text,text,text),
  gridex_e66_intake.reply_due_v1(uuid),
  gridex_e66_intake.receive_waiting_delivery_v1(),
  gridex_e66_intake.show_reply_due_v1(),
  gridex_e66_intake.unstorable_code_v1(uuid,jsonb,text),
  gridex_e66_intake.stuck_reply_v1(uuid,uuid,text,text),
  gridex_e66_intake.decided_rejection_facet_v1(public.ediel_messages,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.gridex_e66_waiting_replies_v1(text,uuid[],uuid,uuid,integer),
  public.gridex_reject_stuck_e66_v1(uuid,uuid,text,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_e66_waiting_replies_v1(text,uuid[],uuid,uuid,integer),
  public.gridex_reject_stuck_e66_v1(uuid,uuid,text,uuid,text,text) TO service_role;

DO $patch$
DECLARE
  item record;
  def text;
  body text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('gridex_utilts_binding.require_positive_storage_authority_v1(uuid,text,uuid,text,uuid,text)','232b47ec2f532428475c6c1d3c6ac614',
     'AND NOT gridex_e66_intake.point_delivery_stored_v1(p_company_id,p_environment,source.id,p_transaction_id,source_hash,stored.contract_hash)
 THEN RAISE',
     'AND NOT gridex_e66_intake.point_delivery_stored_v1(p_company_id,p_environment,source.id,p_transaction_id,source_hash,stored.contract_hash)
   AND NOT gridex_e66_intake.received_before_use_v1(p_company_id,p_environment,source.id,p_transaction_id,source_hash,stored.contract_hash)
 THEN RAISE'),
    ('gridex_utilts_binding.require_positive_storage_authority_v1(uuid,text,uuid,text,uuid,text)',NULL,
     'source_hash,stored.contract_hash) THEN
  IF NOT EXISTS',
     'source_hash,stored.contract_hash)
  AND NOT gridex_e66_intake.received_before_use_v1(p_company_id,p_environment,source.id,p_transaction_id,source_hash,stored.contract_hash) THEN
  IF NOT EXISTS'),
    ('gridex_ediel_outbound_owner.require_utilts_err_source_v1(public.ediel_messages,boolean)','377612840aa8a81ebb00f599d6559bd2',
     'facet:=gridex_received_sources.require_utilts_functional_responses_v1(m.company_id,source.id);',
     'facet:=coalesce(gridex_e66_intake.decided_rejection_facet_v1(source,a),gridex_received_sources.require_utilts_functional_responses_v1(m.company_id,source.id));'),
    ('public.gridex_list_stuck_e66_v1(uuid,uuid)','db25a341e75de1748bdc673e023228d5',
     'jsonb_agg(to_jsonb(r) ORDER BY',
     'jsonb_agg(to_jsonb(r)||gridex_e66_intake.stuck_reply_v1(p_company,r."sourceId",r."transactionId",r.cause) ORDER BY'),
    ('gridex_e66_intake.matched_request_ack_eligible_v1(uuid)','01c587e3365954be1f45a8ffbbd9102b','n.decision=''close''','n.decision<>''retry'''),
    ('public.gridex_can_acknowledge_verified_imap_source_v1(uuid,text,timestamptz,uuid,text,text,bigint,bigint,text)','4612cbb2e7d585008a4ca4c8e3d65048',
     '(n.company_id,n.source_id,n.decision)=(work.company_id,work.source_id,''close'')','(n.company_id,n.source_id)=(work.company_id,work.source_id) AND n.decision<>''retry'''),
    ('gridex_e66_intake.consume_owned_e66_meter_scoped_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[])','ddf400eda57e9ed962c058e582390975',
     '=sc046_cohort AND (EXISTS(SELECT FROM public.ediel_messages o','=sc046_cohort AND NOT gridex_e66_intake.rejected_series_v1(h.company_id,h.id) AND (EXISTS(SELECT FROM public.ediel_messages o'),
    -- An answered series that still waits keeps its file open.
    ('public.gridex_finish_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)','905cb7148ecf7221caf2c02ade116685',
     'IF a.disposition=''accepted'' THEN
      PERFORM',
     'IF a.disposition=''accepted'' THEN
      held:=held OR EXISTS(SELECT FROM gridex_e66_intake.point_delivery_holds h
        WHERE (h.source_id,h.transaction_id)=(p_source,ide) AND h.resolved_at IS NULL AND h.closed_at IS NULL);
      PERFORM')
  ) AS patches(target,predecessor,anchor,replacement) LOOP
    SELECT pg_get_functiondef(p.oid),p.prosrc INTO STRICT def,body FROM pg_proc p WHERE p.oid=item.target::regprocedure;
    IF item.predecessor<>md5(body) THEN RAISE EXCEPTION 'e66_reply_predecessor_changed: % %',item.target,md5(body); END IF;
    IF array_length(string_to_array(body,item.anchor),1)<>2 THEN RAISE EXCEPTION 'e66_reply_anchor_changed: %',item.target; END IF;
    EXECUTE replace(def,body,replace(body,item.anchor,item.replacement));
  END LOOP;
END
$patch$;

SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
