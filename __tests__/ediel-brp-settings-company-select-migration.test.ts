// ediel-defect: C2-BRP-RLS
import { existsSync, readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// Runs the real migration 20261208510000 in PGlite. The table and the three
// guard helper functions are finite ports: the helpers read fixture settings
// instead of the real session/membership graph. The restrictive guard is taken
// byte-for-byte from supabase/schema.sql; the permissive TRUE policy is the
// shape 20260826093000 created (and supabase/schema.sql carried) before this fix.
const migrationPath = 'supabase/migrations/20261208510000_ediel_brp_settings_company_select_policy.sql'
const migration = existsSync(migrationPath) ? readFileSync(migrationPath, 'utf8') : ''
const schema = readFileSync('supabase/schema.sql', 'utf8')
const schemaGuard = schema.match(
  /^CREATE POLICY tenant_lifecycle_select_guard ON public\.ediel_brp_settings .*;$/m,
)?.[0]
if (!schemaGuard) throw new Error('supabase/schema.sql lacks tenant_lifecycle_select_guard on ediel_brp_settings')
const openSelect =
  'CREATE POLICY gridex_perf_authenticated_select_v1 ON public.ediel_brp_settings FOR SELECT TO authenticated USING (true);'

const companyA = '10000000-0000-4000-8000-00000000000a'
const companyB = '10000000-0000-4000-8000-00000000000b'

type PolicyRow = { name: string; permissive: boolean; cmd: string; roles: string; qual: string | null; withcheck: string | null }

let db: PGlite

async function bootstrap(target: PGlite) {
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
    grant execute on all functions in schema public to authenticated;
    create table public.ediel_brp_settings (
      id uuid primary key, company_id uuid not null, environment text not null default 'test',
      brp_ediel_id text not null, is_default boolean not null default false
    );
    alter table public.ediel_brp_settings enable row level security;
    ${openSelect}
    grant select on public.ediel_brp_settings to authenticated;
    insert into public.ediel_brp_settings (id, company_id, brp_ediel_id) values
      ('30000000-0000-4000-8000-00000000000a', '${companyA}', '11111'),
      ('30000000-0000-4000-8000-00000000000b', '${companyB}', '22222');
  `)
}

async function migrate(target: PGlite = db) {
  await target.exec(`begin;\n${migration}\ncommit;`)
}

async function visibleCompanies(settings: { companies?: string; admin?: 'on' | 'off'; allowed?: 'on' | 'off' }) {
  await db.exec('begin')
  try {
    await db.query("select set_config('fixture.companies', $1, true)", [settings.companies ?? ''])
    await db.query("select set_config('fixture.admin', $1, true)", [settings.admin ?? 'off'])
    await db.query("select set_config('fixture.allowed', $1, true)", [settings.allowed ?? 'on'])
    await db.exec('set local role authenticated')
    const result = await db.query<{ company_id: string }>(
      'select company_id from public.ediel_brp_settings order by company_id',
    )
    return result.rows.map((r) => r.company_id)
  } finally {
    await db.exec('rollback')
  }
}

async function policies(target: PGlite = db): Promise<PolicyRow[]> {
  await target.exec('begin')
  try {
    await target.exec("select set_config('search_path', 'pg_catalog', true)")
    const result = await target.query<PolicyRow>(`
      select p.polname::text as name, p.polpermissive as permissive, p.polcmd::text as cmd,
             p.polroles::regrole[]::text as roles,
             pg_get_expr(p.polqual, p.polrelid) as qual,
             pg_get_expr(p.polwithcheck, p.polrelid) as withcheck
      from pg_policy p
      where p.polrelid = 'public.ediel_brp_settings'::regclass
      order by p.polname`)
    return result.rows
  } finally {
    await target.exec('rollback')
  }
}

beforeEach(async () => {
  db = new PGlite()
  await bootstrap(db)
})

afterEach(async () => {
  await db.close()
})

describe('20261208510000 ediel_brp_settings company-scoped SELECT policy', () => {
  it('guard-drift shape: the open TRUE branch alone leaks every company; after the migration only member rows are readable', async () => {
    // Precondition (the defect): without the restrictive guard a member of A reads B.
    expect(await visibleCompanies({ companies: companyA })).toEqual([companyA, companyB])

    await migrate()

    expect(await visibleCompanies({ companies: companyA })).toEqual([companyA])
    expect(await visibleCompanies({ companies: companyB })).toEqual([companyB])
    expect(await visibleCompanies({ companies: `${companyA},${companyB}` })).toEqual([companyA, companyB])
    expect(await visibleCompanies({})).toEqual([])
    expect(await visibleCompanies({ companies: companyA, allowed: 'off' })).toEqual([])
    expect(await visibleCompanies({ admin: 'on' })).toEqual([companyA, companyB])
  })

  it('replay shape: drops the TRUE policy, keeps the restrictive guard and leaves effective access unchanged', async () => {
    await db.exec(schemaGuard)
    expect(await visibleCompanies({ companies: companyA })).toEqual([companyA])

    await migrate()

    const after = await policies()
    expect(after.map((p) => p.name)).toEqual(['ediel_brp_settings_company_select_v1', 'tenant_lifecycle_select_guard'])
    expect(after.some((p) => p.permissive && p.qual === 'true')).toBe(false)
    expect(await visibleCompanies({ companies: companyA })).toEqual([companyA])
    expect(await visibleCompanies({ admin: 'on' })).toEqual([companyA, companyB])
  })

  it('creates a permissive SELECT policy for authenticated with exactly the restrictive guard predicate', async () => {
    await db.exec(schemaGuard)
    await migrate()
    const byName = Object.fromEntries((await policies()).map((p) => [p.name, p]))
    expect(byName.ediel_brp_settings_company_select_v1).toEqual({
      name: 'ediel_brp_settings_company_select_v1', permissive: true, cmd: 'r', roles: '{authenticated}',
      qual: byName.tenant_lifecycle_select_guard.qual, withcheck: null,
    })
    expect(byName.tenant_lifecycle_select_guard.permissive).toBe(false)
  })

  it('is idempotent on re-run', async () => {
    await db.exec(schemaGuard)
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

  it('aborts instead of overwriting a same-named policy with another definition', async () => {
    await db.exec(`create policy ediel_brp_settings_company_select_v1 on public.ediel_brp_settings
      for select to authenticated using (true)`)
    await expect(migrate()).rejects.toThrow(/ediel_brp_settings_company_select_mismatch/)
    await db.exec('rollback')
    expect((await policies()).map((p) => p.name)).toEqual([
      'ediel_brp_settings_company_select_v1', 'gridex_perf_authenticated_select_v1',
    ])
  })

  it.each(['for all to anon', 'for select'])('aborts when another permissive open branch (%s) would remain', async (scope) => {
    await db.exec(`create policy legacy_open_read on public.ediel_brp_settings ${scope} using (true)`)
    await expect(migrate()).rejects.toThrow(/ediel_brp_settings_open_select_remains/)
    await db.exec('rollback')
    expect(await visibleCompanies({ companies: companyA })).toEqual([companyA, companyB])
  })

  it('aborts when a guard helper function is missing', async () => {
    await db.exec('drop function public.gridex_user_company_ids()')
    await expect(migrate()).rejects.toThrow(/ediel_brp_settings_company_select_prerequisites_missing/)
    await db.exec('rollback')
    expect((await policies()).map((p) => p.name)).toEqual(['gridex_perf_authenticated_select_v1'])
  })
})
