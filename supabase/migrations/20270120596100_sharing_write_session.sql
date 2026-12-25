-- r4456: 19.10
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

-- Behåll varje kommandos inmatningskontroll och hela dess behörighetsvillkor.
-- Samma sessionsprövning som för övriga delningsärenden görs i samma anrop.
DO $apply$
DECLARE
  target regprocedure;
  previous pg_catalog.pg_proc%rowtype;
  anchor text;
  replacement text;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'public.gridex_energy_sharing_add_point_v1(uuid,uuid,text,text,numeric,date,date,text)',
    'public.gridex_energy_sharing_link_service_v1(uuid,uuid,uuid)',
    'public.gridex_energy_sharing_register_v1(uuid,uuid,text,timestamptz,date,text)',
    'public.gridex_energy_sharing_set_start_v1(uuid,uuid,date)',
    'public.gridex_energy_sharing_transition_v1(uuid,uuid,text,text)'
  ]::regprocedure[] LOOP
    SELECT * INTO STRICT previous FROM pg_catalog.pg_proc WHERE oid = target;
    anchor := '  IF ' || CASE previous.proname
      WHEN 'gridex_energy_sharing_link_service_v1' THEN '('
      WHEN 'gridex_energy_sharing_set_start_v1' THEN ''
      ELSE 'NOT ' END ||
      'public.gridex_actor_has_company_permission(v_actor, p_company_id, ''ediel.energy_sharing.manage'')';
    IF length(previous.prosrc) - length(replace(previous.prosrc, anchor, '')) <> length(anchor) THEN
      RAISE EXCEPTION 'sharing_session_predecessor_changed %', target;
    END IF;
    replacement := '  IF v_actor IS NULL OR public.gridex_is_current_session_allowed() IS NOT TRUE OR ' || substr(anchor, 6);
    EXECUTE replace(pg_catalog.pg_get_functiondef(target), anchor, replacement);
    IF NOT EXISTS (
      SELECT FROM pg_catalog.pg_proc p WHERE p.oid = target AND p.prosecdef
        AND p.prosrc = replace(previous.prosrc, anchor, replacement)
        AND p.proowner = previous.proowner AND p.proacl IS NOT DISTINCT FROM previous.proacl
        AND p.proconfig IS NOT DISTINCT FROM previous.proconfig
    ) THEN
      RAISE EXCEPTION 'sharing_session_install_failed %', target;
    END IF;
  END LOOP;
END $apply$;
COMMIT;
