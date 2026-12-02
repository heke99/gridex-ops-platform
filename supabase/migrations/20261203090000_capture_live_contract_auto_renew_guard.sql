-- Capture of live-only objects (production and staging) that the migration chain never
-- created: public.gridex_add_months_timestamptz(timestamptz, integer) and the row trigger
-- trg_gridex_customer_contracts_auto_renew_guard on public.customer_contracts, which
-- executes the repo-owned public.gridex_customer_contracts_auto_renew_guard()
-- (20260818170213, 20261028091248). A clean replay therefore never ran the guard and
-- differed from the live databases.
--
-- Production and staging: no-op. Each object is created only when absent; when present
-- its exact definition is required (helper: prosrc, proconfig, language, volatility,
-- signature and flags; trigger: tgfoid, tgtype and the remaining definition columns).
-- A differing live definition aborts instead of being overwritten.
-- Clean replay: installs the helper with the production definition, owner and ACL
-- ({=X/postgres, postgres=X/postgres, authenticated=X/postgres, service_role=X/postgres})
-- and the production trigger. The guard function body is not changed here.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $capture_live_contract_auto_renew_guard$
DECLARE
  v_helper_src constant text := $helper_src$
  select
    case
      when base_value is null then null
      when months_int is null then null
      when months_int <= 0 then base_value
      else (
        (
          date_trunc('month', base_value at time zone 'UTC')
          + make_interval(months => months_int)
        )
        + make_interval(
            days => least(
              extract(day from base_value at time zone 'UTC')::int,
              extract(
                day from (
                  date_trunc('month', base_value at time zone 'UTC')
                  + make_interval(months => months_int + 1)
                  - interval '1 day'
                )
              )::int
            ) - 1
          )
      ) at time zone 'UTC'
    end
$helper_src$;
  v_helper regprocedure;
  v_guard regprocedure;
  v_table regclass;
  v_trigger_oid oid;
  v_trigger_def text;
  v_ok boolean;
