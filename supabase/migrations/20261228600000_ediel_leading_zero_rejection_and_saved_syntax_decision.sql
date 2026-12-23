-- r4456 TR.37, KQ14.
-- 1) Den hållbara E66-vägen får spara ett tekniskt avslag även när orsaken är inledande nollor.
--    Orsaken måste synas i de sparade byten. Alla andra villkor är oförändrade.
-- 2) Läsning av om samma källa redan är avgjord utan regeln om inledande nollor. Då ändras inte beslutet.
-- Funktionen ersätts bara från exakt känd förbild. Sparade rader ändras inte.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

DO $pin$ BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
  WHERE oid='public.gridex_finish_e66_technical_rejection_v1(uuid,text,uuid,uuid,uuid,uuid,uuid)'::regprocedure)
  IS DISTINCT FROM '1cf70d5ec2799fa7870c9cfa2a181549c0d99c755d7b39c0a1ec0d47173a5df1'
 THEN RAISE EXCEPTION 'e66_technical_rejection_prerequisite_changed' USING ERRCODE='55000'; END IF;
END $pin$;

CREATE OR REPLACE FUNCTION public.gridex_finish_e66_technical_rejection_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid,p_ack uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $finish$
DECLARE w gridex_e66_intake.work; prior gridex_e66_intake.technical_rejections;
  owned jsonb; source_wire text; tokens jsonb; unt_value text; reasons jsonb; own_unh integer; own_unt integer; owned_ack_hash text;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' OR p_lease IS NULL OR p_ack IS NULL THEN
    RAISE EXCEPTION 'e66_technical_rejection_scope_required' USING ERRCODE='42501';
  END IF;

  -- Acquire the existing technical read owner's locks before the durable
  -- graph, and require a protected reply for the exact current actor.
  owned:=gridex_ediel_technical_ack.read_persisted_contrl_v2(p_company,p_environment,p_ack,p_actor,'prepare');
  owned_ack_hash:=owned#>>'{ackMessage,immutable_payload_hash}';
  IF owned#>>'{technicalSyntaxAckEvidence,syntaxDecision}' IS DISTINCT FROM 'rejected'
    OR owned#>>'{technicalSyntaxAckEvidence,sourceMessageId}' IS DISTINCT FROM p_source::text
    OR owned#>>'{ackMessage,id}' IS DISTINCT FROM p_ack::text
    OR owned#>>'{ackMessage,related_message_id}' IS DISTINCT FROM p_source::text
    OR owned_ack_hash IS DISTINCT FROM encode(sha256(convert_to(owned#>>'{ackMessage,raw_payload}','UTF8')),'hex')
    OR NOT coalesce(owned_ack_hash ~ '^[0-9a-f]{64}$',false)
  THEN RAISE EXCEPTION 'e66_technical_rejection_ack_required' USING ERRCODE='55000'; END IF;

  PERFORM gridex_utilts_binding.lock_storage_graph_v1();
  PERFORM gridex_e66_intake.require_dispatch_scope(p_company,p_environment,p_mailbox,p_actor);
  SELECT * INTO w FROM gridex_e66_intake.work WHERE source_id=p_source FOR UPDATE;
  IF w.source_id IS NULL OR (w.company_id,w.environment,w.mailbox_id) IS DISTINCT FROM (p_company,p_environment,p_mailbox)
    OR w.payload_sha256 IS DISTINCT FROM owned#>>'{technicalSyntaxAckEvidence,sourceHash}'
  THEN RAISE EXCEPTION 'e66_technical_rejection_scope_changed' USING ERRCODE='42501'; END IF;

  SELECT * INTO prior FROM gridex_e66_intake.technical_rejections WHERE source_id=p_source;
  IF FOUND THEN
    IF w.phase IS DISTINCT FROM 'technical_rejected'
      OR (prior.reception_id,prior.company_id,prior.environment,prior.mailbox_id,prior.payload_sha256,
        prior.actor_id,prior.lease_token,prior.ack_id,prior.ack_sha256) IS DISTINCT FROM
        (w.reception_id,p_company,p_environment,p_mailbox,w.payload_sha256,p_actor,p_lease,p_ack,owned_ack_hash)
    THEN RAISE EXCEPTION 'e66_technical_rejection_replay_conflict' USING ERRCODE='55000'; END IF;
    RETURN p_ack;
  END IF;
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  SELECT raw_payload INTO STRICT source_wire FROM public.ediel_messages WHERE id=p_source;
  SELECT f.facts_text::jsonb->'reasonCodes' INTO reasons
    FROM gridex_ediel_technical_ack.syntax_facets f WHERE f.source_message_id=w.source_id
      AND f.company_id=w.company_id AND f.environment=w.environment AND f.payload_sha256=w.payload_sha256
      AND f.facts_text::jsonb->>'syntaxDecision'='rejected'
      AND (f.facts_text::jsonb->'reasonCodes') ?| ARRAY['unt_count_mismatch','unt_count_leading_zero','unz_count_leading_zero','numeric_field_leading_zero'];
  IF reasons IS NULL THEN RAISE EXCEPTION 'e66_technical_rejection_syntax_receipt_required' USING ERRCODE='55000'; END IF;

  tokens:=gridex_utilts_binding.wire_tokens_v1(source_wire);
  IF (SELECT count(*) FROM jsonb_array_elements(tokens) s WHERE s->>'tag'='UNH')<>1
    OR (SELECT count(*) FROM jsonb_array_elements(tokens) s WHERE s->>'tag'='UNT')<>1
  THEN RAISE EXCEPTION 'e66_technical_rejection_own_message_required' USING ERRCODE='55000'; END IF;
  SELECT ordinal INTO own_unh FROM jsonb_array_elements(tokens) WITH ORDINALITY AS s(token,ordinal)
  WHERE token->>'tag'='UNH' AND token#>>'{elements,2,0}'='UTILTS';
  SELECT ordinal,token#>>'{elements,1,0}' INTO own_unt,unt_value
  FROM jsonb_array_elements(tokens) WITH ORDINALITY AS s(token,ordinal) WHERE token->>'tag'='UNT';
  IF own_unh IS NULL OR own_unt<=own_unh OR NOT coalesce(unt_value ~ '^[0-9]{1,6}$',false)

  THEN RAISE EXCEPTION 'e66_technical_rejection_unt_mismatch_required' USING ERRCODE='55000'; END IF;

  -- TR.31 and TR.37: at least one recorded reason must be visible in the retained bytes.
  IF NOT ((reasons ? 'unt_count_mismatch' AND own_unt-own_unh+1<>unt_value::integer)
    OR (reasons ? 'unt_count_leading_zero' AND unt_value ~ '^0[0-9]')
    OR (reasons ? 'unz_count_leading_zero' AND EXISTS (SELECT FROM jsonb_array_elements(tokens) s
      WHERE s->>'tag'='UNZ' AND s#>>'{elements,1,0}' ~ '^0[0-9]'))
    OR (reasons ? 'numeric_field_leading_zero' AND EXISTS (SELECT FROM jsonb_array_elements(tokens) WITH ORDINALITY AS s(token,ordinal),
      jsonb_array_elements(s.token->'elements') e, jsonb_array_elements_text(e) c
      WHERE s.ordinal>own_unh AND s.ordinal<own_unt AND c ~ '^-?0[0-9]'))) THEN
    RAISE EXCEPTION 'e66_technical_rejection_unt_mismatch_required' USING ERRCODE='55000';
  END IF;

  INSERT INTO gridex_e66_intake.technical_rejections(source_id,reception_id,company_id,environment,mailbox_id,
    payload_sha256,actor_id,lease_token,ack_id,ack_sha256)
  VALUES(w.source_id,w.reception_id,w.company_id,w.environment,w.mailbox_id,w.payload_sha256,p_actor,p_lease,p_ack,owned_ack_hash);
  UPDATE gridex_e66_intake.work SET phase='technical_rejected',lease_actor=NULL,lease_token=NULL,lease_until=NULL
  WHERE source_id=w.source_id;
  RETURN p_ack;
END
$finish$;

REVOKE ALL ON FUNCTION public.gridex_finish_e66_technical_rejection_v1(uuid,text,uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_finish_e66_technical_rejection_v1(uuid,text,uuid,uuid,uuid,uuid,uuid) TO service_role;

-- Sant bara för exakt samma byte. Ett sparat tekniskt beslut avgör ensamt: sant när nollor inte var en
-- av orsakerna, så att varken utfall eller orsaker ändras. Saknas det räcker en sparad
-- godkänd prövning eller en positiv CONTRL som redan har skapats för källan. Svaret bär inga uppgifter.
CREATE FUNCTION public.gridex_ediel_source_decided_without_zero_rule_v1(p_source_message_id uuid,p_payload_sha256 text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce((
  SELECT coalesce(
   (SELECT NOT (f.facts_text::jsonb->'reasonCodes') ?| ARRAY['unt_count_leading_zero','unz_count_leading_zero','numeric_field_leading_zero'] FROM gridex_ediel_technical_ack.syntax_facets f
     WHERE f.source_message_id=m.id AND f.environment=m.environment AND f.payload_sha256=p_payload_sha256),
   EXISTS(SELECT FROM gridex_received_sources.validation_assessments a WHERE a.source_message_id=m.id AND a.environment=m.environment
     AND a.source_payload_hash=p_payload_sha256 AND a.facts_text::jsonb->>'syntaxDecision'='accepted')
   OR EXISTS(SELECT FROM public.ediel_messages r WHERE r.related_message_id=m.id AND r.environment=m.environment
     AND (m.company_id IS NULL OR r.company_id=m.company_id) AND r.direction='outbound' AND r.message_family='CONTRL'
     AND r.ack_outcome='positive' AND r.status IS DISTINCT FROM 'cancelled'))
  FROM public.ediel_messages m WHERE m.id=p_source_message_id AND m.direction='inbound'
   AND encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')=p_payload_sha256),false)
$$;
REVOKE ALL ON FUNCTION public.gridex_ediel_source_decided_without_zero_rule_v1(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_source_decided_without_zero_rule_v1(uuid,text) TO service_role;
COMMIT;
