-- Rättningsplan steg 1, "Klart när: noll USING (true) på bolagstabeller med
-- Ediel-data": company-scoped read policies on the tables that hold Ediel
-- data, metering values, supplier switches and powers of attorney.
--
-- 20260826093000 replaced the authenticated SELECT policies on these tables
-- with one permissive policy USING (true) (ediel_error_rules carries the same
-- shape as ediel_error_rules_authenticated_read). Reads are then bounded only
-- by the restrictive tenant_lifecycle_select_guard. If that guard is missing on
-- a database (as production drift showed for user_permission_overrides,
-- 20261207960000), every authenticated session reads the rows of every company.
--
-- For each of the 21 tables the TRUE policy is replaced by a permissive SELECT
-- policy with exactly the predicate of the restrictive guard on that table:
-- session allowed AND (platform admin OR company member), written with
-- statement-level initplans as in 20260826093000. Same pattern as
-- 20261208510000 (ediel_brp_settings). While the guard exists the effective
-- access is unchanged: TRUE AND guard equals guard AND guard. Rows with
-- company_id NULL stay readable by platform admins only, as the guard already
-- decides. The restrictive guards, the write policies, the service_role
-- policies and the grants are not changed.
--
-- One DO statement, so DROP POLICY and CREATE POLICY commit together or not at
-- all, whether or not the runner wraps the file in a transaction. Tables are
-- taken in name order. DROP/CREATE POLICY needs ACCESS EXCLUSIVE on each
-- table; lock_timeout makes a busy table abort the whole file for a retry
-- instead of queueing readers behind it.
--
-- Idempotent. The file aborts and changes nothing when:
--   * a table, its company_id column or a guard helper function is missing;
--   * an existing tenant_lifecycle_select_guard has another definition than the
--     predicate used here (the access model would then not be the one this
--     file assumes);
--   * a same-named new policy exists with another definition;
--   * any permissive SELECT/ALL policy USING (true) for authenticated, anon or
--     PUBLIC would remain on one of the tables.
-- A table without the restrictive guard is still narrowed (that is the drift
-- this file protects against) and reported with a WARNING; the guard itself is
-- owned by the tenant lifecycle migrations and checked by
-- scripts/sql/tenant-isolation-invariants.sql (F-6).
--
-- Not covered here: the other company tables still listed in
-- scripts/company-rls-using-true-ratchet.json (billing, pricing, customers,
-- integrations and so on), which keep their guarded TRUE branch for a later step.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $company_select$
DECLARE
  v_search_path text := current_setting('search_path');
  v_company_predicate constant text := '(( SELECT public.gridex_is_current_session_allowed() AS gridex_is_current_session_allowed) AND (( SELECT public.gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN ( SELECT public.gridex_user_company_ids() AS gridex_user_company_ids))))';
  v_tables constant text[] := ARRAY[
    'ediel_ai_list_imports',
    'ediel_ai_list_runs',
    'ediel_business_errors',
    'ediel_counterparties',
    'ediel_error_rules',
    'ediel_masterdata_reconciliation_items',
    'ediel_message_events',
    'ediel_message_splits',
    'ediel_messages',
    'ediel_permission_cases',
    'ediel_route_history',
    'ediel_routing_decisions',
    'ediel_system_test_settings',
    'ediel_transport_profiles',
    'metering_period_gaps',
    'metering_points',
    'metering_values',
    'normalized_metering_values',
    'powers_of_attorney',
    'supplier_switch_events',
    'supplier_switch_requests'
  ];
  v_table text;
  v_rel oid;
