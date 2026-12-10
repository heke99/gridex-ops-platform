// ediel-defect: C2-BRP-RLS
// Rättningsplan steg 1, "Klart när: noll USING (true) på bolagstabeller med Ediel-data".
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Every test builds 21 tables with their policies in a fresh PGlite; allow for a loaded runner.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

// Runs the real migration 20261210100000 in PGlite. Each table is a finite
// port (id, company_id); the three guard helper functions read fixture
// settings instead of the real session/membership graph. The four restrictive
// tenant_lifecycle guards of every table are taken byte-for-byte from
// supabase/schema.sql. The permissive TRUE policy is the shape 20260826093000
// created and supabase/schema.sql carried before this migration (capture
// 7c99ca55); the capture after it must hold the new policy instead.
const migrationName = '20261210100000_ediel_company_select_policies.sql'
const migration = readFileSync(`supabase/migrations/${migrationName}`, 'utf8')
const schema = readFileSync('supabase/schema.sql', 'utf8')
const invariants = readFileSync('scripts/sql/tenant-isolation-invariants.sql', 'utf8')

const OPEN: Record<string, string> = { ediel_error_rules: 'ediel_error_rules_authenticated_read' }
const TABLES = [
  'ediel_ai_list_imports', 'ediel_ai_list_runs', 'ediel_business_errors', 'ediel_counterparties', 'ediel_error_rules',
  'ediel_masterdata_reconciliation_items', 'ediel_message_events', 'ediel_message_splits', 'ediel_messages',
  'ediel_permission_cases', 'ediel_route_history', 'ediel_routing_decisions', 'ediel_system_test_settings',
  'ediel_transport_profiles', 'metering_period_gaps', 'metering_points', 'metering_values',
  'normalized_metering_values', 'powers_of_attorney', 'supplier_switch_events', 'supplier_switch_requests',
]
const GUARDS = ['tenant_lifecycle_delete_guard', 'tenant_lifecycle_insert_guard', 'tenant_lifecycle_select_guard',
  'tenant_lifecycle_update_guard']
const openName = (table: string) => OPEN[table] ?? 'gridex_perf_authenticated_select_v1'

function schemaPolicy(table: string, name: string) {
  const statement = schema.match(new RegExp(`^CREATE POLICY ${name} ON public\\.${table} .*;$`, 'm'))?.[0]
  if (!statement) throw new Error(`supabase/schema.sql lacks ${name} on ${table}`)
  return statement
}

const openPolicy = (table: string) =>
  `CREATE POLICY ${openName(table)} ON public.${table} FOR SELECT TO authenticated USING (true);`

// The second F-6 query of the invariant gate: client-reachable tenant tables
// without a restrictive company guard for a command.
const f6Start = invariants.indexOf('restrictive company guard for every command')
const f6Query = /for v_row in\s+(select c\.relname, cmd[\s\S]*?)\n\s*loop\n/.exec(invariants.slice(f6Start))?.[1]
if (!f6Query) throw new Error('F-6 guard query not found in scripts/sql/tenant-isolation-invariants.sql')

const companyA = '10000000-0000-4000-8000-00000000000a'
const companyB = '10000000-0000-4000-8000-00000000000b'

type PolicyRow = { table: string; name: string; permissive: boolean; cmd: string; roles: string; qual: string | null; withcheck: string | null }
type Session = { companies?: string; admin?: 'on' | 'off'; allowed?: 'on' | 'off' }

let db: PGlite

async function bootstrap(target: PGlite, withGuards: boolean) {
  await target.exec(`
    create role anon; create role authenticated; create role service_role;
    create function public.gridex_is_current_session_allowed() returns boolean
      language sql stable as $$ select coalesce(current_setting('fixture.allowed', true), 'on') = 'on' $$;
    create function public.gridex_user_is_platform_admin() returns boolean
      language sql stable as $$ select coalesce(current_setting('fixture.admin', true), 'off') = 'on' $$;
    create function public.gridex_user_company_ids() returns setof uuid
      language sql stable as $$
        select unnest(string_to_array(nullif(current_setting('fixture.companies', true), ''), ',')::uuid[])
      $$;
    create function public.gridex_can_write_company(p_company_id uuid) returns boolean
      language sql stable as $$
        select public.gridex_user_is_platform_admin() or p_company_id in (select public.gridex_user_company_ids())
      $$;
    grant execute on all functions in schema public to authenticated;
    create table public.platform_table_classification (table_name text primary key, kind text not null);
    alter table public.platform_table_classification enable row level security;
    insert into public.platform_table_classification values ('platform_table_classification', 'platform');
  `)
  await target.exec(TABLES.map((table) => `
      create table public.${table} (id uuid primary key default gen_random_uuid(), company_id uuid);
      alter table public.${table} enable row level security;
      ${openPolicy(table)}
      ${withGuards ? GUARDS.map((guard) => schemaPolicy(table, guard)).join('\n') : ''}
      grant select, insert, update, delete on public.${table} to authenticated;
      insert into public.${table} (company_id) values ('${companyA}'), ('${companyB}'), (null);
      insert into public.platform_table_classification values ('${table}', 'tenant');
    `).join('\n'))
}

