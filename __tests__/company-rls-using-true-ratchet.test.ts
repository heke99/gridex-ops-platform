// ediel-defect: C2-BRP-RLS
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

type Policy = { name: string; table: string; permissive: boolean; command: string; roles: string[]; using: string | null }
type Schema = { tables: Map<string, Set<string>>; policies: Policy[] }
type OpenRead = { table: string; policy: string; command: string; roles: string[]; predicate: string; guarded: boolean }
type Entry = { table: string; policy: string; reason: string; migration?: string }
type Ratchet = { maxExceptions?: number; reasons?: Record<string, string>; exceptions?: Entry[] }
type Check = {
  MAX_EXCEPTIONS_CEILING: number
  parsePolicy(statement: string): Policy
  parseSchema(sql: string): Schema
  applyMigrations(schema: Schema, migrations: Array<{ name: string; sql: string }>): Schema
  isOpenPredicate(expression: string, columns: Set<string>, table: string): boolean
  findOpenCompanyReads(schema: Schema): OpenRead[]
  evaluateRatchet(open: OpenRead[], ratchet: Ratchet, readMigration: (name: string) => string | null): {
    failures: string[]; stale: Entry[]
  }
}

const script = resolve('scripts/check-company-rls-using-true.cjs')
const check = createRequire(import.meta.url)(script) as Check
const BASELINE = 72

const canonicalGuard = '(( SELECT public.gridex_is_current_session_allowed() AS gridex_is_current_session_allowed) AND (( SELECT public.gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN ( SELECT public.gridex_user_company_ids() AS gridex_user_company_ids))))'
const guard = (table: string, roles = 'authenticated', using = canonicalGuard) =>
  `CREATE POLICY tenant_lifecycle_select_guard ON ${table} AS RESTRICTIVE FOR SELECT TO ${roles} USING (${using});`
const table = (name: string, columns: string[]) =>
  `CREATE TABLE ${name} (\n${columns.map((column) => `    ${column} uuid,`).join('\n')}\n    CONSTRAINT x CHECK (true)\n);`
const read = (name: string, guarded = true): OpenRead =>
  ({ table: name, policy: 'p', command: 'SELECT', roles: ['authenticated'], predicate: 'true', guarded })

function openReads(sql: string, migrations: string[] = []) {
  return check.findOpenCompanyReads(check.applyMigrations(check.parseSchema(sql),
    migrations.map((text, index) => ({ name: `2099010100000${index}_m.sql`, sql: text }))))
}

describe('policy parsing', () => {
  it('reads pg_dump and migration forms: PUBLIC default, restrictive, case, spacing, nested USING', () => {
    expect(check.parsePolicy('CREATE POLICY p ON public.t USING (true);')).toEqual({
      name: 'p', table: 'public.t', permissive: true, command: 'ALL', roles: ['public'], using: 'true',
    })
    expect(check.parsePolicy('CREATE POLICY "odd name" ON public.t AS RESTRICTIVE FOR SELECT TO authenticated, anon USING ((a AND (b OR c)));'))
      .toMatchObject({ name: 'odd name', permissive: false, command: 'SELECT', roles: ['authenticated', 'anon'], using: '(a AND (b OR c))' })
    expect(check.parsePolicy("create policy w on t\n  for insert to authenticated\n  with check ((x = ')'::text));"))
      .toMatchObject({ table: 'public.t', command: 'INSERT', using: null })
    const multi = check.parseSchema('CREATE POLICY m ON public.t FOR SELECT TO authenticated USING ((public.f() OR\n  (EXISTS ( SELECT 1\n   FROM public.u))));')
    expect(multi.policies[0]).toMatchObject({ name: 'm', using: '(public.f() OR (EXISTS ( SELECT 1 FROM public.u)))' })
  })
})

describe('open predicates', () => {
  const columns = new Set(['id', 'company_id', 'status'])
  it.each([
    'true', '(1 = 1)', '(auth.uid() IS NOT NULL)', '((select auth.uid()) is not null)', '(company_id IS NOT NULL)',
    "(status = 'published'::text)", '(public.gridex_user_is_platform_admin() OR true)', '(public.gridex_can_read_company(company_id) OR (1 = 1))',
    "(( SELECT auth.role() AS role) = 'authenticated'::text)", '(select public.gridex_is_current_session_allowed())',
  ])('%s is open', (predicate) => {
    expect(check.isOpenPredicate(predicate, columns, 'public.t')).toBe(true)
  })
  it.each([
    canonicalGuard, 'public.gridex_can_read_company(company_id)', '(company_id IN (SELECT public.gridex_user_company_ids()))',
    '( SELECT public.gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)', "(auth.role() = 'service_role'::text)",
    '((company_id IS NULL) OR public.gridex_can_read_company(company_id))', 'false',
    "((status = 'x'::text) AND public.gridex_can_read_company(company_id))",
  ])('%s is not open', (predicate) => {
    expect(check.isOpenPredicate(predicate, columns, 'public.t')).toBe(false)
  })
})

