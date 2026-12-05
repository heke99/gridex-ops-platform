-- P4 (ägarbeslut 2026-12-05): versionsstyr kritisk-rad-audit P4 = public.gridex_audit_critical_row_change()
-- och dess 40 triggrar gridex_audit_<tabell> (AFTER INSERT OR DELETE OR UPDATE, FOR EACH ROW) som skriver
-- public.audit_logs. Funktionen och triggrarna finns i produktionen men skapades bara av migrationer i den
-- aldrig körda mängden (20260520_batch_5_*, 20260522_batch4e_*; GRIDEX-PROD-PARITY-2026-09-04).
--
-- Compare-or-create (samma mönster som P11 20261204163000):
-- * Finns funktionen krävs exakt produktionens version (eller efterträdaren från 20261207100100 vid omkörning), läst read-only ur produktionens katalog 2026-12-05:
--   sha256(prosrc) = c83228b7… (= audit19-kontraktets pin), ägare postgres, SECURITY DEFINER,
--   proconfig {search_path=public, auth, extensions}, plpgsql, VOLATILE, RETURNS trigger, inga argument,
--   EXECUTE endast för postgres och service_role. Avvikelse avbryter i stället för att skriva över.
-- * Saknas den (nyinstallation/tester) skapas den med exakt den texten och de rättigheterna.
-- * Triggrar: för var och en av de 40 tabellerna som finns: saknas triggern skapas den, finns den krävs exakt
--   produktionens definition och tgenabled='O'. Inga andra triggrar får använda funktionen.
-- Produktionen: no-op (ingen DDL körs när allt matchar).
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $p4_capture_prerequisites$
BEGIN
  IF to_regclass('public.audit_logs') IS NULL OR to_regprocedure('auth.uid()') IS NULL THEN
    RAISE EXCEPTION 'p4_capture_critical_row_audit_prerequisites_missing';
  END IF;
END
$p4_capture_prerequisites$;

DO $p4_capture_function$
BEGIN
  PERFORM set_config('search_path', 'public, pg_catalog', true);
  IF to_regprocedure('public.gridex_audit_critical_row_change()') IS NULL THEN
    IF EXISTS (SELECT FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'gridex_audit_critical_row_change') THEN
      RAISE EXCEPTION 'p4_capture_critical_row_audit_overload_present';
    END IF;
    CREATE FUNCTION public.gridex_audit_critical_row_change()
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
        v_entity_id text := null;
      begin
        if TG_TABLE_NAME = 'audit_logs' then
          return coalesce(NEW, OLD);
        end if;

        v_company_id := nullif(coalesce(v_new ->> 'company_id', v_old ->> 'company_id'), '')::uuid;
        if v_company_id is null and TG_TABLE_NAME = 'companies' then
          v_company_id := nullif(coalesce(v_new ->> 'id', v_old ->> 'id'), '')::uuid;
        end if;

        v_actor := nullif(coalesce(
          v_new ->> 'updated_by',
          v_new ->> 'created_by',
          v_new ->> 'actor_user_id',
          v_new ->> 'invited_by',
          v_new ->> 'paused_by',
          v_old ->> 'updated_by',
          v_old ->> 'created_by',
          v_old ->> 'actor_user_id',
          v_old ->> 'invited_by',
          v_old ->> 'paused_by'
        ), '')::uuid;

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
          jsonb_build_object(
            'source', 'gridex_audit_critical_row_change',
            'operation', TG_OP,
            'table', TG_TABLE_NAME
          )
        );

        return coalesce(NEW, OLD);
      end;
      $p4_body$;
    ALTER FUNCTION public.gridex_audit_critical_row_change() OWNER TO postgres;
    REVOKE ALL ON FUNCTION public.gridex_audit_critical_row_change() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.gridex_audit_critical_row_change() FROM anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.gridex_audit_critical_row_change() TO service_role;
  END IF;
END
$p4_capture_function$;

DO $p4_capture_function_verify$
DECLARE
  p pg_proc%ROWTYPE;