async function migrate(target: PGlite = db) {
  await target.exec(`begin;\n${migration}\ncommit;`)
}

/** company_id of the rows an authenticated session reads, per table ('null' for a company-less row). */
async function visible(session: Session) {
  await db.exec('begin')
  try {
    await db.query("select set_config('fixture.companies', $1, true)", [session.companies ?? ''])
    await db.query("select set_config('fixture.admin', $1, true)", [session.admin ?? 'off'])
    await db.query("select set_config('fixture.allowed', $1, true)", [session.allowed ?? 'on'])
    await db.exec('set local role authenticated')
    const out: Record<string, string[]> = {}
    for (const table of TABLES) {
      const result = await db.query<{ company: string }>(
        `select coalesce(company_id::text, 'null') as company from public.${table} order by 1`)
      out[table] = result.rows.map((row) => row.company)
    }
    return out
  } finally {
    await db.exec('rollback')
  }
}
const everywhere = (rows: string[]) => Object.fromEntries(TABLES.map((table) => [table, rows]))

async function policies(target: PGlite = db): Promise<PolicyRow[]> {
  await target.exec('begin')
  try {
    await target.exec("select set_config('search_path', 'pg_catalog', true)")
    const result = await target.query<PolicyRow>(`
      select c.relname::text as "table", p.polname::text as name, p.polpermissive as permissive, p.polcmd::text as cmd,
             p.polroles::regrole[]::text as roles,
             pg_get_expr(p.polqual, p.polrelid) as qual,
             pg_get_expr(p.polwithcheck, p.polrelid) as withcheck
      from pg_policy p join pg_class c on c.oid = p.polrelid
      where c.relnamespace = 'public'::regnamespace
      order by c.relname, p.polname`)
    return result.rows
  } finally {
    await target.exec('rollback')
  }
}

async function grants() {
  const result = await db.query<{ relname: string; acl: string }>(
    "select relname::text, relacl::text as acl from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1")
  return result.rows
}

async function f6Failures() {
  const result = await db.query<{ relname: string; cmd: string }>(f6Query!)
  return result.rows.map((row) => `${row.relname}:${row.cmd}`).sort()
}

async function setup(withGuards: boolean) {
  db = new PGlite()
  await bootstrap(db, withGuards)
}

beforeEach(async () => { await setup(true) })
afterEach(async () => { await db.close() })

