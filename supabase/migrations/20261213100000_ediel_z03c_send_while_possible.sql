-- Steg 11, G2-Z03C-SPARR: kundens ånger ska kunna verkställas. Ett återtagande (Z03C)
-- skickas omedelbart; fristen gäller så långt som möjligt (EIFS 2025:1 10 kap. 3 §,
-- 11 kap. 8 §; Elmarknadshandboken 26B §4.1.7; matrisrader V22-C-09 och TF-05).
-- Tidigare höll gridex_switch_cancellations.context_v1 återtagandet efter fristen
-- (startdagen minus 4 för Z03L, startdagen för Z03LK). Nu hålls det bara när det inte
-- längre kan verka: Z03L från startdagen, Z03LK efter startdagen. Fristen (deadline)
-- följer fortfarande med i underlaget. Bara spärrpredikatet byts; förkroppen är pinnad.
DO $z03c$
DECLARE
  function_id pg_catalog.regprocedure := pg_catalog.to_regprocedure('gridex_switch_cancellations.context_v1(uuid,uuid,uuid,boolean)');
  before_update pg_catalog.pg_proc%ROWTYPE;
  after_update pg_catalog.pg_proc%ROWTYPE;
  definition text;
  updated_body text;
  old_window CONSTANT text := 'deadline IS NULL OR today>deadline';
  new_window CONSTANT text := 'deadline IS NULL OR (today>start_day OR today=start_day AND own->>''reason'' IS NOT DISTINCT FROM ''Z22'')';
BEGIN
  IF function_id IS NULL THEN
    RAISE EXCEPTION 'ediel_z03c_window_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO STRICT before_update FROM pg_catalog.pg_proc WHERE oid = function_id;
  IF before_update.prosecdef IS DISTINCT FROM true
    OR before_update.prorettype IS DISTINCT FROM 'pg_catalog.jsonb'::pg_catalog.regtype
    OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(before_update.prosrc, 'UTF8')), 'hex') IS DISTINCT FROM '600e83702ed4695229aeaa133b258867d9736ac1939b8196e7d2e56ca145aa4e'
  THEN
    RAISE EXCEPTION 'ediel_z03c_window_prerequisite_changed' USING ERRCODE = '55000';
  END IF;
  IF length(before_update.prosrc) - length(replace(before_update.prosrc, old_window, '')) <> length(old_window) THEN
    RAISE EXCEPTION 'ediel_z03c_window_predicate_changed' USING ERRCODE = '55000';
  END IF;
  updated_body := replace(before_update.prosrc, old_window, new_window);
  definition := pg_catalog.pg_get_functiondef(function_id);
  IF length(definition) - length(replace(definition, before_update.prosrc, '')) <> length(before_update.prosrc) THEN
    RAISE EXCEPTION 'ediel_z03c_window_definition_changed' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, before_update.prosrc, updated_body);
  SELECT * INTO STRICT after_update FROM pg_catalog.pg_proc WHERE oid = function_id;
  IF after_update.prosrc IS DISTINCT FROM updated_body
    OR (to_jsonb(after_update) - 'prosrc') IS DISTINCT FROM (to_jsonb(before_update) - 'prosrc') THEN
    RAISE EXCEPTION 'ediel_z03c_window_authority_changed' USING ERRCODE = '55000';
  END IF;
END
$z03c$;
