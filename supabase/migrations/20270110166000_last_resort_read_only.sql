-- NY.49. Bevara ordinarie lås vid skrivning. I läsande API-anrop används
-- PROD-BAS läsväg så snart den finns. Ett ej styrkt godkännande hålls stängt.
DO $change$
DECLARE
  target regprocedure := 'public.gridex_last_resort_lookup_v1(uuid,text,text,date,text,text)';
  source text;
  original text := $old$active := public.gridex_last_resort_agent_v1(p_company_id,p_environment,starts) IS NOT DISTINCT FROM r.agent_id
          AND gridex_brp_changes.registered_brp_v1(p_company_id,p_environment,p_dso_ediel_id,p_grid_area,
            'consumption',starts)->>'status'='authorized';$old$;
BEGIN
  SELECT prosrc INTO STRICT source FROM pg_proc WHERE oid=target;
  IF encode(sha256(convert_to(source,'UTF8')),'hex') <> '187f107d1274e1b3a10ebe5c8df7ab07454f0395269ba873c49f4357be1300c1' OR strpos(source,original)=0 THEN
    RAISE EXCEPTION 'last_resort_lookup_predecessor_changed';
  END IF;
  EXECUTE replace(pg_get_functiondef(target),original,$new$IF current_setting('transaction_read_only') <> 'on' THEN
          active := public.gridex_last_resort_agent_v1(p_company_id,p_environment,starts) IS NOT DISTINCT FROM r.agent_id
          AND gridex_brp_changes.registered_brp_v1(p_company_id,p_environment,p_dso_ediel_id,p_grid_area,
            'consumption',starts)->>'status'='authorized';
        ELSIF to_regprocedure('gridex_production_settings.read_registered_brp_v1(uuid,text,text,text,text,timestamptz)') IS NOT NULL THEN
          active := public.gridex_last_resort_agent_v1(p_company_id,p_environment,starts) IS NOT DISTINCT FROM r.agent_id
          AND gridex_production_settings.read_registered_brp_v1(p_company_id,p_environment,p_dso_ediel_id,p_grid_area,
            'consumption',starts)->>'status'='authorized';
        END IF;$new$);
END
$change$;
