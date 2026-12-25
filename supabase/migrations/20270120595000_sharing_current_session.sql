-- r4456: 18.4
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

-- Samma sessionsregel som i bolagets övriga läs- och skrivvägar. Ägare,
-- behörigheter och resten av funktionerna är oförändrade.
DO $apply$
DECLARE
  target regprocedure;
  anchor constant text := ' IF actor IS NULL OR public.gridex_actor_has_company_permission(';
  replacement constant text := ' IF actor IS NULL OR public.gridex_is_current_session_allowed() IS NOT TRUE OR public.gridex_actor_has_company_permission(';
  body text;
  previous_acl aclitem[];
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'public.gridex_energy_sharing_add_external_v1(uuid,uuid,text,numeric,date,date,text)',
    'public.gridex_energy_sharing_end_v1(uuid,uuid,date,text)',
    'public.gridex_energy_sharing_pair_overview_v1(uuid,uuid[])',
    'public.gridex_record_energy_sharing_pair_v1(uuid,uuid,uuid,uuid,jsonb)']::regprocedure[]
  LOOP
    SELECT prosrc, proacl INTO STRICT body, previous_acl FROM pg_catalog.pg_proc WHERE oid = target;
    IF length(body) - length(replace(body, anchor, '')) <> length(anchor) THEN
      RAISE EXCEPTION 'sharing_session_predecessor_changed %', target;
    END IF;
    EXECUTE replace(pg_get_functiondef(target), anchor, replacement);
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc p WHERE p.oid = target AND p.prosecdef
        AND p.prosrc = replace(body, anchor, replacement) AND p.proacl IS NOT DISTINCT FROM previous_acl) THEN
      RAISE EXCEPTION 'sharing_session_install_failed %', target;
    END IF;
  END LOOP;
END $apply$;

-- Punktbytet utförs bara av serverns egna flöden.
REVOKE EXECUTE ON FUNCTION public.gridex_transfer_metering_point_customer_v1(uuid,uuid,uuid,uuid,date) FROM authenticated;
COMMIT;
