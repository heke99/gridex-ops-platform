-- White-label-tabellerna under versionsstyrning (uppföljning av P11, docs/database/p11-legacy-objects.md).
--
-- white_label_platforms, white_label_platform_memberships, kolumnen companies.white_label_platform_id
-- (FK companies_white_label_platform_id_fkey, index companies_white_label_platform_idx) och
-- hjälpfunktionen gridex_user_has_white_label_admin_membership(uuid) fanns bara i produktionen.
-- Koden använder dem (app/admin/platform/white-labels/*, lib/analytics/customerPortfolio.ts,
-- lib/ediel/actorTesting.ts, gridex_assign_company_to_whitelabel, gridex_whitelabel_portfolio_overview),
-- men kedjan skapade dem aldrig; 20260829194612 och 20261003130000 hoppar över sina delar när de saknas.
--
-- Produktion och staging: no-op. Varje objekt skapas bara när det saknas. Finns det krävs exakt
-- produktionens katalogdefinition (fångad read-only 2026-12-05: kolumner, constraints, index, RLS,
-- policyer, ACL, ägare, funktionskropp); avvikelse avbryter i stället för att skriva över.
-- Nyinstallation: produktionens definition. Avsiktliga skillnader: authenticated får bara
-- SELECT/INSERT/UPDATE/DELETE (inte TRUNCATE m.fl., jfr P9); policyroller som bara finns i Supabase
-- (authenticator, dashboard_user, supabase_privileged_role) tas med när rollerna finns.
-- Läsregler (oförändrade): plattform läses av plattformsadmin eller aktiv medlem; medlemskap läses av
-- plattformsadmin, användaren själv eller owner/admin på samma plattform; skrivning bara plattformsadmin.
-- Triggern gridex_guard_company_white_label_platform skapas när funktionen finns och triggern saknas.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $wl_prerequisites$
BEGIN
  IF to_regclass('public.companies') IS NULL OR to_regclass('auth.users') IS NULL
     OR to_regclass('public.platform_table_classification') IS NULL
     OR to_regprocedure('public.gridex_user_is_platform_admin()') IS NULL
     OR to_regprocedure('auth.uid()') IS NULL THEN
    RAISE EXCEPTION 'white_label_capture_prerequisites_missing';
  END IF;
END
$wl_prerequisites$;

DO $wl_create$
BEGIN
  PERFORM set_config('search_path', 'public, pg_catalog', true);

  IF to_regclass('public.white_label_platforms') IS NULL THEN
    CREATE TABLE public.white_label_platforms (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    slug text,
    status text DEFAULT 'active'::text NOT NULL,
    support_email text,
    billing_email text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
    );
    ALTER TABLE public.white_label_platforms ADD CONSTRAINT white_label_platforms_pkey PRIMARY KEY (id);
    ALTER TABLE public.white_label_platforms ADD CONSTRAINT white_label_platforms_slug_key UNIQUE (slug);
    ALTER TABLE public.white_label_platforms ADD CONSTRAINT white_label_platforms_status_check CHECK ((status = ANY (ARRAY['active'::text, 'paused'::text, 'suspended'::text, 'archived'::text])));
    ALTER TABLE public.white_label_platforms ADD CONSTRAINT white_label_platforms_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;
    CREATE INDEX idx_fk_white_label_platforms_bf780ac1a2ca ON public.white_label_platforms USING btree (created_by);
    CREATE INDEX white_label_platforms_status_idx ON public.white_label_platforms USING btree (status, created_at DESC);
    ALTER TABLE public.white_label_platforms OWNER TO postgres;
    ALTER TABLE public.white_label_platforms ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.white_label_platforms FROM PUBLIC, anon, authenticated, service_role;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.white_label_platforms TO authenticated;
    GRANT ALL ON TABLE public.white_label_platforms TO service_role;
  END IF;

  IF to_regclass('public.white_label_platform_memberships') IS NULL THEN
    CREATE TABLE public.white_label_platform_memberships (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    white_label_platform_id uuid NOT NULL,
    user_id uuid NOT NULL,
    membership_role text DEFAULT 'admin'::text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    invited_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
    );
    ALTER TABLE public.white_label_platform_memberships ADD CONSTRAINT white_label_platform_memberships_pkey PRIMARY KEY (id);
    ALTER TABLE public.white_label_platform_memberships ADD CONSTRAINT white_label_platform_memberships_user_key UNIQUE (white_label_platform_id, user_id);
    ALTER TABLE public.white_label_platform_memberships ADD CONSTRAINT white_label_platform_memberships_role_check CHECK ((membership_role = ANY (ARRAY['owner'::text, 'admin'::text, 'viewer'::text])));
    ALTER TABLE public.white_label_platform_memberships ADD CONSTRAINT white_label_platform_memberships_status_check CHECK ((status = ANY (ARRAY['active'::text, 'invited'::text, 'disabled'::text, 'removed'::text])));
    ALTER TABLE public.white_label_platform_memberships ADD CONSTRAINT white_label_platform_memberships_white_label_platform_id_fkey FOREIGN KEY (white_label_platform_id) REFERENCES white_label_platforms(id) ON DELETE CASCADE;
    ALTER TABLE public.white_label_platform_memberships ADD CONSTRAINT white_label_platform_memberships_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
    ALTER TABLE public.white_label_platform_memberships ADD CONSTRAINT white_label_platform_memberships_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES auth.users(id) ON DELETE SET NULL;
    CREATE INDEX idx_fk_white_label_platform_membershi_ead75c91aa8d ON public.white_label_platform_memberships USING btree (invited_by);
    CREATE INDEX white_label_platform_memberships_platform_idx ON public.white_label_platform_memberships USING btree (white_label_platform_id, status);
    CREATE INDEX white_label_platform_memberships_user_idx ON public.white_label_platform_memberships USING btree (user_id, status);
    ALTER TABLE public.white_label_platform_memberships OWNER TO postgres;
    ALTER TABLE public.white_label_platform_memberships ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.white_label_platform_memberships FROM PUBLIC, anon, authenticated, service_role;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.white_label_platform_memberships TO authenticated;
    GRANT ALL ON TABLE public.white_label_platform_memberships TO service_role;
  END IF;

  -- Hjälpfunktionen (SECURITY DEFINER, bryter policyrekursionen; samma kropp som 20260829194612).
  IF to_regprocedure('public.gridex_user_has_white_label_admin_membership(uuid)') IS NULL THEN
    CREATE FUNCTION public.gridex_user_has_white_label_admin_membership(p_white_label_platform_id uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public', 'auth', 'pg_temp'
    AS $wl_fn$
  select exists (
    select 1
    from public.white_label_platform_memberships m
    where m.white_label_platform_id = p_white_label_platform_id
      and m.user_id = auth.uid()
      and m.status = 'active'
      and m.membership_role in ('owner', 'admin')
  );
$wl_fn$;
    ALTER FUNCTION public.gridex_user_has_white_label_admin_membership(uuid) OWNER TO postgres;
    REVOKE ALL ON FUNCTION public.gridex_user_has_white_label_admin_membership(uuid) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.gridex_user_has_white_label_admin_membership(uuid) TO authenticated, service_role;
  END IF;

  IF NOT EXISTS (SELECT FROM pg_policy WHERE polrelid = 'public.white_label_platforms'::regclass) THEN
    CREATE POLICY gridex_mp_0a627e4ff0a84d95b0ca ON public.white_label_platforms AS PERMISSIVE FOR SELECT TO authenticated
      USING ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (EXISTS ( SELECT 1
   FROM white_label_platform_memberships wlm
  WHERE ((wlm.white_label_platform_id = white_label_platforms.id) AND (wlm.user_id = ( SELECT auth.uid() AS uid)) AND (wlm.status = 'active'::text)))) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_391eae4c76d71c19230a ON public.white_label_platforms AS PERMISSIVE FOR INSERT TO service_role
      WITH CHECK (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_mp_771afb7d8e4840f8f9a1 ON public.white_label_platforms AS PERMISSIVE FOR UPDATE TO service_role
      USING (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))
      WITH CHECK (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_mp_c1132a0798025fef1ff6 ON public.white_label_platforms AS PERMISSIVE FOR DELETE TO authenticated
      USING (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_mp_c8fed374f8250c8f69d3 ON public.white_label_platforms AS PERMISSIVE FOR UPDATE TO authenticated
      USING (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))
      WITH CHECK (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_mp_d016eba457bca66775e4 ON public.white_label_platforms AS PERMISSIVE FOR DELETE TO service_role
      USING (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_mp_d659d724e8e9b6c07470 ON public.white_label_platforms AS PERMISSIVE FOR SELECT TO service_role
      USING ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (EXISTS ( SELECT 1
   FROM white_label_platform_memberships wlm
  WHERE ((wlm.white_label_platform_id = white_label_platforms.id) AND (wlm.user_id = ( SELECT auth.uid() AS uid)) AND (wlm.status = 'active'::text)))) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)));
    CREATE POLICY gridex_mp_f47cce367ce3cf0fc59a ON public.white_label_platforms AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
  END IF;
  IF NOT EXISTS (SELECT FROM pg_policy WHERE polrelid = 'public.white_label_platform_memberships'::regclass) THEN
    CREATE POLICY gridex_mp_01b8379c9889205cf0ca ON public.white_label_platform_memberships AS PERMISSIVE FOR INSERT TO service_role
      WITH CHECK (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_mp_12a427e174518f47049d ON public.white_label_platform_memberships AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_mp_451a6d8219b37f31faef ON public.white_label_platform_memberships AS PERMISSIVE FOR DELETE TO authenticated
      USING (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_mp_a2c79b6899fab09477de ON public.white_label_platform_memberships AS PERMISSIVE FOR UPDATE TO service_role
      USING (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))
      WITH CHECK (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_mp_a5fcf942276a017a5351 ON public.white_label_platform_memberships AS PERMISSIVE FOR DELETE TO service_role
      USING (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    CREATE POLICY gridex_mp_dabd0b207ba306c666d2 ON public.white_label_platform_memberships AS PERMISSIVE FOR UPDATE TO authenticated
      USING (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))
      WITH CHECK (( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin));
    EXECUTE format($wl_pol$    CREATE POLICY white_label_platform_memberships_select_v2 ON public.white_label_platform_memberships AS PERMISSIVE FOR SELECT TO %s
      USING ((( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (user_id = ( SELECT auth.uid() AS uid)) OR gridex_user_has_white_label_admin_membership(white_label_platform_id)));$wl_pol$, (SELECT string_agg(quote_ident(r), ', ' ORDER BY r) FROM unnest(ARRAY['anon', 'authenticated', 'authenticator', 'dashboard_user', 'service_role', 'supabase_privileged_role']) r WHERE r IN ('anon','authenticated','service_role') OR EXISTS (SELECT FROM pg_roles x WHERE x.rolname = r)));
  END IF;

  IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'public.companies'::regclass
                  AND attname = 'white_label_platform_id' AND NOT attisdropped) THEN
    ALTER TABLE public.companies ADD COLUMN white_label_platform_id uuid;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'public.companies'::regclass
                  AND conname = 'companies_white_label_platform_id_fkey') THEN
    ALTER TABLE public.companies ADD CONSTRAINT companies_white_label_platform_id_fkey
      FOREIGN KEY (white_label_platform_id) REFERENCES white_label_platforms(id) ON DELETE SET NULL;
  END IF;
  IF to_regclass('public.companies_white_label_platform_idx') IS NULL THEN
    CREATE INDEX companies_white_label_platform_idx ON public.companies USING btree (white_label_platform_id);
  END IF;
  IF to_regprocedure('public.gridex_guard_company_white_label_platform()') IS NOT NULL
     AND NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid = 'public.companies'::regclass
                      AND tgname = 'gridex_guard_company_white_label_platform') THEN
    CREATE TRIGGER gridex_guard_company_white_label_platform BEFORE UPDATE OF white_label_platform_id ON public.companies
      FOR EACH ROW EXECUTE FUNCTION gridex_guard_company_white_label_platform();
  END IF;
END
$wl_create$;

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES
  ('white_label_platforms', 'platform_shared', 'Seeded from observed schema shape during the 2026-09-02 tenant isolation remediation.', NULL, 'migration:platform_table_classification'),
  ('white_label_platform_memberships', 'platform_shared', 'Seeded from observed schema shape during the 2026-09-02 tenant isolation remediation.', NULL, 'migration:platform_table_classification')
ON CONFLICT (table_name) DO NOTHING;

DO $wl_verify$
DECLARE
  v_expected constant jsonb := $wl_expected${"white_label_platform_memberships": {"cols": [["id", "uuid", true, "gen_random_uuid()", "", ""], ["white_label_platform_id", "uuid", true, null, "", ""], ["user_id", "uuid", true, null, "", ""], ["membership_role", "text", true, "'admin'::text", "", ""], ["status", "text", true, "'active'::text", "", ""], ["invited_by", "uuid", false, null, "", ""], ["created_at", "timestamp with time zone", true, "now()", "", ""], ["updated_at", "timestamp with time zone", true, "now()", "", ""], ["metadata", "jsonb", true, "'{}'::jsonb", "", ""]], "cons": [["white_label_platform_memberships_invited_by_fkey", "FOREIGN KEY (invited_by) REFERENCES auth.users(id) ON DELETE SET NULL"], ["white_label_platform_memberships_pkey", "PRIMARY KEY (id)"], ["white_label_platform_memberships_role_check", "CHECK ((membership_role = ANY (ARRAY['owner'::text, 'admin'::text, 'viewer'::text])))"], ["white_label_platform_memberships_status_check", "CHECK ((status = ANY (ARRAY['active'::text, 'invited'::text, 'disabled'::text, 'removed'::text])))"], ["white_label_platform_memberships_user_id_fkey", "FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE"], ["white_label_platform_memberships_user_key", "UNIQUE (white_label_platform_id, user_id)"], ["white_label_platform_memberships_white_label_platform_id_fkey", "FOREIGN KEY (white_label_platform_id) REFERENCES white_label_platforms(id) ON DELETE CASCADE"]], "force": false, "idx": [["idx_fk_white_label_platform_membershi_ead75c91aa8d", "CREATE INDEX idx_fk_white_label_platform_membershi_ead75c91aa8d ON public.white_label_platform_memberships USING btree (invited_by)"], ["white_label_platform_memberships_pkey", "CREATE UNIQUE INDEX white_label_platform_memberships_pkey ON public.white_label_platform_memberships USING btree (id)"], ["white_label_platform_memberships_platform_idx", "CREATE INDEX white_label_platform_memberships_platform_idx ON public.white_label_platform_memberships USING btree (white_label_platform_id, status)"], ["white_label_platform_memberships_user_idx", "CREATE INDEX white_label_platform_memberships_user_idx ON public.white_label_platform_memberships USING btree (user_id, status)"], ["white_label_platform_memberships_user_key", "CREATE UNIQUE INDEX white_label_platform_memberships_user_key ON public.white_label_platform_memberships USING btree (white_label_platform_id, user_id)"]], "kind": "r", "persistence": "p", "pols": [["gridex_mp_01b8379c9889205cf0ca", true, "a", ["service_role"], null, "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)"], ["gridex_mp_12a427e174518f47049d", true, "a", ["authenticated"], null, "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)"], ["gridex_mp_451a6d8219b37f31faef", true, "d", ["authenticated"], "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)", null], ["gridex_mp_a2c79b6899fab09477de", true, "w", ["service_role"], "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)", "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)"], ["gridex_mp_a5fcf942276a017a5351", true, "d", ["service_role"], "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)", null], ["gridex_mp_dabd0b207ba306c666d2", true, "w", ["authenticated"], "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)", "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)"], ["white_label_platform_memberships_select_v2", true, "r", ["anon", "authenticated", "authenticator", "dashboard_user", "service_role", "supabase_privileged_role"], "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (user_id = ( SELECT auth.uid() AS uid)) OR gridex_user_has_white_label_admin_membership(white_label_platform_id))", null]], "rls": true}, "white_label_platforms": {"cols": [["id", "uuid", true, "gen_random_uuid()", "", ""], ["name", "text", true, null, "", ""], ["slug", "text", false, null, "", ""], ["status", "text", true, "'active'::text", "", ""], ["support_email", "text", false, null, "", ""], ["billing_email", "text", false, null, "", ""], ["metadata", "jsonb", true, "'{}'::jsonb", "", ""], ["created_by", "uuid", false, null, "", ""], ["created_at", "timestamp with time zone", true, "now()", "", ""], ["updated_at", "timestamp with time zone", true, "now()", "", ""]], "cons": [["white_label_platforms_created_by_fkey", "FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL"], ["white_label_platforms_pkey", "PRIMARY KEY (id)"], ["white_label_platforms_slug_key", "UNIQUE (slug)"], ["white_label_platforms_status_check", "CHECK ((status = ANY (ARRAY['active'::text, 'paused'::text, 'suspended'::text, 'archived'::text])))"]], "force": false, "idx": [["idx_fk_white_label_platforms_bf780ac1a2ca", "CREATE INDEX idx_fk_white_label_platforms_bf780ac1a2ca ON public.white_label_platforms USING btree (created_by)"], ["white_label_platforms_pkey", "CREATE UNIQUE INDEX white_label_platforms_pkey ON public.white_label_platforms USING btree (id)"], ["white_label_platforms_slug_key", "CREATE UNIQUE INDEX white_label_platforms_slug_key ON public.white_label_platforms USING btree (slug)"], ["white_label_platforms_status_idx", "CREATE INDEX white_label_platforms_status_idx ON public.white_label_platforms USING btree (status, created_at DESC)"]], "kind": "r", "persistence": "p", "pols": [["gridex_mp_0a627e4ff0a84d95b0ca", true, "r", ["authenticated"], "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (EXISTS ( SELECT 1\n   FROM white_label_platform_memberships wlm\n  WHERE ((wlm.white_label_platform_id = white_label_platforms.id) AND (wlm.user_id = ( SELECT auth.uid() AS uid)) AND (wlm.status = 'active'::text)))) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))", null], ["gridex_mp_391eae4c76d71c19230a", true, "a", ["service_role"], null, "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)"], ["gridex_mp_771afb7d8e4840f8f9a1", true, "w", ["service_role"], "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)", "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)"], ["gridex_mp_c1132a0798025fef1ff6", true, "d", ["authenticated"], "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)", null], ["gridex_mp_c8fed374f8250c8f69d3", true, "w", ["authenticated"], "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)", "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)"], ["gridex_mp_d016eba457bca66775e4", true, "d", ["service_role"], "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)", null], ["gridex_mp_d659d724e8e9b6c07470", true, "r", ["service_role"], "(( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (EXISTS ( SELECT 1\n   FROM white_label_platform_memberships wlm\n  WHERE ((wlm.white_label_platform_id = white_label_platforms.id) AND (wlm.user_id = ( SELECT auth.uid() AS uid)) AND (wlm.status = 'active'::text)))) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin))", null], ["gridex_mp_f47cce367ce3cf0fc59a", true, "a", ["authenticated"], null, "( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)"]], "rls": true}}$wl_expected$;
  v_table text;
  v_actual jsonb;
  v_want jsonb;
  v_acl text;
BEGIN
  PERFORM set_config('search_path', 'public, pg_catalog', true);
  FOR v_table IN SELECT jsonb_object_keys(v_expected) LOOP
    SELECT jsonb_build_object(
      'rls', c.relrowsecurity, 'force', c.relforcerowsecurity, 'kind', c.relkind::text, 'persistence', c.relpersistence::text,
      'cols', (SELECT jsonb_agg(jsonb_build_array(a.attname, pg_catalog.format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_catalog.pg_get_expr(d.adbin, d.adrelid), a.attidentity::text, a.attgenerated::text) ORDER BY a.attnum) FROM pg_catalog.pg_attribute a LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped),
      'cons', (SELECT COALESCE(jsonb_agg(jsonb_build_array(k.conname, pg_catalog.pg_get_constraintdef(k.oid)) ORDER BY k.conname), '[]'::jsonb) FROM pg_catalog.pg_constraint k WHERE k.conrelid = c.oid),
      'idx', (SELECT COALESCE(jsonb_agg(jsonb_build_array(i.relname, pg_catalog.pg_get_indexdef(i.oid)) ORDER BY i.relname), '[]'::jsonb) FROM pg_catalog.pg_index x JOIN pg_catalog.pg_class i ON i.oid = x.indexrelid WHERE x.indrelid = c.oid),
      'pols', (SELECT COALESCE(jsonb_agg(jsonb_build_array(p.polname, p.polpermissive, p.polcmd::text, (SELECT jsonb_agg(n ORDER BY n) FROM (SELECT CASE WHEN r = 0 THEN 'public' ELSE pg_catalog.pg_get_userbyid(r)::text END AS n FROM unnest(p.polroles) r) s), pg_catalog.pg_get_expr(p.polqual, p.polrelid), pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid)) ORDER BY p.polname), '[]'::jsonb) FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid)
    ), c.relacl::text
      INTO v_actual, v_acl
      FROM pg_catalog.pg_class c
     WHERE c.oid = to_regclass('public.' || v_table);
    -- Förväntade policyroller begränsas till roller som finns (Supabase-roller saknas utanför Supabase).
    SELECT jsonb_set(v_expected -> v_table, '{pols}', COALESCE((
      SELECT jsonb_agg(jsonb_set(p, '{3}', (SELECT COALESCE(jsonb_agg(r ORDER BY r), '[]'::jsonb) FROM jsonb_array_elements_text(p -> 3) r
                                              WHERE EXISTS (SELECT FROM pg_roles x WHERE x.rolname = r))) ORDER BY p ->> 0)
        FROM jsonb_array_elements(v_expected -> v_table -> 'pols') p), '[]'::jsonb))
      INTO v_want;
    IF v_actual IS DISTINCT FROM v_want THEN
      RAISE EXCEPTION 'white_label_capture_definition_mismatch: %', v_table USING DETAIL = v_actual::text;
    END IF;
    IF v_acl IS DISTINCT FROM '{postgres=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}'
       AND v_acl IS DISTINCT FROM '{postgres=arwdDxtm/postgres,authenticated=arwd/postgres,service_role=arwdDxtm/postgres}' THEN
      RAISE EXCEPTION 'white_label_capture_acl_mismatch: % %', v_table, v_acl;
    END IF;
    IF (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid = to_regclass('public.' || v_table)) <> 'postgres' THEN
      RAISE EXCEPTION 'white_label_capture_owner_mismatch: %', v_table;
    END IF;
    IF EXISTS (SELECT FROM pg_trigger g WHERE g.tgrelid = to_regclass('public.' || v_table) AND NOT g.tgisinternal) THEN
      RAISE EXCEPTION 'white_label_capture_trigger_mismatch: %', v_table;
    END IF;
  END LOOP;

  IF (SELECT jsonb_build_array(pg_catalog.format_type(a.atttypid, a.atttypmod), a.attnotnull, a.atthasdef)
        FROM pg_attribute a WHERE a.attrelid = 'public.companies'::regclass AND a.attname = 'white_label_platform_id' AND NOT a.attisdropped)
     IS DISTINCT FROM '["uuid", false, false]'::jsonb
     OR (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'public.companies'::regclass AND conname = 'companies_white_label_platform_id_fkey')
        IS DISTINCT FROM 'FOREIGN KEY (white_label_platform_id) REFERENCES white_label_platforms(id) ON DELETE SET NULL'
     OR pg_get_indexdef(to_regclass('public.companies_white_label_platform_idx'))
        IS DISTINCT FROM 'CREATE INDEX companies_white_label_platform_idx ON public.companies USING btree (white_label_platform_id)' THEN
    RAISE EXCEPTION 'white_label_capture_company_column_mismatch';
  END IF;
  IF to_regprocedure('public.gridex_guard_company_white_label_platform()') IS NOT NULL AND NOT EXISTS (
       SELECT FROM pg_trigger g WHERE g.tgrelid = 'public.companies'::regclass AND g.tgname = 'gridex_guard_company_white_label_platform'
          AND pg_get_triggerdef(g.oid) = 'CREATE TRIGGER gridex_guard_company_white_label_platform BEFORE UPDATE OF white_label_platform_id ON public.companies FOR EACH ROW EXECUTE FUNCTION gridex_guard_company_white_label_platform()') THEN
    RAISE EXCEPTION 'white_label_capture_company_trigger_missing';
  END IF;

  IF NOT EXISTS (
       SELECT FROM pg_proc p
        WHERE p.oid = to_regprocedure('public.gridex_user_has_white_label_admin_membership(uuid)')
          AND p.prosecdef AND p.provolatile = 's' AND pg_get_userbyid(p.proowner) = 'postgres'
          AND p.proconfig = ARRAY['search_path=public, auth, pg_temp']
          AND regexp_replace(p.prosrc, '\s+', ' ', 'g') = ' select exists ( select 1 from public.white_label_platform_memberships m where m.white_label_platform_id = p_white_label_platform_id and m.user_id = auth.uid() and m.status = ''active'' and m.membership_role in (''owner'', ''admin'') ); ')
     OR has_function_privilege('anon', 'public.gridex_user_has_white_label_admin_membership(uuid)', 'EXECUTE')
     OR EXISTS (SELECT FROM pg_proc p, aclexplode(p.proacl) a
                 WHERE p.oid = to_regprocedure('public.gridex_user_has_white_label_admin_membership(uuid)') AND a.grantee = 0) THEN
    RAISE EXCEPTION 'white_label_capture_helper_mismatch';
  END IF;

  IF (SELECT count(*) FROM public.platform_table_classification
       WHERE table_name IN ('white_label_platforms', 'white_label_platform_memberships') AND kind = 'platform_shared') <> 2 THEN
    RAISE EXCEPTION 'white_label_capture_classification_missing';
  END IF;
END
$wl_verify$;
