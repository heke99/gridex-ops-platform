-- r4456: J10, J11. PRODAT-utgåvan i mottagna original följer dagen då filen skickades (UNB/S004).
-- 26.A läses som förut till och med övergångens sista dag, 14 april 2027. 27.A läses från 1 april 2027.
-- Varje annan utgåva nekas som förut. Ett nekat original får ingen automatisk tolkning och går till handläggare.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

-- p_known är låsets tidigare meddelandetyp (26.A). Den nya koden och övergångens dagar läses ur regelutgåvan.
CREATE FUNCTION gridex_received_sources.prodat_edition_received_v1(p_message_type jsonb, p_known jsonb, p_interchange_date text)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $function$
DECLARE
 first_day CONSTANT date := DATE '2027-04-01';
 day date;
BEGIN
 IF p_interchange_date ~ '^(20)?[0-9]{6}$' THEN
  BEGIN
   day := make_date(2000 + substr(right(p_interchange_date, 6), 1, 2)::integer, substr(right(p_interchange_date, 6), 3, 2)::integer, right(p_interchange_date, 2)::integer);
  EXCEPTION WHEN datetime_field_overflow THEN day := NULL;
  END;
 END IF;
 IF p_message_type IS NOT DISTINCT FROM p_known THEN
  -- Som förut före bytet, och även utan läsbart datum.
  IF day IS NULL OR day < first_day THEN RETURN true; END IF;
 ELSE
  -- Bara den utgåva som tas i bruk den dagen, aldrig en okänd eller senare.
  IF day IS NULL OR day < first_day OR p_message_type IS DISTINCT FROM
   jsonb_set(p_known, '{4}', gridex_ediel_rules.param('PRODAT-VERSION-SAND', 'versioner', first_day::timestamp AT TIME ZONE 'Europe/Stockholm')->0) THEN RETURN false; END IF;
 END IF;
 RETURN gridex_ediel_rules.param('PRODAT-VERSION-MOTTAG', 'versioner', day::timestamp AT TIME ZONE 'Europe/Stockholm') ? (p_message_type->>4);
END $function$;
REVOKE ALL ON FUNCTION gridex_received_sources.prodat_edition_received_v1(jsonb, jsonb, text) FROM PUBLIC, anon, authenticated, service_role;

DO $editions$
DECLARE
 lock record;
 target regprocedure;
 original text;
 old_test text;
 known text;
 revised text;
 properties jsonb;
BEGIN
 FOR lock IN SELECT * FROM (VALUES
  ('gridex_received_sources.correction_wire_exact_v1(text,jsonb)',
   'ac42e74beef8db21b7d1045eb554f990cd93e257ce8df7067c12a60c028a520b',
   $old$decoded->'messageType'$old$,
   $new$(SELECT t#>>'{elements,4,0}' FROM jsonb_array_elements(gridex_received_sources.closure_wire_tokens_v1(p_raw)) t WHERE t->>'tag'='UNB' LIMIT 1)$new$),
  ('gridex_received_sources.rejected_z04h_identity_scope_v1(text,jsonb)',
   '597b4da76130070d862e95903bd41ab82cb513eac9efc8486e3c90af0ca93450',
   $old$unh#>'{elements,2}'$old$,
   $new$unb#>>'{elements,4,0}'$new$),
  ('gridex_ediel_header_negative_birth.classify_v1(text)',
   'b7a68fdba4e148c4fce4f7903e342686ce902027419d655b42f55a12b6c69085',
   $old$h#>'{elements,2}'$old$,
   $new$(SELECT x#>>'{elements,4,0}' FROM jsonb_array_elements(t)x WHERE x->>'tag'='UNB')$new$)
 ) AS v(signature, before_hash, message_type, interchange_date)
 LOOP
  target := lock.signature::regprocedure;
  SELECT p.prosrc, to_jsonb(p) - 'prosrc' INTO STRICT original, properties FROM pg_proc p WHERE p.oid = target;
  -- Låsets egen meddelandetyp följer med oförändrad in i den nya kontrollen.
  known := substring(original FROM $literal$IS DISTINCT FROM ('\["PRODAT"[^']+'::jsonb)$literal$);
  old_test := lock.message_type || ' IS DISTINCT FROM ' || known;
  IF encode(sha256(convert_to(original, 'UTF8')), 'hex') <> lock.before_hash
     OR cardinality(string_to_array(original, old_test)) IS DISTINCT FROM 2 THEN
   RAISE EXCEPTION 'prodat_edition_received_source_changed:%', lock.signature;
  END IF;
  revised := replace(original, old_test, format('gridex_received_sources.prodat_edition_received_v1(%s,%s,%s) IS NOT TRUE', lock.message_type, known, lock.interchange_date));
  EXECUTE replace(pg_get_functiondef(target), original, revised);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid = target AND p.prosrc = revised AND to_jsonb(p) - 'prosrc' = properties) THEN
   RAISE EXCEPTION 'prodat_edition_received_properties_changed:%', lock.signature;
  END IF;
 END LOOP;
END $editions$;
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
