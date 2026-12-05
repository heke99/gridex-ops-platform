-- P4 steg 2 (ägarbeslut 2026-12-05): sessionsaktör, delad masterdata-scope och bokföringsfilter i
-- public.gridex_audit_critical_row_change(). Kräver exakt föregångaren (sha256(prosrc) c83228b7…, fångad i
-- 20261207100000) eller redan denna version (e774480f…, idempotent omkörning); allt annat avbryter.
--
-- Ändringar i funktionskroppen (huvud, ägare, SECURITY DEFINER, search_path och EXECUTE-rättigheter oförändrade):
-- 1. Aktör: auth.uid() (sessionens JWT-sub, request.jwt.claims) går före radens kolumner. Annars första icke-tomma av
--    NEW/OLD updated_by, created_by, actor_user_id, invited_by, paused_by (tidigare ordning). metadata.actor_source =
--    'session' | 'row_column' | 'none', metadata.actor_column = vilken kolumn ('new.updated_by' …) vid row_column.
--    Repo:t sätter ingen separat jobbidentitets-GUC; tjänsterolsjobb utan sub faller därför till radkolumnerna.
-- 2. Scope: metadata.scope = 'company' (company_id satt) | 'shared_masterdata' (grid_owners utan bolag; alla
--    218 rader i produktionen 2026-12-05) | 'company_unresolved' (övriga tabeller där raden saknar bolag).
--    company_id lagras som NULL för de två sista.
-- 3. UPDATE som bara ändrar bokföringskolumner loggas inte, endast för:
--    grid_owners: updated_at, verification_checked_at, verification_metadata.o6_4_role_aware_readiness_at
--      (produktionen 30 d: 11 131 legacy-uppdateringar, 0 med annan ändring);
--    customer_internal_notes: updated_at (body/note/visibility/metadata loggas alltid).
--    Alla andra tabeller loggar varje UPDATE som tidigare. (Ägarfråga i PR:n.)
-- RLS: ny RESTRICTIVE SELECT-policy på audit_logs: rader utan bolag syns bara för plattformsadmin (service_role
-- förbigår RLS). Produktionen har redan audit_log_technical_platform_read + tenant_lifecycle_select_guard som
-- ger samma effekt; policyn gör regeln explicit och oberoende av dem.
-- audit19-kontraktets pin för funktionen uppdateras separat i 20261207100300 (kräver DB05-ägarscope).
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $p4_actor_scope_predecessor$
DECLARE
  p pg_proc%ROWTYPE;
BEGIN
  SELECT * INTO p FROM pg_proc WHERE oid = to_regprocedure('public.gridex_audit_critical_row_change()');
  IF NOT FOUND
     OR encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') NOT IN ('c83228b7722adb500cb341597f174afeaf88e97cc5511acaf2e190a8c8ec812c', 'e774480f42c5a51e20e7cfcff6c5e63f9b3471caee214a1a5b0096f52cae9bf0')
     OR p.proowner IS DISTINCT FROM 'postgres'::regrole::oid
     OR NOT p.prosecdef
     OR p.proconfig IS DISTINCT FROM ARRAY['search_path=public, auth, extensions']
     OR (SELECT lanname FROM pg_language WHERE oid = p.prolang) IS DISTINCT FROM 'plpgsql'
     OR p.prorettype IS DISTINCT FROM 'trigger'::regtype::oid OR p.pronargs <> 0 OR p.provolatile <> 'v'
     OR (SELECT coalesce(jsonb_agg(jsonb_build_array(a.grantee::regrole::text, a.privilege_type, a.is_grantable)
                                   ORDER BY a.grantee::regrole::text), '[]'::jsonb)
           FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a)
        IS DISTINCT FROM '[["postgres","EXECUTE",false],["service_role","EXECUTE",false]]'::jsonb THEN
    RAISE EXCEPTION 'p4_actor_scope_predecessor_failed';
  END IF;
END
$p4_actor_scope_predecessor$;

