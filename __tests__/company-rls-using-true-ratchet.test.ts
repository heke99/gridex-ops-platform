// ediel-defect: C2-BRP-RLS
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

type Policy = { name: string; table: string; permissive: boolean; command: string; roles: string[]; using: string | null }
type OpenRead = { table: string; policy: string; command: string; roles: string[]; guarded: boolean }
type Ratchet = { reasons?: Record<string, string>; exceptions?: Array<{ table: string; policy: string; reason: string; migration?: string }> }
type Check = {
  parsePolicy(statement: string): Policy
  parseSchema(sql: string): { tables: Map<string, Set<string>>; policies: Policy[] }
  findOpenCompanyReads(schema: { tables: Map<string, Set<string>>; policies: Policy[] }): OpenRead[]
  evaluateRatchet(open: OpenRead[], ratchet: Ratchet, readMigration: (name: string) => string | null): {
    failures: string[]; stale: Array<{ table: string; policy: string }>
  }
}

const script = resolve('scripts/check-company-rls-using-true.cjs')
const check = createRequire(import.meta.url)(script) as Check

const guard = (table: string, roles = 'authenticated') =>
  `CREATE POLICY tenant_lifecycle_select_guard ON ${table} AS RESTRICTIVE FOR SELECT TO ${roles} USING ((( SELECT public.gridex_is_current_session_allowed() AS gridex_is_current_session_allowed) AND (( SELECT public.gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN ( SELECT public.gridex_user_company_ids() AS gridex_user_company_ids)))));`
const table = (name: string, columns: string[]) =>
  `CREATE TABLE ${name} (\n${columns.map((column) => `    ${column} uuid,`).join('\n')}\n    CONSTRAINT x CHECK (true)\n);`

function openReads(sql: string) {
  return check.findOpenCompanyReads(check.parseSchema(sql))
}

