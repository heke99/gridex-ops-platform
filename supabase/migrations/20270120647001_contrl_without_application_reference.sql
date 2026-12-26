-- r4456: F-037, KRAV-7E88640-LUCKA, KQ1
-- Ett mottaget meddelande utan Application Reference (UNB 0026) ska få sin CONTRL. Den har samma tomma 0026 och
-- knyts till originalet med UCI. Inget värde läggs till.
--
-- * Returvägen prövas som förut: bolag, miljö, avsändare, mottagare, subadresser, brevlåda och server. Bara jämförelsen
--   med ruttens egen referens byts, när originalet saknar en. Då räcker en rutt utan referens eller för samma familj.
-- * En rutt som stämmer exakt går alltid före. Leder de andra till olika adresser eller skydd hålls svaret, som förut.
-- * Den sparade CONTRL:en känns igen som svaret på sitt original också när båda saknar värdet.
-- * APERAK och UTILTS-ERR väljer rutt exakt som förut.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION gridex_ediel_technical_ack.contrl_route_without_reference_v1(p public.ediel_route_profiles, p_application text, p_source_family text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT coalesce(p_application='' AND p.message_family IS DISTINCT FROM 'EDIEL_ACK'
  AND (nullif(btrim(p.application_reference),'') IS NULL
   OR gridex_ediel_technical_ack.reply_family_v1('APERAK',p.application_reference)=gridex_ediel_technical_ack.reply_family_v1(p_source_family,p_application)),false)
$$;
REVOKE ALL ON FUNCTION gridex_ediel_technical_ack.contrl_route_without_reference_v1(public.ediel_route_profiles,text,text) FROM PUBLIC, anon, authenticated, service_role;

DO $migration$
DECLARE item record; edit record; body text; definition text; metadata jsonb; wanted text;
BEGIN
 FOR item IN SELECT * FROM (VALUES
  ('gridex_ack_authority.read_outbound_originals_v1(uuid,text)'::regprocedure,'e1ce86e1838a96ecb8b17b70c32c1b21e662ca37d173627a9722f6b76ca00ffa'),
  ('gridex_ediel_technical_ack.retained_source_v1(public.ediel_messages,boolean)'::regprocedure,'1c9713512395380f0adff2cec49c71aedec97cd8a62aa7fe70ec68c61bf99a0e'),
  ('gridex_ediel_technical_ack.select_configured_reply_route_v2(uuid,jsonb,text,text,text,integer)'::regprocedure,'1d1403ae8bd152a50bdd8e8374c38083285b3a3ca8bf443c0163d33c59db712d'),
  ('gridex_ediel_technical_ack.notify_missing_reply_route_v1()'::regprocedure,'9092713e13bbd458532571fe032deee53ec36f166198ed7223ca0cf2bbf94c60'),
  ('public.gridex_validate_ediel_message_contract()'::regprocedure,'cb4d6aa9100614d29f0dc8862e94762e36fdc698508c8e01639baef3e86ad4a4')) v(target,fingerprint) LOOP
  SELECT p.prosrc,pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc'-'proargdefaults' INTO STRICT body,definition,metadata FROM pg_catalog.pg_proc p WHERE p.oid=item.target;
  IF encode(sha256(convert_to(body,'UTF8')),'hex') IS DISTINCT FROM item.fingerprint THEN
   RAISE EXCEPTION 'contrl_without_reference_prerequisite_changed' USING ERRCODE='55000',DETAIL=item.target::text; END IF;
  wanted:=body;
  FOR edit IN SELECT * FROM (VALUES
   ('select_configured_reply_route_v2',$t$SELECT array_agg(r.id),array_agg(p.id) INTO candidate_ids,candidate_profile_ids FROM public.communication_routes r JOIN$t$,
    $t$SELECT array_agg(x.route_id),array_agg(x.profile_id) INTO candidate_ids,candidate_profile_ids FROM (SELECT r.id route_id,p.id profile_id,own.exact,bool_or(own.exact) OVER () any_exact,
   -- Utan referens i originalet kan flera av bolagets rutter leda till samma adress. De är samma returväg bara när
   -- allt som avgör vart och hur svaret sänds är lika. Annars finns flera kandidater och svaret hålls. Samma fält som i lib/ediel/config.ts.
   row_number() OVER (PARTITION BY own.exact,r.target_email,jsonb_build_array(
    p.transport_profile_id, p.transport_type, p.transport_mode, p.transport_environment, p.smtp_profile_id, p.smtp_provider,
    p.smtp_host, p.smtp_port, p.smtp_from, p.smtp_to, p.receiver_email, p.mailbox_id,
    p.encryption_mode, p.signing_mode, p.transport_security_mode, p.tls_required, p.certificate_id, p.receiver_certificate_id,
    p.certificate_required, p.certificate_environment, p.security_policy_status, p.allow_unencrypted_test, p.allow_unencrypted_production, p.allow_unencrypted_production_expires_at,
    p.max_payload_bytes, p.split_strategy) ORDER BY p.id) nr
  FROM public.communication_routes r JOIN$t$),
   ('select_configured_reply_route_v2',$t$ AND tp.company_id=c AND tp.environment=env
 WHERE$t$,$t$ AND tp.company_id=c AND tp.environment=env
 CROSS JOIN LATERAL (SELECT gridex_ediel_technical_ack.reply_reference_matches_v1(p,r.target_email,u->>'applicationReference',original.message_family) exact) own
 WHERE$t$),
   ('select_configured_reply_route_v2',$t$AND gridex_ediel_technical_ack.reply_reference_matches_v1(p,r.target_email,u->>'applicationReference',original.message_family) AND p.mailbox$t$,
    $t$AND (own.exact OR (reply_family='CONTRL' AND gridex_ediel_technical_ack.contrl_route_without_reference_v1(p,u->>'applicationReference',original.message_family))) AND p.mailbox$t$),
   ('select_configured_reply_route_v2',$t$(p.smtp_port IS NULL OR p.smtp_port=current_smtp_port)));$t$,
    $t$(p.smtp_port IS NULL OR p.smtp_port=current_smtp_port)))) x WHERE CASE WHEN x.any_exact THEN x.exact ELSE x.nr=1 END;$t$),
   ('notify_missing_reply_route_v1',$t$AND gridex_ediel_technical_ack.reply_reference_matches_v1(p,r.target_email,unb->>'applicationReference',NEW.message_family))$t$,
    $t$AND (gridex_ediel_technical_ack.reply_reference_matches_v1(p,r.target_email,unb->>'applicationReference',NEW.message_family)
      OR gridex_ediel_technical_ack.contrl_route_without_reference_v1(p,unb->>'applicationReference',NEW.message_family)))$t$),
   -- Den egna filens tomma 0026 läses som null och originalets som tom text. Båda betyder att värdet saknas.
   ('retained_source_v1',$t$a->>'app'=h->>'applicationReference'$t$,$t$coalesce(a->>'app','')=h->>'applicationReference'$t$),
   ('read_outbound_originals_v1',$t$a->>'app'=h->>'applicationReference'$t$,$t$coalesce(a->>'app','')=h->>'applicationReference'$t$),
   -- En CONTRL utan regelpaket är redan jämförd med originalets 0026 ovan. Här prövas att den egna filen också saknar värdet.
   ('gridex_validate_ediel_message_contract',$t$if nullif(btrim(coalesce(new.application_reference,'')),'') is null then raise$t$,
    $t$if nullif(btrim(coalesce(new.application_reference,'')),'') is null and (upper(new.message_family)='CONTRL' and new.canonical_rule_pack_id is null
        and new.raw_payload ~ '^(UNA:[+][.,][?] '')?UNB([+]([^+?'']|[?].)*){5}([+]([^+?'']|[?].)*([+]([+]([^+?'']|[?].)*)*)?)?''') is not true then raise$t$)) v(name,before,after)
   WHERE item.target::text LIKE '%'||v.name||'(%' LOOP
   IF cardinality(string_to_array(wanted,edit.before))<>2 THEN RAISE EXCEPTION 'contrl_without_reference_prerequisite_changed' USING ERRCODE='55000',DETAIL=item.target::text; END IF;
   wanted:=replace(wanted,edit.before,edit.after);
  END LOOP;
  EXECUTE replace(definition,body,wanted);
  IF NOT EXISTS(SELECT FROM pg_catalog.pg_proc p WHERE p.oid=item.target AND p.prosrc=wanted AND to_jsonb(p)-'prosrc'-'proargdefaults'=metadata) THEN
   RAISE EXCEPTION 'contrl_without_reference_function_changed' USING ERRCODE='55000',DETAIL=item.target::text; END IF;
 END LOOP;
END $migration$;

COMMIT;
