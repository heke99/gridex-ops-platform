-- r4456: NY.53, NY.61, PB.03, PB.06
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

-- The registry's normal check uses today's network identifier and the
-- delivery day's BRP. Historical production requires both on that day.
-- Keep its locks, revocation and signed snapshot checks unchanged.
DO $registry$
DECLARE
 target regprocedure := 'gridex_brp_sources.registry_basis_v1(uuid,text,text,text,text,timestamptz,uuid)'::regprocedure;
 definition text := pg_get_functiondef(target);
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
      IS DISTINCT FROM '188b5633adb45e051772cb4f047cecbe686492d7f6d114ee9de7cbe8b9c53dbd'
    OR cardinality(string_to_array(definition,'current_date'))<>5
    OR NOT starts_with(definition,'CREATE OR REPLACE FUNCTION gridex_brp_sources.registry_basis_v1(')
 THEN RAISE EXCEPTION 'production_delivery_registry_definition_changed'; END IF;
 definition := replace(definition,'CREATE OR REPLACE FUNCTION gridex_brp_sources.registry_basis_v1(',
   'CREATE FUNCTION gridex_production_settings.delivery_registry_basis_v1(');
 EXECUTE replace(definition,'current_date',$day$(at AT TIME ZONE 'Etc/GMT-1')::date$day$);
END $registry$;
REVOKE ALL ON FUNCTION gridex_production_settings.delivery_registry_basis_v1(uuid,text,text,text,text,timestamptz,uuid)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_production_settings.own_delivery_v1(c uuid,point uuid,d date,lo timestamptz,hi timestamptz)
RETURNS boolean LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
DECLARE
 legal_actor uuid;
 network text;
 area text;
 market_start timestamptz := d::timestamp AT TIME ZONE 'Etc/GMT-1';
 ground gridex_brp_changes.registry_grounds;
BEGIN
 -- Only one legal actor and identifier may be in scope. Partial days
 -- and conflicting identities require review.
 SELECT min(i.actor_id::text)::uuid INTO legal_actor
 FROM public.tenant_actor_identifiers i
 WHERE i.company_id=c AND i.environment='production' AND i.identifier_type='EdielId'
   AND i.valid_from<hi AND (i.valid_to IS NULL OR i.valid_to>lo)
 HAVING count(DISTINCT (i.actor_id,i.identifier_value))=1
   AND bool_and(i.identifier_value ~ '^[0-9]{5}$')
   AND bool_or(i.valid_from<=lo AND (i.valid_to IS NULL OR i.valid_to>=hi));
 IF legal_actor IS NULL OR NOT EXISTS (
   SELECT FROM public.tenant_actor_roles r WHERE r.company_id=c AND r.environment='production'
    AND r.actor_id=legal_actor AND btrim(r.role_code)='electricity_supplier'
    AND r.valid_from<=lo AND (r.valid_to IS NULL OR r.valid_to>=hi)
 ) OR NOT EXISTS (
   SELECT FROM public.tenant_ediel_profiles p WHERE p.company_id=c AND p.environment='production'
    AND p.market='electricity' AND p.is_enabled AND p.valid_from<=lo AND (p.valid_to IS NULL OR p.valid_to>=hi)
 ) THEN RETURN false; END IF;
 SELECT m.grid_owner_ediel_id,upper(btrim(m.grid_area_code)) INTO network,area
 FROM public.metering_points m WHERE m.company_id=c AND m.id=point
   AND coalesce(m.product_direction,m.measurement_type)='production';
 IF network IS NULL OR area IS NULL THEN RETURN false; END IF;
 ground := gridex_brp_changes.registered_ground_v1(c,'production',area,'production',market_start);
 IF ground.id IS NULL OR ground.dso_ediel_id IS DISTINCT FROM network
   OR ground.valid_to<market_start+interval '24 hours' THEN RETURN false; END IF;
 RETURN gridex_production_settings.delivery_registry_basis_v1(
   c,'production',network,area,ground.brp_ediel_id,market_start,ground.id) IS NOT NULL;
