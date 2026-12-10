-- Steg 11, G2-Z04LK-DATUM: nätet kan bekräfta Z03LK (orsak Z23) med ett styrkt
-- inflyttningsdatum som avviker högst 15 dagar från det begärda, och leveransen
-- startar från Z04LK:s datum (Elmarknadshandboken 26B §4.1.5 s. 78-80; matrisrader
-- Z04LK-MONITOR-MOVE-IN-15, Z03-LK-RELATIVE-INFLOW, RS-01). Tidigare krävdes samma
-- startdatum som i eget Z03LK, och Z04LK hölls (normal_z04_exact_sent_original_required).
-- Bara startjämförelsen byts, i de tre funktionerna som tar emot Z04; för andra orsaker
-- än Z23 gäller fortfarande exakt samma start. Förkropparna är pinnade.
DO $z04lk$
DECLARE
  target record;
  function_id pg_catalog.regprocedure;
  before_update pg_catalog.pg_proc%ROWTYPE;
  after_update pg_catalog.pg_proc%ROWTYPE;
  definition text;
  updated_body text;
  old_start CONSTANT text := 'o->>''start''=own->>''start''';
  new_start CONSTANT text := '(o->>''start''=own->>''start'' OR (o->>''reason''=''Z23'' AND own->>''reason''=''Z23'''
    || ' AND abs(pg_catalog.to_date(left(o->>''start'',8),''YYYYMMDD'')-pg_catalog.to_date(left(own->>''start'',8),''YYYYMMDD''))<=15))';
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('gridex_received_sources.normal_switch_confirm_v1(uuid,uuid,uuid)', '3dc4bced310176d3bc8c1ecdce860b1cc9e6624347c4c9c2aa7c1b09415ae18e'),
    ('gridex_received_sources.normal_switch_confirm_mixed_v1(uuid,uuid,uuid)', '32b84348bbb5253f8a6c165bceb4b8593ac9e1602ce13b838a148ed91d8cba75'),
    ('gridex_received_sources.normal_switch_scope_effect_v1(uuid,uuid,uuid,jsonb,uuid[],uuid)', '1695fd0c561d53b077bb369e2fb96095c5c52c5d81ccfdeb669c8fc50853c451')
  ) AS targets(signature, body_sha256)
  LOOP
    function_id := pg_catalog.to_regprocedure(target.signature);
    IF function_id IS NULL THEN
      RAISE EXCEPTION 'ediel_z04lk_date_prerequisite_missing: %', target.signature USING ERRCODE = '55000';
    END IF;
    SELECT * INTO STRICT before_update FROM pg_catalog.pg_proc WHERE oid = function_id;
    IF before_update.prosecdef IS DISTINCT FROM true
      OR before_update.prorettype IS DISTINCT FROM 'pg_catalog.jsonb'::pg_catalog.regtype
      OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(before_update.prosrc, 'UTF8')), 'hex') IS DISTINCT FROM target.body_sha256
    THEN
      RAISE EXCEPTION 'ediel_z04lk_date_prerequisite_changed: %', target.signature USING ERRCODE = '55000';
    END IF;
    IF length(before_update.prosrc) - length(replace(before_update.prosrc, old_start, '')) <> 2 * length(old_start) THEN
      RAISE EXCEPTION 'ediel_z04lk_date_predicate_changed: %', target.signature USING ERRCODE = '55000';
    END IF;
    updated_body := replace(before_update.prosrc, old_start, new_start);
    definition := pg_catalog.pg_get_functiondef(function_id);
    IF length(definition) - length(replace(definition, before_update.prosrc, '')) <> length(before_update.prosrc) THEN
      RAISE EXCEPTION 'ediel_z04lk_date_definition_changed: %', target.signature USING ERRCODE = '55000';
    END IF;
    EXECUTE replace(definition, before_update.prosrc, updated_body);
    SELECT * INTO STRICT after_update FROM pg_catalog.pg_proc WHERE oid = function_id;
    IF after_update.prosrc IS DISTINCT FROM updated_body
      OR (to_jsonb(after_update) - 'prosrc') IS DISTINCT FROM (to_jsonb(before_update) - 'prosrc') THEN
      RAISE EXCEPTION 'ediel_z04lk_date_authority_changed: %', target.signature USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$z04lk$;
