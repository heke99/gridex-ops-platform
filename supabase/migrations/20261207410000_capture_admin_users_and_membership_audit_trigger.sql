-- Fångar databasobjekt som finns i produktionen men saknas i supabase/migrations (uppföljning av P11 och
-- 20261207400000_capture_white_label_tables.sql).
--
-- 1. public.admin_users (plattformsadministratörer, platform_shared). Tabellen skapas i dag bara av
--    supabase/bootstrap/20260522_admin_users_foundation.sql (replay-förutsättning), aldrig av en migration,
--    och klassningsraden i platform_table_classification finns bara i produktionen.
-- 2. Triggern gridex_audit_company_memberships på public.company_memberships. 20260520/20260522 skapar den
--    dynamiskt bara när public.audit_logs redan finns; i kedjan (staging, schema.sql) saknas därför både
--    gridex_audit_critical_row_change() och triggern, medan produktionen har båda.
--
-- Produktion: no-op (kontrollerat read-only 2026-12-05). Varje objekt skapas bara när det saknas; finns det
-- krävs exakt produktionens katalogdefinition (kolumner, constraints, index, RLS, policyer, ACL, ägare,
-- triggrar, funktionskroppens sha256) och avvikelse avbryter i stället för att skriva över.
-- Tillåtna, uppmätta varianter: policyn gridex_mp_cd63f76a9f5fb0840c32 har i produktionen ett redundant
-- OR-led (user_id = auth.uid() OR plattformsadmin) som bootstrap-kedjan saknar; uttrycken är logiskt
-- ekvivalenta. ACL för authenticated är SELECT (+MAINTAIN i produktion/kedja); nyinstallation får bara
-- SELECT. authenticated får aldrig INSERT/UPDATE/DELETE/TRUNCATE; anon och PUBLIC inget.
-- Granskningstriggern på company_memberships skapas bara när gridex_audit_critical_row_change() finns
-- (samma mönster som P11). Funktionen själv och de övriga 39 gridex_audit_*-triggrarna ingår inte här.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $au_prerequisites$
BEGIN
  IF to_regclass('public.company_memberships') IS NULL
     OR to_regclass('public.platform_table_classification') IS NULL
     OR to_regprocedure('public.gridex_user_is_platform_admin()') IS NULL
     OR to_regprocedure('auth.uid()') IS NULL OR to_regprocedure('auth.role()') IS NULL THEN
    RAISE EXCEPTION 'admin_capture_prerequisites_missing';
  END IF;
END
$au_prerequisites$;

