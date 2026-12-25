-- r4456: VD-02, J10, J11. Keep the decision ledger immutable. Only the
-- technical envelope changes, inside the existing atomic ACK writer.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

CREATE TABLE gridex_ediel_header_negative_birth.renewals (
 prior_id uuid PRIMARY KEY REFERENCES public.ediel_messages(id),
 current_id uuid NOT NULL UNIQUE REFERENCES public.ediel_messages(id) DEFERRABLE INITIALLY DEFERRED,
 source_id uuid NOT NULL REFERENCES public.ediel_messages(id),
 company_id uuid NOT NULL,
 environment text NOT NULL,
 edition text NOT NULL,
 prior_hash text NOT NULL,
 current_hash text NOT NULL,
 actor_id uuid NOT NULL,
 reserved_xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK (prior_id<>current_id),
 UNIQUE(company_id,environment,source_id,edition)
);
ALTER TABLE gridex_ediel_header_negative_birth.renewals ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_header_negative_birth.renewals FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_ediel_header_negative_birth.renewals FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER immutable_rows BEFORE UPDATE OR DELETE ON gridex_ediel_header_negative_birth.renewals
 FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.reject_mutation();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON gridex_ediel_header_negative_birth.renewals
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_received_sources.reject_mutation();

-- Read paths may request a new draft. They never reserve it. Only a
-- consumed, physically scoped, assigned negative may be considered.
CREATE FUNCTION gridex_ediel_header_negative_birth.expired_v1(a public.ediel_messages,s public.ediel_messages)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
 prior_edition text;
 today text;
 h text;
