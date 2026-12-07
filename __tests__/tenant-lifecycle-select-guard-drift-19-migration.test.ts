import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

// Runs the real drift-repair migration 20261208200000 against the complete GEN
// export supabase/schema.sql in PGlite (staging/replay shape: 14 of the 19
// tables exist without the guard, 5 production-only legacy tables are absent).
// For the cross-company read check the three guard helpers are replaced by
// fixture ports that read settings instead of the session/membership graph, and
// a permissive read policy plus SELECT grant stand in for a wider read path.
const migration = readFileSync(
  'supabase/migrations/20261208200000_tenant_lifecycle_select_guard_drift_19.sql',
  'utf8',
)
// The same text without its own begin/commit, for runs inside a test transaction.
const body = migration.replace(/^begin;$/m, '').replace(/^commit;$/m, '')

const PRESENT = [
  'customer_case_events',
  'customer_lifecycle_events',
  'ediel_agt_readiness',
  'ediel_engine_runs',
  'ediel_test_run_locks',
  'ediel_unlinked_test_messages',
  'grid_owner_access_agreements',
  'inbound_ediel_match_attempts',
  'inbound_ediel_parse_results',
  'inbound_email_attachments',
  'meter_reading_series',
  'meter_reading_values',
  'metering_requirements',
  'tenant_email_domains',
]
const PRODUCTION_ONLY = [
  'auth_provisioning_events',
  'billing_partner_customers',
  'company_go_live_reviews',
  'customer_sync_events',
  'tenant_email_sender_profiles',
]
// Production's definition on all 19 tables (read-only catalog 2026-12-07), and the
// template of every tenant_lifecycle_select_guard in supabase/schema.sql.
const PROD_QUAL =
  '(( SELECT public.gridex_is_current_session_allowed() AS gridex_is_current_session_allowed) AND (( SELECT public.gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN ( SELECT public.gridex_user_company_ids() AS gridex_user_company_ids))))'

const schemaGuards = readFileSync('supabase/schema.sql', 'utf8').match(
  /^CREATE POLICY tenant_lifecycle_select_guard ON public\.\w+ .*;$/gm,
) ?? []

const companyA = '10000000-0000-4000-8000-00000000000a'
const companyB = '10000000-0000-4000-8000-00000000000b'

type GuardRow = { table: string; oid: number; permissive: boolean; cmd: string; roles: string; qual: string | null; withcheck: string | null }

let db: PGlite

async function guards(): Promise<GuardRow[]> {
  await db.exec('begin')
  try {
    await db.exec("select set_config('search_path', 'pg_catalog', true)")
    const result = await db.query<GuardRow>(`
      select c.relname::text as "table", p.oid::int as oid, p.polpermissive as permissive, p.polcmd::text as cmd,
             p.polroles::regrole[]::text as roles,
             pg_get_expr(p.polqual, p.polrelid) as qual,
             pg_get_expr(p.polwithcheck, p.polrelid) as withcheck
      from pg_policy p join pg_class c on c.oid = p.polrelid
      join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
      where p.polname = 'tenant_lifecycle_select_guard'
      order by 1`)
    return result.rows
  } finally {
    await db.exec('rollback')
  }
}

async function guardTables() {
  return (await guards()).map((g) => g.table)
}

async function visibleCompanies(table: string, settings: { companies?: string; admin?: 'on' | 'off'; allowed?: 'on' | 'off' }) {
  await db.exec('begin')
  try {
    await db.query("select set_config('fixture.companies', $1, true)", [settings.companies ?? ''])
    await db.query("select set_config('fixture.admin', $1, true)", [settings.admin ?? 'off'])
    await db.query("select set_config('fixture.allowed', $1, true)", [settings.allowed ?? 'on'])
    // supabase/schema.sql sets row_security = off for the dump session.
    await db.exec('set local row_security = on')
    await db.exec('set local role authenticated')
    const result = await db.query<{ company_id: string }>(`select company_id from public.${table} order by company_id`)
    return result.rows.map((r) => r.company_id)
  } finally {
    await db.exec('rollback')
  }
}

async function expectRejectedAndRolledBack(setup: string, pattern: RegExp) {
  await db.exec('begin')
  await db.exec(setup)
  await expect(db.exec(body)).rejects.toThrow(pattern)
  await db.exec('rollback')
}

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(`
    create or replace function public.gridex_is_current_session_allowed() returns boolean
      language sql stable as $$ select coalesce(current_setting('fixture.allowed', true), 'on') = 'on' $$;
    create or replace function public.gridex_user_is_platform_admin() returns boolean
      language sql stable as $$ select coalesce(current_setting('fixture.admin', true), 'off') = 'on' $$;
    create or replace function public.gridex_user_company_ids() returns setof uuid
      language sql stable as $$
        select unnest(string_to_array(nullif(current_setting('fixture.companies', true), ''), ',')::uuid[])
      $$;
    create policy fixture_wide_read on public.tenant_email_domains for select to authenticated using (true);
    create policy fixture_wide_read on public.meter_reading_series for select to authenticated using (true);
    grant select on public.tenant_email_domains, public.meter_reading_series to authenticated;
    set session_replication_role = replica;
    insert into public.tenant_email_domains (company_id, domain) values
      ('${companyA}', 'a.example.test'), ('${companyB}', 'b.example.test');
    insert into public.meter_reading_series (company_id, dedupe_key) values
      ('${companyA}', 'fixture-a'), ('${companyB}', 'fixture-b');
    set session_replication_role = origin;
  `)
}, 600_000)

