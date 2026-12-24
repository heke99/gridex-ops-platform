-- NY.61, PB.06. A later change of agent must not change earlier delivery days.
BEGIN;
SET LOCAL check_function_bodies = on;

CREATE FUNCTION gridex_production_settings.agent_coverage_v1(c uuid,first_day date,last_day date)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 WITH days AS (
   SELECT first_day+i AS d, (first_day+i)::timestamp AT TIME ZONE 'Europe/Stockholm' AS lo,
     (first_day+i+1)::timestamp AT TIME ZONE 'Europe/Stockholm' AS hi
   FROM generate_series(0,last_day-first_day) i
 )
 SELECT coalesce(jsonb_object_agg(d,coverage.agent),'{}'::jsonb) FROM days
 CROSS JOIN LATERAL (
   SELECT CASE WHEN count(*)=1 AND bool_and(r.valid_from<=lo AND (r.valid_to IS NULL OR r.valid_to>=hi))
     THEN min(r.id::text) END AS agent
   FROM public.tenant_counterparty_relations r
   WHERE r.company_id=c AND r.environment='production' AND r.relation_type='ediel_transport_agent'
    AND r.is_enabled AND r.valid_from<hi AND (r.valid_to IS NULL OR r.valid_to>lo)
 ) coverage
$$;
REVOKE ALL ON FUNCTION gridex_production_settings.agent_coverage_v1(uuid,date,date) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE
 inputs text:=pg_get_functiondef('gridex_production_settings.compensation_inputs_v1(uuid,text,uuid)'::regprocedure);
 writer text:=pg_get_functiondef('public.ediel_save_production_compensation_v1(uuid,text,uuid,uuid,jsonb,jsonb,uuid,uuid)'::regprocedure);
 old_scope text:=$a$'mandates',CASE WHEN (
   SELECT count(*) FROM public.tenant_counterparty_relations r WHERE r.company_id=p_company_id
   AND r.environment='production' AND r.relation_type='ediel_transport_agent' AND r.is_enabled
   AND r.valid_from<=p.from_at AND (r.valid_to IS NULL OR r.valid_to>=p.until_at))=1 THEN coalesce(terms.mandates,'[]') ELSE '[]' END$a$;
 new_scope text:=$a$'mandates',coalesce(terms.mandates,'[]'),
  'agentCoverage',gridex_production_settings.agent_coverage_v1(p_company_id,p.first_day,p.last_day),
  'signedTermVersionId',NULL$a$;
 guard text:=$a$WHERE (SELECT t#>>'{mandate,calculation,included}'$a$;
BEGIN
 IF cardinality(string_to_array(inputs,old_scope))<>2 OR cardinality(string_to_array(writer,guard))<>2 THEN
  RAISE EXCEPTION 'production_mandate_source_changed';
 END IF;
 EXECUTE replace(inputs,old_scope,new_scope);
 EXECUTE replace(writer,guard,$a$WHERE actual->'agentCoverage'->>(day::date::text) IS NULL
     OR (SELECT t#>>'{mandate,calculation,included}'$a$);
END $migration$;
COMMIT;