describe('open company reads', () => {
  it('reports open reads on company tables and ignores other tables, restrictive TRUE, writes and service_role', () => {
    const sql = [
      table('public.catalog', ['id']), table('public.brp', ['id', 'company_id']),
      'CREATE POLICY a ON public.catalog FOR SELECT TO authenticated USING (true);',
      'CREATE POLICY b ON public.brp AS RESTRICTIVE FOR SELECT TO authenticated USING (true);',
      'CREATE POLICY c ON public.brp FOR INSERT TO authenticated WITH CHECK (true);',
      'CREATE POLICY d ON public.brp TO service_role USING (true) WITH CHECK (true);',
      'CREATE POLICY e ON public.brp FOR SELECT TO authenticated USING (public.gridex_can_read_company(company_id));',
      'CREATE POLICY f ON public.brp FOR SELECT TO authenticated USING ((auth.uid() IS NOT NULL));',
    ].join('\n')
    expect(openReads(sql)).toEqual([{ table: 'public.brp', policy: 'f', command: 'SELECT', roles: ['authenticated'],
      predicate: 'auth.uid() is not null', guarded: false }])
  })

  it('counts only the exact canonical company guard or a restrictive deny as a guard, per client role', () => {
    const base = table('public.brp', ['id', 'company_id'])
    const open = 'CREATE POLICY a ON public.brp FOR SELECT TO authenticated USING (true);'
    expect(openReads([base, guard('public.brp'), open].join('\n'))[0].guarded).toBe(true)
    expect(openReads([base, guard('public.brp', 'authenticated', 'public.gridex_can_read_company(company_id)'), open].join('\n'))[0].guarded).toBe(true)
    expect(openReads([base, guard('public.brp', 'authenticated', `(${canonicalGuard} OR true)`), open].join('\n'))[0].guarded).toBe(false)
    expect(openReads([base, guard('public.brp', 'authenticated', '(public.gridex_user_company_ids() IS NOT NULL AND company_id IS NOT NULL)'), open].join('\n'))[0].guarded).toBe(false)
    const anyone = 'CREATE POLICY c ON public.brp USING (true);'
    expect(openReads([base, guard('public.brp'), anyone].join('\n'))[0]).toMatchObject({ roles: ['public'], guarded: false })
    expect(openReads([base, guard('public.brp'), guard('public.brp', 'anon', 'false').replace('tenant_lifecycle_select_guard', 'deny'), anyone].join('\n'))[0])
      .toMatchObject({ roles: ['public'], guarded: true })
  })

  it('applies literal statements of migrations newer than the capture', () => {
    const base = [table('public.brp', ['id', 'company_id']), guard('public.brp'),
      'CREATE POLICY gridex_perf_authenticated_select_v1 ON public.brp FOR SELECT TO authenticated USING (true);'].join('\n')
    expect(openReads(base)).toHaveLength(1)
    // A fix: drop the TRUE branch, add a company-scoped one.
    expect(openReads(base, [`drop policy if exists gridex_perf_authenticated_select_v1 on public.brp;
      create policy brp_company on public.brp as permissive for select to authenticated
        using ((select public.gridex_is_current_session_allowed()) and ((select public.gridex_user_is_platform_admin())
          or company_id in (select public.gridex_user_company_ids())));`])).toEqual([])
    // New open reads in a new migration, on an existing and on a new company table.
    expect(openReads(base, [`create policy "Open" on brp for select to anon using (1 = 1);
      create table if not exists public.fresh (id uuid primary key, company_id uuid not null, note text);
      create policy fresh_read on public.fresh for select to authenticated using (auth.uid() is not null);
      alter table public.later add column if not exists company_id uuid;`]).map((r) => `${r.table}|${r.policy}`))
      .toEqual(['public.brp|gridex_perf_authenticated_select_v1', 'public.brp|Open', 'public.fresh|fresh_read'])
    // ALTER POLICY that opens a scoped policy.
    expect(openReads(base, ['alter policy tenant_lifecycle_select_guard on public.brp using (true);',
      'drop policy gridex_perf_authenticated_select_v1 on public.brp;',
      'create policy scoped on public.brp for select to authenticated using (public.gridex_can_read_company(company_id));',
      'alter policy scoped on public.brp to authenticated using ((company_id is not null));']))
      .toEqual([{ table: 'public.brp', policy: 'scoped', command: 'SELECT', roles: ['authenticated'],
        predicate: 'company_id is not null', guarded: false }])
    // format() templates are dynamic SQL and are not interpreted.
    expect(openReads(base, ["execute format('drop policy if exists %I on public.%I', 'gridex_perf_authenticated_select_v1', 'brp');"])).toHaveLength(1)
  })
})

