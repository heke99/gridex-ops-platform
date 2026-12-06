import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// Runs the real drift-repair migration 20261207960000 in PGlite. The table and
// the three guard helper functions are finite ports: the helpers read fixture
// settings instead of the real session/membership graph. The policy itself is
// taken byte-for-byte from supabase/schema.sql for the comparison database.
const migration = readFileSync(
  'supabase/migrations/20261207960000_user_permission_overrides_select_guard_drift.sql',
  'utf8',
)
const schema = readFileSync('supabase/schema.sql', 'utf8')
const schemaPolicy = schema.match(
  /^CREATE POLICY tenant_lifecycle_select_guard ON public\.user_permission_overrides .*;$/m,
)?.[0]
if (!schemaPolicy) throw new Error('supabase/schema.sql lacks tenant_lifecycle_select_guard on user_permission_overrides')

const companyA = '10000000-0000-4000-8000-00000000000a'
const companyB = '10000000-0000-4000-8000-00000000000b'
const user = '20000000-0000-4000-8000-000000000001'

type PolicyRow = { permissive: boolean; cmd: string; roles: string; qual: string | null; withcheck: string | null }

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
    create table public.user_permission_overrides (
      id uuid primary key, user_id uuid not null, company_id uuid, effect text not null,
      constraint user_permission_overrides_global_deny_only check (company_id is not null or effect = 'deny')
    );
    alter table public.user_permission_overrides enable row level security;
    -- Staging/replay permissive read policy; production's permissive policy is wider.
    create policy gridex_perf_authenticated_select_v1 on public.user_permission_overrides
      for select to authenticated using (true);
    grant select on public.user_permission_overrides to authenticated;
    insert into public.user_permission_overrides values
      ('30000000-0000-4000-8000-00000000000a', '${user}', '${companyA}', 'grant'),
      ('30000000-0000-4000-8000-00000000000b', '${user}', '${companyB}', 'grant'),
      ('30000000-0000-4000-8000-0000000000ff', '${user}', null, 'deny');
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
    const result = await db.query<{ company_id: string | null }>(
      'select company_id from public.user_permission_overrides order by company_id nulls last',
    )
    return result.rows.map((r) => r.company_id)
  } finally {
    await db.exec('rollback')
  }
}

async function guard(target: PGlite = db): Promise<(PolicyRow & { oid: number }) | undefined> {
  await target.exec('begin')
  try {
    await target.exec("select set_config('search_path', 'pg_catalog', true)")
    const result = await target.query<PolicyRow & { oid: number }>(`
      select p.oid::int as oid, p.polpermissive as permissive, p.polcmd::text as cmd,
             p.polroles::regrole[]::text as roles,
             pg_get_expr(p.polqual, p.polrelid) as qual,
             pg_get_expr(p.polwithcheck, p.polrelid) as withcheck
      from pg_policy p
      where p.polrelid = 'public.user_permission_overrides'::regclass
        and p.polname = 'tenant_lifecycle_select_guard'`)
    return result.rows[0]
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

describe('20261207960000 user_permission_overrides select guard drift repair', () => {
  it('production shape: creates the missing restrictive guard and closes cross-company reads', async () => {
    expect(await guard()).toBeUndefined()
    // Precondition: without the guard a member of company A reads company B and global rows.
    expect(await visibleCompanies({ companies: companyA })).toEqual([companyA, companyB, null])

    await migrate()

    expect(await guard()).toMatchObject({ permissive: false, cmd: 'r', roles: '{authenticated}', withcheck: null })
    expect(await visibleCompanies({ companies: companyA })).toEqual([companyA])
    expect(await visibleCompanies({ companies: `${companyA},${companyB}` })).toEqual([companyA, companyB])
    expect(await visibleCompanies({ companies: companyA, allowed: 'off' })).toEqual([])
    expect(await visibleCompanies({ admin: 'on' })).toEqual([companyA, companyB, null])
  })

  it('creates a policy whose catalog definition is identical to the one in supabase/schema.sql', async () => {
    await migrate()
    const repaired = await guard()

    const reference = new PGlite()
    try {
      await bootstrap(reference)
      await reference.exec(schemaPolicy)
      const fromSchema = await guard(reference)
      expect(fromSchema).toBeDefined()
      // Different databases, so only the oid may differ.
      expect({ ...repaired!, oid: 0 }).toEqual({ ...fromSchema!, oid: 0 })
    } finally {
      await reference.close()
    }
  })

  it('replay/staging shape: is a no-op when the guard already exists, and idempotent on re-run', async () => {
    await db.exec(schemaPolicy)
    const before = await guard()

    await migrate()
    await migrate()

    expect(await guard()).toEqual(before)
    const count = await db.query<{ n: number }>(
      "select count(*)::int as n from pg_policy where polrelid = 'public.user_permission_overrides'::regclass",
    )
    expect(count.rows[0].n).toBe(2)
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

  it('aborts instead of overwriting a same-named guard with another definition', async () => {
    await db.exec(`create policy tenant_lifecycle_select_guard on public.user_permission_overrides
      as restrictive for select to authenticated using (true)`)
    await expect(migrate()).rejects.toThrow(/user_permission_overrides_select_guard_mismatch/)
    await db.exec('rollback')
    expect((await guard())?.qual).toBe('true')
  })

  it('aborts when a guard helper function is missing', async () => {
    await db.exec('drop function public.gridex_user_company_ids()')
    await expect(migrate()).rejects.toThrow(/user_permission_overrides_select_guard_prerequisites_missing/)
    await db.exec('rollback')
    expect(await guard()).toBeUndefined()
  })
})
