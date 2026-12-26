-- 25.31. Snabbare hämtning och bakgrundskörningar. Inga regler, svar eller behörigheter ändras.
-- Mätt på 20 bolag och 10 000 mottagna meddelanden.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

DO $change$
DECLARE v record; v_definition text;
  v_lookup text := (SELECT pg_get_expr(indexprs, indrelid) FROM pg_index
    WHERE indexrelid = 'public.ediel_messages_inbound_contrl_lookup_idx'::regclass AND indisvalid);
BEGIN
  IF v_lookup IS NULL THEN RAISE EXCEPTION 'faster_fetching_lookup_index_missing' USING ERRCODE='55000'; END IF;
  FOR v IN SELECT * FROM (VALUES
-- 1. Ett mejl från en okänd avsändare: kontrollen av att filen inte redan finns går genom samma index och samma
--    urval som när svaret CONTRL prövas. Förut tolkades huvudet i varje meddelande som någonsin tagits emot,
--    medan tabellen var låst för alla som ville spara. Jämförelsen efter urvalet är oförändrad.
    ('public.ediel_admit_unattributed_technical_source_v1(uuid,uuid,uuid,text,text)','eaa72e02f1b9737c2e6822dbea790c30232663460d792adfb9ab4536b5208387',$old$SELECT FROM public.ediel_messages o CROSS JOIN LATERAL($old$,$new$SELECT
  FROM (SELECT o.id, o.direction, o.raw_payload, o.inbound_email_message_id FROM public.ediel_messages o
     WHERE o.direction = 'inbound' AND o.raw_payload IS NOT NULL AND %LOOKUP% = ARRAY[
         array_to_string(ARRAY(SELECT jsonb_array_elements_text(env#>'{sender}')), ':'),
         array_to_string(ARRAY(SELECT jsonb_array_elements_text(env#>'{receiver}')), ':'),
         env#>>'{uciReference}', env#>>'{applicationReference}',
         env#>>'{testIndicator}']
         -- Samma förfilter som tidigare för huvuden som saknar en säker indexnyckel.
         -- Läs till exempel inte en hel XML-fil med tolken för att finna ett UNB.
         UNION ALL SELECT o.id, o.direction, o.raw_payload, o.inbound_email_message_id FROM public.ediel_messages o
     WHERE o.direction = 'inbound' AND o.raw_payload IS NOT NULL AND %LOOKUP% IS NULL AND (
           coalesce(env#>>'{uciReference}', '') !~ '^[A-Za-z0-9]+$'
           OR (left(o.raw_payload,3) = 'UNA' AND (substring(o.raw_payload,5,1) <> '+'
             OR substring(o.raw_payload,7,1) <> '?' OR substring(o.raw_payload,9,1) <> ''''))
           OR CASE WHEN char_length(env#>>'{uciReference}') = 14
             THEN strpos(translate(o.raw_payload,E'?\r\n',''),'+'||(env#>>'{uciReference}')) > 0
             ELSE strpos(translate(o.raw_payload,E'?\r\n',''),'+'||(env#>>'{uciReference}')||'+') > 0
               OR strpos(translate(o.raw_payload,E'?\r\n',''),'+'||(env#>>'{uciReference}')||'''') > 0
             END)
     OFFSET 0) o CROSS JOIN LATERAL($new$),
-- 2. Leveranser vars start eller slut är nådd: inga lås när ingen är det.
    ('gridex_received_sources.advance_supply_before_normal_switch_v1(uuid,uuid,integer)','823545e10ed9e8971f1818679266c26336f6e20c42b9bc7baccab2b57f5e7863',$old$DECLARE changed integer;activated integer;
BEGIN
$old$,$new$DECLARE changed integer;activated integer;
BEGIN
 -- 25.31: finns ingen period vars tid är inne finns inget att ändra. Då tas inte låsen, som annars stoppar
 -- alla som sparar kunder, avtal, konton och meddelanden medan de väntar in varandra. Villkoren är de
 -- nödvändiga ur de två urvalen nedan. Den som ska ändras prövas fortfarande helt under låsen.
 IF NOT EXISTS(SELECT FROM public.customer_supply_periods p WHERE (p_company_id IS NULL OR p.company_id=p_company_id)
   AND p.status='ending' AND p.market_end_at<=now() AND p.source_end_message_id IS NOT NULL)
  AND NOT EXISTS(SELECT FROM public.customer_supply_periods p WHERE (p_company_id IS NULL OR p.company_id=p_company_id)
   AND p.status='confirmed_by_grid_owner' AND p.source_process IN ('assigned_supply','production_receipt_obligation')
   AND p.market_start_at<=now() AND p.source_message_id IS NOT NULL)
 THEN RETURN jsonb_build_object('updated',0);END IF;
$new$)) t(name,hash,old_text,new_text) LOOP
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure(v.name)) IS DISTINCT FROM v.hash THEN
      RAISE EXCEPTION 'faster_fetching_predecessor_changed: %', v.name USING ERRCODE='55000';
    END IF;
    v_definition := pg_get_functiondef(to_regprocedure(v.name));
    IF cardinality(string_to_array(v_definition,v.old_text))<>2 THEN RAISE EXCEPTION 'faster_fetching_text_changed: %', v.name USING ERRCODE='55000'; END IF;
    EXECUTE replace(v_definition,v.old_text,replace(v.new_text,'%LOOKUP%',v_lookup));
  END LOOP;
END $change$;

CREATE INDEX customer_supply_periods_waiting_turn_idx ON public.customer_supply_periods (status, company_id)
 WHERE status IN ('ending','confirmed_by_grid_owner');

-- 3. Bevakningen av väntade affärssvar frågade varje bolag åtta gånger var femte minut, också när inget väntade.
--    Den här frågan svarar för alla bolag på en gång. Läsningen och ändringen prövar fortfarande behörigheten själva.
CREATE FUNCTION public.gridex_ediel_expectation_scopes_v1(p_company_ids uuid[])
 RETURNS TABLE(company_id uuid, environment text, watch text)
 LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $$
 SELECT DISTINCT b.company_id, b.environment, 'business' FROM gridex_business_expectations.bindings b WHERE b.company_id=ANY(p_company_ids)
 UNION ALL
 SELECT DISTINCT b.company_id, b.environment, 'metering_method' FROM gridex_method_expectations.bindings b WHERE b.company_id=ANY(p_company_ids)
$$;
REVOKE ALL ON FUNCTION public.gridex_ediel_expectation_scopes_v1(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_expectation_scopes_v1(uuid[]) TO service_role;
COMMENT ON FUNCTION public.gridex_ediel_expectation_scopes_v1(uuid[]) IS 'Vilka av de givna bolagen som har något väntat affärssvar att bevaka. Bara för bakgrundskörningen.';

-- 4. Gallringen av hämtningsloggen läste hela loggen var tionde minut.
CREATE INDEX ediel_inbound_poll_runs_started_idx ON public.ediel_inbound_poll_runs (started_at);

COMMIT;
