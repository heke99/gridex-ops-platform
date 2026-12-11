-- Steg 11, G2-Z09D-SLUT-Z03: elhandlaren anmäler avslutet av ett produktionsavtal med egen
-- Z09D även när leveransen startats via Z03L/LK (Elmarknadshandboken 26B §4.1.12). Tidigare
-- krävde gridex_received_sources.production_contract_source_before_site_v1 en egen signerad
-- starthändelse och höll avslutet (production_contract_original_start_required). Nu godtas
-- avslutet utan egen starthändelse när samma bolag, kund och anläggning har en gällande
-- leveransperiod som startats av ett eget leverantörsbyte före avslutsgränsen. Finns en egen
-- starthändelse prövas den som förut. Bara startvillkoret byts; förkroppen är pinnad.
DO $z09d$
DECLARE
  function_id pg_catalog.regprocedure := pg_catalog.to_regprocedure('gridex_received_sources.production_contract_source_before_site_v1(uuid,uuid,uuid,text)');
  before_update pg_catalog.pg_proc%ROWTYPE;
  after_update pg_catalog.pg_proc%ROWTYPE;
  definition text;
  updated_body text;
  old_head CONSTANT text := 'IF start.id IS NULL OR start.event_kind IS DISTINCT FROM ''signed'' OR ';
  new_head CONSTANT text := 'IF start.id IS NULL AND NOT EXISTS(SELECT FROM public.customer_supply_periods sp WHERE sp.company_id=e.company_id AND sp.customer_id=e.customer_id AND sp.metering_point_id=e.metering_point_id'
    || ' AND sp.source_switch_request_id IS NOT NULL AND sp.status IN (''active'',''confirmed_by_grid_owner'',''ending'') AND sp.start_date<(e.boundary_at AT TIME ZONE ''Etc/GMT-1'')::date)'
    || ' OR start.id IS NOT NULL AND (start.event_kind IS DISTINCT FROM ''signed'' OR ';
  old_tail CONSTANT text := E'\n THEN RETURN jsonb_build_object(''status'',''held'',''missing'',jsonb_build_array(''production_contract_original_start_required''));END IF;';
  new_tail CONSTANT text := E')\n THEN RETURN jsonb_build_object(''status'',''held'',''missing'',jsonb_build_array(''production_contract_original_start_required''));END IF;';
BEGIN
  IF function_id IS NULL THEN
    RAISE EXCEPTION 'ediel_z09d_end_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO STRICT before_update FROM pg_catalog.pg_proc WHERE oid = function_id;
  IF before_update.prosecdef IS DISTINCT FROM true
    OR before_update.prorettype IS DISTINCT FROM 'pg_catalog.jsonb'::pg_catalog.regtype
    OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(before_update.prosrc, 'UTF8')), 'hex') IS DISTINCT FROM 'dfc5b29f69123b672a67d6e7e85cc5dd256f345ce4081061de07e814883947f7'
  THEN
    RAISE EXCEPTION 'ediel_z09d_end_prerequisite_changed' USING ERRCODE = '55000';
  END IF;
  IF length(before_update.prosrc) - length(replace(before_update.prosrc, old_head, '')) <> length(old_head)
    OR length(before_update.prosrc) - length(replace(before_update.prosrc, old_tail, '')) <> length(old_tail) THEN
    RAISE EXCEPTION 'ediel_z09d_end_predicate_changed' USING ERRCODE = '55000';
  END IF;
  updated_body := replace(replace(before_update.prosrc, old_head, new_head), old_tail, new_tail);
  definition := pg_catalog.pg_get_functiondef(function_id);
  IF length(definition) - length(replace(definition, before_update.prosrc, '')) <> length(before_update.prosrc) THEN
    RAISE EXCEPTION 'ediel_z09d_end_definition_changed' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, before_update.prosrc, updated_body);
  SELECT * INTO STRICT after_update FROM pg_catalog.pg_proc WHERE oid = function_id;
  IF after_update.prosrc IS DISTINCT FROM updated_body
    OR (to_jsonb(after_update) - 'prosrc') IS DISTINCT FROM (to_jsonb(before_update) - 'prosrc') THEN
    RAISE EXCEPTION 'ediel_z09d_end_authority_changed' USING ERRCODE = '55000';
  END IF;
END
$z09d$;