describe('ratchet', () => {
  const reasons = { restrictive_company_guard: 'guarded', pending_schema_capture: 'pending', custom_bypass: 'declared in JSON' }

  it('fails on an unlisted read, an unguarded or unknown reason, duplicates and stale entries', () => {
    const open = [read('public.a'), read('public.b', false), read('public.c')]
    const exceptions: Entry[] = [
      { table: 'public.a', policy: 'p', reason: 'restrictive_company_guard' },
      { table: 'public.b', policy: 'p', reason: 'restrictive_company_guard' },
      { table: 'public.c', policy: 'p', reason: 'custom_bypass' },
      { table: 'public.gone', policy: 'p', reason: 'restrictive_company_guard' },
      { table: 'public.gone', policy: 'p', reason: 'restrictive_company_guard' },
    ]
    const result = check.evaluateRatchet([...open, read('public.d')], { maxExceptions: 5, reasons, exceptions }, () => null)
    expect(result.failures).toEqual([
      'exception public.c (p) has unknown reason "custom_bypass"',
      'duplicate exception public.gone (p)',
      'public.b (p) is listed as guarded, but no canonical restrictive company guard covers authenticated',
      'new open company read: public.d policy p (SELECT TO authenticated USING (true))',
      'stale exception public.gone (p) is no longer an open read; remove it (--prune)',
      'stale exception public.gone (p) is no longer an open read; remove it (--prune)',
    ])
  })

  it('locks the baseline: the list may not grow, maxExceptions may not rise above the list or the ceiling', () => {
    const entries = (n: number) => Array.from({ length: n }, (_, i) => ({ table: `public.t${i}`, policy: 'p', reason: 'restrictive_company_guard' }))
    const opens = (n: number) => Array.from({ length: n }, (_, i) => read(`public.t${i}`))
    expect(check.evaluateRatchet(opens(2), { maxExceptions: 2, exceptions: entries(2) }, () => null).failures).toEqual([])
    expect(check.evaluateRatchet(opens(3), { maxExceptions: 2, exceptions: entries(3) }, () => null).failures)
      .toEqual(['exception list grew to 3, above maxExceptions 2'])
    expect(check.evaluateRatchet(opens(2), { maxExceptions: 3, exceptions: entries(2) }, () => null).failures)
      .toEqual(['maxExceptions 3 is above the 2 listed exceptions; lower it (--prune)'])
    const ceiling = check.MAX_EXCEPTIONS_CEILING + 1
    expect(check.evaluateRatchet(opens(ceiling), { maxExceptions: ceiling, exceptions: entries(ceiling) }, () => null).failures)
      .toEqual([`maxExceptions ${ceiling} exceeds the locked ceiling ${check.MAX_EXCEPTIONS_CEILING}; the list may only shrink`])
    expect(check.evaluateRatchet([], { exceptions: [] }, () => null).failures).toEqual(['maxExceptions must be a non-negative integer'])
  })

  it('accepts a pending capture only while the migration drops the policy and does not recreate it', () => {
    const entry = { table: 'public.c', policy: 'p', reason: 'pending_schema_capture', migration: '20990101000000_x.sql' }
    const run = (sql: string | null) => check.evaluateRatchet([read('public.c')], { maxExceptions: 1, exceptions: [entry] }, () => sql).failures
    expect(run('drop  policy if exists p\n ON public.c;')).toEqual([])
    const refused = ['public.c (p) is pending capture, but migration 20990101000000_x.sql does not drop it for good']
    expect(run(null)).toEqual(refused)
    expect(run('select 1;')).toEqual(refused)
    expect(run('drop policy if exists p on public.c; create policy p on public.c for select to authenticated using (true);')).toEqual(refused)
  })
})