BEGIN
  v_table := to_regclass('public.customer_contracts');
  v_guard := to_regprocedure('public.gridex_customer_contracts_auto_renew_guard()');
  IF v_table IS NULL OR v_guard IS NULL THEN
    RAISE EXCEPTION 'capture_live_contract_auto_renew_guard_prerequisites_missing';
  END IF;
  IF NOT EXISTS (
    SELECT FROM pg_proc p
    WHERE p.oid = v_guard
      AND p.prorettype = 'trigger'::regtype
      AND p.prolang = (SELECT l.oid FROM pg_language l WHERE l.lanname = 'plpgsql')
  ) THEN
    RAISE EXCEPTION 'capture_live_contract_auto_renew_guard_guard_function_shape_mismatch';
  END IF;

  -- Helper: create only when absent.
  v_helper := to_regprocedure('public.gridex_add_months_timestamptz(timestamp with time zone,integer)');
  IF v_helper IS NULL THEN
    IF EXISTS (
      SELECT FROM pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace
        AND p.proname = 'gridex_add_months_timestamptz'
    ) THEN
      RAISE EXCEPTION 'capture_live_contract_auto_renew_guard_helper_overload_conflict';
    END IF;
    EXECUTE format(
      'CREATE FUNCTION public.gridex_add_months_timestamptz(base_value timestamp with time zone, months_int integer) '
      'RETURNS timestamp with time zone LANGUAGE sql STABLE '
      'SET search_path TO ''public'', ''auth'', ''extensions'' AS %L',
      v_helper_src
    );
    ALTER FUNCTION public.gridex_add_months_timestamptz(timestamp with time zone, integer) OWNER TO postgres;
    -- Production ACL, element order included, independent of the default privileges in
    -- force (20260802190000 revokes PUBLIC/anon/authenticated for new postgres functions):
    -- PUBLIC, owner, authenticated and service_role; anon only through PUBLIC.
    REVOKE ALL ON FUNCTION public.gridex_add_months_timestamptz(timestamp with time zone, integer)
      FROM PUBLIC, anon, authenticated, service_role, postgres;
    GRANT EXECUTE ON FUNCTION public.gridex_add_months_timestamptz(timestamp with time zone, integer) TO PUBLIC;
    GRANT EXECUTE ON FUNCTION public.gridex_add_months_timestamptz(timestamp with time zone, integer) TO postgres;
    GRANT EXECUTE ON FUNCTION public.gridex_add_months_timestamptz(timestamp with time zone, integer) TO authenticated;
    GRANT EXECUTE ON FUNCTION public.gridex_add_months_timestamptz(timestamp with time zone, integer) TO service_role;
    v_helper := to_regprocedure('public.gridex_add_months_timestamptz(timestamp with time zone,integer)');
    IF (SELECT p.proacl::text FROM pg_proc p WHERE p.oid = v_helper)
       IS DISTINCT FROM '{=X/postgres,postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'
       OR (SELECT pg_get_userbyid(p.proowner) FROM pg_proc p WHERE p.oid = v_helper) <> 'postgres' THEN
      RAISE EXCEPTION 'capture_live_contract_auto_renew_guard_helper_acl_mismatch';
    END IF;
  END IF;

  -- Helper: exact definition required (created above or already live).
  SELECT p.prosrc = v_helper_src
     AND p.proconfig IS NOT DISTINCT FROM ARRAY['search_path=public, auth, extensions']::text[]
     AND p.prolang = (SELECT l.oid FROM pg_language l WHERE l.lanname = 'sql')
     AND p.provolatile = 's'
     AND p.prokind = 'f'
     AND NOT p.prosecdef
     AND NOT p.proisstrict
     AND NOT p.proleakproof
     AND NOT p.proretset
     AND p.proparallel = 'u'
     AND p.prorettype = 'timestamp with time zone'::regtype
     AND p.proargnames IS NOT DISTINCT FROM ARRAY['base_value', 'months_int']::text[]
    INTO v_ok
    FROM pg_proc p
   WHERE p.oid = v_helper;
  IF v_ok IS NOT TRUE THEN
    RAISE EXCEPTION 'capture_live_contract_auto_renew_guard_helper_definition_mismatch';
  END IF;

  -- Trigger: the guard may only be attached once, under the production name.
  IF EXISTS (
    SELECT FROM pg_trigger t
    WHERE t.tgrelid = v_table
      AND t.tgfoid = v_guard
      AND t.tgname <> 'trg_gridex_customer_contracts_auto_renew_guard'
  ) THEN
    RAISE EXCEPTION 'capture_live_contract_auto_renew_guard_duplicate_trigger';
  END IF;

  SELECT t.oid INTO v_trigger_oid
    FROM pg_trigger t
   WHERE t.tgrelid = v_table
     AND t.tgname = 'trg_gridex_customer_contracts_auto_renew_guard';
  IF v_trigger_oid IS NULL THEN
    CREATE TRIGGER trg_gridex_customer_contracts_auto_renew_guard
      BEFORE INSERT OR UPDATE ON public.customer_contracts
      FOR EACH ROW EXECUTE FUNCTION public.gridex_customer_contracts_auto_renew_guard();
    SELECT t.oid INTO v_trigger_oid
      FROM pg_trigger t
     WHERE t.tgrelid = v_table
       AND t.tgname = 'trg_gridex_customer_contracts_auto_renew_guard';
  END IF;

  -- Trigger: exact definition required (created above or already live).
  -- tgtype 23 = ROW(1) | BEFORE(2) | INSERT(4) | UPDATE(16).
  SELECT t.tgfoid = v_guard
     AND t.tgtype = 23
     AND t.tgenabled = 'O'
     AND NOT t.tgisinternal
     AND t.tgconstraint = 0
     AND t.tgconstrrelid = 0
     AND t.tgparentid = 0
     AND NOT t.tgdeferrable
     AND NOT t.tginitdeferred
     AND t.tgnargs = 0
     AND cardinality(t.tgattr::int2[]) = 0
     AND t.tgqual IS NULL
     AND t.tgoldtable IS NULL
     AND t.tgnewtable IS NULL
    INTO v_ok
    FROM pg_trigger t
   WHERE t.oid = v_trigger_oid;
  v_trigger_def := pg_get_triggerdef(v_trigger_oid, false);
  IF v_ok IS NOT TRUE
     OR v_trigger_def NOT IN (
       'CREATE TRIGGER trg_gridex_customer_contracts_auto_renew_guard BEFORE INSERT OR UPDATE ON public.customer_contracts FOR EACH ROW EXECUTE FUNCTION gridex_customer_contracts_auto_renew_guard()',
       'CREATE TRIGGER trg_gridex_customer_contracts_auto_renew_guard BEFORE INSERT OR UPDATE ON public.customer_contracts FOR EACH ROW EXECUTE FUNCTION public.gridex_customer_contracts_auto_renew_guard()'
     ) THEN
    RAISE EXCEPTION 'capture_live_contract_auto_renew_guard_trigger_definition_mismatch';
  END IF;
END
$capture_live_contract_auto_renew_guard$;
