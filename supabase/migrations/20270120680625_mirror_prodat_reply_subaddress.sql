-- SIM-17. Underadressen på ett mottaget PRODAT gäller bara det egna svaret.
-- Låt aldrig filen välja mottagarens e-postadress, profil eller transport.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION gridex_ediel_technical_ack.mirror_prodat_subaddress_v1(
 p public.ediel_route_profiles, original public.ediel_messages, u jsonb, address text
) RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 SELECT coalesce(
  original.direction='inbound' AND original.message_family='PRODAT'
  AND p.company_id=original.company_id AND p.environment=original.environment AND u->>'environment'=p.environment
  AND address~'^[A-Za-z0-9._-]{1,35}$' AND address=u#>>'{sender,2}'
  AND p.receiver_ediel_id=u#>>'{sender,0}' AND p.sender_ediel_id=u#>>'{receiver,0}'
  AND (p.counterparty_ediel_id IS NULL OR p.counterparty_ediel_id=p.receiver_ediel_id)
  AND coalesce(p.sender_subaddress,p.sender_sub_address,'')=coalesce(u#>>'{receiver,2}','')
  AND (p.sender_sub_address IS NULL OR p.sender_sub_address=coalesce(u#>>'{receiver,2}',''))
  AND p.is_active AND p.is_enabled AND NOT p.subaddress_required
  AND (p.direction IS NULL OR p.direction='outbound') AND p.message_standard='edifact' AND p.payload_format='edifact'
  AND (p.valid_from IS NULL OR p.valid_from<=statement_timestamp()) AND (p.valid_to IS NULL OR p.valid_to>statement_timestamp())
  AND concat(p.receiver_subaddress,p.receiver_sub_address,p.receiver_message_subaddress,p.counterparty_subaddress)=''
  -- En konkurrerande väg, även en med uttrycklig underadress, hindrar gissningar.
  -- Den exakta träffen prövas fortfarande som tidigare.
  AND 1=(SELECT count(*) FROM public.communication_routes r JOIN public.ediel_route_profiles q
    ON q.company_id=r.company_id AND q.communication_route_id=r.id
    WHERE q.company_id=p.company_id AND q.environment=p.environment AND q.is_enabled AND q.is_active
     AND r.is_active AND r.route_scope='ediel_ack'
     AND ((p.environment='production' AND r.environment_type::text='production') OR
          (p.environment='test' AND r.environment_type::text IN ('tgt_test','agt_test','bilateral_test')))
     AND q.receiver_ediel_id=p.receiver_ediel_id AND q.sender_ediel_id=p.sender_ediel_id
     AND coalesce(q.sender_subaddress,q.sender_sub_address,'')=coalesce(u#>>'{receiver,2}','')
     AND gridex_ediel_technical_ack.reply_reference_matches_v1(q,r.target_email,u->>'applicationReference',original.message_family)
    HAVING bool_and(q.id=p.id AND (r.counterparty_ediel_id IS NULL OR r.counterparty_ediel_id=p.receiver_ediel_id))),false)
$$;
REVOKE ALL ON FUNCTION gridex_ediel_technical_ack.mirror_prodat_subaddress_v1(public.ediel_route_profiles,public.ediel_messages,jsonb,text) FROM PUBLIC, anon, authenticated, service_role;

-- Samma villkor vid ärendet, ruttvalet och det låsta sparandet. Läs från
-- det låsta originalet när inget redan verifierat kuvert finns i funktionen.
DO $migration$
DECLARE item record; body text; definition text; metadata jsonb; wanted text; needle text;
BEGIN
 FOR item IN SELECT * FROM (VALUES
  ('gridex_ediel_technical_ack.notify_missing_reply_route_v1()'::regprocedure,'736befb8effc773c7b919be92d00f9fb770f958b8818e807931cb50a7eb7c5d9',
   $t$unb#>>'{sender,2}'$t$,'NEW,unb'),
  ('gridex_ediel_technical_ack.select_configured_reply_route_v2(uuid,jsonb,text,text,text,integer)'::regprocedure,'a19cafbcfcf52d5bf5f4936b8172ce0361940f19b7668b30d2eb5b65aaebeda6',
   $t$u#>>'{sender,2}'$t$,'original,u'),
  ('gridex_ediel_ack_replay.create_scope_v2(uuid,text,uuid,text,uuid,text,text,text,text,jsonb,jsonb)'::regprocedure,'3641179adc9d3ca39f1bb296ff3fc934e005faf1973eb66dc8c859de3cfe1050',
   'm.receiver_sub_address','s,gridex_ediel_technical_ack.envelope(s.raw_payload)'),
  ('gridex_ediel_ack_replay.create_v1(uuid,text,uuid,text,uuid,text,text,text,text,jsonb,jsonb)'::regprocedure,'a5fd9e5946859262370a88c222f0e319cd46013c3f4b514cef8799078749f1bc',
   'm.receiver_sub_address','s,gridex_ediel_technical_ack.envelope(s.raw_payload)'),
  ('gridex_ediel_duplicate_responses.create_v1(uuid,uuid,uuid,uuid,jsonb,jsonb)'::regprocedure,'037362d1277cc21b7915d10800a71a83e40afcb8614f0d2829185752c60c26a7',
   'm.receiver_sub_address','s,gridex_ediel_technical_ack.envelope(s.raw_payload)')
 ) v(target,fingerprint,address,source_args) LOOP
  SELECT p.prosrc,pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc'-'proargdefaults' INTO STRICT body,definition,metadata FROM pg_catalog.pg_proc p WHERE p.oid=item.target;
  IF encode(sha256(convert_to(body,'UTF8')),'hex') IS DISTINCT FROM item.fingerprint THEN
   RAISE EXCEPTION 'mirror_prodat_prerequisite_changed' USING ERRCODE='55000',DETAIL=item.target::text;
  END IF;
  needle:=format($t$coalesce(p.receiver_subaddress,p.receiver_sub_address,'')=coalesce(%s,'')$t$,item.address);
  IF cardinality(string_to_array(body,needle))<>2 THEN RAISE EXCEPTION 'mirror_prodat_unexpected_predicate'; END IF;
  wanted:=replace(body,needle,format('(%s OR gridex_ediel_technical_ack.mirror_prodat_subaddress_v1(p,%s,%s))',needle,item.source_args,item.address));
  EXECUTE replace(definition,body,wanted);
  IF NOT EXISTS(SELECT FROM pg_catalog.pg_proc p WHERE p.oid=item.target AND p.prosrc=wanted AND to_jsonb(p)-'prosrc'-'proargdefaults'=metadata)
   THEN RAISE EXCEPTION 'mirror_prodat_contract_changed'; END IF;
 END LOOP;
END $migration$;

-- Läs om den sparade kopplingen före överlämning. Samma rutt ska ännu vara
-- ensam och samma underadress ska finnas kvar i originalet. Inga kunddata ut.
CREATE FUNCTION public.ediel_ack_mirrors_prodat_subaddress_v1(
 p_company_id uuid, p_environment text, p_message_id uuid, p_source_id uuid,
 p_profile_id uuid, p_address text, p_operation text, p_family text
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT EXISTS(
  SELECT FROM public.ediel_messages m
  JOIN public.ediel_messages s ON s.id=m.related_message_id AND s.company_id=m.company_id AND s.environment=m.environment
  JOIN public.ediel_route_profiles p ON p.id=m.route_profile_id AND p.company_id=m.company_id AND p.communication_route_id=m.communication_route_id
  JOIN public.communication_routes r ON r.id=p.communication_route_id AND r.company_id=p.company_id
  WHERE m.id=p_message_id AND m.company_id=p_company_id AND m.environment=p_environment AND m.direction='outbound'
   AND m.message_family=p_family AND m.message_family IN ('CONTRL','APERAK') AND m.source_operation_id=p_operation
   AND (starts_with(p_operation,'ediel_ack:'||s.id::text||':'||m.message_family||':')
    OR (m.message_family='APERAK' AND starts_with(p_operation,'ediel_duplicate103:')))
   AND s.id=p_source_id AND p.id=p_profile_id AND m.receiver_sub_address=p_address
   AND m.sender_ediel_id=p.sender_ediel_id AND m.receiver_ediel_id=p.receiver_ediel_id
   AND coalesce(m.sender_sub_address,'')=coalesce(p.sender_subaddress,p.sender_sub_address,'')
   AND m.receiver_email=r.target_email AND m.mailbox=p.mailbox
   AND gridex_ediel_technical_ack.mirror_prodat_subaddress_v1(p,s,gridex_ediel_technical_ack.envelope(s.raw_payload),p_address))
$$;
REVOKE ALL ON FUNCTION public.ediel_ack_mirrors_prodat_subaddress_v1(uuid,text,uuid,uuid,uuid,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_ack_mirrors_prodat_subaddress_v1(uuid,text,uuid,uuid,uuid,text,text,text) TO service_role;
COMMIT;
