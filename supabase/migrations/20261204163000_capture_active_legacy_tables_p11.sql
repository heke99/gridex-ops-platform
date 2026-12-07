-- P11 (ägarbeslut 2026-12-03): versionsstyr de aktiva produktionstabeller som koden använder
-- men som migrationskedjan aldrig skapade (drift-rapport klass (a), F-PARITY-2 steg 4).
--
-- Tabeller (10): customer_import_batches, customer_import_rows (kundimport med granskningskö,
-- app/admin/customers/*), production_route_wizard_runs (go-live-routguide,
-- app/admin/platform/go-live/[companyId]/route-wizard/*), tenant_governance_events
-- (lib/tenant/governance.ts), ediel_test_customers/_expected_acks/_expected_values/_facilities/
-- _field_values/_metering_points (testdataimport, app/admin/ediel/system-tests/actions.part-3.ts).
--
-- Produktion och staging: no-op. Varje tabell skapas bara när den saknas. Finns den krävs exakt
-- produktionens katalogdefinition (kolumner, typer, NOT NULL, default, constraints, index,
-- RLS-flaggor och policyer, fångade read-only ur produktionens katalog 2026-12-04).
-- Avvikelse avbryter i stället för att skriva över.
-- Nyinstallation: tabellerna skapas med produktionens definition. Avsiktlig skillnad mot produktionen:
-- authenticated får bara SELECT/INSERT/UPDATE/DELETE (inte TRUNCATE/REFERENCES/TRIGGER/MAINTAIN),
-- eftersom TRUNCATE inte omfattas av RLS (jfr P9). Båda ACL-varianterna godtas vid kontrollen.
-- Triggrar: gridex_history_truncate_guard skapas där produktionen har den. Triggrar vars funktion
-- saknas i kedjan (gridex_assert_company_operational_for_write, gridex_audit_critical_row_change;
-- P1/P4) skapas bara när funktionen finns, med produktionens definition.
-- Klassificeringen i platform_table_classification läggs till med ON CONFLICT DO NOTHING.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $p11_capture_prerequisites$
BEGIN
  IF to_regclass('public.companies') IS NULL OR to_regclass('public.customers') IS NULL
     OR to_regclass('auth.users') IS NULL OR to_regclass('public.ediel_test_data_sets') IS NULL
     OR to_regclass('public.platform_table_classification') IS NULL
     OR to_regprocedure('public.gridex_guard_history_truncate_v1()') IS NULL
     OR to_regprocedure('public.gridex_user_is_platform_admin()') IS NULL
     OR to_regprocedure('public.gridex_can_read_company(uuid)') IS NULL
     OR to_regprocedure('public.gridex_can_write_company(uuid)') IS NULL
     OR to_regprocedure('public.gridex_is_current_session_allowed()') IS NULL
     OR to_regprocedure('public.gridex_user_company_ids()') IS NULL
     OR to_regprocedure('auth.uid()') IS NULL OR to_regprocedure('auth.role()') IS NULL THEN
    RAISE EXCEPTION 'p11_capture_active_legacy_tables_prerequisites_missing';
  END IF;
END
$p11_capture_prerequisites$;

DO $p11_capture_create$
BEGIN
  PERFORM set_config('search_path', 'public, pg_catalog', true);

  IF to_regclass('public.customer_import_batches') IS NULL THEN
    CREATE TABLE public.customer_import_batches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    source_type text DEFAULT 'manual'::text NOT NULL,
    file_name text,
    status text DEFAULT 'previewed'::text NOT NULL,
    rows_total integer DEFAULT 0 NOT NULL,
    rows_created integer DEFAULT 0 NOT NULL,
    rows_failed integer DEFAULT 0 NOT NULL,
    issues jsonb DEFAULT '[]'::jsonb NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    imported_at timestamp with time zone,
    warnings jsonb DEFAULT '[]'::jsonb NOT NULL,
    source_kind text,
    total_rows integer DEFAULT 0 NOT NULL,
    created_rows integer DEFAULT 0 NOT NULL,
    failed_rows integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
    );
    ALTER TABLE public.customer_import_batches ADD CONSTRAINT customer_import_batches_pkey PRIMARY KEY (id);
    ALTER TABLE public.customer_import_batches ADD CONSTRAINT customer_import_batches_rows_created_check CHECK ((rows_created >= 0));
    ALTER TABLE public.customer_import_batches ADD CONSTRAINT customer_import_batches_rows_failed_check CHECK ((rows_failed >= 0));
    ALTER TABLE public.customer_import_batches ADD CONSTRAINT customer_import_batches_rows_total_check CHECK ((rows_total >= 0));
    ALTER TABLE public.customer_import_batches ADD CONSTRAINT customer_import_batches_status_check CHECK ((status = ANY (ARRAY['previewed'::text, 'imported'::text, 'partially_imported'::text, 'completed'::text, 'failed'::text])));
    ALTER TABLE public.customer_import_batches ADD CONSTRAINT customer_import_batches_company_id_fkey FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE;
    ALTER TABLE public.customer_import_batches ADD CONSTRAINT customer_import_batches_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;
    CREATE INDEX customer_import_batches_company_created_idx ON public.customer_import_batches USING btree (company_id, created_at DESC);
    CREATE INDEX customer_import_batches_company_status_created_idx ON public.customer_import_batches USING btree (company_id, status, created_at DESC);
    CREATE INDEX idx_fk_customer_import_batches_0c55599f27b9 ON public.customer_import_batches USING btree (created_by);
    ALTER TABLE public.customer_import_batches OWNER TO postgres;
    ALTER TABLE public.customer_import_batches ENABLE ROW LEVEL SECURITY;
    CREATE POLICY gridex_mp_439a821727e2838de7e3 ON public.customer_import_batches AS PERMISSIVE FOR DELETE TO service_role
      USING ((true OR (( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_62827e2c02c62231f111 ON public.customer_import_batches AS PERMISSIVE FOR UPDATE TO authenticated
      USING ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_read_company(company_id) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_read_company(company_id)))
      WITH CHECK ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_write_company(company_id) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_write_company(company_id)));
    CREATE POLICY gridex_mp_765b5cc6bd1a2778db6d ON public.customer_import_batches AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_write_company(company_id) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_write_company(company_id)));
    CREATE POLICY gridex_mp_88f85826d568e880fbdc ON public.customer_import_batches AS PERMISSIVE FOR INSERT TO service_role
      WITH CHECK ((true OR (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_write_company(company_id)) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_write_company(company_id)));
    CREATE POLICY gridex_mp_974d535cab7946068186 ON public.customer_import_batches AS PERMISSIVE FOR DELETE TO authenticated
      USING (((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_c5cebcde43f4e1373af0 ON public.customer_import_batches AS PERMISSIVE FOR SELECT TO service_role
      USING ((true OR (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_read_company(company_id)) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_read_company(company_id)));
    CREATE POLICY gridex_mp_caea6004845714ecd37c ON public.customer_import_batches AS PERMISSIVE FOR UPDATE TO service_role
      USING ((true OR (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_read_company(company_id)) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_read_company(company_id)))
      WITH CHECK ((true OR (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_write_company(company_id)) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_write_company(company_id)));
    CREATE POLICY gridex_perf_authenticated_select_v1 ON public.customer_import_batches AS PERMISSIVE FOR SELECT TO authenticated
      USING (true);
    CREATE POLICY tenant_lifecycle_delete_guard ON public.customer_import_batches AS RESTRICTIVE FOR DELETE TO authenticated
      USING (gridex_can_write_company(company_id));
    CREATE POLICY tenant_lifecycle_insert_guard ON public.customer_import_batches AS RESTRICTIVE FOR INSERT TO authenticated
      WITH CHECK (gridex_can_write_company(company_id));
    CREATE POLICY tenant_lifecycle_select_guard ON public.customer_import_batches AS RESTRICTIVE FOR SELECT TO authenticated
      USING ((( SELECT gridex_is_current_session_allowed() AS gridex_is_current_session_allowed) AND (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN ( SELECT gridex_user_company_ids() AS gridex_user_company_ids)))));
    CREATE POLICY tenant_lifecycle_update_guard ON public.customer_import_batches AS RESTRICTIVE FOR UPDATE TO authenticated
      USING (gridex_can_write_company(company_id))
      WITH CHECK (gridex_can_write_company(company_id));
    REVOKE ALL ON TABLE public.customer_import_batches FROM PUBLIC, anon, authenticated, service_role;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.customer_import_batches TO authenticated;
    GRANT ALL ON TABLE public.customer_import_batches TO service_role;
  END IF;
  IF to_regclass('public.customer_import_rows') IS NULL THEN
    CREATE TABLE public.customer_import_rows (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    import_batch_id uuid NOT NULL,
    company_id uuid NOT NULL,
    row_number integer NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    customer_id uuid,
    normalized_payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    issues jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    raw_payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    error_message text,
    warnings jsonb DEFAULT '[]'::jsonb NOT NULL,
    parser_confidence integer,
    reviewed_at timestamp with time zone,
    reviewed_by uuid,
    resolution text,
    possible_existing_customer_id uuid,
    duplicate_match_payload jsonb DEFAULT '[]'::jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
    );
    ALTER TABLE public.customer_import_rows ADD CONSTRAINT customer_import_rows_pkey PRIMARY KEY (id);
    ALTER TABLE public.customer_import_rows ADD CONSTRAINT customer_import_rows_parser_confidence_check CHECK (((parser_confidence IS NULL) OR ((parser_confidence >= 0) AND (parser_confidence <= 100))));
    ALTER TABLE public.customer_import_rows ADD CONSTRAINT customer_import_rows_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'ready_to_create'::text, 'requires_review'::text, 'duplicate_warning'::text, 'missing_fields'::text, 'created'::text, 'rejected'::text, 'failed'::text, 'skipped'::text, 'linked_existing_customer'::text])));
    ALTER TABLE public.customer_import_rows ADD CONSTRAINT customer_import_rows_company_id_fkey FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE;
    ALTER TABLE public.customer_import_rows ADD CONSTRAINT customer_import_rows_customer_company_fk FOREIGN KEY (customer_id, company_id) REFERENCES customers(id, company_id) ON UPDATE CASCADE ON DELETE CASCADE;
    ALTER TABLE public.customer_import_rows ADD CONSTRAINT customer_import_rows_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL;
    ALTER TABLE public.customer_import_rows ADD CONSTRAINT customer_import_rows_import_batch_id_fkey FOREIGN KEY (import_batch_id) REFERENCES customer_import_batches(id) ON DELETE CASCADE;
    ALTER TABLE public.customer_import_rows ADD CONSTRAINT customer_import_rows_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES auth.users(id) ON DELETE SET NULL;
    CREATE INDEX customer_import_rows_batch_idx ON public.customer_import_rows USING btree (import_batch_id, row_number);
    CREATE INDEX customer_import_rows_company_batch_idx ON public.customer_import_rows USING btree (company_id, import_batch_id, row_number);
    CREATE INDEX customer_import_rows_company_idx ON public.customer_import_rows USING btree (company_id);
    CREATE INDEX customer_import_rows_company_status_created_idx ON public.customer_import_rows USING btree (company_id, status, created_at DESC);
    CREATE INDEX customer_import_rows_company_status_idx ON public.customer_import_rows USING btree (company_id, status);
    CREATE INDEX customer_import_rows_customer_idx ON public.customer_import_rows USING btree (company_id, customer_id);
    CREATE INDEX idx_fk_customer_import_rows_62de9b1d5ff5 ON public.customer_import_rows USING btree (reviewed_by);
    CREATE INDEX idx_fk_customer_import_rows_8b38754186e9 ON public.customer_import_rows USING btree (customer_id);
    ALTER TABLE public.customer_import_rows OWNER TO postgres;
    ALTER TABLE public.customer_import_rows ENABLE ROW LEVEL SECURITY;
    CREATE POLICY gridex_mp_22a5db77833d3205ec8e ON public.customer_import_rows AS PERMISSIVE FOR DELETE TO authenticated
      USING (((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_3184c13010236cc79af5 ON public.customer_import_rows AS PERMISSIVE FOR UPDATE TO authenticated
      USING ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_read_company(company_id) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_read_company(company_id)))
      WITH CHECK ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_write_company(company_id) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_write_company(company_id)));
    CREATE POLICY gridex_mp_402949d7fa4d6f1c7704 ON public.customer_import_rows AS PERMISSIVE FOR INSERT TO service_role
      WITH CHECK ((true OR (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_write_company(company_id)) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_write_company(company_id)));
    CREATE POLICY gridex_mp_7024fdf2ac4f133ac5b8 ON public.customer_import_rows AS PERMISSIVE FOR UPDATE TO service_role
      USING ((true OR (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_read_company(company_id)) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_read_company(company_id)))
      WITH CHECK ((true OR (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_write_company(company_id)) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_write_company(company_id)));
    CREATE POLICY gridex_mp_744fa3333b463eb4e9da ON public.customer_import_rows AS PERMISSIVE FOR DELETE TO service_role
      USING ((true OR (( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_89fd584c477af42b8f33 ON public.customer_import_rows AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_write_company(company_id) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_write_company(company_id)));
    CREATE POLICY gridex_mp_dd1c5bb931c46ca7ce36 ON public.customer_import_rows AS PERMISSIVE FOR SELECT TO service_role
      USING ((true OR (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_read_company(company_id)) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_read_company(company_id)));
    CREATE POLICY gridex_perf_authenticated_select_v1 ON public.customer_import_rows AS PERMISSIVE FOR SELECT TO authenticated
      USING (true);
    CREATE POLICY tenant_lifecycle_delete_guard ON public.customer_import_rows AS RESTRICTIVE FOR DELETE TO authenticated
      USING (gridex_can_write_company(company_id));
    CREATE POLICY tenant_lifecycle_insert_guard ON public.customer_import_rows AS RESTRICTIVE FOR INSERT TO authenticated
      WITH CHECK (gridex_can_write_company(company_id));
    CREATE POLICY tenant_lifecycle_select_guard ON public.customer_import_rows AS RESTRICTIVE FOR SELECT TO authenticated
      USING ((( SELECT gridex_is_current_session_allowed() AS gridex_is_current_session_allowed) AND (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN ( SELECT gridex_user_company_ids() AS gridex_user_company_ids)))));
    CREATE POLICY tenant_lifecycle_update_guard ON public.customer_import_rows AS RESTRICTIVE FOR UPDATE TO authenticated
      USING (gridex_can_write_company(company_id))
      WITH CHECK (gridex_can_write_company(company_id));
    REVOKE ALL ON TABLE public.customer_import_rows FROM PUBLIC, anon, authenticated, service_role;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.customer_import_rows TO authenticated;
    GRANT ALL ON TABLE public.customer_import_rows TO service_role;
  END IF;
  IF to_regclass('public.production_route_wizard_runs') IS NULL THEN
    CREATE TABLE public.production_route_wizard_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    communication_route_id uuid,
    ediel_route_profile_id uuid,
    blocker_summary jsonb DEFAULT '[]'::jsonb NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
    );
    ALTER TABLE public.production_route_wizard_runs ADD CONSTRAINT production_route_wizard_runs_pkey PRIMARY KEY (id);
    ALTER TABLE public.production_route_wizard_runs ADD CONSTRAINT production_route_wizard_runs_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'validated'::text, 'created'::text, 'blocked'::text, 'failed'::text])));
    ALTER TABLE public.production_route_wizard_runs ADD CONSTRAINT production_route_wizard_runs_company_id_fkey FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE;
    ALTER TABLE public.production_route_wizard_runs ADD CONSTRAINT production_route_wizard_runs_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;
    CREATE INDEX idx_fk_production_route_wizard_runs_f87bba2f2d3b ON public.production_route_wizard_runs USING btree (created_by);
    CREATE INDEX production_route_wizard_runs_company_created_idx ON public.production_route_wizard_runs USING btree (company_id, created_at DESC);
    ALTER TABLE public.production_route_wizard_runs OWNER TO postgres;
    ALTER TABLE public.production_route_wizard_runs ENABLE ROW LEVEL SECURITY;
    CREATE POLICY gridex_mp_9516a537eea7ccab7675 ON public.production_route_wizard_runs AS PERMISSIVE FOR SELECT TO service_role
      USING ((true OR (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_read_company(company_id))));
    CREATE POLICY gridex_mp_9cdd77253fe9ac36fdd2 ON public.production_route_wizard_runs AS PERMISSIVE FOR INSERT TO service_role
      WITH CHECK (true);
    CREATE POLICY gridex_mp_a09c6fad0bc991f449bd ON public.production_route_wizard_runs AS PERMISSIVE FOR UPDATE TO service_role
      USING (true)
      WITH CHECK (true);
    CREATE POLICY gridex_mp_fe1e1361eed51f133c2d ON public.production_route_wizard_runs AS PERMISSIVE FOR DELETE TO service_role
      USING (true);
    CREATE POLICY gridex_perf_authenticated_select_v1 ON public.production_route_wizard_runs AS PERMISSIVE FOR SELECT TO authenticated
      USING (true);
    CREATE POLICY tenant_lifecycle_delete_guard ON public.production_route_wizard_runs AS RESTRICTIVE FOR DELETE TO authenticated
      USING (gridex_can_write_company(company_id));
    CREATE POLICY tenant_lifecycle_insert_guard ON public.production_route_wizard_runs AS RESTRICTIVE FOR INSERT TO authenticated
      WITH CHECK (gridex_can_write_company(company_id));
    CREATE POLICY tenant_lifecycle_select_guard ON public.production_route_wizard_runs AS RESTRICTIVE FOR SELECT TO authenticated
      USING ((( SELECT gridex_is_current_session_allowed() AS gridex_is_current_session_allowed) AND (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN ( SELECT gridex_user_company_ids() AS gridex_user_company_ids)))));
    CREATE POLICY tenant_lifecycle_update_guard ON public.production_route_wizard_runs AS RESTRICTIVE FOR UPDATE TO authenticated
      USING (gridex_can_write_company(company_id))
      WITH CHECK (gridex_can_write_company(company_id));
    REVOKE ALL ON TABLE public.production_route_wizard_runs FROM PUBLIC, anon, authenticated, service_role;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.production_route_wizard_runs TO authenticated;
    GRANT ALL ON TABLE public.production_route_wizard_runs TO service_role;
  END IF;
  IF to_regclass('public.tenant_governance_events') IS NULL THEN
    CREATE TABLE public.tenant_governance_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid,
    target_user_id uuid,
    actor_user_id uuid,
    action text NOT NULL,
    reason text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
    );
    ALTER TABLE public.tenant_governance_events ADD CONSTRAINT tenant_governance_events_pkey PRIMARY KEY (id);
    ALTER TABLE public.tenant_governance_events ADD CONSTRAINT tenant_governance_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
    ALTER TABLE public.tenant_governance_events ADD CONSTRAINT tenant_governance_events_company_id_fkey FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE SET NULL;
    ALTER TABLE public.tenant_governance_events ADD CONSTRAINT tenant_governance_events_target_user_id_fkey FOREIGN KEY (target_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
    CREATE INDEX idx_fk_tenant_governance_events_c4d557750521 ON public.tenant_governance_events USING btree (actor_user_id);
    CREATE INDEX tenant_governance_events_company_created_idx ON public.tenant_governance_events USING btree (company_id, created_at DESC);
    CREATE INDEX tenant_governance_events_target_user_created_idx ON public.tenant_governance_events USING btree (target_user_id, created_at DESC);
    ALTER TABLE public.tenant_governance_events OWNER TO postgres;
    ALTER TABLE public.tenant_governance_events ENABLE ROW LEVEL SECURITY;
    CREATE POLICY gridex_mp_247fc9f35b9d981a97de ON public.tenant_governance_events AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_mp_4d84303e2aaf1d5ac937 ON public.tenant_governance_events AS PERMISSIVE FOR SELECT TO service_role
      USING ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN ( SELECT gridex_user_company_ids.gridex_user_company_ids
   FROM gridex_user_company_ids() gridex_user_company_ids(gridex_user_company_ids))) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_5fe76a03929b295a61ad ON public.tenant_governance_events AS PERMISSIVE FOR SELECT TO authenticated
      USING ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN ( SELECT gridex_user_company_ids.gridex_user_company_ids
   FROM gridex_user_company_ids() gridex_user_company_ids(gridex_user_company_ids))) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_6ad783743cc3c7b88490 ON public.tenant_governance_events AS PERMISSIVE FOR UPDATE TO service_role
      USING (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))
      WITH CHECK (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_mp_6cc07de2b8a89a40171f ON public.tenant_governance_events AS PERMISSIVE FOR INSERT TO service_role
      WITH CHECK (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_mp_7614d409a227e9f3ec60 ON public.tenant_governance_events AS PERMISSIVE FOR DELETE TO service_role
      USING (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_mp_977cbcb0772afe0dcb87 ON public.tenant_governance_events AS PERMISSIVE FOR UPDATE TO authenticated
      USING (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))
      WITH CHECK (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_mp_cc50dcc12880d3d7dfc7 ON public.tenant_governance_events AS PERMISSIVE FOR DELETE TO authenticated
      USING (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY tenant_lifecycle_delete_guard ON public.tenant_governance_events AS RESTRICTIVE FOR DELETE TO authenticated
      USING (gridex_can_write_company(company_id));
    CREATE POLICY tenant_lifecycle_insert_guard ON public.tenant_governance_events AS RESTRICTIVE FOR INSERT TO authenticated
      WITH CHECK (gridex_can_write_company(company_id));
    CREATE POLICY tenant_lifecycle_select_guard ON public.tenant_governance_events AS RESTRICTIVE FOR SELECT TO authenticated
      USING ((( SELECT gridex_is_current_session_allowed() AS gridex_is_current_session_allowed) AND (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN ( SELECT gridex_user_company_ids() AS gridex_user_company_ids)))));
    CREATE POLICY tenant_lifecycle_update_guard ON public.tenant_governance_events AS RESTRICTIVE FOR UPDATE TO authenticated
      USING (gridex_can_write_company(company_id))
      WITH CHECK (gridex_can_write_company(company_id));
    REVOKE ALL ON TABLE public.tenant_governance_events FROM PUBLIC, anon, authenticated, service_role;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_governance_events TO authenticated;
    GRANT ALL ON TABLE public.tenant_governance_events TO service_role;
    COMMENT ON TABLE public.tenant_governance_events IS 'Superadmin tenant/user governance event journal for pause, suspend, archive, deletion checks and user disable/remove actions.';
  END IF;
  IF to_regclass('public.ediel_test_customers') IS NULL THEN
    CREATE TABLE public.ediel_test_customers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    data_set_id uuid,
    test_case_code text,
    customer_identifier text,
    customer_name text,
    raw text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
    );
    ALTER TABLE public.ediel_test_customers ADD CONSTRAINT ediel_test_customers_pkey PRIMARY KEY (id);
    ALTER TABLE public.ediel_test_customers ADD CONSTRAINT ediel_test_customers_data_set_id_fkey FOREIGN KEY (data_set_id) REFERENCES ediel_test_data_sets(id) ON DELETE CASCADE;
    CREATE INDEX idx_fk_ediel_test_customers_0950f042065a ON public.ediel_test_customers USING btree (data_set_id);
    ALTER TABLE public.ediel_test_customers OWNER TO postgres;
    ALTER TABLE public.ediel_test_customers ENABLE ROW LEVEL SECURITY;
    CREATE POLICY gridex_mp_096c5a8f44db1ff7a31b ON public.ediel_test_customers AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_256e79396d8a5dd6cdd7 ON public.ediel_test_customers AS PERMISSIVE FOR UPDATE TO authenticated
      USING ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)))
      WITH CHECK ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_5be27796724c073a4eca ON public.ediel_test_customers AS PERMISSIVE FOR SELECT TO authenticated
      USING ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_abcebe2b089625d9c92a ON public.ediel_test_customers AS PERMISSIVE FOR DELETE TO authenticated
      USING ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    REVOKE ALL ON TABLE public.ediel_test_customers FROM PUBLIC, anon, authenticated, service_role;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ediel_test_customers TO authenticated;
    GRANT ALL ON TABLE public.ediel_test_customers TO service_role;
  END IF;
  IF to_regclass('public.ediel_test_expected_acks') IS NULL THEN
    CREATE TABLE public.ediel_test_expected_acks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    data_set_id uuid,
    test_case_code text,
    expected_contrl text,
    expected_aperak text,
    expected_utilts_err text,
    raw text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
    );
    ALTER TABLE public.ediel_test_expected_acks ADD CONSTRAINT ediel_test_expected_acks_pkey PRIMARY KEY (id);
    ALTER TABLE public.ediel_test_expected_acks ADD CONSTRAINT ediel_test_expected_acks_data_set_id_fkey FOREIGN KEY (data_set_id) REFERENCES ediel_test_data_sets(id) ON DELETE CASCADE;
    CREATE INDEX idx_fk_ediel_test_expected_acks_d17c2a858b92 ON public.ediel_test_expected_acks USING btree (data_set_id);
    ALTER TABLE public.ediel_test_expected_acks OWNER TO postgres;
    ALTER TABLE public.ediel_test_expected_acks ENABLE ROW LEVEL SECURITY;
    CREATE POLICY gridex_launch_platform_only_delete ON public.ediel_test_expected_acks AS PERMISSIVE FOR DELETE TO authenticated
      USING (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_launch_platform_only_insert ON public.ediel_test_expected_acks AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_launch_platform_only_select_restored ON public.ediel_test_expected_acks AS PERMISSIVE FOR SELECT TO authenticated
      USING (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_launch_platform_only_update ON public.ediel_test_expected_acks AS PERMISSIVE FOR UPDATE TO authenticated
      USING (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))
      WITH CHECK (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    REVOKE ALL ON TABLE public.ediel_test_expected_acks FROM PUBLIC, anon, authenticated, service_role;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ediel_test_expected_acks TO authenticated;
    GRANT ALL ON TABLE public.ediel_test_expected_acks TO service_role;
  END IF;
  IF to_regclass('public.ediel_test_expected_values') IS NULL THEN
    CREATE TABLE public.ediel_test_expected_values (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    data_set_id uuid,
    test_case_code text,
    message_family text,
    message_code text,
    expected_status text,
    raw text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
    );
    ALTER TABLE public.ediel_test_expected_values ADD CONSTRAINT ediel_test_expected_values_pkey PRIMARY KEY (id);
    ALTER TABLE public.ediel_test_expected_values ADD CONSTRAINT ediel_test_expected_values_data_set_id_fkey FOREIGN KEY (data_set_id) REFERENCES ediel_test_data_sets(id) ON DELETE CASCADE;
    CREATE INDEX idx_fk_ediel_test_expected_values_c21d90dbff5d ON public.ediel_test_expected_values USING btree (data_set_id);
    ALTER TABLE public.ediel_test_expected_values OWNER TO postgres;
    ALTER TABLE public.ediel_test_expected_values ENABLE ROW LEVEL SECURITY;
    CREATE POLICY gridex_launch_platform_only_delete ON public.ediel_test_expected_values AS PERMISSIVE FOR DELETE TO authenticated
      USING (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_launch_platform_only_insert ON public.ediel_test_expected_values AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_launch_platform_only_select_restored ON public.ediel_test_expected_values AS PERMISSIVE FOR SELECT TO authenticated
      USING (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_launch_platform_only_update ON public.ediel_test_expected_values AS PERMISSIVE FOR UPDATE TO authenticated
      USING (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))
      WITH CHECK (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    REVOKE ALL ON TABLE public.ediel_test_expected_values FROM PUBLIC, anon, authenticated, service_role;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ediel_test_expected_values TO authenticated;
    GRANT ALL ON TABLE public.ediel_test_expected_values TO service_role;
  END IF;
  IF to_regclass('public.ediel_test_facilities') IS NULL THEN
    CREATE TABLE public.ediel_test_facilities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    data_set_id uuid,
    test_case_code text,
    facility_id text,
    grid_area_id text,
    raw text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
    );
    ALTER TABLE public.ediel_test_facilities ADD CONSTRAINT ediel_test_facilities_pkey PRIMARY KEY (id);
    ALTER TABLE public.ediel_test_facilities ADD CONSTRAINT ediel_test_facilities_data_set_id_fkey FOREIGN KEY (data_set_id) REFERENCES ediel_test_data_sets(id) ON DELETE CASCADE;
    CREATE INDEX idx_fk_ediel_test_facilities_9ddfaca658ad ON public.ediel_test_facilities USING btree (data_set_id);
    ALTER TABLE public.ediel_test_facilities OWNER TO postgres;
    ALTER TABLE public.ediel_test_facilities ENABLE ROW LEVEL SECURITY;
    CREATE POLICY gridex_mp_2df88ad9d4b1f6fbe623 ON public.ediel_test_facilities AS PERMISSIVE FOR DELETE TO authenticated
      USING ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_c42d2b564f6ed8572c16 ON public.ediel_test_facilities AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_ca3cc8685525e3f5a2ff ON public.ediel_test_facilities AS PERMISSIVE FOR UPDATE TO authenticated
      USING ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)))
      WITH CHECK ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_e66f811aa948cf95dd53 ON public.ediel_test_facilities AS PERMISSIVE FOR SELECT TO authenticated
      USING ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    REVOKE ALL ON TABLE public.ediel_test_facilities FROM PUBLIC, anon, authenticated, service_role;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ediel_test_facilities TO authenticated;
    GRANT ALL ON TABLE public.ediel_test_facilities TO service_role;
  END IF;
  IF to_regclass('public.ediel_test_field_values') IS NULL THEN
    CREATE TABLE public.ediel_test_field_values (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    data_set_id uuid,
    test_case_code text,
    field_key text,
    field_value text,
    raw text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
    );
    ALTER TABLE public.ediel_test_field_values ADD CONSTRAINT ediel_test_field_values_pkey PRIMARY KEY (id);
    ALTER TABLE public.ediel_test_field_values ADD CONSTRAINT ediel_test_field_values_data_set_id_fkey FOREIGN KEY (data_set_id) REFERENCES ediel_test_data_sets(id) ON DELETE CASCADE;
    CREATE INDEX ediel_test_field_values_dataset_idx ON public.ediel_test_field_values USING btree (data_set_id, test_case_code);
    ALTER TABLE public.ediel_test_field_values OWNER TO postgres;
    ALTER TABLE public.ediel_test_field_values ENABLE ROW LEVEL SECURITY;
    CREATE POLICY gridex_launch_platform_only_delete ON public.ediel_test_field_values AS PERMISSIVE FOR DELETE TO authenticated
      USING (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_launch_platform_only_insert ON public.ediel_test_field_values AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_launch_platform_only_select_restored ON public.ediel_test_field_values AS PERMISSIVE FOR SELECT TO authenticated
      USING (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_launch_platform_only_update ON public.ediel_test_field_values AS PERMISSIVE FOR UPDATE TO authenticated
      USING (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))
      WITH CHECK (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    REVOKE ALL ON TABLE public.ediel_test_field_values FROM PUBLIC, anon, authenticated, service_role;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ediel_test_field_values TO authenticated;
    GRANT ALL ON TABLE public.ediel_test_field_values TO service_role;
  END IF;
  IF to_regclass('public.ediel_test_metering_points') IS NULL THEN
    CREATE TABLE public.ediel_test_metering_points (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    data_set_id uuid,
    test_case_code text,
    metering_point_id text,
    metering_method text,
    reporting_frequency text,
    raw text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
    );
    ALTER TABLE public.ediel_test_metering_points ADD CONSTRAINT ediel_test_metering_points_pkey PRIMARY KEY (id);
    ALTER TABLE public.ediel_test_metering_points ADD CONSTRAINT ediel_test_metering_points_data_set_id_fkey FOREIGN KEY (data_set_id) REFERENCES ediel_test_data_sets(id) ON DELETE CASCADE;
    CREATE INDEX idx_fk_ediel_test_metering_points_6771eea1b802 ON public.ediel_test_metering_points USING btree (data_set_id);
    ALTER TABLE public.ediel_test_metering_points OWNER TO postgres;
    ALTER TABLE public.ediel_test_metering_points ENABLE ROW LEVEL SECURITY;
    CREATE POLICY gridex_mp_0067f3ffe150721cb5a2 ON public.ediel_test_metering_points AS PERMISSIVE FOR DELETE TO authenticated
      USING ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_0f0f98d954970d5ca886 ON public.ediel_test_metering_points AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_380ac8a3ce0e12824857 ON public.ediel_test_metering_points AS PERMISSIVE FOR UPDATE TO authenticated
      USING ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)))
      WITH CHECK ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_be1f0adf2256732d0439 ON public.ediel_test_metering_points AS PERMISSIVE FOR SELECT TO authenticated
      USING ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    REVOKE ALL ON TABLE public.ediel_test_metering_points FROM PUBLIC, anon, authenticated, service_role;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ediel_test_metering_points TO authenticated;
    GRANT ALL ON TABLE public.ediel_test_metering_points TO service_role;
  END IF;
END
$p11_capture_create$;

DO $p11_capture_triggers$
BEGIN
  PERFORM set_config('search_path', 'public, pg_catalog', true);
  IF to_regprocedure('public.gridex_assert_company_operational_for_write()') IS NOT NULL AND NOT EXISTS (
    SELECT FROM pg_trigger g WHERE g.tgrelid = 'public.customer_import_batches'::regclass AND g.tgname = 'customer_import_batches_tenant_operational_guard_trg') THEN
    CREATE TRIGGER customer_import_batches_tenant_operational_guard_trg BEFORE INSERT OR UPDATE ON public.customer_import_batches FOR EACH ROW EXECUTE FUNCTION gridex_assert_company_operational_for_write();
  END IF;
  IF to_regprocedure('public.gridex_audit_critical_row_change()') IS NOT NULL AND NOT EXISTS (
    SELECT FROM pg_trigger g WHERE g.tgrelid = 'public.customer_import_batches'::regclass AND g.tgname = 'gridex_audit_customer_import_batches') THEN
    CREATE TRIGGER gridex_audit_customer_import_batches AFTER INSERT OR DELETE OR UPDATE ON public.customer_import_batches FOR EACH ROW EXECUTE FUNCTION gridex_audit_critical_row_change();
  END IF;
  IF to_regprocedure('public.gridex_guard_history_truncate_v1()') IS NOT NULL AND NOT EXISTS (
    SELECT FROM pg_trigger g WHERE g.tgrelid = 'public.customer_import_batches'::regclass AND g.tgname = 'gridex_history_truncate_guard') THEN
    CREATE TRIGGER gridex_history_truncate_guard BEFORE TRUNCATE ON public.customer_import_batches FOR EACH STATEMENT EXECUTE FUNCTION gridex_guard_history_truncate_v1();
  END IF;
  IF to_regprocedure('public.gridex_assert_company_operational_for_write()') IS NOT NULL AND NOT EXISTS (
    SELECT FROM pg_trigger g WHERE g.tgrelid = 'public.customer_import_rows'::regclass AND g.tgname = 'customer_import_rows_tenant_operational_guard_trg') THEN
    CREATE TRIGGER customer_import_rows_tenant_operational_guard_trg BEFORE INSERT OR UPDATE ON public.customer_import_rows FOR EACH ROW EXECUTE FUNCTION gridex_assert_company_operational_for_write();
  END IF;
  IF to_regprocedure('public.gridex_audit_critical_row_change()') IS NOT NULL AND NOT EXISTS (
    SELECT FROM pg_trigger g WHERE g.tgrelid = 'public.customer_import_rows'::regclass AND g.tgname = 'gridex_audit_customer_import_rows') THEN
    CREATE TRIGGER gridex_audit_customer_import_rows AFTER INSERT OR DELETE OR UPDATE ON public.customer_import_rows FOR EACH ROW EXECUTE FUNCTION gridex_audit_critical_row_change();
  END IF;
  IF to_regprocedure('public.gridex_guard_history_truncate_v1()') IS NOT NULL AND NOT EXISTS (
    SELECT FROM pg_trigger g WHERE g.tgrelid = 'public.customer_import_rows'::regclass AND g.tgname = 'gridex_history_truncate_guard') THEN
    CREATE TRIGGER gridex_history_truncate_guard BEFORE TRUNCATE ON public.customer_import_rows FOR EACH STATEMENT EXECUTE FUNCTION gridex_guard_history_truncate_v1();
  END IF;
  IF to_regprocedure('public.gridex_guard_history_truncate_v1()') IS NOT NULL AND NOT EXISTS (
    SELECT FROM pg_trigger g WHERE g.tgrelid = 'public.production_route_wizard_runs'::regclass AND g.tgname = 'gridex_history_truncate_guard') THEN
    CREATE TRIGGER gridex_history_truncate_guard BEFORE TRUNCATE ON public.production_route_wizard_runs FOR EACH STATEMENT EXECUTE FUNCTION gridex_guard_history_truncate_v1();
  END IF;
  IF to_regprocedure('public.gridex_guard_history_truncate_v1()') IS NOT NULL AND NOT EXISTS (
    SELECT FROM pg_trigger g WHERE g.tgrelid = 'public.tenant_governance_events'::regclass AND g.tgname = 'gridex_history_truncate_guard') THEN
    CREATE TRIGGER gridex_history_truncate_guard BEFORE TRUNCATE ON public.tenant_governance_events FOR EACH STATEMENT EXECUTE FUNCTION gridex_guard_history_truncate_v1();
  END IF;
END
$p11_capture_triggers$;

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES
  ('customer_import_batches', 'tenant', 'Seeded from observed schema shape during the 2026-09-02 tenant isolation remediation.', NULL, 'migration:platform_table_classification'),
  ('customer_import_rows', 'tenant', 'Seeded from observed schema shape during the 2026-09-02 tenant isolation remediation.', NULL, 'migration:platform_table_classification'),
  ('production_route_wizard_runs', 'tenant', 'Seeded from observed schema shape during the 2026-09-02 tenant isolation remediation.', NULL, 'migration:platform_table_classification'),
  ('tenant_governance_events', 'mixed', 'Holds both platform-scoped and tenant-scoped rows.', 'NULL = a governance event raised by the platform rather than inside one tenant.', 'migration:table_classification_mixed_scope'),
  ('ediel_test_customers', 'platform_shared', 'Seeded from observed schema shape during the 2026-09-02 tenant isolation remediation.', NULL, 'migration:platform_table_classification'),
  ('ediel_test_expected_acks', 'platform_shared', 'Seeded from observed schema shape during the 2026-09-02 tenant isolation remediation.', NULL, 'migration:platform_table_classification'),
  ('ediel_test_expected_values', 'platform_shared', 'Seeded from observed schema shape during the 2026-09-02 tenant isolation remediation.', NULL, 'migration:platform_table_classification'),
  ('ediel_test_facilities', 'platform_shared', 'Seeded from observed schema shape during the 2026-09-02 tenant isolation remediation.', NULL, 'migration:platform_table_classification'),
  ('ediel_test_field_values', 'platform_shared', 'Seeded from observed schema shape during the 2026-09-02 tenant isolation remediation.', NULL, 'migration:platform_table_classification'),
  ('ediel_test_metering_points', 'platform_shared', 'Seeded from observed schema shape during the 2026-09-02 tenant isolation remediation.', NULL, 'migration:platform_table_classification')
ON CONFLICT (table_name) DO NOTHING;

DO $p11_capture_verify$
DECLARE
  v_expected constant jsonb := $p11_expected${"customer_import_batches": {"cols": [["id", "uuid", true, "gen_random_uuid()", "", ""], ["company_id", "uuid", true, null, "", ""], ["source_type", "text", true, "'manual'::text", "", ""], ["file_name", "text", false, null, "", ""], ["status", "text", true, "'previewed'::text", "", ""], ["rows_total", "integer", true, "0", "", ""], ["rows_created", "integer", true, "0", "", ""], ["rows_failed", "integer", true, "0", "", ""], ["issues", "jsonb", true, "'[]'::jsonb", "", ""], ["metadata", "jsonb", true, "'{}'::jsonb", "", ""], ["created_by", "uuid", false, null, "", ""], ["created_at", "timestamp with time zone", true, "now()", "", ""], ["imported_at", "timestamp with time zone", false, null, "", ""], ["warnings", "jsonb", true, "'[]'::jsonb", "", ""], ["source_kind", "text", false, null, "", ""], ["total_rows", "integer", true, "0", "", ""], ["created_rows", "integer", true, "0", "", ""], ["failed_rows", "integer", true, "0", "", ""], ["updated_at", "timestamp with time zone", true, "now()", "", ""]], "cons": [["customer_import_batches_company_id_fkey", "FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE"], ["customer_import_batches_created_by_fkey", "FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL"], ["customer_import_batches_pkey", "PRIMARY KEY (id)"], ["customer_import_batches_rows_created_check", "CHECK ((rows_created >= 0))"], ["customer_import_batches_rows_failed_check", "CHECK ((rows_failed >= 0))"], ["customer_import_batches_rows_total_check", "CHECK ((rows_total >= 0))"], ["customer_import_batches_status_check", "CHECK ((status = ANY (ARRAY['previewed'::text, 'imported'::text, 'partially_imported'::text, 'completed'::text, 'failed'::text])))"]], "force": false, "idx": [["customer_import_batches_company_created_idx", "CREATE INDEX customer_import_batches_company_created_idx ON public.customer_import_batches USING btree (company_id, created_at DESC)"], ["customer_import_batches_company_status_created_idx", "CREATE INDEX customer_import_batches_company_status_created_idx ON public.customer_import_batches USING btree (company_id, status, created_at DESC)"], ["customer_import_batches_pkey", "CREATE UNIQUE INDEX customer_import_batches_pkey ON public.customer_import_batches USING btree (id)"], ["idx_fk_customer_import_batches_0c55599f27b9", "CREATE INDEX idx_fk_customer_import_batches_0c55599f27b9 ON public.customer_import_batches USING btree (created_by)"]], "kind": "r", "persistence": "p", "pols": [["gridex_mp_439a821727e2838de7e3", true, "d", ["service_role"], "(true OR (( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))", null], ["gridex_mp_62827e2c02c62231f111", true, "w", ["authenticated"], "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_read_company(company_id) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_read_company(company_id))", "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_write_company(company_id) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_write_company(company_id))"], ["gridex_mp_765b5cc6bd1a2778db6d", true, "a", ["authenticated"], null, "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_write_company(company_id) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_write_company(company_id))"], ["gridex_mp_88f85826d568e880fbdc", true, "a", ["service_role"], null, "(true OR (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_write_company(company_id)) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_write_company(company_id))"], ["gridex_mp_974d535cab7946068186", true, "d", ["authenticated"], "((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))", null], ["gridex_mp_c5cebcde43f4e1373af0", true, "r", ["service_role"], "(true OR (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_read_company(company_id)) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_read_company(company_id))", null], ["gridex_mp_caea6004845714ecd37c", true, "w", ["service_role"], "(true OR (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_read_company(company_id)) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_read_company(company_id))", "(true OR (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_write_company(company_id)) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_write_company(company_id))"], ["gridex_perf_authenticated_select_v1", true, "r", ["authenticated"], "true", null], ["tenant_lifecycle_delete_guard", false, "d", ["authenticated"], "gridex_can_write_company(company_id)", null], ["tenant_lifecycle_insert_guard", false, "a", ["authenticated"], null, "gridex_can_write_company(company_id)"], ["tenant_lifecycle_select_guard", false, "r", ["authenticated"], "(( SELECT gridex_is_current_session_allowed() AS gridex_is_current_session_allowed) AND (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN ( SELECT gridex_user_company_ids() AS gridex_user_company_ids))))", null], ["tenant_lifecycle_update_guard", false, "w", ["authenticated"], "gridex_can_write_company(company_id)", "gridex_can_write_company(company_id)"]], "rls": true}, "customer_import_rows": {"cols": [["id", "uuid", true, "gen_random_uuid()", "", ""], ["import_batch_id", "uuid", true, null, "", ""], ["company_id", "uuid", true, null, "", ""], ["row_number", "integer", true, null, "", ""], ["status", "text", true, "'pending'::text", "", ""], ["customer_id", "uuid", false, null, "", ""], ["normalized_payload", "jsonb", true, "'{}'::jsonb", "", ""], ["issues", "jsonb", true, "'[]'::jsonb", "", ""], ["created_at", "timestamp with time zone", true, "now()", "", ""], ["raw_payload", "jsonb", true, "'{}'::jsonb", "", ""], ["error_message", "text", false, null, "", ""], ["warnings", "jsonb", true, "'[]'::jsonb", "", ""], ["parser_confidence", "integer", false, null, "", ""], ["reviewed_at", "timestamp with time zone", false, null, "", ""], ["reviewed_by", "uuid", false, null, "", ""], ["resolution", "text", false, null, "", ""], ["possible_existing_customer_id", "uuid", false, null, "", ""], ["duplicate_match_payload", "jsonb", true, "'[]'::jsonb", "", ""], ["updated_at", "timestamp with time zone", true, "now()", "", ""]], "cons": [["customer_import_rows_company_id_fkey", "FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE"], ["customer_import_rows_customer_company_fk", "FOREIGN KEY (customer_id, company_id) REFERENCES customers(id, company_id) ON UPDATE CASCADE ON DELETE CASCADE"], ["customer_import_rows_customer_id_fkey", "FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL"], ["customer_import_rows_import_batch_id_fkey", "FOREIGN KEY (import_batch_id) REFERENCES customer_import_batches(id) ON DELETE CASCADE"], ["customer_import_rows_parser_confidence_check", "CHECK (((parser_confidence IS NULL) OR ((parser_confidence >= 0) AND (parser_confidence <= 100))))"], ["customer_import_rows_pkey", "PRIMARY KEY (id)"], ["customer_import_rows_reviewed_by_fkey", "FOREIGN KEY (reviewed_by) REFERENCES auth.users(id) ON DELETE SET NULL"], ["customer_import_rows_status_check", "CHECK ((status = ANY (ARRAY['pending'::text, 'ready_to_create'::text, 'requires_review'::text, 'duplicate_warning'::text, 'missing_fields'::text, 'created'::text, 'rejected'::text, 'failed'::text, 'skipped'::text, 'linked_existing_customer'::text])))"]], "force": false, "idx": [["customer_import_rows_batch_idx", "CREATE INDEX customer_import_rows_batch_idx ON public.customer_import_rows USING btree (import_batch_id, row_number)"], ["customer_import_rows_company_batch_idx", "CREATE INDEX customer_import_rows_company_batch_idx ON public.customer_import_rows USING btree (company_id, import_batch_id, row_number)"], ["customer_import_rows_company_idx", "CREATE INDEX customer_import_rows_company_idx ON public.customer_import_rows USING btree (company_id)"], ["customer_import_rows_company_status_created_idx", "CREATE INDEX customer_import_rows_company_status_created_idx ON public.customer_import_rows USING btree (company_id, status, created_at DESC)"], ["customer_import_rows_company_status_idx", "CREATE INDEX customer_import_rows_company_status_idx ON public.customer_import_rows USING btree (company_id, status)"], ["customer_import_rows_customer_idx", "CREATE INDEX customer_import_rows_customer_idx ON public.customer_import_rows USING btree (company_id, customer_id)"], ["customer_import_rows_pkey", "CREATE UNIQUE INDEX customer_import_rows_pkey ON public.customer_import_rows USING btree (id)"], ["idx_fk_customer_import_rows_62de9b1d5ff5", "CREATE INDEX idx_fk_customer_import_rows_62de9b1d5ff5 ON public.customer_import_rows USING btree (reviewed_by)"], ["idx_fk_customer_import_rows_8b38754186e9", "CREATE INDEX idx_fk_customer_import_rows_8b38754186e9 ON public.customer_import_rows USING btree (customer_id)"]], "kind": "r", "persistence": "p", "pols": [["gridex_mp_22a5db77833d3205ec8e", true, "d", ["authenticated"], "((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))", null], ["gridex_mp_3184c13010236cc79af5", true, "w", ["authenticated"], "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_read_company(company_id) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_read_company(company_id))", "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_write_company(company_id) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_write_company(company_id))"], ["gridex_mp_402949d7fa4d6f1c7704", true, "a", ["service_role"], null, "(true OR (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_write_company(company_id)) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_write_company(company_id))"], ["gridex_mp_7024fdf2ac4f133ac5b8", true, "w", ["service_role"], "(true OR (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_read_company(company_id)) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_read_company(company_id))", "(true OR (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_write_company(company_id)) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_write_company(company_id))"], ["gridex_mp_744fa3333b463eb4e9da", true, "d", ["service_role"], "(true OR (( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))", null], ["gridex_mp_89fd584c477af42b8f33", true, "a", ["authenticated"], null, "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_write_company(company_id) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_write_company(company_id))"], ["gridex_mp_dd1c5bb931c46ca7ce36", true, "r", ["service_role"], "(true OR (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_read_company(company_id)) OR (( SELECT auth.role() AS role) = 'service_role'::text) OR gridex_can_read_company(company_id))", null], ["gridex_perf_authenticated_select_v1", true, "r", ["authenticated"], "true", null], ["tenant_lifecycle_delete_guard", false, "d", ["authenticated"], "gridex_can_write_company(company_id)", null], ["tenant_lifecycle_insert_guard", false, "a", ["authenticated"], null, "gridex_can_write_company(company_id)"], ["tenant_lifecycle_select_guard", false, "r", ["authenticated"], "(( SELECT gridex_is_current_session_allowed() AS gridex_is_current_session_allowed) AND (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN ( SELECT gridex_user_company_ids() AS gridex_user_company_ids))))", null], ["tenant_lifecycle_update_guard", false, "w", ["authenticated"], "gridex_can_write_company(company_id)", "gridex_can_write_company(company_id)"]], "rls": true}, "ediel_test_customers": {"cols": [["id", "uuid", true, "gen_random_uuid()", "", ""], ["data_set_id", "uuid", false, null, "", ""], ["test_case_code", "text", false, null, "", ""], ["customer_identifier", "text", false, null, "", ""], ["customer_name", "text", false, null, "", ""], ["raw", "text", false, null, "", ""], ["created_by", "uuid", false, null, "", ""], ["created_at", "timestamp with time zone", true, "now()", "", ""]], "cons": [["ediel_test_customers_data_set_id_fkey", "FOREIGN KEY (data_set_id) REFERENCES ediel_test_data_sets(id) ON DELETE CASCADE"], ["ediel_test_customers_pkey", "PRIMARY KEY (id)"]], "force": false, "idx": [["ediel_test_customers_pkey", "CREATE UNIQUE INDEX ediel_test_customers_pkey ON public.ediel_test_customers USING btree (id)"], ["idx_fk_ediel_test_customers_0950f042065a", "CREATE INDEX idx_fk_ediel_test_customers_0950f042065a ON public.ediel_test_customers USING btree (data_set_id)"]], "kind": "r", "persistence": "p", "pols": [["gridex_mp_096c5a8f44db1ff7a31b", true, "a", ["authenticated"], null, "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))"], ["gridex_mp_256e79396d8a5dd6cdd7", true, "w", ["authenticated"], "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))", "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))"], ["gridex_mp_5be27796724c073a4eca", true, "r", ["authenticated"], "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))", null], ["gridex_mp_abcebe2b089625d9c92a", true, "d", ["authenticated"], "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))", null]], "rls": true}, "ediel_test_expected_acks": {"cols": [["id", "uuid", true, "gen_random_uuid()", "", ""], ["data_set_id", "uuid", false, null, "", ""], ["test_case_code", "text", false, null, "", ""], ["expected_contrl", "text", false, null, "", ""], ["expected_aperak", "text", false, null, "", ""], ["expected_utilts_err", "text", false, null, "", ""], ["raw", "text", false, null, "", ""], ["created_by", "uuid", false, null, "", ""], ["created_at", "timestamp with time zone", true, "now()", "", ""]], "cons": [["ediel_test_expected_acks_data_set_id_fkey", "FOREIGN KEY (data_set_id) REFERENCES ediel_test_data_sets(id) ON DELETE CASCADE"], ["ediel_test_expected_acks_pkey", "PRIMARY KEY (id)"]], "force": false, "idx": [["ediel_test_expected_acks_pkey", "CREATE UNIQUE INDEX ediel_test_expected_acks_pkey ON public.ediel_test_expected_acks USING btree (id)"], ["idx_fk_ediel_test_expected_acks_d17c2a858b92", "CREATE INDEX idx_fk_ediel_test_expected_acks_d17c2a858b92 ON public.ediel_test_expected_acks USING btree (data_set_id)"]], "kind": "r", "persistence": "p", "pols": [["gridex_launch_platform_only_delete", true, "d", ["authenticated"], "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)", null], ["gridex_launch_platform_only_insert", true, "a", ["authenticated"], null, "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)"], ["gridex_launch_platform_only_select_restored", true, "r", ["authenticated"], "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)", null], ["gridex_launch_platform_only_update", true, "w", ["authenticated"], "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)", "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)"]], "rls": true}, "ediel_test_expected_values": {"cols": [["id", "uuid", true, "gen_random_uuid()", "", ""], ["data_set_id", "uuid", false, null, "", ""], ["test_case_code", "text", false, null, "", ""], ["message_family", "text", false, null, "", ""], ["message_code", "text", false, null, "", ""], ["expected_status", "text", false, null, "", ""], ["raw", "text", false, null, "", ""], ["created_by", "uuid", false, null, "", ""], ["created_at", "timestamp with time zone", true, "now()", "", ""]], "cons": [["ediel_test_expected_values_data_set_id_fkey", "FOREIGN KEY (data_set_id) REFERENCES ediel_test_data_sets(id) ON DELETE CASCADE"], ["ediel_test_expected_values_pkey", "PRIMARY KEY (id)"]], "force": false, "idx": [["ediel_test_expected_values_pkey", "CREATE UNIQUE INDEX ediel_test_expected_values_pkey ON public.ediel_test_expected_values USING btree (id)"], ["idx_fk_ediel_test_expected_values_c21d90dbff5d", "CREATE INDEX idx_fk_ediel_test_expected_values_c21d90dbff5d ON public.ediel_test_expected_values USING btree (data_set_id)"]], "kind": "r", "persistence": "p", "pols": [["gridex_launch_platform_only_delete", true, "d", ["authenticated"], "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)", null], ["gridex_launch_platform_only_insert", true, "a", ["authenticated"], null, "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)"], ["gridex_launch_platform_only_select_restored", true, "r", ["authenticated"], "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)", null], ["gridex_launch_platform_only_update", true, "w", ["authenticated"], "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)", "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)"]], "rls": true}, "ediel_test_facilities": {"cols": [["id", "uuid", true, "gen_random_uuid()", "", ""], ["data_set_id", "uuid", false, null, "", ""], ["test_case_code", "text", false, null, "", ""], ["facility_id", "text", false, null, "", ""], ["grid_area_id", "text", false, null, "", ""], ["raw", "text", false, null, "", ""], ["created_by", "uuid", false, null, "", ""], ["created_at", "timestamp with time zone", true, "now()", "", ""]], "cons": [["ediel_test_facilities_data_set_id_fkey", "FOREIGN KEY (data_set_id) REFERENCES ediel_test_data_sets(id) ON DELETE CASCADE"], ["ediel_test_facilities_pkey", "PRIMARY KEY (id)"]], "force": false, "idx": [["ediel_test_facilities_pkey", "CREATE UNIQUE INDEX ediel_test_facilities_pkey ON public.ediel_test_facilities USING btree (id)"], ["idx_fk_ediel_test_facilities_9ddfaca658ad", "CREATE INDEX idx_fk_ediel_test_facilities_9ddfaca658ad ON public.ediel_test_facilities USING btree (data_set_id)"]], "kind": "r", "persistence": "p", "pols": [["gridex_mp_2df88ad9d4b1f6fbe623", true, "d", ["authenticated"], "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))", null], ["gridex_mp_c42d2b564f6ed8572c16", true, "a", ["authenticated"], null, "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))"], ["gridex_mp_ca3cc8685525e3f5a2ff", true, "w", ["authenticated"], "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))", "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))"], ["gridex_mp_e66f811aa948cf95dd53", true, "r", ["authenticated"], "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))", null]], "rls": true}, "ediel_test_field_values": {"cols": [["id", "uuid", true, "gen_random_uuid()", "", ""], ["data_set_id", "uuid", false, null, "", ""], ["test_case_code", "text", false, null, "", ""], ["field_key", "text", false, null, "", ""], ["field_value", "text", false, null, "", ""], ["raw", "text", false, null, "", ""], ["created_by", "uuid", false, null, "", ""], ["created_at", "timestamp with time zone", true, "now()", "", ""]], "cons": [["ediel_test_field_values_data_set_id_fkey", "FOREIGN KEY (data_set_id) REFERENCES ediel_test_data_sets(id) ON DELETE CASCADE"], ["ediel_test_field_values_pkey", "PRIMARY KEY (id)"]], "force": false, "idx": [["ediel_test_field_values_dataset_idx", "CREATE INDEX ediel_test_field_values_dataset_idx ON public.ediel_test_field_values USING btree (data_set_id, test_case_code)"], ["ediel_test_field_values_pkey", "CREATE UNIQUE INDEX ediel_test_field_values_pkey ON public.ediel_test_field_values USING btree (id)"]], "kind": "r", "persistence": "p", "pols": [["gridex_launch_platform_only_delete", true, "d", ["authenticated"], "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)", null], ["gridex_launch_platform_only_insert", true, "a", ["authenticated"], null, "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)"], ["gridex_launch_platform_only_select_restored", true, "r", ["authenticated"], "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)", null], ["gridex_launch_platform_only_update", true, "w", ["authenticated"], "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)", "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)"]], "rls": true}, "ediel_test_metering_points": {"cols": [["id", "uuid", true, "gen_random_uuid()", "", ""], ["data_set_id", "uuid", false, null, "", ""], ["test_case_code", "text", false, null, "", ""], ["metering_point_id", "text", false, null, "", ""], ["metering_method", "text", false, null, "", ""], ["reporting_frequency", "text", false, null, "", ""], ["raw", "text", false, null, "", ""], ["created_by", "uuid", false, null, "", ""], ["created_at", "timestamp with time zone", true, "now()", "", ""]], "cons": [["ediel_test_metering_points_data_set_id_fkey", "FOREIGN KEY (data_set_id) REFERENCES ediel_test_data_sets(id) ON DELETE CASCADE"], ["ediel_test_metering_points_pkey", "PRIMARY KEY (id)"]], "force": false, "idx": [["ediel_test_metering_points_pkey", "CREATE UNIQUE INDEX ediel_test_metering_points_pkey ON public.ediel_test_metering_points USING btree (id)"], ["idx_fk_ediel_test_metering_points_6771eea1b802", "CREATE INDEX idx_fk_ediel_test_metering_points_6771eea1b802 ON public.ediel_test_metering_points USING btree (data_set_id)"]], "kind": "r", "persistence": "p", "pols": [["gridex_mp_0067f3ffe150721cb5a2", true, "d", ["authenticated"], "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))", null], ["gridex_mp_0f0f98d954970d5ca886", true, "a", ["authenticated"], null, "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))"], ["gridex_mp_380ac8a3ce0e12824857", true, "w", ["authenticated"], "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))", "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))"], ["gridex_mp_be1f0adf2256732d0439", true, "r", ["authenticated"], "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))", null]], "rls": true}, "production_route_wizard_runs": {"cols": [["id", "uuid", true, "gen_random_uuid()", "", ""], ["company_id", "uuid", true, null, "", ""], ["status", "text", true, "'draft'::text", "", ""], ["communication_route_id", "uuid", false, null, "", ""], ["ediel_route_profile_id", "uuid", false, null, "", ""], ["blocker_summary", "jsonb", true, "'[]'::jsonb", "", ""], ["payload", "jsonb", true, "'{}'::jsonb", "", ""], ["created_by", "uuid", false, null, "", ""], ["created_at", "timestamp with time zone", true, "now()", "", ""]], "cons": [["production_route_wizard_runs_company_id_fkey", "FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE"], ["production_route_wizard_runs_created_by_fkey", "FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL"], ["production_route_wizard_runs_pkey", "PRIMARY KEY (id)"], ["production_route_wizard_runs_status_check", "CHECK ((status = ANY (ARRAY['draft'::text, 'validated'::text, 'created'::text, 'blocked'::text, 'failed'::text])))"]], "force": false, "idx": [["idx_fk_production_route_wizard_runs_f87bba2f2d3b", "CREATE INDEX idx_fk_production_route_wizard_runs_f87bba2f2d3b ON public.production_route_wizard_runs USING btree (created_by)"], ["production_route_wizard_runs_company_created_idx", "CREATE INDEX production_route_wizard_runs_company_created_idx ON public.production_route_wizard_runs USING btree (company_id, created_at DESC)"], ["production_route_wizard_runs_pkey", "CREATE UNIQUE INDEX production_route_wizard_runs_pkey ON public.production_route_wizard_runs USING btree (id)"]], "kind": "r", "persistence": "p", "pols": [["gridex_mp_9516a537eea7ccab7675", true, "r", ["service_role"], "(true OR (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR gridex_can_read_company(company_id)))", null], ["gridex_mp_9cdd77253fe9ac36fdd2", true, "a", ["service_role"], null, "true"], ["gridex_mp_a09c6fad0bc991f449bd", true, "w", ["service_role"], "true", "true"], ["gridex_mp_fe1e1361eed51f133c2d", true, "d", ["service_role"], "true", null], ["gridex_perf_authenticated_select_v1", true, "r", ["authenticated"], "true", null], ["tenant_lifecycle_delete_guard", false, "d", ["authenticated"], "gridex_can_write_company(company_id)", null], ["tenant_lifecycle_insert_guard", false, "a", ["authenticated"], null, "gridex_can_write_company(company_id)"], ["tenant_lifecycle_select_guard", false, "r", ["authenticated"], "(( SELECT gridex_is_current_session_allowed() AS gridex_is_current_session_allowed) AND (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN ( SELECT gridex_user_company_ids() AS gridex_user_company_ids))))", null], ["tenant_lifecycle_update_guard", false, "w", ["authenticated"], "gridex_can_write_company(company_id)", "gridex_can_write_company(company_id)"]], "rls": true}, "tenant_governance_events": {"cols": [["id", "uuid", true, "gen_random_uuid()", "", ""], ["company_id", "uuid", false, null, "", ""], ["target_user_id", "uuid", false, null, "", ""], ["actor_user_id", "uuid", false, null, "", ""], ["action", "text", true, null, "", ""], ["reason", "text", false, null, "", ""], ["metadata", "jsonb", true, "'{}'::jsonb", "", ""], ["created_at", "timestamp with time zone", true, "now()", "", ""]], "cons": [["tenant_governance_events_actor_user_id_fkey", "FOREIGN KEY (actor_user_id) REFERENCES auth.users(id) ON DELETE SET NULL"], ["tenant_governance_events_company_id_fkey", "FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE SET NULL"], ["tenant_governance_events_pkey", "PRIMARY KEY (id)"], ["tenant_governance_events_target_user_id_fkey", "FOREIGN KEY (target_user_id) REFERENCES auth.users(id) ON DELETE SET NULL"]], "force": false, "idx": [["idx_fk_tenant_governance_events_c4d557750521", "CREATE INDEX idx_fk_tenant_governance_events_c4d557750521 ON public.tenant_governance_events USING btree (actor_user_id)"], ["tenant_governance_events_company_created_idx", "CREATE INDEX tenant_governance_events_company_created_idx ON public.tenant_governance_events USING btree (company_id, created_at DESC)"], ["tenant_governance_events_pkey", "CREATE UNIQUE INDEX tenant_governance_events_pkey ON public.tenant_governance_events USING btree (id)"], ["tenant_governance_events_target_user_created_idx", "CREATE INDEX tenant_governance_events_target_user_created_idx ON public.tenant_governance_events USING btree (target_user_id, created_at DESC)"]], "kind": "r", "persistence": "p", "pols": [["gridex_mp_247fc9f35b9d981a97de", true, "a", ["authenticated"], null, "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)"], ["gridex_mp_4d84303e2aaf1d5ac937", true, "r", ["service_role"], "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN ( SELECT gridex_user_company_ids.gridex_user_company_ids\n   FROM gridex_user_company_ids() gridex_user_company_ids(gridex_user_company_ids))) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))", null], ["gridex_mp_5fe76a03929b295a61ad", true, "r", ["authenticated"], "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN ( SELECT gridex_user_company_ids.gridex_user_company_ids\n   FROM gridex_user_company_ids() gridex_user_company_ids(gridex_user_company_ids))) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))", null], ["gridex_mp_6ad783743cc3c7b88490", true, "w", ["service_role"], "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)", "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)"], ["gridex_mp_6cc07de2b8a89a40171f", true, "a", ["service_role"], null, "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)"], ["gridex_mp_7614d409a227e9f3ec60", true, "d", ["service_role"], "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)", null], ["gridex_mp_977cbcb0772afe0dcb87", true, "w", ["authenticated"], "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)", "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)"], ["gridex_mp_cc50dcc12880d3d7dfc7", true, "d", ["authenticated"], "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)", null], ["tenant_lifecycle_delete_guard", false, "d", ["authenticated"], "gridex_can_write_company(company_id)", null], ["tenant_lifecycle_insert_guard", false, "a", ["authenticated"], null, "gridex_can_write_company(company_id)"], ["tenant_lifecycle_select_guard", false, "r", ["authenticated"], "(( SELECT gridex_is_current_session_allowed() AS gridex_is_current_session_allowed) AND (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN ( SELECT gridex_user_company_ids() AS gridex_user_company_ids))))", null], ["tenant_lifecycle_update_guard", false, "w", ["authenticated"], "gridex_can_write_company(company_id)", "gridex_can_write_company(company_id)"]], "rls": true}}$p11_expected$::jsonb;
  v_triggers constant jsonb := $p11_triggers$[["customer_import_batches", "customer_import_batches_tenant_operational_guard_trg", "CREATE TRIGGER customer_import_batches_tenant_operational_guard_trg BEFORE INSERT OR UPDATE ON public.customer_import_batches FOR EACH ROW EXECUTE FUNCTION gridex_assert_company_operational_for_write()", "gridex_assert_company_operational_for_write()"], ["customer_import_batches", "gridex_audit_customer_import_batches", "CREATE TRIGGER gridex_audit_customer_import_batches AFTER INSERT OR DELETE OR UPDATE ON public.customer_import_batches FOR EACH ROW EXECUTE FUNCTION gridex_audit_critical_row_change()", "gridex_audit_critical_row_change()"], ["customer_import_batches", "gridex_history_truncate_guard", "CREATE TRIGGER gridex_history_truncate_guard BEFORE TRUNCATE ON public.customer_import_batches FOR EACH STATEMENT EXECUTE FUNCTION gridex_guard_history_truncate_v1()", "gridex_guard_history_truncate_v1()"], ["customer_import_rows", "customer_import_rows_tenant_operational_guard_trg", "CREATE TRIGGER customer_import_rows_tenant_operational_guard_trg BEFORE INSERT OR UPDATE ON public.customer_import_rows FOR EACH ROW EXECUTE FUNCTION gridex_assert_company_operational_for_write()", "gridex_assert_company_operational_for_write()"], ["customer_import_rows", "gridex_audit_customer_import_rows", "CREATE TRIGGER gridex_audit_customer_import_rows AFTER INSERT OR DELETE OR UPDATE ON public.customer_import_rows FOR EACH ROW EXECUTE FUNCTION gridex_audit_critical_row_change()", "gridex_audit_critical_row_change()"], ["customer_import_rows", "gridex_history_truncate_guard", "CREATE TRIGGER gridex_history_truncate_guard BEFORE TRUNCATE ON public.customer_import_rows FOR EACH STATEMENT EXECUTE FUNCTION gridex_guard_history_truncate_v1()", "gridex_guard_history_truncate_v1()"], ["production_route_wizard_runs", "gridex_history_truncate_guard", "CREATE TRIGGER gridex_history_truncate_guard BEFORE TRUNCATE ON public.production_route_wizard_runs FOR EACH STATEMENT EXECUTE FUNCTION gridex_guard_history_truncate_v1()", "gridex_guard_history_truncate_v1()"], ["tenant_governance_events", "gridex_history_truncate_guard", "CREATE TRIGGER gridex_history_truncate_guard BEFORE TRUNCATE ON public.tenant_governance_events FOR EACH STATEMENT EXECUTE FUNCTION gridex_guard_history_truncate_v1()", "gridex_guard_history_truncate_v1()"]]$p11_triggers$::jsonb;
  v_table text;
  v_actual jsonb;
  v_acl text;
  v_trigger jsonb;
BEGIN
  PERFORM set_config('search_path', 'public, pg_catalog', true);
  FOR v_table IN SELECT jsonb_object_keys(v_expected) LOOP
    SELECT jsonb_build_object(
 'rls', c.relrowsecurity, 'force', c.relforcerowsecurity, 'kind', c.relkind::text, 'persistence', c.relpersistence::text,
 'cols', (SELECT jsonb_agg(jsonb_build_array(a.attname, pg_catalog.format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_catalog.pg_get_expr(d.adbin, d.adrelid), a.attidentity::text, a.attgenerated::text) ORDER BY a.attnum) FROM pg_catalog.pg_attribute a LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped),
 'cons', (SELECT COALESCE(jsonb_agg(jsonb_build_array(k.conname, pg_catalog.pg_get_constraintdef(k.oid)) ORDER BY k.conname), '[]'::jsonb) FROM pg_catalog.pg_constraint k WHERE k.conrelid = c.oid),
 'idx', (SELECT COALESCE(jsonb_agg(jsonb_build_array(i.relname, pg_catalog.pg_get_indexdef(i.oid)) ORDER BY i.relname), '[]'::jsonb) FROM pg_catalog.pg_index x JOIN pg_catalog.pg_class i ON i.oid = x.indexrelid WHERE x.indrelid = c.oid),
 'pols', (SELECT COALESCE(jsonb_agg(jsonb_build_array(p.polname, p.polpermissive, p.polcmd::text, (SELECT jsonb_agg(CASE WHEN r = 0 THEN 'public' ELSE pg_catalog.pg_get_userbyid(r)::text END ORDER BY 1) FROM unnest(p.polroles) r), pg_catalog.pg_get_expr(p.polqual, p.polrelid), pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid)) ORDER BY p.polname), '[]'::jsonb) FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid)
), c.relacl::text
      INTO v_actual, v_acl
      FROM pg_catalog.pg_class c
     WHERE c.oid = to_regclass('public.' || v_table);
    IF v_actual IS DISTINCT FROM v_expected -> v_table THEN
      RAISE EXCEPTION 'p11_capture_active_legacy_tables_definition_mismatch: %', v_table
        USING DETAIL = v_actual::text;
    END IF;
    IF v_acl IS DISTINCT FROM '{postgres=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}'
       AND v_acl IS DISTINCT FROM '{postgres=arwdDxtm/postgres,authenticated=arwd/postgres,service_role=arwdDxtm/postgres}' THEN
      RAISE EXCEPTION 'p11_capture_active_legacy_tables_acl_mismatch: % %', v_table, v_acl;
    END IF;
    IF (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid = to_regclass('public.' || v_table)) <> 'postgres' THEN
      RAISE EXCEPTION 'p11_capture_active_legacy_tables_owner_mismatch: %', v_table;
    END IF;
    -- Inga andra icke-interna triggrar än produktionens.
    IF EXISTS (
      SELECT FROM pg_trigger g
       WHERE g.tgrelid = to_regclass('public.' || v_table) AND NOT g.tgisinternal
         AND NOT EXISTS (SELECT FROM jsonb_array_elements(v_triggers) e
                          WHERE e->>0 = v_table AND e->>1 = g.tgname AND e->>2 = pg_get_triggerdef(g.oid))) THEN
      RAISE EXCEPTION 'p11_capture_active_legacy_tables_trigger_mismatch: %', v_table;
    END IF;
  END LOOP;
  -- Varje produktionstrigger vars funktion finns ska finnas.
  FOR v_trigger IN SELECT * FROM jsonb_array_elements(v_triggers) LOOP
    IF to_regprocedure('public.' || (v_trigger->>3)) IS NOT NULL AND NOT EXISTS (
      SELECT FROM pg_trigger g
       WHERE g.tgrelid = to_regclass('public.' || (v_trigger->>0)) AND g.tgname = v_trigger->>1
         AND pg_get_triggerdef(g.oid) = v_trigger->>2) THEN
      RAISE EXCEPTION 'p11_capture_active_legacy_tables_trigger_missing: % %', v_trigger->>0, v_trigger->>1;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM public.platform_table_classification
       WHERE table_name IN (SELECT jsonb_object_keys(v_expected))) <> 10 THEN
    RAISE EXCEPTION 'p11_capture_active_legacy_tables_classification_missing';
  END IF;
END
$p11_capture_verify$;
