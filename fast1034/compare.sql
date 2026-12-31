BEGIN READ ONLY;
SET LOCAL statement_timeout='8000ms';
SET LOCAL search_path=pg_catalog;
DO $compare$
DECLARE
 sig text;
 f pg_proc%rowtype;
 n bigint;
 issue bigint;
BEGIN
 IF current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL OR current_setting('server_version_num')::integer/10000<>17
   OR current_database() NOT IN ('case_negative','case_positive') OR current_setting('transaction_read_only')<>'on'
 THEN RAISE EXCEPTION 'isolated_registry_only'; END IF;
 FOREACH sig IN ARRAY ARRAY[
 'batch_plan_verified_grid_owner_family_v1(public.actor_readiness_status,uuid,text)',
 'batch_plan_verified_grid_owner_group_v1(public.grid_owners)',
 'batch_plan_route_tuple_v1(public.platform_actor_routes)'] LOOP
  SELECT p.* INTO STRICT f FROM pg_proc p WHERE p.oid=('gridex_registry_import.'||sig)::regprocedure;
  IF f.prosecdef OR f.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
   OR has_function_privilege('anon',f.oid,'execute') OR has_function_privilege('authenticated',f.oid,'execute')
   OR has_function_privilege('service_role',f.oid,'execute')
   OR EXISTS(SELECT FROM aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a WHERE a.grantee<>f.proowner)
  THEN RAISE EXCEPTION 'private_plan_acl_required'; END IF;
 END LOOP;
 SELECT count(*),count(*) FILTER(WHERE gridex_registry_import.batch_plan_route_tuple_v1(t) IS DISTINCT FROM gridex_registry_import.route_tuple_v1(t))
 INTO n,issue FROM public.platform_actor_routes t;
 IF n<>339 OR issue<>0 THEN RAISE EXCEPTION 'route_count_or_difference %, %',n,issue; END IF;
 SELECT count(*),count(*) FILTER(WHERE gridex_registry_import.batch_plan_verified_grid_owner_group_v1(g) IS DISTINCT FROM gridex_registry_import.verified_grid_owner_group_v1(g))
 INTO n,issue FROM public.grid_owners g;
 IF n<>173 OR issue<>0 THEN RAISE EXCEPTION 'group_count_or_difference %, %',n,issue; END IF;
 SELECT count(*),count(*) FILTER(WHERE gridex_registry_import.batch_plan_verified_grid_owner_family_v1(v,NULL,m.code)
        IS DISTINCT FROM gridex_ediel_readiness.verified_grid_owner_family_v1(v,NULL,m.code))
 INTO n,issue FROM public.actor_readiness_status v
 CROSS JOIN (VALUES('PRODAT'),('UTILTS'),(NULL::text),('UNKNOWN')) m(code)
 WHERE EXISTS(SELECT FROM public.platform_actor_routes t WHERE t.actor_id=v.platform_market_actor_id);
 IF n<>692 OR issue<>0 THEN RAISE EXCEPTION 'family_count_or_difference %, %',n,issue; END IF;
END $compare$;
SELECT '339|173|692|3';
ROLLBACK;