DO $au_create$
BEGIN
  PERFORM set_config('search_path', 'public, pg_catalog', true);

  IF to_regclass('public.admin_users') IS NULL THEN
    CREATE TABLE public.admin_users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    role text DEFAULT 'admin'::text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid
    );
    ALTER TABLE public.admin_users ADD CONSTRAINT admin_users_pkey PRIMARY KEY (id);
    CREATE INDEX gridex_perf_admin_users_user_active_role_idx ON public.admin_users USING btree (user_id, is_active, role);
    CREATE INDEX idx_admin_users_active_role ON public.admin_users USING btree (user_id, role, is_active);
    CREATE UNIQUE INDEX ux_admin_users_user_id ON public.admin_users USING btree (user_id) WHERE (user_id IS NOT NULL);
    ALTER TABLE public.admin_users OWNER TO postgres;
    ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.admin_users FROM PUBLIC, anon, authenticated, service_role;
    GRANT SELECT ON TABLE public.admin_users TO authenticated;
    GRANT ALL ON TABLE public.admin_users TO service_role;
    CREATE POLICY gridex_mp_1fcc0e73eeb9239c6b06 ON public.admin_users AS PERMISSIVE FOR UPDATE TO authenticated
      USING (((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)))
      WITH CHECK (((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_46eaeb19ac8302d87cb3 ON public.admin_users AS PERMISSIVE FOR INSERT TO service_role
      WITH CHECK (((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_5cd4177fbf3208e05ad1 ON public.admin_users AS PERMISSIVE FOR UPDATE TO service_role
      USING (((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)))
      WITH CHECK (((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_66097813d801566ed1df ON public.admin_users AS PERMISSIVE FOR SELECT TO service_role
      USING (((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))));
    CREATE POLICY gridex_mp_8aaa21b8abd6af26ad80 ON public.admin_users AS PERMISSIVE FOR DELETE TO authenticated
      USING (((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_cc9dbef990a8c1626e2b ON public.admin_users AS PERMISSIVE FOR DELETE TO service_role
      USING (((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_cd63f76a9f5fb0840c32 ON public.admin_users AS PERMISSIVE FOR SELECT TO authenticated
      USING (((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)) OR ((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)) OR (user_id = ( SELECT auth.uid() AS uid))));
    CREATE POLICY gridex_mp_dd8c5a9347c0d6c4443c ON public.admin_users AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK (((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
  END IF;

  IF to_regprocedure('public.gridex_audit_admin_users_change()') IS NOT NULL
     AND NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid = 'public.admin_users'::regclass
                      AND tgname = 'trg_admin_users_audit_events') THEN
    CREATE TRIGGER trg_admin_users_audit_events AFTER INSERT OR DELETE OR UPDATE ON public.admin_users
      FOR EACH ROW EXECUTE FUNCTION gridex_audit_admin_users_change();
  END IF;

  IF to_regprocedure('public.gridex_audit_critical_row_change()') IS NOT NULL
     AND NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid = 'public.company_memberships'::regclass
                      AND tgname = 'gridex_audit_company_memberships') THEN
    CREATE TRIGGER gridex_audit_company_memberships AFTER INSERT OR DELETE OR UPDATE ON public.company_memberships
      FOR EACH ROW EXECUTE FUNCTION gridex_audit_critical_row_change();
  END IF;
END
$au_create$;

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('admin_users', 'platform_shared', 'Seeded from observed schema shape during the 2026-09-02 tenant isolation remediation.', NULL, 'migration:platform_table_classification')
ON CONFLICT (table_name) DO NOTHING;

DO $au_verify$
DECLARE
  v_expected constant jsonb := $au_expected${"cols": [["id", "uuid", true, "gen_random_uuid()", "", ""], ["user_id", "uuid", true, null, "", ""], ["role", "text", true, "'admin'::text", "", ""], ["is_active", "boolean", true, "true", "", ""], ["metadata", "jsonb", true, "'{}'::jsonb", "", ""], ["created_at", "timestamp with time zone", true, "now()", "", ""], ["updated_at", "timestamp with time zone", true, "now()", "", ""], ["created_by", "uuid", false, null, "", ""], ["updated_by", "uuid", false, null, "", ""]], "cons": [["admin_users_pkey", "PRIMARY KEY (id)"]], "force": false, "idx": [["admin_users_pkey", "CREATE UNIQUE INDEX admin_users_pkey ON public.admin_users USING btree (id)"], ["gridex_perf_admin_users_user_active_role_idx", "CREATE INDEX gridex_perf_admin_users_user_active_role_idx ON public.admin_users USING btree (user_id, is_active, role)"], ["idx_admin_users_active_role", "CREATE INDEX idx_admin_users_active_role ON public.admin_users USING btree (user_id, role, is_active)"], ["ux_admin_users_user_id", "CREATE UNIQUE INDEX ux_admin_users_user_id ON public.admin_users USING btree (user_id) WHERE (user_id IS NOT NULL)"]], "kind": "r", "persistence": "p", "pols": [["gridex_mp_1fcc0e73eeb9239c6b06", true, "w", ["authenticated"], "((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))", "((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))"], ["gridex_mp_46eaeb19ac8302d87cb3", true, "a", ["service_role"], null, "((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))"], ["gridex_mp_5cd4177fbf3208e05ad1", true, "w", ["service_role"], "((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))", "((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))"], ["gridex_mp_66097813d801566ed1df", true, "r", ["service_role"], "((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)))", null], ["gridex_mp_8aaa21b8abd6af26ad80", true, "d", ["authenticated"], "((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))", null], ["gridex_mp_cc9dbef990a8c1626e2b", true, "d", ["service_role"], "((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))", null], ["gridex_mp_cd63f76a9f5fb0840c32", true, "r", ["authenticated"], "((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)) OR ((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)) OR (user_id = ( SELECT auth.uid() AS uid)))", null], ["gridex_mp_dd8c5a9347c0d6c4443c", true, "a", ["authenticated"], null, "((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))"]], "rls": true}$au_expected$;
  v_replay_select_qual constant text := $au_q$((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)) OR (user_id = ( SELECT auth.uid() AS uid)))$au_q$;
  v_prod_select_qual constant text := $au_q$((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)) OR ((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)) OR (user_id = ( SELECT auth.uid() AS uid)))$au_q$;
  v_actual jsonb;
  v_acl text;
  v_triggers jsonb;
BEGIN
  PERFORM set_config('search_path', 'public, pg_catalog', true);
  SELECT jsonb_build_object(
    'rls', c.relrowsecurity, 'force', c.relforcerowsecurity, 'kind', c.relkind::text, 'persistence', c.relpersistence::text,
    'cols', (SELECT jsonb_agg(jsonb_build_array(a.attname, pg_catalog.format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_catalog.pg_get_expr(d.adbin, d.adrelid), a.attidentity::text, a.attgenerated::text) ORDER BY a.attnum) FROM pg_catalog.pg_attribute a LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped),
    'cons', (SELECT COALESCE(jsonb_agg(jsonb_build_array(k.conname, pg_catalog.pg_get_constraintdef(k.oid)) ORDER BY k.conname), '[]'::jsonb) FROM pg_catalog.pg_constraint k WHERE k.conrelid = c.oid),
    'idx', (SELECT COALESCE(jsonb_agg(jsonb_build_array(i.relname, pg_catalog.pg_get_indexdef(i.oid)) ORDER BY i.relname), '[]'::jsonb) FROM pg_catalog.pg_index x JOIN pg_catalog.pg_class i ON i.oid = x.indexrelid WHERE x.indrelid = c.oid),
    'pols', (SELECT COALESCE(jsonb_agg(jsonb_build_array(p.polname, p.polpermissive, p.polcmd::text, (SELECT jsonb_agg(n ORDER BY n) FROM (SELECT CASE WHEN r = 0 THEN 'public' ELSE pg_catalog.pg_get_userbyid(r)::text END AS n FROM unnest(p.polroles) r) s),
               CASE WHEN p.polname = 'gridex_mp_cd63f76a9f5fb0840c32' AND pg_catalog.pg_get_expr(p.polqual, p.polrelid) = v_replay_select_qual
                    THEN v_prod_select_qual ELSE pg_catalog.pg_get_expr(p.polqual, p.polrelid) END,
               pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid)) ORDER BY p.polname), '[]'::jsonb) FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid)
  ), c.relacl::text,
  (SELECT COALESCE(jsonb_agg(jsonb_build_array(g.tgname, pg_catalog.pg_get_triggerdef(g.oid), g.tgenabled::text) ORDER BY g.tgname), '[]'::jsonb) FROM pg_catalog.pg_trigger g WHERE g.tgrelid = c.oid AND NOT g.tgisinternal)
    INTO v_actual, v_acl, v_triggers
    FROM pg_catalog.pg_class c
   WHERE c.oid = to_regclass('public.admin_users');
  IF v_actual IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION 'admin_capture_definition_mismatch: admin_users' USING DETAIL = v_actual::text;
  END IF;
  IF v_acl IS DISTINCT FROM '{postgres=arwdDxtm/postgres,authenticated=rm/postgres,service_role=arwdDxtm/postgres}'
     AND v_acl IS DISTINCT FROM '{postgres=arwdDxtm/postgres,authenticated=r/postgres,service_role=arwdDxtm/postgres}' THEN
    RAISE EXCEPTION 'admin_capture_acl_mismatch: admin_users %', v_acl;
  END IF;
  IF (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid = 'public.admin_users'::regclass) <> 'postgres' THEN
    RAISE EXCEPTION 'admin_capture_owner_mismatch: admin_users';
  END IF;
  IF v_triggers IS DISTINCT FROM (CASE WHEN to_regprocedure('public.gridex_audit_admin_users_change()') IS NULL THEN '[]'::jsonb
       ELSE '[["trg_admin_users_audit_events", "CREATE TRIGGER trg_admin_users_audit_events AFTER INSERT OR DELETE OR UPDATE ON public.admin_users FOR EACH ROW EXECUTE FUNCTION gridex_audit_admin_users_change()", "O"]]'::jsonb END) THEN
    RAISE EXCEPTION 'admin_capture_trigger_mismatch: admin_users' USING DETAIL = v_triggers::text;
  END IF;
  IF to_regprocedure('public.gridex_audit_admin_users_change()') IS NOT NULL AND NOT EXISTS (
       SELECT FROM pg_proc p WHERE p.oid = to_regprocedure('public.gridex_audit_admin_users_change()')
          AND p.prosecdef AND pg_get_userbyid(p.proowner) = 'postgres'
          AND p.proconfig = ARRAY['search_path=public, auth, extensions']
          AND encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = 'a1e15b67adcf0a74a4bb648ba978c0b1c7aeddaa022a58f41d6a2dd9fbbff659'
          AND NOT EXISTS (SELECT FROM aclexplode(p.proacl) a WHERE a.privilege_type = 'EXECUTE'
                           AND a.grantee NOT IN (p.proowner, 'service_role'::regrole))) THEN
    RAISE EXCEPTION 'admin_capture_audit_function_mismatch: gridex_audit_admin_users_change';
  END IF;
  IF (SELECT kind FROM public.platform_table_classification WHERE table_name = 'admin_users') IS DISTINCT FROM 'platform_shared' THEN
    RAISE EXCEPTION 'admin_capture_classification_mismatch: admin_users';
  END IF;

  IF to_regprocedure('public.gridex_audit_critical_row_change()') IS NOT NULL THEN
    IF NOT EXISTS (
         SELECT FROM pg_proc p WHERE p.oid = to_regprocedure('public.gridex_audit_critical_row_change()')
            AND p.prosecdef AND pg_get_userbyid(p.proowner) = 'postgres'
            AND p.proconfig = ARRAY['search_path=public, auth, extensions']
            AND encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = 'c83228b7722adb500cb341597f174afeaf88e97cc5511acaf2e190a8c8ec812c'
            AND NOT EXISTS (SELECT FROM aclexplode(p.proacl) a WHERE a.privilege_type = 'EXECUTE'
                             AND a.grantee NOT IN (p.proowner, 'service_role'::regrole))) THEN
      RAISE EXCEPTION 'admin_capture_audit_function_mismatch: gridex_audit_critical_row_change';
    END IF;
    IF NOT EXISTS (
         SELECT FROM pg_trigger g WHERE g.tgrelid = 'public.company_memberships'::regclass
            AND g.tgname = 'gridex_audit_company_memberships' AND g.tgenabled = 'O'
            AND pg_get_triggerdef(g.oid) = 'CREATE TRIGGER gridex_audit_company_memberships AFTER INSERT OR DELETE OR UPDATE ON public.company_memberships FOR EACH ROW EXECUTE FUNCTION gridex_audit_critical_row_change()') THEN
      RAISE EXCEPTION 'admin_capture_membership_trigger_mismatch';
    END IF;
  END IF;
END
$au_verify$;