BEGIN
  -- Also effective when the runner does not open a transaction around the file.
  PERFORM set_config('lock_timeout', '5s', true);
  PERFORM set_config('statement_timeout', '120s', true);

  IF to_regprocedure('public.gridex_is_current_session_allowed()') IS NULL
     OR to_regprocedure('public.gridex_user_is_platform_admin()') IS NULL
     OR to_regprocedure('public.gridex_user_company_ids()') IS NULL THEN
    RAISE EXCEPTION 'ediel_company_select_prerequisites_missing: guard helper function';
  END IF;
  FOREACH v_table IN ARRAY v_tables LOOP
    v_rel := to_regclass(format('public.%I', v_table));
    IF v_rel IS NULL THEN
      RAISE EXCEPTION 'ediel_company_select_prerequisites_missing: public.%', v_table;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute a
      WHERE a.attrelid = v_rel AND a.attname = 'company_id' AND a.attnum > 0 AND NOT a.attisdropped
    ) THEN
      RAISE EXCEPTION 'ediel_company_select_prerequisites_missing: public.%.company_id', v_table;
    END IF;
  END LOOP;

  -- Deparse fully qualified, as pg_dump does for supabase/schema.sql.
  PERFORM set_config('search_path', 'pg_catalog', true);

  -- The predicate is only "the same as the guard" when the guard has it.
  FOREACH v_table IN ARRAY v_tables LOOP
    v_rel := to_regclass(format('public.%I', v_table));
    IF EXISTS (
      SELECT 1 FROM pg_catalog.pg_policy p
      WHERE p.polrelid = v_rel AND p.polname = 'tenant_lifecycle_select_guard'
        AND NOT (
          NOT p.polpermissive
          AND p.polcmd = 'r'
          AND pg_catalog.pg_get_expr(p.polqual, p.polrelid) = v_company_predicate
        )
    ) THEN
      RAISE EXCEPTION 'ediel_company_select_guard_mismatch: public.%', v_table;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_policy p
      WHERE p.polrelid = v_rel AND p.polname = 'tenant_lifecycle_select_guard'
    ) THEN
      RAISE WARNING 'ediel_company_select_guard_missing: public.% has no tenant_lifecycle_select_guard, the company-scoped read is set anyway', v_table;
    END IF;
  END LOOP;

  -- public.ediel_ai_list_imports
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.ediel_ai_list_imports'::regclass AND p.polname = 'ediel_ai_list_imports_company_select_v1'
  ) THEN
    CREATE POLICY ediel_ai_list_imports_company_select_v1 ON public.ediel_ai_list_imports
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;
  DROP POLICY IF EXISTS gridex_perf_authenticated_select_v1 ON public.ediel_ai_list_imports;

  -- public.ediel_ai_list_runs
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.ediel_ai_list_runs'::regclass AND p.polname = 'ediel_ai_list_runs_company_select_v1'
  ) THEN
    CREATE POLICY ediel_ai_list_runs_company_select_v1 ON public.ediel_ai_list_runs
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;
  DROP POLICY IF EXISTS gridex_perf_authenticated_select_v1 ON public.ediel_ai_list_runs;

  -- public.ediel_business_errors
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.ediel_business_errors'::regclass AND p.polname = 'ediel_business_errors_company_select_v1'
  ) THEN
    CREATE POLICY ediel_business_errors_company_select_v1 ON public.ediel_business_errors
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;
  DROP POLICY IF EXISTS gridex_perf_authenticated_select_v1 ON public.ediel_business_errors;

  -- public.ediel_counterparties
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.ediel_counterparties'::regclass AND p.polname = 'ediel_counterparties_company_select_v1'
  ) THEN
    CREATE POLICY ediel_counterparties_company_select_v1 ON public.ediel_counterparties
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;
  DROP POLICY IF EXISTS gridex_perf_authenticated_select_v1 ON public.ediel_counterparties;

  -- public.ediel_error_rules
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.ediel_error_rules'::regclass AND p.polname = 'ediel_error_rules_company_select_v1'
  ) THEN
    CREATE POLICY ediel_error_rules_company_select_v1 ON public.ediel_error_rules
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;
  DROP POLICY IF EXISTS ediel_error_rules_authenticated_read ON public.ediel_error_rules;

  -- public.ediel_masterdata_reconciliation_items
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.ediel_masterdata_reconciliation_items'::regclass AND p.polname = 'ediel_masterdata_reconciliation_items_company_select_v1'
  ) THEN
    CREATE POLICY ediel_masterdata_reconciliation_items_company_select_v1 ON public.ediel_masterdata_reconciliation_items
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;
  DROP POLICY IF EXISTS gridex_perf_authenticated_select_v1 ON public.ediel_masterdata_reconciliation_items;

  -- public.ediel_message_events
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.ediel_message_events'::regclass AND p.polname = 'ediel_message_events_company_select_v1'
  ) THEN
    CREATE POLICY ediel_message_events_company_select_v1 ON public.ediel_message_events
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;
  DROP POLICY IF EXISTS gridex_perf_authenticated_select_v1 ON public.ediel_message_events;

  -- public.ediel_message_splits
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.ediel_message_splits'::regclass AND p.polname = 'ediel_message_splits_company_select_v1'
  ) THEN
    CREATE POLICY ediel_message_splits_company_select_v1 ON public.ediel_message_splits
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;
  DROP POLICY IF EXISTS gridex_perf_authenticated_select_v1 ON public.ediel_message_splits;

  -- public.ediel_messages
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.ediel_messages'::regclass AND p.polname = 'ediel_messages_company_select_v1'
  ) THEN
    CREATE POLICY ediel_messages_company_select_v1 ON public.ediel_messages
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;
  DROP POLICY IF EXISTS gridex_perf_authenticated_select_v1 ON public.ediel_messages;

  -- public.ediel_permission_cases
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.ediel_permission_cases'::regclass AND p.polname = 'ediel_permission_cases_company_select_v1'
  ) THEN
    CREATE POLICY ediel_permission_cases_company_select_v1 ON public.ediel_permission_cases
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;
  DROP POLICY IF EXISTS gridex_perf_authenticated_select_v1 ON public.ediel_permission_cases;

  -- public.ediel_route_history
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.ediel_route_history'::regclass AND p.polname = 'ediel_route_history_company_select_v1'
  ) THEN
    CREATE POLICY ediel_route_history_company_select_v1 ON public.ediel_route_history
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;
  DROP POLICY IF EXISTS gridex_perf_authenticated_select_v1 ON public.ediel_route_history;

  -- public.ediel_routing_decisions
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.ediel_routing_decisions'::regclass AND p.polname = 'ediel_routing_decisions_company_select_v1'
  ) THEN
    CREATE POLICY ediel_routing_decisions_company_select_v1 ON public.ediel_routing_decisions
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;
  DROP POLICY IF EXISTS gridex_perf_authenticated_select_v1 ON public.ediel_routing_decisions;

  -- public.ediel_system_test_settings
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.ediel_system_test_settings'::regclass AND p.polname = 'ediel_system_test_settings_company_select_v1'
  ) THEN
    CREATE POLICY ediel_system_test_settings_company_select_v1 ON public.ediel_system_test_settings
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;
  DROP POLICY IF EXISTS gridex_perf_authenticated_select_v1 ON public.ediel_system_test_settings;

  -- public.ediel_transport_profiles
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.ediel_transport_profiles'::regclass AND p.polname = 'ediel_transport_profiles_company_select_v1'
  ) THEN
    CREATE POLICY ediel_transport_profiles_company_select_v1 ON public.ediel_transport_profiles
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;
  DROP POLICY IF EXISTS gridex_perf_authenticated_select_v1 ON public.ediel_transport_profiles;

  -- public.metering_period_gaps
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.metering_period_gaps'::regclass AND p.polname = 'metering_period_gaps_company_select_v1'
  ) THEN
    CREATE POLICY metering_period_gaps_company_select_v1 ON public.metering_period_gaps
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;
  DROP POLICY IF EXISTS gridex_perf_authenticated_select_v1 ON public.metering_period_gaps;

  -- public.metering_points
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.metering_points'::regclass AND p.polname = 'metering_points_company_select_v1'
  ) THEN
    CREATE POLICY metering_points_company_select_v1 ON public.metering_points
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;
  DROP POLICY IF EXISTS gridex_perf_authenticated_select_v1 ON public.metering_points;

  -- public.metering_values
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.metering_values'::regclass AND p.polname = 'metering_values_company_select_v1'
  ) THEN
    CREATE POLICY metering_values_company_select_v1 ON public.metering_values
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;
  DROP POLICY IF EXISTS gridex_perf_authenticated_select_v1 ON public.metering_values;

  -- public.normalized_metering_values
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.normalized_metering_values'::regclass AND p.polname = 'normalized_metering_values_company_select_v1'
  ) THEN
    CREATE POLICY normalized_metering_values_company_select_v1 ON public.normalized_metering_values
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;
  DROP POLICY IF EXISTS gridex_perf_authenticated_select_v1 ON public.normalized_metering_values;

  -- public.powers_of_attorney
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.powers_of_attorney'::regclass AND p.polname = 'powers_of_attorney_company_select_v1'
  ) THEN
    CREATE POLICY powers_of_attorney_company_select_v1 ON public.powers_of_attorney
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;
  DROP POLICY IF EXISTS gridex_perf_authenticated_select_v1 ON public.powers_of_attorney;

  -- public.supplier_switch_events
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.supplier_switch_events'::regclass AND p.polname = 'supplier_switch_events_company_select_v1'
  ) THEN
    CREATE POLICY supplier_switch_events_company_select_v1 ON public.supplier_switch_events
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;
  DROP POLICY IF EXISTS gridex_perf_authenticated_select_v1 ON public.supplier_switch_events;

  -- public.supplier_switch_requests
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.supplier_switch_requests'::regclass AND p.polname = 'supplier_switch_requests_company_select_v1'
  ) THEN
    CREATE POLICY supplier_switch_requests_company_select_v1 ON public.supplier_switch_requests
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;
  DROP POLICY IF EXISTS gridex_perf_authenticated_select_v1 ON public.supplier_switch_requests;

  FOREACH v_table IN ARRAY v_tables LOOP
    v_rel := to_regclass(format('public.%I', v_table));
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_policy p
      WHERE p.polrelid = v_rel
        AND p.polname = v_table || '_company_select_v1'
        AND p.polpermissive
        AND p.polcmd = 'r'
        AND p.polroles = ARRAY['authenticated'::regrole]::oid[]
        AND p.polwithcheck IS NULL
        AND pg_catalog.pg_get_expr(p.polqual, p.polrelid) = v_company_predicate
    ) THEN
      RAISE EXCEPTION 'ediel_company_select_mismatch: public.%', v_table;
    END IF;

    -- No permissive SELECT/ALL policy USING (true) for authenticated, anon or PUBLIC may remain.
    IF EXISTS (
      SELECT 1 FROM pg_catalog.pg_policy p
      WHERE p.polrelid = v_rel
        AND p.polpermissive
        AND p.polcmd IN ('r', '*')
        AND pg_catalog.pg_get_expr(p.polqual, p.polrelid) = 'true'
        AND (
          p.polroles && ARRAY['authenticated'::regrole, 'anon'::regrole]::oid[]
          OR 0::oid = ANY (p.polroles)
        )
    ) THEN
      RAISE EXCEPTION 'ediel_company_select_open_select_remains: public.%', v_table;
    END IF;
  END LOOP;

  PERFORM set_config('search_path', v_search_path, true);
END
$company_select$;