DO $p4_actor_scope_replace$
BEGIN
  PERFORM set_config('search_path', 'public, pg_catalog', true);
  IF (SELECT encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') FROM pg_proc
       WHERE oid = 'public.gridex_audit_critical_row_change()'::regprocedure) = 'c83228b7722adb500cb341597f174afeaf88e97cc5511acaf2e190a8c8ec812c' THEN
    CREATE OR REPLACE FUNCTION public.gridex_audit_critical_row_change()
     RETURNS trigger
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO 'public', 'auth', 'extensions'
    AS $p4_body$
declare
  v_old jsonb := case when TG_OP in ('UPDATE','DELETE') then to_jsonb(OLD) else null end;
  v_new jsonb := case when TG_OP in ('INSERT','UPDATE') then to_jsonb(NEW) else null end;
  v_company_id uuid := null;
  v_actor uuid := null;
  v_actor_source text := 'none';
  v_actor_column text := null;
  v_entity_id text := null;
  v_scope text := null;
  v_bookkeeping text[] := null;
  v_cmp_old jsonb := null;
  v_cmp_new jsonb := null;
  v_column text;
  v_value text;
begin
  if TG_TABLE_NAME = 'audit_logs' then
    return coalesce(NEW, OLD);
  end if;

  -- Bookkeeping-only updates (timestamps written by sync/readiness jobs) are not audit events.
  -- Only the tables listed here are filtered; every other table logs every update as before.
  if TG_OP = 'UPDATE' then
    v_bookkeeping := case TG_TABLE_NAME
      when 'grid_owners' then array['updated_at', 'verification_checked_at']
      when 'customer_internal_notes' then array['updated_at']
      else null
    end;
    if v_bookkeeping is not null then
      v_cmp_old := v_old - v_bookkeeping;
      v_cmp_new := v_new - v_bookkeeping;
      if TG_TABLE_NAME = 'grid_owners' then
        if jsonb_typeof(v_cmp_old -> 'verification_metadata') = 'object' then
          v_cmp_old := jsonb_set(v_cmp_old, '{verification_metadata}', (v_cmp_old -> 'verification_metadata') - 'o6_4_role_aware_readiness_at');
        end if;
        if jsonb_typeof(v_cmp_new -> 'verification_metadata') = 'object' then
          v_cmp_new := jsonb_set(v_cmp_new, '{verification_metadata}', (v_cmp_new -> 'verification_metadata') - 'o6_4_role_aware_readiness_at');
        end if;
      end if;
      if v_cmp_old = v_cmp_new then
        return coalesce(NEW, OLD);
      end if;
    end if;
  end if;

  v_company_id := nullif(coalesce(v_new ->> 'company_id', v_old ->> 'company_id'), '')::uuid;
  if v_company_id is null and TG_TABLE_NAME = 'companies' then
    v_company_id := nullif(coalesce(v_new ->> 'id', v_old ->> 'id'), '')::uuid;
  end if;
  v_scope := case
    when v_company_id is not null then 'company'
    when TG_TABLE_NAME = 'grid_owners' then 'shared_masterdata'
    else 'company_unresolved'
  end;

  -- Actor: the session identity (auth.uid(), i.e. request.jwt.claims sub) wins; the row's
  -- bookkeeping columns are only a fallback, recorded as such.
  begin
    v_actor := auth.uid();
  exception when others then
    v_actor := null;
  end;
  if v_actor is not null then
    v_actor_source := 'session';
  else
    foreach v_column in array array[
      'new.updated_by', 'new.created_by', 'new.actor_user_id', 'new.invited_by', 'new.paused_by',
      'old.updated_by', 'old.created_by', 'old.actor_user_id', 'old.invited_by', 'old.paused_by'
    ] loop
      v_value := nullif(case when v_column like 'new.%' then v_new else v_old end ->> substr(v_column, 5), '');
      if v_value is not null then
        v_actor := v_value::uuid;
        v_actor_source := 'row_column';
        v_actor_column := v_column;
        exit;
      end if;
    end loop;
  end if;

  v_entity_id := coalesce(v_new ->> 'id', v_old ->> 'id');

  insert into public.audit_logs (
    company_id,
    actor_user_id,
    entity_type,
    entity_id,
    action,
    old_values,
    new_values,
    metadata
  ) values (
    v_company_id,
    v_actor,
    TG_TABLE_NAME,
    v_entity_id,
    lower(TG_TABLE_NAME || '_' || TG_OP),
    v_old,
    v_new,
    jsonb_strip_nulls(jsonb_build_object(
      'source', 'gridex_audit_critical_row_change',
      'operation', TG_OP,
      'table', TG_TABLE_NAME,
      'scope', v_scope,
      'actor_source', v_actor_source,
      'actor_column', v_actor_column
    ))
  );

  return coalesce(NEW, OLD);