afterAll(async () => {
  await db?.close()
})

describe('20261208200000 tenant_lifecycle_select_guard drift repair (19 production-only guards)', () => {
  it('starts from the replay shape: 282 guards, none on the 14 tables, 5 production-only tables absent', async () => {
    expect(schemaGuards).toHaveLength(282)
    const tables = await guardTables()
    expect(tables).toHaveLength(282)
    for (const t of PRESENT) expect(tables).not.toContain(t)
    for (const t of PRODUCTION_ONLY) {
      const rel = await db.query<{ r: string | null }>('select to_regclass($1)::text as r', [`public.${t}`])
      expect(rel.rows[0].r).toBeNull()
    }
    // Every schema.sql guard uses production's template.
    expect(new Set((await guards()).map((g) => g.qual))).toEqual(new Set([PROD_QUAL]))
    // Precondition: without the guard a member of company A reads company B through a wide read path.
    expect(await visibleCompanies('tenant_email_domains', { companies: companyA })).toEqual([companyA, companyB])
    expect(await visibleCompanies('meter_reading_series', { companies: companyA })).toEqual([companyA, companyB])
  }, 120_000)

  it('aborts instead of overwriting a same-named guard with another definition', async () => {
    await expectRejectedAndRolledBack(
      'create policy tenant_lifecycle_select_guard on public.tenant_email_domains as restrictive for select to authenticated using (true)',
      /tenant_lifecycle_select_guard_drift_19_mismatch: tenant_email_domains/,
    )
    await expectRejectedAndRolledBack(
      `create policy tenant_lifecycle_select_guard on public.meter_reading_values for select to authenticated using (${PROD_QUAL})`,
      /tenant_lifecycle_select_guard_drift_19_mismatch: meter_reading_values/,
    )
    expect(await guardTables()).toHaveLength(282)
  }, 120_000)

  it('aborts when RLS is disabled on a target table or a guard helper is missing', async () => {
    await expectRejectedAndRolledBack(
      'alter table public.ediel_engine_runs disable row level security',
      /tenant_lifecycle_select_guard_drift_19_prerequisites_missing: ediel_engine_runs/,
    )
    await expectRejectedAndRolledBack(
      'alter function public.gridex_user_company_ids() rename to gridex_user_company_ids_moved',
      /tenant_lifecycle_select_guard_drift_19_prerequisites_missing/,
    )
    expect(await guardTables()).toHaveLength(282)
  }, 120_000)

  it('creates the production guard on the 14 present tables and closes cross-company reads', async () => {
    await db.exec(migration)

    const after = await guards()
    expect(after).toHaveLength(296)
    const added = after.filter((g) => PRESENT.includes(g.table))
    expect(added.map((g) => g.table)).toEqual([...PRESENT].sort())
    for (const g of added) {
      expect(g).toMatchObject({ permissive: false, cmd: 'r', roles: '{authenticated}', qual: PROD_QUAL, withcheck: null })
    }
    // Identical catalog definition to an existing schema.sql guard (only table and oid differ).
    const reference = after.find((g) => g.table === 'user_permission_overrides')!
    for (const g of added) expect({ ...g, table: '', oid: 0 }).toEqual({ ...reference, table: '', oid: 0 })

    for (const table of ['tenant_email_domains', 'meter_reading_series']) {
      expect(await visibleCompanies(table, { companies: companyA })).toEqual([companyA])
      expect(await visibleCompanies(table, { companies: companyB })).toEqual([companyB])
      expect(await visibleCompanies(table, { companies: `${companyA},${companyB}` })).toEqual([companyA, companyB])
      expect(await visibleCompanies(table, { companies: companyA, allowed: 'off' })).toEqual([])
      expect(await visibleCompanies(table, {})).toEqual([])
      expect(await visibleCompanies(table, { admin: 'on' })).toEqual([companyA, companyB])
    }
  }, 120_000)

  it('is a no-op on re-run (production shape: all guards present) and restores the caller search_path', async () => {
    const before = await guards()
    await db.exec(migration)
    await db.exec(migration)
    expect(await guards()).toEqual(before)

    await db.exec('begin')
    try {
      await db.exec('set local search_path = public, extensions')
      await db.exec(body)
      const path = await db.query<{ p: string }>("select current_setting('search_path') as p")
      expect(path.rows[0].p).toBe('public, extensions')
    } finally {
      await db.exec('rollback')
    }
  }, 120_000)
})