describe('company RLS open-read check', () => {
  it('parses pg_dump policy forms: PUBLIC default, restrictive, multi-line and nested USING', () => {
    expect(check.parsePolicy('CREATE POLICY p ON public.t USING (true);')).toEqual({
      name: 'p', table: 'public.t', permissive: true, command: 'ALL', roles: ['public'], using: 'true',
    })
    expect(check.parsePolicy('CREATE POLICY "odd name" ON public.t AS RESTRICTIVE FOR SELECT TO authenticated, anon USING ((a AND (b OR c)));'))
      .toMatchObject({ name: 'odd name', permissive: false, command: 'SELECT', roles: ['authenticated', 'anon'], using: '(a AND (b OR c))' })
    expect(check.parsePolicy("CREATE POLICY w ON public.t FOR INSERT TO authenticated WITH CHECK ((x = ')'::text));"))
      .toMatchObject({ command: 'INSERT', using: null })
    const multi = check.parseSchema(`CREATE POLICY m ON public.t FOR SELECT TO authenticated USING ((public.f() OR\n  (EXISTS ( SELECT 1\n   FROM public.u))));`)
    expect(multi.policies[0]).toMatchObject({ name: 'm', using: '(public.f() OR\n  (EXISTS ( SELECT 1\n   FROM public.u)))' })
  })

  it('reports an unguarded permissive USING (true) read on a company table', () => {
    const sql = [table('public.brp', ['id', 'company_id']),
      'CREATE POLICY open_read ON public.brp FOR SELECT TO authenticated USING (true);'].join('\n')
    expect(openReads(sql)).toEqual([
      { table: 'public.brp', policy: 'open_read', command: 'SELECT', roles: ['authenticated'], guarded: false },
    ])
  })

  it('marks the read guarded only when a restrictive company guard covers every client role', () => {
    const base = [table('public.brp', ['id', 'company_id']), guard('public.brp')]
    expect(openReads([...base, 'CREATE POLICY a ON public.brp FOR SELECT TO authenticated USING (true);'].join('\n'))[0].guarded).toBe(true)
    expect(openReads([...base, 'CREATE POLICY b ON public.brp FOR ALL TO anon USING (true);'].join('\n'))[0])
      .toMatchObject({ command: 'ALL', roles: ['anon'], guarded: false })
    expect(openReads([...base, 'CREATE POLICY c ON public.brp USING (true);'].join('\n'))[0])
      .toMatchObject({ roles: ['public'], guarded: false })
    const notCompany = [table('public.brp', ['id', 'company_id']),
      'CREATE POLICY g ON public.brp AS RESTRICTIVE FOR SELECT TO authenticated USING (public.gridex_user_is_platform_admin());',
      'CREATE POLICY d ON public.brp FOR SELECT TO authenticated USING (true);'].join('\n')
    expect(openReads(notCompany)[0].guarded).toBe(false)
  })

  it('ignores tables without company_id, restrictive TRUE, write commands, service_role and non-TRUE reads', () => {
    const sql = [
      table('public.catalog', ['id']), table('public.brp', ['id', 'company_id']),
      'CREATE POLICY a ON public.catalog FOR SELECT TO authenticated USING (true);',
      'CREATE POLICY b ON public.brp AS RESTRICTIVE FOR SELECT TO authenticated USING (true);',
      'CREATE POLICY c ON public.brp FOR INSERT TO authenticated WITH CHECK (true);',
      'CREATE POLICY d ON public.brp TO service_role USING (true) WITH CHECK (true);',
      'CREATE POLICY e ON public.brp FOR SELECT TO authenticated USING (public.gridex_can_read_company(company_id));',
    ].join('\n')
    expect(openReads(sql)).toEqual([])
  })

  it('fails on an unlisted read, a broken reason, an unverified pending capture, duplicates and stale entries', () => {
    const open: OpenRead[] = [
      { table: 'public.a', policy: 'p', command: 'SELECT', roles: ['authenticated'], guarded: true },
      { table: 'public.b', policy: 'p', command: 'SELECT', roles: ['authenticated'], guarded: false },
      { table: 'public.c', policy: 'p', command: 'SELECT', roles: ['authenticated'], guarded: true },
      { table: 'public.d', policy: 'p', command: 'SELECT', roles: ['authenticated'], guarded: true },
    ]
    const reasons = { restrictive_company_guard: 'guarded', pending_schema_capture: 'pending' }
    const ratchet: Ratchet = { reasons, exceptions: [
      { table: 'public.a', policy: 'p', reason: 'restrictive_company_guard' },
      { table: 'public.b', policy: 'p', reason: 'restrictive_company_guard' },
      { table: 'public.c', policy: 'p', reason: 'pending_schema_capture', migration: '20990101000000_x.sql' },
      { table: 'public.gone', policy: 'p', reason: 'restrictive_company_guard' },
      { table: 'public.gone', policy: 'p', reason: 'undeclared' },
    ] }
    const result = check.evaluateRatchet(open, ratchet, () => 'select 1;')
    expect(result.failures).toEqual([
      'duplicate exception public.gone (p)',
      'exception public.gone (p) has no declared reason "undeclared"',
      'public.b (p) is listed as guarded, but no restrictive company guard covers authenticated',
      'public.c (p) is pending capture, but migration 20990101000000_x.sql does not drop it',
      'new open company read: public.d policy p (SELECT TO authenticated USING (true))',
      'stale exception public.gone (p) is no longer an open read; remove it (--prune)',
      'stale exception public.gone (p) is no longer an open read; remove it (--prune)',
    ])
    const pending = check.evaluateRatchet([open[2]], { reasons, exceptions: [ratchet.exceptions![2]] },
      (name) => (name === '20990101000000_x.sql' ? 'drop  policy if exists p\n ON public.c;' : null))
    expect(pending.failures).toEqual([])
  })

  it('--prune only removes stale entries and never adds an open read', () => {
    const dir = mkdtempSync(join(tmpdir(), 'company-rls-ratchet-'))
    try {
      mkdirSync(join(dir, 'scripts', 'lib'), { recursive: true }); mkdirSync(join(dir, 'supabase', 'migrations'), { recursive: true })
      // CI preloads this relative boundary for every node child; keep it resolvable from the temp cwd.
      copyFileSync(resolve('scripts/lib/unit-loopback-network-boundary.cjs'), join(dir, 'scripts', 'lib', 'unit-loopback-network-boundary.cjs'))
      writeFileSync(join(dir, 'supabase', 'schema.sql'), [table('public.brp', ['company_id']), table('public.new', ['company_id']),
        guard('public.brp'), 'CREATE POLICY p ON public.brp FOR SELECT TO authenticated USING (true);',
        'CREATE POLICY q ON public.new FOR SELECT TO authenticated USING (true);'].join('\n'))
      const ratchetPath = join(dir, 'scripts', 'company-rls-using-true-ratchet.json')
      writeFileSync(ratchetPath, JSON.stringify({ reasons: { restrictive_company_guard: 'guarded' }, exceptions: [
        { table: 'public.brp', policy: 'p', reason: 'restrictive_company_guard' },
        { table: 'public.gone', policy: 'p', reason: 'restrictive_company_guard' },
      ] }))
      const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8' })

      const before = run()
      expect(before.status).toBe(1)
      expect(before.stderr).toContain('new open company read: public.new policy q')
      expect(before.stderr).toContain('stale exception public.gone (p)')

      expect(run('--prune').status).toBe(0)
      expect((JSON.parse(readFileSync(ratchetPath, 'utf8')) as Ratchet).exceptions).toEqual([
        { table: 'public.brp', policy: 'p', reason: 'restrictive_company_guard' },
      ])
      const after = run()
      expect(after.status).toBe(1)
      expect(after.stderr).toContain('new open company read: public.new policy q')
      expect(after.stderr).not.toContain('stale exception')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('passes on the repository: every open company read is a listed, verified exception', () => {
    const result = spawnSync(process.execPath, [script], { encoding: 'utf8' })
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    const ratchet = JSON.parse(readFileSync('scripts/company-rls-using-true-ratchet.json', 'utf8')) as Ratchet
    const brp = ratchet.exceptions?.filter((entry) => entry.table === 'public.ediel_brp_settings') ?? []
    // Until the schema capture shows the fix, the only accepted reason for the
    // BRP read is the migration that removes it.
    expect(brp.every((entry) => entry.reason === 'pending_schema_capture'
      && entry.migration === '20261208510000_ediel_brp_settings_company_select_policy.sql')).toBe(true)
  })
})
