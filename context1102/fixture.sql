-- Standalone, only via local pg1075 query (ON_ERROR_STOP). Test rows only.
BEGIN;
SET LOCAL statement_timeout='8s';
SET LOCAL lock_timeout='800ms';
SET LOCAL search_path=pg_catalog;
DO $$BEGIN
 IF current_setting('data_directory')<>'/dev/shm/c1007-7dlhjrq4/data' OR current_database()<>'snapshot1062' OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL OR (SELECT count(*) FROM public.customers)<>1 OR NOT EXISTS(SELECT FROM public.customers WHERE source='seed1061') OR EXISTS(SELECT FROM public.companies WHERE operating_environment='production' OR live_ediel_enabled OR NOT outbound_frozen)
 OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM gridex_first_mail.decisions)
 THEN RAISE EXCEPTION 'wrong local cluster'; END IF;
END$$;
DO $guard$
BEGIN
 IF current_setting('server_version_num')::integer/10000<>17
  OR inet_client_addr() IS NOT NULL OR current_setting('session_replication_role')<>'origin'
  OR (SELECT count(*) FROM public.companies)<>1 OR NOT EXISTS(
   SELECT FROM public.companies WHERE id='10610000-0000-4000-8000-000000000001'
    AND operating_environment='test' AND outbound_frozen AND NOT live_ediel_enabled AND NOT ediel_production_enabled)
  OR EXISTS(SELECT FROM auth.users) OR EXISTS(SELECT FROM auth.sessions)
  OR EXISTS(SELECT FROM public.user_profiles) OR EXISTS(SELECT FROM public.admin_users)
  OR EXISTS(SELECT FROM gridex_first_z03.owner_bindings)
  OR coalesce(current_setting('request.jwt.claims',true),'') NOT IN ('','{}')
 THEN RAISE EXCEPTION 'synthetic-only context required'; END IF;
END$guard$;
 INSERT INTO public.permissions(key,name,description,category,is_active)
 VALUES ('switching.read','Läsa switchärenden','Kan se leverantörsbyten.',NULL,true)
 ON CONFLICT(key) DO NOTHING;
 INSERT INTO public.permissions(key,name,description,category,is_active)
 VALUES ('switching.write','Ändra switchärenden','Kan skapa och ändra leverantörsbyten.',NULL,true)
 ON CONFLICT(key) DO NOTHING;
DO $mock$
DECLARE
 actor uuid := gen_random_uuid();
 sid uuid := gen_random_uuid();
 expired uuid := gen_random_uuid();
 addr text := actor::text||'@example.invalid';
BEGIN
 INSERT INTO auth.users(id,email,email_confirmed_at) VALUES(actor,addr,now());
 INSERT INTO public.user_profiles(id,email,full_name,user_status) VALUES(actor,addr,'Synthetic 1102','active');
 INSERT INTO public.admin_users(user_id,role,is_active) VALUES(actor,'super_admin',true);
 INSERT INTO auth.sessions(id,user_id,not_after) VALUES(sid,actor,now()+interval '1 hour'),(expired,actor,now()-interval '1 minute');
 PERFORM set_config('context1102.subject', actor::text,true);
 PERFORM set_config('context1102.expired', expired::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','session_id',sid)::text,true);
END$mock$;
SET LOCAL ROLE authenticated;
DO $positive$
DECLARE
 actor uuid := current_setting('context1102.subject')::uuid;
 co constant uuid := '10610000-0000-4000-8000-000000000001';
 ctx jsonb;
BEGIN
 IF current_user<>'authenticated' OR auth.role() IS DISTINCT FROM 'authenticated'
    OR auth.uid() IS DISTINCT FROM actor OR auth.jwt()->>'session_id' IS NULL
    OR public.gridex_is_current_session_allowed() IS NOT TRUE THEN RAISE EXCEPTION 'live synthetic session failed'; END IF;
 ctx := public.canonical_authenticated_tenant_context(co);
 IF (ctx @> jsonb_build_object('authorized',true,'is_platform_admin',true,
        'user_id',actor,'selected_company_id',co,'access_invariant_ok',true)) IS NOT TRUE
 THEN RAISE EXCEPTION 'context mismatch'; END IF;
 IF public.gridex_actor_has_company_permission(actor,co,'switching.read') IS NOT TRUE
 OR public.gridex_actor_has_company_permission(actor,co,'switching.write') IS NOT TRUE
 THEN RAISE EXCEPTION 'missing switching permission'; END IF;
 IF (ctx->'active_permission_keys' @> '["switching.read","switching.write"]'::jsonb) IS NOT TRUE
 OR public.canonical_authenticated_tenant_context(gen_random_uuid())->>'selected_company_id' IS NOT NULL
 THEN RAISE EXCEPTION 'catalogue or unknown company mismatch'; END IF;
END$positive$;
DO $negative$
DECLARE actor uuid := current_setting('context1102.subject')::uuid;
BEGIN
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','session_id',current_setting('context1102.expired'))::text,true);
END$negative$;
DO $expired$
BEGIN
 IF auth.uid() IS DISTINCT FROM current_setting('context1102.subject')::uuid
 OR public.gridex_is_current_session_allowed() IS NOT FALSE THEN RAISE EXCEPTION 'expired session mismatch'; END IF;
END$expired$;
RESET ROLE;
DO $post$
BEGIN
 IF EXISTS(SELECT FROM gridex_first_z03.owner_bindings) OR EXISTS(SELECT FROM gridex_first_mail.decisions)
 OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.tenant_email_outbox)
 THEN RAISE EXCEPTION 'unexpected side effect'; END IF;
END$post$;
SELECT '1102 synthetic session, context, switching.read/write, unknown company, expired session checked';
ROLLBACK;
