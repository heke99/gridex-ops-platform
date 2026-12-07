-- API-137: rate-limit buckets were keyed on the concrete request path. Every
-- resource reference created its own counter (unbounded bucket growth and a
-- per-resource quota), while list and create on the same path shared one
-- counter despite different operation costs.
--
-- Quota unit (documented in API release 2026-12-01.2): per API client and
-- operation. The operation key is the operation class (rate-limit cost, which
-- the route registry derives from method + route template) plus the route
-- template, where opaque public references and UUID path segments are replaced
-- by {ref}. Authentication, scope checks and the provisioning-smoke gate keep
-- using the exact path; only the counter key changes. The legacy '*legacy*'
-- bucket is unaffected.
CREATE OR REPLACE FUNCTION private.gridex_api_rate_limit_operation_key_v1(p_route text, p_rate_limit_cost integer)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path TO pg_catalog
AS $function$
  select 'op:c' || greatest(1, least(coalesce(p_rate_limit_cost, 1), 100))::text || ':' ||
    regexp_replace(
      regexp_replace(
        btrim(coalesce(p_route, '')),
        '/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(?=/|$)', '/{ref}', 'g'),
      '/[a-z][a-z0-9_]*_[A-Za-z0-9_-]{20,64}(?=/|$)', '/{ref}', 'g')
$function$;

REVOKE ALL ON FUNCTION private.gridex_api_rate_limit_operation_key_v1(text, integer) FROM PUBLIC;

DO $migration$
DECLARE
  target constant regprocedure := 'private.authenticate_integration_request_v1_secret_internal(text,text,text,text[],text[],text,text,integer,integer)'::regprocedure;
  predecessor_md5 constant text := '67d81f7ae7ccd87a030dc3c25a311b69';
  old_call constant text := E'from public.integration_api_rate_limit_check(\n    v_client.id,\n    p_route,';
  new_call constant text := E'from public.integration_api_rate_limit_check(\n    v_client.id,\n    private.gridex_api_rate_limit_operation_key_v1(p_route, p_rate_limit_cost),';
  installed record;
  successor text;
BEGIN
  SELECT p.oid, p.prosrc, pg_get_functiondef(p.oid) AS definition, to_jsonb(p)-'prosrc' AS metadata
  INTO STRICT installed FROM pg_catalog.pg_proc p WHERE p.oid=target;
  IF strpos(installed.prosrc, new_call) > 0 AND strpos(installed.prosrc, old_call) = 0 THEN
    RETURN;
  END IF;
  IF md5(installed.prosrc) IS DISTINCT FROM predecessor_md5
    OR (length(installed.prosrc)-length(replace(installed.prosrc,old_call,'')))/length(old_call) <> 1
    OR (length(installed.definition)-length(replace(installed.definition,installed.prosrc,'')))/length(installed.prosrc) <> 1 THEN
    RAISE EXCEPTION 'api_rate_limit_operation_key_predecessor_changed';
  END IF;
  successor := replace(installed.prosrc, old_call, new_call);
  EXECUTE replace(installed.definition, installed.prosrc, successor);
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_catalog.pg_proc p WHERE p.oid=installed.oid) IS DISTINCT FROM installed.metadata
    OR (SELECT p.prosrc FROM pg_catalog.pg_proc p WHERE p.oid=installed.oid) IS DISTINCT FROM successor THEN
    RAISE EXCEPTION 'api_rate_limit_operation_key_postimage_changed';
  END IF;
END
$migration$;

COMMENT ON TABLE public.integration_api_rate_limit_buckets IS 'Ephemeral per-client, per-operation fixed-window counters (route = operation key op:c<cost>:<route template>, or *legacy*). Canonical shape repaired by 20260717235500; operation key since 20261201190300.';
