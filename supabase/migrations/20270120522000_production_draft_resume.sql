-- r4456: 3.13. Ett sparat förslag kan bli ett utkast. Servern får läsa just det sparade valet även när händelsen
-- redan har ett påbörjat meddelande, så att ett avbrutet försök kan slutföras och ett färdigt utkast hittas.
-- Alla andra läsningar och alla sparningar nekas som förut. Funktionen skapar fortfarande inget meddelande.
DO $migration$
DECLARE
 target constant regprocedure:='public.gridex_production_proposal_v1(uuid,uuid,uuid,uuid,jsonb,text,text,uuid)'::regprocedure;
 definition text:=pg_get_functiondef(target);
 stop_old constant text:=$old$ IF EXISTS (SELECT FROM gridex_received_sources.production_contract_origins o WHERE o.company_id=p_company AND o.event_id::text=choice)
    OR EXISTS (SELECT FROM gridex_brp_changes.origins o WHERE o.company_id=p_company AND o.event_id::text=choice)
 THEN RAISE EXCEPTION 'production_event_already_reserved'; END IF;
$old$;
 part text;
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
  IS DISTINCT FROM 'b8ef209d9a300ed9a81158ccefdc1c06e411857adc17a8c23acd1f5dc166fe6e'
 THEN RAISE EXCEPTION 'production_proposal_prerequisite_changed' USING ERRCODE='55000'; END IF;
 FOREACH part IN ARRAY ARRAY[E' consumption jsonb;\n',stop_old,$old$'fingerprint',fingerprint,'previous',previous);$old$] LOOP
  IF position(part IN definition)=0 THEN RAISE EXCEPTION 'production_proposal_prerequisite_changed' USING ERRCODE='55000'; END IF;
 END LOOP;
 definition:=replace(definition,E' consumption jsonb;\n',E' consumption jsonb;\n reserved jsonb;\n');
 definition:=replace(definition,stop_old,$new$ SELECT jsonb_build_object('messageId',o.message_id) INTO reserved FROM (
   SELECT c.message_id FROM gridex_received_sources.production_contract_origins c WHERE c.company_id=p_company AND c.event_id::text=choice
   UNION ALL SELECT b.message_id FROM gridex_brp_changes.origins b WHERE b.company_id=p_company AND b.event_id::text=choice) o LIMIT 1;
 IF reserved IS NOT NULL AND (p_writer IS NULL OR p_expected IS NOT NULL OR p_digest IS NOT NULL OR p_choice IS DISTINCT FROM (
   SELECT r.selection FROM gridex_received_sources.production_notice_reviews r
   WHERE (r.company_id,r.customer_id,r.point_id)=(p_company,p_customer,p_point) ORDER BY r.id DESC LIMIT 1))
 THEN RAISE EXCEPTION 'production_event_already_reserved'; END IF;
$new$);
 definition:=replace(definition,$old$'fingerprint',fingerprint,'previous',previous);$old$,$new$'fingerprint',fingerprint,'previous',previous)
   ||CASE WHEN reserved IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('reserved',reserved) END;$new$);
 EXECUTE definition;
END $migration$;