BEGIN
 IF a.direction IS DISTINCT FROM 'outbound' OR a.message_family IS DISTINCT FROM 'APERAK'
  OR a.message_code IS DISTINCT FROM 'APERAK' OR a.related_message_id IS DISTINCT FROM s.id
  OR s.message_family IS DISTINCT FROM 'PRODAT' OR s.direction IS DISTINCT FROM 'inbound'
  OR s.company_id IS NULL OR a.company_id IS DISTINCT FROM s.company_id OR a.environment IS DISTINCT FROM s.environment
  OR a.message_sent_at IS NOT NULL OR NOT EXISTS (
   SELECT FROM gridex_ediel_header_negative_birth.receipts r WHERE r.company_id=s.company_id
    AND r.source_message_id=s.id AND r.environment=s.environment
  ) THEN RETURN false; END IF;
 prior_edition:=gridex_ack_authority.prodat_original_edition_v1(a.raw_payload,'APERAK');
 today:=gridex_ediel_source_rules.prodat_send_edition_v1((clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date);
 IF prior_edition IS NULL OR today IS NULL OR today=prior_edition THEN RETURN false; END IF;
 h:=encode(sha256(convert_to(a.raw_payload,'UTF8')),'hex');
 IF a.ack_outcome IS DISTINCT FROM 'negative' OR NOT EXISTS (
  SELECT FROM gridex_ediel_common_header.negative_consumptions c
  JOIN gridex_ediel_common_header.negative_witnesses w ON w.id=c.witness_id AND w.company_id=c.company_id
   AND w.environment=c.environment AND w.payload_sha256=c.payload_sha256
  JOIN gridex_ediel_common_header.negative_route_bindings b ON b.witness_id=w.id
   AND b.route->>'receiverEmail'=a.receiver_email AND b.route->>'receiverEdielId'=a.receiver_ediel_id
   AND coalesce(b.route->>'receiverSubAddress','')=coalesce(a.receiver_sub_address,'')
  JOIN gridex_ediel_wire_namespace.coverage n ON n.source_message_id=c.ack_message_id AND n.company_id=c.company_id
   AND n.environment=c.environment AND n.payload_sha256=c.payload_sha256
  WHERE c.ack_message_id=a.id AND c.company_id=s.company_id AND c.environment=s.environment AND c.payload_sha256=h
   AND w.source_message_id=s.id AND w.id::text=a.execution_context_snapshot->>'prodatCommonHeaderNegativeWitnessId'
   AND w.evidence#>>'{negativeField,fieldCode}' IN ('202','311','223')
   AND w.evidence-'syntaxAssessmentId'=gridex_ediel_header_negative_birth.evidence_v1(s)
 ) OR NOT EXISTS (
  SELECT FROM gridex_ediel_ack_guide.outbound_prodat_scopes r
  WHERE r.company_id=s.company_id AND r.environment=s.environment AND r.source_message_id=s.id
   AND r.ack_message_id=a.id AND r.ack_payload_sha256=h AND r.outcome='negative'
   AND r.source_payload_sha256=encode(sha256(convert_to(s.raw_payload,'UTF8')),'hex')
 ) THEN RAISE EXCEPTION 'ediel_header_edition_review_required' USING ERRCODE='23514'; END IF;
 RETURN true;
END $$;

CREATE FUNCTION gridex_ediel_header_negative_birth.renew_v1(m public.ediel_messages,s public.ediel_messages)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE a public.ediel_messages%rowtype; o public.ediel_outbox%rowtype;
 result uuid; next_edition text;
BEGIN
 IF s.company_id IS NULL OR s.company_id IS DISTINCT FROM m.company_id OR s.environment IS DISTINCT FROM m.environment
  OR s.id IS DISTINCT FROM m.related_message_id OR m.message_family IS DISTINCT FROM 'APERAK'
  OR m.ack_outcome IS DISTINCT FROM 'negative' THEN RETURN NULL; END IF;
 FOR a IN SELECT p.* FROM public.ediel_messages p WHERE p.company_id=s.company_id AND p.environment=s.environment
   AND p.direction='outbound' AND p.message_family='APERAK' AND p.related_message_id=s.id
   AND NOT gridex_ediel_duplicate_responses.is_duplicate_ack_v1(p.id) ORDER BY p.id FOR UPDATE LOOP
  IF NOT gridex_ediel_header_negative_birth.expired_v1(a,s) THEN CONTINUE; END IF;
  next_edition:=gridex_ediel_source_rules.prodat_send_edition_v1((clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date);
  IF result IS NOT NULL OR gridex_service_permission.message_may_have_left_v1(s.company_id,a.id) OR a.status NOT IN ('draft','prepared','queued','failed')
   OR m.id IS NULL OR m.created_by IS NULL OR m.message_sent_at IS NOT NULL OR m.status IS DISTINCT FROM 'draft'
   OR a.receiver_email IS DISTINCT FROM m.receiver_email OR nullif(btrim(a.receiver_email),'') IS NULL
   OR a.receiver_ediel_id IS DISTINCT FROM m.receiver_ediel_id OR a.receiver_ediel_id IS NULL
   OR a.receiver_sub_address IS DISTINCT FROM m.receiver_sub_address
   OR gridex_ack_authority.prodat_original_edition_v1(m.raw_payload,'APERAK') IS DISTINCT FROM next_edition
   OR EXISTS (SELECT FROM gridex_ediel_header_negative_birth.renewals r WHERE r.company_id=s.company_id AND r.environment=s.environment
      AND (r.prior_id=a.id OR r.current_id=a.id OR (r.source_id=s.id AND r.edition=next_edition)))
   OR EXISTS (SELECT FROM gridex_ediel_transport.attempts t WHERE t.company_id=s.company_id AND t.environment=s.environment AND t.message_id=a.id)
   OR EXISTS (SELECT FROM gridex_outbound_dispatch.attempts t WHERE t.company_id=s.company_id AND t.environment=s.environment AND t.message_id=a.id)
   OR EXISTS (SELECT FROM gridex_outbound_dispatch.events t WHERE t.company_id=s.company_id AND t.environment=s.environment AND t.message_id=a.id)
  THEN RAISE EXCEPTION 'ediel_header_edition_review_required' USING ERRCODE='23514'; END IF;
  -- Revalidate the exact field, ERC, FTX, parties and LI against the same
  -- protected evidence as the original. Never copy a caller's outcome.
  PERFORM gridex_ediel_header_negative_birth.assert_ack_v1(m,gridex_ediel_header_negative_birth.evidence_v1(s));
  -- Keep the original message, witness, and ledger byte-for-byte unchanged.
  -- Its immutable renewal record permanently retires the old envelope.
  INSERT INTO gridex_ediel_header_negative_birth.renewals(prior_id,current_id,source_id,company_id,environment,edition,prior_hash,current_hash,actor_id)
   VALUES(a.id,m.id,s.id,s.company_id,s.environment,next_edition,encode(sha256(convert_to(a.raw_payload,'UTF8')),'hex'),
     encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex'),m.created_by);
  FOR o IN SELECT b.* FROM public.ediel_outbox b WHERE b.company_id=s.company_id
    AND b.ediel_message_id=a.id ORDER BY b.id FOR UPDATE NOWAIT LOOP
   IF o.environment IS DISTINCT FROM s.environment OR (o.status IN ('draft','prepared','queued','failed')
     OR (o.status='blocked' AND o.blocked_reason='ediel_header_edition_expired')) IS NOT TRUE
     OR o.sent_at IS NOT NULL OR o.attempts<>0 OR o.send_attempt_count<>0 OR o.current_send_attempt_id IS NOT NULL
     OR o.locked_at IS NOT NULL OR o.locked_by IS NOT NULL THEN
    RAISE EXCEPTION 'ediel_header_edition_review_required' USING ERRCODE='23514';
   END IF;
   UPDATE public.ediel_outbox SET status='superseded',updated_by=m.created_by,updated_at=clock_timestamp()
    WHERE company_id=s.company_id AND environment=s.environment AND id=o.id RETURNING * INTO STRICT o;
   IF o.status IS DISTINCT FROM 'superseded' THEN RAISE EXCEPTION 'ediel_header_edition_review_required' USING ERRCODE='23514'; END IF;
  END LOOP;
  IF NOT FOUND AND a.status<>'draft' THEN RAISE EXCEPTION 'ediel_header_edition_review_required' USING ERRCODE='23514'; END IF;
  result:=a.id;
 END LOOP;
 RETURN result;
EXCEPTION WHEN lock_not_available THEN
 RAISE EXCEPTION 'ediel_header_edition_review_required' USING ERRCODE='23514';
END $$;

-- Match both physical payloads, never just a public requeue pointer.
CREATE FUNCTION gridex_ediel_header_negative_birth.same_decision_v1(m public.ediel_messages,old_id uuid,old_hash text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path TO pg_catalog AS $$
 SELECT EXISTS (
  SELECT FROM gridex_ediel_header_negative_birth.renewals r
  WHERE r.prior_id=old_id AND r.prior_id=m.requeue_of_message_id AND r.current_id=m.id
   AND r.company_id=m.company_id AND r.environment=m.environment AND r.source_id=m.related_message_id
   AND r.prior_hash=old_hash AND r.current_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')
 )
$$;
CREATE FUNCTION gridex_ediel_header_negative_birth.ledger_v1(m public.ediel_messages)
RETURNS SETOF gridex_ediel_ack_guide.outbound_prodat_scopes LANGUAGE sql SECURITY DEFINER SET search_path TO pg_catalog AS $$
 SELECT r.* FROM gridex_ediel_ack_guide.outbound_prodat_scopes r WHERE r.ack_message_id=m.id
 UNION ALL
 SELECT r.* FROM gridex_ediel_ack_guide.outbound_prodat_scopes r WHERE r.ack_message_id=m.requeue_of_message_id
  AND gridex_ediel_header_negative_birth.same_decision_v1(m,r.ack_message_id,r.ack_payload_sha256)
$$;
REVOKE ALL ON FUNCTION gridex_ediel_header_negative_birth.expired_v1(public.ediel_messages,public.ediel_messages),
 gridex_ediel_header_negative_birth.renew_v1(public.ediel_messages,public.ediel_messages),
 gridex_ediel_header_negative_birth.same_decision_v1(public.ediel_messages,uuid,text),
 gridex_ediel_header_negative_birth.ledger_v1(public.ediel_messages) FROM PUBLIC, anon, authenticated, service_role;

-- Har sändningsutgåvan skiftat sedan det osända svaret skrevs? Läser bara. Utkorgens kontroll körs
-- som anroparen och når därför inte det privata schemat.
CREATE FUNCTION public.gridex_ediel_header_edition_expired_v1(p_company_id uuid,p_message_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog AS $$
 SELECT coalesce((
  SELECT gridex_ack_authority.prodat_original_edition_v1(m.raw_payload,'APERAK')
    <> gridex_ediel_source_rules.prodat_send_edition_v1((clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date)
  FROM public.ediel_messages m
  WHERE m.company_id=p_company_id AND m.id=p_message_id AND m.direction='outbound' AND m.message_family='APERAK'
   AND m.message_sent_at IS NULL AND m.execution_context_snapshot ? 'prodatCommonHeaderNegativeWitnessId'
 ),false)
$$;
REVOKE ALL ON FUNCTION public.gridex_ediel_header_edition_expired_v1(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_header_edition_expired_v1(uuid,uuid) TO service_role;

CREATE FUNCTION gridex_ediel_header_negative_birth.retired_outbox_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
 reason text;
BEGIN
 IF NEW.status IS NULL OR NEW.status NOT IN ('draft','prepared','queued','sending') THEN RETURN NEW; END IF;
 PERFORM FROM public.ediel_messages m WHERE m.company_id=NEW.company_id AND m.id=NEW.ediel_message_id
   AND m.environment=NEW.environment AND m.message_family='APERAK'
   AND m.execution_context_snapshot ? 'prodatCommonHeaderNegativeWitnessId' FOR SHARE;
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF EXISTS(SELECT FROM gridex_ediel_header_negative_birth.renewals r
  WHERE r.company_id=NEW.company_id AND r.environment=NEW.environment AND r.prior_id=NEW.ediel_message_id) THEN
  reason:='ediel_header_envelope_retired';
 END IF;
 IF TG_OP='UPDATE' THEN
  IF (NEW.status='sending' OR OLD.status='sending') AND NEW.company_id=OLD.company_id AND NEW.ediel_message_id=OLD.ediel_message_id THEN
   IF reason IS NULL AND public.gridex_ediel_header_edition_expired_v1(NEW.company_id,NEW.ediel_message_id) THEN
    reason:='ediel_header_edition_expired';
   END IF;
   IF reason IS NOT NULL THEN
    -- Köhämtningen gäller flera bolag. Håll bara den här raden, utan att räkna ett försök.
    -- Ett nytt kuvert får ersätta raden om inget försök har gjorts.
    NEW.status:='blocked';NEW.blocked_reason:=reason;NEW.blocked_at:=clock_timestamp();
    NEW.locked_at:=NULL;NEW.locked_by:=NULL;NEW.attempts:=OLD.attempts;NEW.send_attempt_count:=OLD.send_attempt_count;
    NEW.current_send_attempt_id:=OLD.current_send_attempt_id;NEW.sent_at:=OLD.sent_at;
    BEGIN
     INSERT INTO public.ediel_manual_review_items(company_id,ediel_message_id,issue_type,title,description,status,payload)
     VALUES(NEW.company_id,NEW.ediel_message_id,reason,'Svaret har en tidigare PRODAT-utgåva',
      'Svaret hann inte sändas före utgåveskiftet och är stoppat. Behandla det mottagna meddelandet på nytt så att svaret skapas i den nya utgåvan.',
      'open',jsonb_build_object('outboxId',NEW.id,'environment',NEW.environment))
     ON CONFLICT (ediel_message_id,issue_type) DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
     -- Spärren består även om uppgiften inte kan sparas.
     RAISE WARNING 'ediel_header_edition_review_not_opened %',SQLSTATE;
    END;
    RETURN NEW;
   END IF;
  END IF;
 END IF;
 IF reason IS NOT NULL THEN RAISE EXCEPTION 'ediel_header_envelope_retired' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_header_negative_birth.retired_outbox_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER ediel_00_retired_header_envelope BEFORE INSERT OR UPDATE OF status,ediel_message_id ON public.ediel_outbox
 FOR EACH ROW EXECUTE FUNCTION gridex_ediel_header_negative_birth.retired_outbox_v1();

-- Preserve all source, role, byte, route, scope and outcome checks in the
-- existing owners. Fail closed if a predecessor or a patch point changes.
DO $patch$
DECLARE item record; target regprocedure; pair jsonb; body text; original text; metadata jsonb;
BEGIN
 FOR item IN SELECT * FROM (VALUES
 -- A superseded row cannot be sent. Only this writer's reservation can
 -- authorize its closure. Queueing still needs the entire fresh route.
 ('public.gridex_validate_ediel_outbox_tenant_and_snapshot()',
 -- Byggd ovanpå 20270120540200, som håller ett svar när kvittot på ett tömt original inte går att läsa.
 '754530a86ec0ffc4e6c5eac2199efb6776d6ac27a0a289dd8d984a2fd059a202',jsonb_build_array(
  jsonb_build_array($a$    perform public.gridex_require_outbound_reply_basis_v1(m);$a$,
   $b$    if tg_op='UPDATE' and m.message_family='APERAK' and new.ediel_message_id=old.ediel_message_id and new.company_id=old.company_id
       and ((new.status='blocked' and new.blocked_reason in ('ediel_header_envelope_retired','ediel_header_edition_expired'))
         or (old.status='sending' and new.status not in ('draft','prepared','queued','sending'))) then
      -- Raden prövades när den hämtades. Ett utgåveskifte efter det får inte stoppa köhämtningen
      -- eller hindra att utfallet sparas. Raden kan inte sändas härifrån.
      if not public.gridex_ediel_header_edition_expired_v1(m.company_id,m.id) then
        perform public.gridex_require_outbound_reply_basis_v1(m);
      end if;
    elsif tg_op='UPDATE' and new.status='superseded' and (old.status in ('draft','prepared','queued','failed')
         or (old.status='blocked' and old.blocked_reason='ediel_header_edition_expired'))
       and m.message_family='APERAK' and m.environment=new.environment and old.ediel_message_id=m.id
       and old.company_id=new.company_id and old.environment=new.environment
       and current_user=(select pg_catalog.pg_get_userbyid(c.relowner) from pg_catalog.pg_class c
         join pg_catalog.pg_namespace n on n.oid=c.relnamespace
         where n.nspname='gridex_ediel_header_negative_birth' and c.relname='renewals') then
      if not exists(select from gridex_ediel_header_negative_birth.renewals r
        where r.reserved_xid=pg_catalog.pg_current_xact_id() and r.prior_id=m.id and r.company_id=m.company_id
        and r.source_id=m.related_message_id and r.environment=m.environment
        and r.prior_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex'))
      then perform public.gridex_require_outbound_reply_basis_v1(m); end if;
    else perform public.gridex_require_outbound_reply_basis_v1(m); end if;$b$))),
 ('public.gridex_read_outbound_acks_for_source_v2(uuid,text,uuid,text)',
 'b109e361e6a5e23f76656eab1726c982ae75cf91392894ffe1d18f6288d06eb5',jsonb_build_array(
  jsonb_build_array($a$  owned:=gridex_ediel_duplicate_responses.read_business_original_v1$a$,
   $b$  IF p_ack_family='APERAK' AND (EXISTS(SELECT FROM gridex_ediel_header_negative_birth.renewals r
    WHERE r.source_id=s.id AND r.company_id=c AND r.environment=s.environment AND r.prior_id=(entry#>>'{message,id}')::uuid)
    OR (p_phase='prepare' AND gridex_ediel_header_negative_birth.expired_v1(jsonb_populate_record(NULL::public.ediel_messages,entry->'message'),s)))
   THEN CONTINUE; END IF;
  owned:=gridex_ediel_duplicate_responses.read_business_original_v1$b$))),
 ('gridex_ediel_ack_replay.read_scope_v2(uuid,text,uuid,text,uuid,text,text)',
 '82bbf47f8d02f428178ac0cb1caf4613f3364d01a5cfbcb857af478ead05a349',jsonb_build_array(
  jsonb_build_array($a$  qualified:=gridex_ediel_duplicate_responses.read_business_original_v1$a$,
   $b$  IF gridex_ediel_header_negative_birth.expired_v1(candidate,source) THEN CONTINUE; END IF;
  qualified:=gridex_ediel_duplicate_responses.read_business_original_v1$b$))),
 ('gridex_ediel_ack_replay.create_scope_v2(uuid,text,uuid,text,uuid,text,text,text,text,jsonb,jsonb)',
 -- Byggd ovanpå 20270120540400, som prövar den egna identiteten vid mottagningen.
 '0dd8740f5d2b71c8381c8db1f6b3b80e0ba4f3c06c983de55fdbb7425aa6d4f5',jsonb_build_array(
  jsonb_build_array($a$ INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_standard$a$,
   $b$ IF common THEN m.requeue_of_message_id:=gridex_ediel_header_negative_birth.renew_v1(m,s); END IF;
 INSERT INTO public.ediel_messages(id,requeue_of_message_id,company_id,environment,direction,message_standard$b$),
  jsonb_build_array($a$ VALUES(m.id,m.company_id,m.environment,m.direction,m.message_standard$a$,
   $b$ VALUES(m.id,m.requeue_of_message_id,m.company_id,m.environment,m.direction,m.message_standard$b$))),
 ('gridex_ediel_ack_guide.require_prodat_scope_v1(public.ediel_messages)',
 '662ff25a913bc381d44690b746936d41751825001201ae61063a17d5f8ee3f1f',jsonb_build_array(
  jsonb_build_array($a$  FOR prior_scope IN SELECT$a$,
   $b$  IF gridex_ediel_header_negative_birth.same_decision_v1(m,prior.id,encode(sha256(convert_to(prior.raw_payload,'UTF8')),'hex'))
   THEN CONTINUE; END IF;
  FOR prior_scope IN SELECT$b$),
  jsonb_build_array($a$row_scope.ack_message_id IS DISTINCT FROM m.id OR row_scope.ack_payload_sha256 IS DISTINCT FROM ack_hash OR$a$,
   $b$((row_scope.ack_message_id IS DISTINCT FROM m.id OR row_scope.ack_payload_sha256 IS DISTINCT FROM ack_hash)
      AND NOT gridex_ediel_header_negative_birth.same_decision_v1(m,row_scope.ack_message_id,row_scope.ack_payload_sha256)) OR$b$))),
 ('gridex_ediel_ack_replay.require_readonly_prodat_ledger_v2(public.ediel_messages)',
 '652a2f3ad13015b1d007b324065a05177042d6f7e22b20ebbd2bfa259ac95682',jsonb_build_array(
  jsonb_build_array($a$FROM gridex_ediel_ack_guide.outbound_prodat_scopes WHERE ack_message_id=m.id$a$,
   $b$FROM gridex_ediel_header_negative_birth.ledger_v1(m)$b$),
  jsonb_build_array($a$FROM gridex_ediel_ack_guide.outbound_prodat_scopes r WHERE r.ack_message_id=m.id AND$a$,
   $b$FROM gridex_ediel_header_negative_birth.ledger_v1(m) r WHERE$b$),
  jsonb_build_array($a$AND r.ack_payload_sha256=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')$a$,
   $b$AND (r.ack_payload_sha256=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')
     OR gridex_ediel_header_negative_birth.same_decision_v1(m,r.ack_message_id,r.ack_payload_sha256))$b$)))
 ) v(signature,digest,edits) LOOP
  target:=item.signature::regprocedure;
  SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT original,metadata FROM pg_proc p WHERE oid=target
   AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=item.digest;
  body:=original;
  FOR pair IN SELECT value FROM jsonb_array_elements(item.edits) LOOP
   IF cardinality(string_to_array(body,pair->>0))<>2 THEN RAISE EXCEPTION 'renewal_patch_scope_changed %',target; END IF;
   body:=replace(body,pair->>0,pair->>1);
  END LOOP;
  EXECUTE replace(pg_get_functiondef(target),original,body);
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE oid=target AND p.prosrc=body AND to_jsonb(p)-'prosrc'=metadata)
   THEN RAISE EXCEPTION 'renewal_patch_metadata_changed %',target; END IF;
 END LOOP;
END $patch$;
COMMIT;