describe('command line', () => {
  function fixture(schemaSql: string, ratchet: Ratchet, migrations: Record<string, string> = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'company-rls-ratchet-'))
    mkdirSync(join(dir, 'scripts', 'lib'), { recursive: true }); mkdirSync(join(dir, 'supabase', 'migrations'), { recursive: true })
    // CI preloads this relative boundary for every node child; keep it resolvable from the temp cwd.
    copyFileSync(resolve('scripts/lib/unit-loopback-network-boundary.cjs'), join(dir, 'scripts', 'lib', 'unit-loopback-network-boundary.cjs'))
    writeFileSync(join(dir, 'supabase', 'schema.sql'), schemaSql)
    writeFileSync(join(dir, 'scripts', 'supabase-types-manifest.json'), JSON.stringify({ latest_migration: '20990101000000_captured.sql' }))
    writeFileSync(join(dir, 'scripts', 'company-rls-using-true-ratchet.json'), JSON.stringify(ratchet))
    for (const [name, sql] of Object.entries({ '20990101000000_captured.sql': 'select 1;', ...migrations })) {
      writeFileSync(join(dir, 'supabase', 'migrations', name), sql)
    }
    const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8' })
    return { dir, run, ratchet: () => JSON.parse(readFileSync(join(dir, 'scripts', 'company-rls-using-true-ratchet.json'), 'utf8')) as Ratchet }
  }
  const schemaSql = [table('public.brp', ['company_id']), guard('public.brp'),
    'CREATE POLICY p ON public.brp FOR SELECT TO authenticated USING (true);'].join('\n')
  const listed = { maxExceptions: 1, exceptions: [{ table: 'public.brp', policy: 'p', reason: 'restrictive_company_guard' }] }

  it('fails on an open read added by a migration that the schema capture does not show yet', () => {
    const f = fixture(schemaSql, listed, {
      '20990102000000_new.sql': 'create table public.fresh (id uuid, company_id uuid);\ncreate policy fresh_open on public.fresh for select to authenticated using (true);',
      '20981231000000_older.sql': 'create policy ignored_older on public.brp for select to anon using (true);',
    })
    try {
      const result = f.run()
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('new open company read: public.fresh policy fresh_open')
      expect(result.stderr).not.toContain('ignored_older')
    } finally {
      rmSync(f.dir, { recursive: true, force: true })
    }
  })

  it('--prune only removes stale entries, lowers maxExceptions and never adds an open read', () => {
    const f = fixture(schemaSql + '\n' + table('public.new', ['company_id']) + '\nCREATE POLICY q ON public.new FOR SELECT TO authenticated USING (true);',
      { maxExceptions: 2, exceptions: [...listed.exceptions, { table: 'public.gone', policy: 'p', reason: 'restrictive_company_guard' }] })
    try {
      const before = f.run()
      expect(before.status).toBe(1)
      expect(before.stderr).toContain('new open company read: public.new policy q')
      expect(before.stderr).toContain('stale exception public.gone (p)')

      expect(f.run('--prune').status).toBe(0)
      expect(f.ratchet()).toEqual({ maxExceptions: 1, exceptions: listed.exceptions })
      const after = f.run()
      expect(after.status).toBe(1)
      expect(after.stderr).toContain('new open company read: public.new policy q')
      expect(after.stderr).not.toContain('stale exception')
    } finally {
      rmSync(f.dir, { recursive: true, force: true })
    }
  })
})

describe('repository', () => {
  it('passes: every open company read is a listed, guarded exception, and the baseline is locked', () => {
    const result = spawnSync(process.execPath, [script], { encoding: 'utf8' })
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    const ratchet = JSON.parse(readFileSync('scripts/company-rls-using-true-ratchet.json', 'utf8')) as Ratchet
    // Raising the baseline needs this test, the script ceiling and the JSON changed together.
    expect(check.MAX_EXCEPTIONS_CEILING).toBeLessThanOrEqual(BASELINE)
    expect(ratchet.maxExceptions).toBeLessThanOrEqual(BASELINE)
    expect(ratchet.exceptions?.every((entry) => entry.reason === 'restrictive_company_guard')).toBe(true)
  })

  it('shows no open BRP read once the pending migration is applied to the captured schema', () => {
    const captured = (JSON.parse(readFileSync('scripts/supabase-types-manifest.json', 'utf8')) as { latest_migration: string }).latest_migration
    const migration = '20261208510000_ediel_brp_settings_company_select_policy.sql'
    const schema = check.parseSchema(readFileSync('supabase/schema.sql', 'utf8'))
    const overlay = migration > captured
      ? check.applyMigrations(schema, [{ name: migration, sql: readFileSync(`supabase/migrations/${migration}`, 'utf8') }])
      : schema
    expect(check.findOpenCompanyReads(overlay).filter((r) => r.table === 'public.ediel_brp_settings')).toEqual([])
    const ratchet = JSON.parse(readFileSync('scripts/company-rls-using-true-ratchet.json', 'utf8')) as Ratchet
    expect(ratchet.exceptions?.some((entry) => entry.table === 'public.ediel_brp_settings')).toBe(false)
  })
})