end;
$p4_body$;
  END IF;
END
$p4_actor_scope_replace$;

DO $p4_actor_scope_verify$
DECLARE
  p pg_proc%ROWTYPE;
BEGIN
  SELECT * INTO p FROM pg_proc WHERE oid = to_regprocedure('public.gridex_audit_critical_row_change()');
  IF NOT FOUND
     OR encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') NOT IN ('e774480f42c5a51e20e7cfcff6c5e63f9b3471caee214a1a5b0096f52cae9bf0')
     OR p.proowner IS DISTINCT FROM 'postgres'::regrole::oid
     OR NOT p.prosecdef
     OR p.proconfig IS DISTINCT FROM ARRAY['search_path=public, auth, extensions']
     OR (SELECT lanname FROM pg_language WHERE oid = p.prolang) IS DISTINCT FROM 'plpgsql'
     OR p.prorettype IS DISTINCT FROM 'trigger'::regtype::oid OR p.pronargs <> 0 OR p.provolatile <> 'v'
     OR (SELECT coalesce(jsonb_agg(jsonb_build_array(a.grantee::regrole::text, a.privilege_type, a.is_grantable)
                                   ORDER BY a.grantee::regrole::text), '[]'::jsonb)
           FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a)
        IS DISTINCT FROM '[["postgres","EXECUTE",false],["service_role","EXECUTE",false]]'::jsonb THEN
    RAISE EXCEPTION 'p4_actor_scope_verify_failed';
  END IF;
END
$p4_actor_scope_verify$;

DO $p4_shared_masterdata_rls$
DECLARE
  v_qual text;
BEGIN
  PERFORM set_config('search_path', 'public, pg_catalog', true);
  IF to_regprocedure('public.gridex_user_is_platform_admin()') IS NULL THEN
    RAISE EXCEPTION 'p4_shared_masterdata_rls_prerequisites_missing';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_policy WHERE polrelid = 'public.audit_logs'::regclass
                  AND polname = 'audit_logs_company_less_platform_admin_read') THEN
    CREATE POLICY audit_logs_company_less_platform_admin_read ON public.audit_logs
      AS RESTRICTIVE FOR SELECT TO authenticated
      USING (company_id IS NOT NULL OR (SELECT public.gridex_user_is_platform_admin()));
  END IF;
  SELECT pg_get_expr(polqual, polrelid) INTO v_qual FROM pg_policy
   WHERE polrelid = 'public.audit_logs'::regclass AND polname = 'audit_logs_company_less_platform_admin_read'
     AND NOT polpermissive AND polcmd = 'r' AND polroles = ARRAY['authenticated'::regrole::oid] AND polwithcheck IS NULL;
  IF v_qual IS DISTINCT FROM '((company_id IS NOT NULL) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))' THEN
    RAISE EXCEPTION 'p4_shared_masterdata_rls_policy_mismatch: %', v_qual;
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.audit_logs'::regclass)
     OR has_table_privilege('anon', 'public.audit_logs', 'SELECT') THEN
    RAISE EXCEPTION 'p4_shared_masterdata_rls_audit_logs_exposed';
  END IF;
END
$p4_shared_masterdata_rls$;