describe('20261210100000 company-scoped SELECT policies on Ediel, metering, switch and PoA tables', () => {
  it('covers exactly the 21 listed tables and names every one of them in literal policy statements', () => {
    expect(TABLES).toHaveLength(21)
    for (const table of TABLES) {
      expect(migration).toContain(`CREATE POLICY ${table}_company_select_v1 ON public.${table}\n`)
      expect(migration).toContain(`DROP POLICY IF EXISTS ${openName(table)} ON public.${table};`)
    }
    expect(migration.match(/^\s*CREATE POLICY /gm)).toHaveLength(21)
    expect(migration.match(/^\s*DROP POLICY /gm)).toHaveLength(21)
    // Guards and grants are not touched.
    expect(migration).not.toMatch(/\b(?:GRANT|REVOKE)\b|ALTER POLICY|ALTER TABLE|ROW LEVEL SECURITY/i)
    expect(migration).not.toMatch(/(?:CREATE|DROP) POLICY (?:IF EXISTS )?tenant_lifecycle/i)
    expect(migration).toContain("SET LOCAL lock_timeout = '5s';")
  })

  it('guard-drift shape: the TRUE branch alone leaks every company; afterwards company X does not read company Y', async () => {
    await db.close()
    await setup(false)
    // Precondition (the defect): without the restrictive guard a member of A reads B and company-less rows.
    expect(await visible({ companies: companyA })).toEqual(everywhere([companyA, companyB, 'null']))

    await migrate()

    expect(await visible({ companies: companyA })).toEqual(everywhere([companyA]))
    expect(await visible({ companies: companyB })).toEqual(everywhere([companyB]))
    expect(await visible({ companies: `${companyA},${companyB}` })).toEqual(everywhere([companyA, companyB]))
    expect(await visible({})).toEqual(everywhere([]))
    expect(await visible({ companies: companyA, allowed: 'off' })).toEqual(everywhere([]))
    expect(await visible({ admin: 'on' })).toEqual(everywhere([companyA, companyB, 'null']))
    expect(await visible({ admin: 'on', allowed: 'off' })).toEqual(everywhere([]))
  })

  it('replay shape: effective access, restrictive guards and grants are unchanged; no TRUE policy remains', async () => {
    const sessions: Session[] = [{ companies: companyA }, { companies: companyB }, { companies: `${companyA},${companyB}` },
      {}, { companies: companyA, allowed: 'off' }, { admin: 'on' }, { admin: 'on', allowed: 'off' }]
    const accessBefore = []
    for (const session of sessions) accessBefore.push(await visible(session))
    expect(accessBefore[0]).toEqual(everywhere([companyA]))
    expect(accessBefore[5]).toEqual(everywhere([companyA, companyB, 'null']))
    const before = await policies()
    const grantsBefore = await grants()

    await migrate()

    const after = await policies()
    const accessAfter = []
    for (const session of sessions) accessAfter.push(await visible(session))
    expect(accessAfter).toEqual(accessBefore)
    expect(after.filter((p) => !p.permissive)).toEqual(before.filter((p) => !p.permissive))
    expect(await grants()).toEqual(grantsBefore)
    expect(after.filter((p) => p.permissive && p.qual === 'true')).toEqual([])
    for (const table of TABLES) {
      expect(after.filter((p) => p.table === table).map((p) => p.name), table)
        .toEqual([`${table}_company_select_v1`, ...GUARDS].sort())
    }
  })

  it('creates a permissive SELECT policy for authenticated with exactly the predicate of each table\'s restrictive guard', async () => {
    await migrate()
    const all = await policies()
    for (const table of TABLES) {
      const byName = Object.fromEntries(all.filter((p) => p.table === table).map((p) => [p.name, p]))
      expect(byName[`${table}_company_select_v1`], table).toEqual({
        table, name: `${table}_company_select_v1`, permissive: true, cmd: 'r', roles: '{authenticated}',
        qual: byName.tenant_lifecycle_select_guard.qual, withcheck: null,
      })
    }
  })

  it('keeps invariant F-6: every client-reachable tenant table still has a restrictive company guard for every command', async () => {
    expect(await f6Failures()).toEqual([])
    await migrate()
    expect(await f6Failures()).toEqual([])
    // The query is live: it reports a table whose guard is gone.
    await db.exec('drop policy tenant_lifecycle_select_guard on public.ediel_messages')
    expect(await f6Failures()).toEqual(['ediel_messages:r'])
  })

  it('leaves exactly the policy text that the schema capture after the migration holds', async () => {
    await migrate()
    const all = await policies()
    for (const table of TABLES) {
      expect(schema, table).not.toContain(openPolicy(table))
      const captured = schemaPolicy(table, `${table}_company_select_v1`)
      const qual = all.find((p) => p.table === table && p.name === `${table}_company_select_v1`)?.qual
      expect(captured, table).toBe(`CREATE POLICY ${table}_company_select_v1 ON public.${table} FOR SELECT TO authenticated USING (${qual});`)
    }
  })

  it('is idempotent on re-run', async () => {
    await migrate()
    const before = await policies()
    await migrate()
    expect(await policies()).toEqual(before)
  })

  it('restores the caller search_path', async () => {
    await db.exec('begin')
    try {
      await db.exec('set local search_path = public, extensions')
      await db.exec(migration)
      const path = await db.query<{ p: string }>("select current_setting('search_path') as p")
      expect(path.rows[0].p).toBe('public, extensions')
    } finally {
      await db.exec('rollback')
    }
  })

  describe('aborts without changing any table', () => {
    async function expectAbort(pattern: RegExp) {
      const before = await policies()
      await expect(migrate()).rejects.toThrow(pattern)
      await db.exec('rollback')
      expect(await policies()).toEqual(before)
    }

    it('when a restrictive guard has another predicate than the one used here', async () => {
      await db.exec(`drop policy tenant_lifecycle_select_guard on public.metering_values;
        create policy tenant_lifecycle_select_guard on public.metering_values as restrictive for select to authenticated
          using (public.gridex_can_write_company(company_id))`)
      await expectAbort(/ediel_company_select_guard_mismatch: public\.metering_values/)
    })

    it('when the guard name is held by a permissive policy', async () => {
      await db.exec(`drop policy tenant_lifecycle_select_guard on public.powers_of_attorney;
        ${schemaPolicy('powers_of_attorney', 'tenant_lifecycle_select_guard').replace(' AS RESTRICTIVE', '')}`)
      await expectAbort(/ediel_company_select_guard_mismatch: public\.powers_of_attorney/)
    })

    it('when a same-named policy exists with another definition', async () => {
      await db.exec(`create policy supplier_switch_requests_company_select_v1 on public.supplier_switch_requests
        for select to authenticated using (company_id is not null)`)
      await expectAbort(/ediel_company_select_mismatch: public\.supplier_switch_requests/)
    })

    it.each(['for all to anon', 'for select'])('when another permissive open branch (%s) would remain', async (scope) => {
      await db.exec(`create policy legacy_open_read on public.ediel_messages ${scope} using (true)`)
      await expectAbort(/ediel_company_select_open_select_remains: public\.ediel_messages/)
    })

    it('when a table, its company_id column or a guard helper function is missing', async () => {
      await db.exec('begin; drop table public.supplier_switch_events')
      await expect(db.exec(migration)).rejects.toThrow(/ediel_company_select_prerequisites_missing: public\.supplier_switch_events/)
      await db.exec('rollback')
      await db.exec('begin; drop policy tenant_lifecycle_select_guard on public.metering_points; drop policy tenant_lifecycle_insert_guard on public.metering_points; drop policy tenant_lifecycle_update_guard on public.metering_points; drop policy tenant_lifecycle_delete_guard on public.metering_points; alter table public.metering_points drop column company_id')
      await expect(db.exec(migration)).rejects.toThrow(/ediel_company_select_prerequisites_missing: public\.metering_points\.company_id/)
      await db.exec('rollback')
      await db.exec('begin; drop function public.gridex_user_company_ids() cascade')
      await expect(db.exec(migration)).rejects.toThrow(/ediel_company_select_prerequisites_missing: guard helper function/)
      await db.exec('rollback')
    })
  })
})