BEGIN
  SELECT * INTO p FROM pg_proc WHERE oid = to_regprocedure('public.gridex_audit_critical_row_change()');
  IF NOT FOUND
     OR (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'gridex_audit_critical_row_change') <> 1
     -- c83228b7… = produktionen; e774480f… = efterträdaren från 20261207100100 (endast vid omkörning efter den).
     OR encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') NOT IN ('c83228b7722adb500cb341597f174afeaf88e97cc5511acaf2e190a8c8ec812c',
                                                                   'e774480f42c5a51e20e7cfcff6c5e63f9b3471caee214a1a5b0096f52cae9bf0')
     OR p.proowner IS DISTINCT FROM 'postgres'::regrole::oid
     OR NOT p.prosecdef
     OR p.proconfig IS DISTINCT FROM ARRAY['search_path=public, auth, extensions']
     OR (SELECT lanname FROM pg_language WHERE oid = p.prolang) IS DISTINCT FROM 'plpgsql'
     OR p.prorettype IS DISTINCT FROM 'trigger'::regtype::oid OR p.pronargs <> 0
     OR p.provolatile <> 'v' OR p.prokind <> 'f' OR p.proretset OR p.proisstrict OR p.proleakproof
     OR (SELECT coalesce(jsonb_agg(jsonb_build_array(a.grantee::regrole::text, a.privilege_type, a.is_grantable)
                                   ORDER BY a.grantee::regrole::text), '[]'::jsonb)
           FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a)
        IS DISTINCT FROM '[["postgres","EXECUTE",false],["service_role","EXECUTE",false]]'::jsonb THEN
    RAISE EXCEPTION 'p4_capture_critical_row_audit_function_mismatch';
  END IF;
END
$p4_capture_function_verify$;

DO $p4_capture_triggers$
DECLARE
  v_tables constant text[] := ARRAY[
    'authorization_scopes', 'billing_export_run_items', 'billing_export_runs', 'billing_underlays',
    'companies', 'company_invitations', 'company_memberships', 'customer_addresses',
    'customer_authorization_documents', 'customer_case_events', 'customer_cases', 'customer_contacts',
    'customer_contract_events', 'customer_contracts', 'customer_duplicate_resolution_events', 'customer_import_batches',
    'customer_import_rows', 'customer_info_request_events', 'customer_info_requests', 'customer_lifecycle_decisions',
    'customer_lifecycle_events', 'customer_merge_events', 'customer_readiness_snapshots', 'customer_sites',
    'customers', 'document_ai_extractions', 'ediel_messages', 'grid_owner_data_requests',
    'metering_permissions', 'metering_points', 'metering_values', 'outbound_dispatch_events',
    'outbound_requests', 'partner_exports', 'power_of_attorney_scopes', 'powers_of_attorney',
    'supplier_switch_events', 'supplier_switch_requests', 'tenant_email_outbox', 'user_roles'];
  v_table text;
  v_expected text;
  v_trigger pg_trigger%ROWTYPE;
BEGIN
  PERFORM set_config('search_path', 'public, pg_catalog', true);
  IF EXISTS (SELECT FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
              WHERE t.tgfoid = 'public.gridex_audit_critical_row_change()'::regprocedure
                -- grid_owners/customer_internal_notes tillkommer i 20261207100200 (endast vid omkörning efter den).
                AND (c.relnamespace <> 'public'::regnamespace
                     OR NOT (c.relname::text = ANY (v_tables || ARRAY['grid_owners', 'customer_internal_notes']))
                     OR t.tgname::text IS DISTINCT FROM 'gridex_audit_' || c.relname)) THEN
    RAISE EXCEPTION 'p4_capture_critical_row_audit_unexpected_trigger';
  END IF;
  FOREACH v_table IN ARRAY v_tables LOOP
    CONTINUE WHEN to_regclass('public.' || v_table) IS NULL;
    v_expected := format('CREATE TRIGGER gridex_audit_%1$s AFTER INSERT OR DELETE OR UPDATE ON public.%1$s FOR EACH ROW EXECUTE FUNCTION gridex_audit_critical_row_change()', v_table);
    SELECT * INTO v_trigger FROM pg_trigger
     WHERE tgrelid = to_regclass('public.' || v_table) AND tgname = 'gridex_audit_' || v_table;
    IF NOT FOUND THEN
      EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR DELETE OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.gridex_audit_critical_row_change()',
                     'gridex_audit_' || v_table, v_table);
    ELSIF pg_get_triggerdef(v_trigger.oid) IS DISTINCT FROM v_expected OR v_trigger.tgenabled <> 'O' THEN
      RAISE EXCEPTION 'p4_capture_critical_row_audit_trigger_mismatch: %', v_table;
    END IF;
  END LOOP;
  -- Efterkontroll: varje befintlig tabell har exakt produktionens trigger.
  FOREACH v_table IN ARRAY v_tables LOOP
    CONTINUE WHEN to_regclass('public.' || v_table) IS NULL;
    IF NOT EXISTS (SELECT FROM pg_trigger g
                    WHERE g.tgrelid = to_regclass('public.' || v_table) AND g.tgname = 'gridex_audit_' || v_table
                      AND g.tgenabled = 'O'
                      AND pg_get_triggerdef(g.oid) = format('CREATE TRIGGER gridex_audit_%1$s AFTER INSERT OR DELETE OR UPDATE ON public.%1$s FOR EACH ROW EXECUTE FUNCTION gridex_audit_critical_row_change()', v_table)) THEN
      RAISE EXCEPTION 'p4_capture_critical_row_audit_trigger_missing: %', v_table;
    END IF;
  END LOOP;
END
$p4_capture_triggers$;