END $$;

CREATE FUNCTION gridex_production_settings.delivery_coverage_v1(c uuid,point uuid,first_day date,last_day date)
RETURNS jsonb LANGUAGE sql SET search_path TO pg_catalog AS $$
 WITH days AS (
   SELECT first_day+i AS d,(first_day+i)::timestamp AT TIME ZONE 'Europe/Stockholm' AS lo,
     (first_day+i+1)::timestamp AT TIME ZONE 'Europe/Stockholm' AS hi
   FROM generate_series(0,last_day-first_day) i
 )
 SELECT coalesce(jsonb_object_agg(d,
   CASE WHEN agent.n>0 THEN agent.coverage
        WHEN gridex_production_settings.own_delivery_v1(c,point,d,lo,hi) THEN 'own' END),'{}'::jsonb)
 FROM days CROSS JOIN LATERAL (
   SELECT count(*) n,
    CASE WHEN count(*)=1 AND bool_and(r.valid_from<=lo AND (r.valid_to IS NULL OR r.valid_to>=hi))
      THEN min(r.id::text) END AS coverage
   FROM public.tenant_counterparty_relations r
   WHERE r.company_id=c AND r.environment='production' AND r.relation_type='ediel_transport_agent'
    AND r.is_enabled AND r.valid_from<hi AND (r.valid_to IS NULL OR r.valid_to>lo)
 ) agent
$$;
REVOKE ALL ON FUNCTION gridex_production_settings.own_delivery_v1(uuid,uuid,date,timestamptz,timestamptz),
 gridex_production_settings.delivery_coverage_v1(uuid,uuid,date,date) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE
 inputs text:=pg_get_functiondef('gridex_production_settings.compensation_inputs_v1(uuid,text,uuid)'::regprocedure);
 writer text:=pg_get_functiondef('public.ediel_save_production_compensation_v1(uuid,text,uuid,uuid,jsonb,jsonb,uuid,uuid)'::regprocedure);
 old_agent constant text:=$a$'isAgent',EXISTS (SELECT FROM public.tenant_counterparty_relations r WHERE r.company_id=p_company_id
   AND r.environment='production' AND r.relation_type='ediel_transport_agent')$a$;
 old_daily constant text:='gridex_production_settings.agent_coverage_v1(p_company_id,p.first_day,p.last_day)';
 scope constant text:='FROM gridex_production_settings.compensation_scope_v1(p_company_id,p_period_month,p_supply_period_id) p';
 guard constant text:=$a$WHERE actual->'agentCoverage'->>(day::date::text) IS NULL
     OR (SELECT t#>>'{mandate,calculation,included}'$a$;
BEGIN
 IF cardinality(string_to_array(inputs,old_agent))<>2 OR cardinality(string_to_array(inputs,old_daily))<>2
  OR cardinality(string_to_array(inputs,scope))<>2 OR cardinality(string_to_array(writer,guard))<>2 THEN
  RAISE EXCEPTION 'production_delivery_scope_changed';
 END IF;
 inputs:=replace(inputs,scope,scope||$a$
 CROSS JOIN LATERAL gridex_production_settings.delivery_coverage_v1(
   p_company_id,p.metering_point_id,p.first_day,p.last_day) coverage(days)$a$);
 inputs:=replace(inputs,old_agent,$a$'isAgent',EXISTS (
   SELECT FROM jsonb_each_text(coverage.days) d WHERE d.value IS DISTINCT FROM 'own')$a$);
 EXECUTE replace(inputs,old_daily,'coverage.days');
 EXECUTE replace(writer,guard,$a$WHERE actual->'agentCoverage'->>(day::date::text) IS NULL
     OR actual->'agentCoverage'->>(day::date::text)<>'own'
        AND (SELECT t#>>'{mandate,calculation,included}'$a$);
END $migration$;
COMMIT;