describe('company RLS ratchet after 20261210100000', () => {
  type Check = {
    parseSchema(sql: string): unknown
    applyMigrations(schema: unknown, migrations: Array<{ name: string; sql: string }>): { issues: string[] }
    findOpenCompanyReads(schema: unknown): Array<{ table: string; policy: string }>
  }
  const check = createRequire(import.meta.url)(resolve('scripts/check-company-rls-using-true.cjs')) as Check

  it('shows no open read on the 21 tables once the migration is applied to the captured schema, and lists none of them', () => {
    const captured = (JSON.parse(readFileSync('scripts/supabase-types-manifest.json', 'utf8')) as { latest_migration: string }).latest_migration
    const parsed = check.parseSchema(schema)
    const state = migrationName > captured ? check.applyMigrations(parsed, [{ name: migrationName, sql: migration }]) : { ...(parsed as object), issues: [] }
    const targets = new Set(TABLES.map((table) => `public.${table}`))
    expect(check.findOpenCompanyReads(state).filter((read) => targets.has(read.table))).toEqual([])
    expect(state.issues).toEqual([])
    const ratchet = JSON.parse(readFileSync('scripts/company-rls-using-true-ratchet.json', 'utf8')) as { exceptions: Array<{ table: string }> }
    expect(ratchet.exceptions.filter((entry) => targets.has(entry.table))).toEqual([])
    expect(ratchet.exceptions.filter((entry) => /^public\.(?:ediel_|metering_|normalized_metering_|supplier_switch_|powers_of_attorney)/.test(entry.table))).toEqual([])
  })
})
