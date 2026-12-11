// F-14 regression: no policy on public.customer_protected_identities targets a role
// without table privileges, while authenticated/anon still have no access at all.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'

let db: PGlite
const inert = `SELECT pol.polname FROM pg_policy pol JOIN pg_class c ON c.oid = pol.polrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
  WHERE c.relname = 'customer_protected_identities' AND pol.polroles <> '{0}'::oid[]
    AND NOT EXISTS (SELECT 1 FROM unnest(pol.polroles) role_oid JOIN pg_roles r ON r.oid = role_oid
      WHERE has_table_privilege(r.rolname, c.oid, 'SELECT, INSERT, UPDATE, DELETE'))`

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE FUNCTION public.gridex_can_read_company(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE TABLE public.platform_table_classification (table_name text PRIMARY KEY, kind text NOT NULL, rationale text NOT NULL, null_company_meaning text, classified_by text);
    CREATE TABLE public.companies (id uuid PRIMARY KEY);
    CREATE TABLE public.customers (id uuid PRIMARY KEY, company_id uuid NOT NULL);`)
  await db.exec(readFileSync('supabase/migrations/20261213100100_customer_protected_identities.sql', 'utf8'))
}, 60_000)
afterAll(async () => { await db.close() })

it('the forward migration removes the inert authenticated guard and keeps client access closed', async () => {
  expect((await db.query(inert)).rows).toEqual([{ polname: 'customer_protected_identities_company_guard' }])
  await db.exec(readFileSync('supabase/migrations/20261213104100_customer_protected_identities_drop_inert_guard.sql', 'utf8'))
  expect((await db.query(inert)).rows).toEqual([])
  const access = (await db.query<Record<string, boolean>>(`SELECT
    has_table_privilege('authenticated','public.customer_protected_identities','SELECT') auth_select,
    has_table_privilege('anon','public.customer_protected_identities','SELECT') anon_select,
    has_table_privilege('service_role','public.customer_protected_identities','SELECT, INSERT, UPDATE') service,
    (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid='public.customer_protected_identities'::regclass) rls`)).rows[0]
  expect(access).toEqual({ auth_select: false, anon_select: false, service: true, rls: true })
  expect((await db.query(`SELECT polname FROM pg_policy WHERE polrelid='public.customer_protected_identities'::regclass ORDER BY 1`)).rows)
    .toEqual([{ polname: 'customer_protected_identities_service' }])
})
