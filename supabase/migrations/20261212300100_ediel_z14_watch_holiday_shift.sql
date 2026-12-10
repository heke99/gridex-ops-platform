-- Steg 11, R-Z13V-X-001: Z14-fristen (tre veckor efter Z13) har helgflytt enligt
-- lag (1930:173) 2 §. Databasens bevakning räknade 21 kalenderdagar utan flytt.
-- Planen (lib/ediel/businessExpectations.ts) bär nu holidayShift='sfs1930_173' och
-- nonWorkingDates ur registrets kalender; lördag och söndag avgörs här.
-- Bara raden som räknar calendar_days ändras; förkroppen är pinnad.

-- helper:start
CREATE OR REPLACE FUNCTION gridex_business_expectations.shift_due_to_business_day_v1(p_due timestamptz, p_non_working jsonb)
RETURNS timestamptz LANGUAGE plpgsql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
DECLARE due timestamptz := p_due; steps integer := 0;
BEGIN
  IF due IS NULL THEN RETURN NULL; END IF;
  IF p_non_working IS NULL OR pg_catalog.jsonb_typeof(p_non_working) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'ediel_expectation_holiday_calendar_required' USING ERRCODE = '22023';
  END IF;
  WHILE pg_catalog.date_part('isodow', due AT TIME ZONE 'Europe/Stockholm') >= 6
    OR p_non_working ? pg_catalog.to_char(due AT TIME ZONE 'Europe/Stockholm', 'YYYY-MM-DD') LOOP
    steps := steps + 1;
    IF steps > 14 THEN RAISE EXCEPTION 'ediel_expectation_holiday_shift_unbounded' USING ERRCODE = '22023'; END IF;
    -- Nästa kalenderdag, samma lokala klockslag (date + heltal).
    due := (((due AT TIME ZONE 'Europe/Stockholm')::date + 1) + (due AT TIME ZONE 'Europe/Stockholm')::time) AT TIME ZONE 'Europe/Stockholm';
  END LOOP;
  RETURN due;
END
$$;
-- helper:end
REVOKE ALL ON FUNCTION gridex_business_expectations.shift_due_to_business_day_v1(timestamptz, jsonb) FROM PUBLIC;

DO $holiday_shift$
DECLARE
  function_id pg_catalog.regprocedure := pg_catalog.to_regprocedure('gridex_business_expectations.mutate_v1(jsonb)');
  before_update pg_catalog.pg_proc%ROWTYPE;
  after_update pg_catalog.pg_proc%ROWTYPE;
  definition text;
  updated_body text;
  old_line CONSTANT text := 'ELSIF plan->>''unit''=''calendar_days'' THEN due:=((a.observed_at AT TIME ZONE ''Europe/Stockholm'')+make_interval(days=>offset_value)) AT TIME ZONE ''Europe/Stockholm'';';
  new_line CONSTANT text := 'ELSIF plan->>''unit''=''calendar_days'' THEN due:=((a.observed_at AT TIME ZONE ''Europe/Stockholm'')+make_interval(days=>offset_value)) AT TIME ZONE ''Europe/Stockholm'';'
    || ' IF plan->>''holidayShift''=''sfs1930_173'' THEN due:=gridex_business_expectations.shift_due_to_business_day_v1(due,plan->''nonWorkingDates''); ELSIF plan ? ''holidayShift'' AND plan->''holidayShift''<>''null''::jsonb THEN RAISE EXCEPTION ''ediel_expectation_holiday_shift_invalid''; END IF;';
BEGIN
  IF function_id IS NULL THEN
    RAISE EXCEPTION 'ediel_expectation_holiday_shift_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO STRICT before_update FROM pg_catalog.pg_proc WHERE oid = function_id;
  -- Pinnad förkropp: 20261123212600 (byte-identisk med schema.sql).
  IF before_update.prosecdef IS DISTINCT FROM true
    OR before_update.prorettype IS DISTINCT FROM 'pg_catalog.jsonb'::pg_catalog.regtype
    OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(before_update.prosrc, 'UTF8')), 'hex')
      IS DISTINCT FROM '6b03842ef22c4e93eed3cc582173f58fb582bdaac1e4ed1ff0a364993abffd17'
  THEN
    RAISE EXCEPTION 'ediel_expectation_holiday_shift_prerequisite_changed' USING ERRCODE = '55000';
  END IF;
  IF length(before_update.prosrc) - length(replace(before_update.prosrc, old_line, '')) <> length(old_line) THEN
    RAISE EXCEPTION 'ediel_expectation_holiday_shift_line_changed' USING ERRCODE = '55000';
  END IF;
  updated_body := replace(before_update.prosrc, old_line, new_line);
  definition := pg_catalog.pg_get_functiondef(function_id);
  IF length(definition) - length(replace(definition, before_update.prosrc, '')) <> length(before_update.prosrc) THEN
    RAISE EXCEPTION 'ediel_expectation_holiday_shift_definition_changed' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, before_update.prosrc, updated_body);
  SELECT * INTO STRICT after_update FROM pg_catalog.pg_proc WHERE oid = function_id;
  IF after_update.prosrc IS DISTINCT FROM updated_body
    OR (to_jsonb(after_update) - 'prosrc') IS DISTINCT FROM (to_jsonb(before_update) - 'prosrc') THEN
    RAISE EXCEPTION 'ediel_expectation_holiday_shift_authority_changed' USING ERRCODE = '55000';
  END IF;
END
$holiday_shift$;
