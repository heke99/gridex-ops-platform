// ediel-defect: C2-BRP-RLS
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

type Policy = { name: string; table: string; permissive: boolean; command: string; roles: string[]; using: string | null }
type Schema = { tables: Map<string, Set<string>>; policies: Policy[]; issues?: string[] }
type OpenRead = { table: string; policy: string; command: string; roles: string[]; predicate: string; guarded: boolean }
type Entry = { table: string; policy: string; reason: string }
type Ratchet = { maxExceptions?: number; reasons?: Record<string, string>; exceptions?: Entry[] }
type Check = {
  MAX_EXCEPTIONS_CEILING: number
  parsePolicy(statement: string): Policy
  parseSchema(sql: string): Schema
  parseMigration(sql: string): Array<{ kind: string }>
  applyMigrations(schema: Schema, migrations: Array<{ name: string; sql: string }>): Schema & { issues: string[] }
  isOpenPredicate(expression: string, columns: Set<string>, table: string): boolean
  findOpenCompanyReads(schema: Schema): OpenRead[]
  evaluateRatchet(open: OpenRead[], ratchet: Ratchet, ceiling?: number): { failures: string[]; stale: Entry[] }
}

const script = resolve('scripts/check-company-rls-using-true.cjs')
const check = createRequire(import.meta.url)(script) as Check

// The locked baseline. The list in scripts/company-rls-using-true-ratchet.json
// must stay a subset of it, so swapping one entry for another fails even when
// the count is unchanged. Shrinking needs no change here; growing does.
const PERF = 'gridex_perf_authenticated_select_v1'
const BASELINE = new Set([
  ...[
    'base_price_components', 'billing_export_run_items', 'billing_export_runs', 'billing_import_batches',
    'billing_import_rows', 'billing_underlay_items', 'billing_underlays', 'campaign_versions', 'campaigns',
    'communication_log_events', 'company_capabilities', 'company_email_dns_records', 'company_email_settings',
    'company_email_templates', 'company_market_party_routes', 'company_memberships', 'contract_price_snapshots',
    'customer_cases', 'customer_contracts', 'customer_correction_requests', 'customer_data_tasks',
    'customer_import_batches', 'customer_import_rows', 'customer_info_requests', 'customer_portal_api_access_logs',
    'customer_portal_completions', 'customer_portal_identities', 'customer_site_resolution', 'customer_sites',
    'customers', 'ediel_ai_list_imports', 'ediel_ai_list_runs', 'ediel_business_errors', 'ediel_counterparties',
    'ediel_masterdata_reconciliation_items', 'ediel_message_events', 'ediel_message_splits', 'ediel_messages',
    'ediel_permission_cases', 'ediel_route_history', 'ediel_routing_decisions', 'ediel_system_test_settings',
    'ediel_transport_profiles', 'email_event_rules', 'external_contract_intakes', 'facility_data_quality_issues',
    'grid_owner_contact_routes', 'grid_owner_information_requests', 'grid_owners', 'integration_api_clients',
    'integration_api_rate_limit_events', 'integration_api_requests', 'metering_period_gaps', 'metering_points',
    'metering_values', 'normalized_metering_values', 'operations_automation_runs', 'platform_data_quality_issues',
    'powers_of_attorney', 'price_components', 'price_plan_versions', 'price_plans', 'pricing_preview_lines',
    'pricing_runs', 'production_route_wizard_runs', 'supplier_switch_events', 'supplier_switch_requests',
    'user_permission_overrides', 'webhook_subscriptions',
  ].map((table) => `public.${table}|${PERF}`),
  'public.canonical_energy_flow_events|canonical_energy_flow_events_platform_scope_read',
  'public.ediel_error_rules|ediel_error_rules_authenticated_read',
  'public.website_application_review_items|gridex_mp_74b6af3226c3404c05a6',
])

const canonicalGuard = '(( SELECT public.gridex_is_current_session_allowed() AS gridex_is_current_session_allowed) AND (( SELECT public.gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN ( SELECT public.gridex_user_company_ids() AS gridex_user_company_ids))))'
const guard = (table: string, roles = 'authenticated', using = canonicalGuard, name = 'tenant_lifecycle_select_guard') =>
  `CREATE POLICY ${name} ON ${table} AS RESTRICTIVE FOR SELECT TO ${roles} USING (${using});`
const table = (name: string, columns: string[]) =>
  `CREATE TABLE ${name} (\n${columns.map((column) => `    ${column} uuid,`).join('\n')}\n    CONSTRAINT x CHECK (true)\n);`
const read = (name: string, guarded = true): OpenRead =>
  ({ table: name, policy: 'p', command: 'SELECT', roles: ['authenticated'], predicate: 'true', guarded })

function overlay(sql: string, migrations: string[] = []) {
  return check.applyMigrations(check.parseSchema(sql),
    migrations.map((text, index) => ({ name: `2099010100000${index}_m.sql`, sql: text })))
}
const openReads = (sql: string, migrations: string[] = []) => check.findOpenCompanyReads(overlay(sql, migrations))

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

  it('removes comments before reading roles and predicates', () => {
    expect(check.parsePolicy("create policy c on public.t for select to authenticated -- using (company_id = auth.uid())\n /* with check */ using (true);"))
      .toMatchObject({ roles: ['authenticated'], using: 'true' })
    expect(check.parsePolicy("create policy s on public.t for select to authenticated using (note = '-- not a comment');"))
      .toMatchObject({ using: "note = '-- not a comment'" })
  })
})

describe('open predicates', () => {
  const columns = new Set(['id', 'company_id', 'status', 'user_id'])
  it.each([
    'true', '(1 = 1)', '(auth.uid() IS NOT NULL)', '((select auth.uid()) is not null)', '(company_id IS NOT NULL)',
    "(status = 'published'::text)", '(public.gridex_user_is_platform_admin() OR true)', '(public.gridex_can_read_company(company_id) OR (1 = 1))',
    "(( SELECT auth.role() AS role) = 'authenticated'::text)", '(select public.gridex_is_current_session_allowed())',
    // Bypasses found in review.
    'CASE WHEN auth.uid() IS NOT NULL THEN true ELSE false END', '(company_id IS DISTINCT FROM auth.uid())',
    '(company_id <> (SELECT auth.uid()))', 'public.valfri_fn(company_id)',
    // Further negations, unknown functions and CASE forms.
    '(NOT (company_id IN (SELECT public.gridex_user_company_ids())))', 'coalesce(public.gridex_can_read_company(company_id), true)',
    '(CASE WHEN public.gridex_can_read_company(company_id) THEN true END OR false)',
    '(CASE WHEN (company_id IS NULL) THEN false ELSE (1 = 1) END)',
  ])('%s is open', (predicate) => {
    expect(check.isOpenPredicate(predicate, columns, 'public.t')).toBe(true)
  })
  it.each([
    canonicalGuard, 'public.gridex_can_read_company(company_id)', '(company_id IN (SELECT public.gridex_user_company_ids()))',
    '( SELECT public.gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)', "(auth.role() = 'service_role'::text)",
    '((company_id IS NULL) OR public.gridex_can_read_company(company_id))', 'false', '(user_id = auth.uid())',
    "((status <> 'x'::text) AND public.gridex_can_read_company(company_id))",
    '(public.gridex_user_is_platform_admin() OR CASE WHEN (company_id IS NULL) THEN false ELSE public.gridex_can_read_company(company_id) END)',
    'CASE WHEN company_id IS NULL AND auth.uid() IS NOT NULL THEN false ELSE public.gridex_can_read_company(company_id) END',
  ])('%s is not open', (predicate) => {
    expect(check.isOpenPredicate(predicate, columns, 'public.t')).toBe(false)
  })
  // A column name is matched literally: the dot in "a.b" must not stand for any character.
  it('does not read another name as the column a.b', () => {
    const dotted = new Set(['a.b'])
    expect(check.isOpenPredicate('(axb = auth.uid())', dotted, 'public.t')).toBe(true)
    expect(check.isOpenPredicate('(a.b = auth.uid())', dotted, 'public.t')).toBe(false)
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
    expect(openReads([base, guard('public.brp', 'authenticated', 'public.valfri_fn(company_id)'), open].join('\n'))[0].guarded).toBe(false)
    const anyone = 'CREATE POLICY c ON public.brp USING (true);'
    expect(openReads([base, guard('public.brp'), anyone].join('\n'))[0]).toMatchObject({ roles: ['public'], guarded: false })
    expect(openReads([base, guard('public.brp'), guard('public.brp', 'anon', 'false', 'deny'), anyone].join('\n'))[0])
      .toMatchObject({ roles: ['public'], guarded: true })
  })

  it('applies literal statements of migrations newer than the capture', () => {
    const base = [table('public.brp', ['id', 'company_id']), guard('public.brp'),
      `CREATE POLICY ${PERF} ON public.brp FOR SELECT TO authenticated USING (true);`].join('\n')
    expect(openReads(base)).toHaveLength(1)
    // A fix: drop the TRUE branch, add a company-scoped one.
    expect(openReads(base, [`drop policy if exists ${PERF} on public.brp;
      create policy brp_company on public.brp as permissive for select to authenticated
        using ((select public.gridex_is_current_session_allowed()) and ((select public.gridex_user_is_platform_admin())
          or company_id in (select public.gridex_user_company_ids())));`])).toEqual([])
    // A later migration that recreates it, with an unqualified table name.
    expect(openReads(base, [`drop policy if exists ${PERF} on public.brp;`,
      `create policy ${PERF} on brp for select to authenticated using (true);`]).map((r) => r.policy)).toEqual([PERF])
    // New open reads on an existing and on a new company table.
    expect(openReads(base, [`create policy "Open" on brp for select to anon using (1 = 1);
      create table if not exists public.fresh (id uuid primary key, company_id uuid not null, note text);
      create policy fresh_read on public.fresh for select to authenticated using (auth.uid() is not null);
      alter table public.later add column if not exists company_id uuid;`]).map((r) => `${r.table}|${r.policy}`))
      .toEqual([`public.brp|${PERF}`, 'public.brp|Open', 'public.fresh|fresh_read'])
    // ALTER POLICY that opens a scoped policy, and a rename.
    expect(openReads(base, [`drop policy ${PERF} on public.brp;`,
      'create policy scoped on public.brp for select to authenticated using (public.gridex_can_read_company(company_id));',
      'alter policy scoped on public.brp to authenticated using ((company_id is not null));',
      'alter policy scoped on public.brp rename to renamed;']))
      .toEqual([{ table: 'public.brp', policy: 'renamed', command: 'SELECT', roles: ['authenticated'],
        predicate: 'company_id is not null', guarded: true }])
  })

  it('ignores commented-out policy SQL instead of crashing, and still reads a commented policy', () => {
    const base = table('public.brp', ['id', 'company_id'])
    const migration = `-- create policy broken here, to be done later
      /* create policy x on public.brp using (true) */
      create policy c on public.brp for select to authenticated -- scoped below? no
        /* note */ using (true);`
    expect(() => overlay(base, [migration])).not.toThrow()
    expect(openReads(base, [migration]).map((r) => r.policy)).toEqual(['c'])
  })

  it('reports policy SQL built at run time in a new migration for manual review', () => {
    const base = table('public.brp', ['id', 'company_id'])
    const result = overlay(base, [
      "execute format('create policy %I on public.%I for select to authenticated using (true)', 'p', 'brp');",
      "execute 'drop policy q on public.brp';",
      "select 'no policy here'; create table public.other (id uuid);",
    ])
    expect(result.issues).toEqual([
      "20990101000000_m.sql: policy SQL built at run time (create policy); review it manually or capture the schema first",
      "20990101000001_m.sql: policy SQL built at run time (drop policy); review it manually or capture the schema first",
    ])
  })
})

describe('ratchet', () => {
  const reasons = { restrictive_company_guard: 'guarded', pending_schema_capture: 'pending', custom_bypass: 'declared in JSON' }

  it('accepts only the guarded reason, whatever the JSON declares, and fails on unlisted, duplicate and stale entries', () => {
    const open = [read('public.a'), read('public.b', false), read('public.c'), read('public.p')]
    const exceptions: Entry[] = [
      { table: 'public.a', policy: 'p', reason: 'restrictive_company_guard' },
      { table: 'public.b', policy: 'p', reason: 'restrictive_company_guard' },
      { table: 'public.c', policy: 'p', reason: 'custom_bypass' },
      { table: 'public.p', policy: 'p', reason: 'pending_schema_capture' },
      { table: 'public.gone', policy: 'p', reason: 'restrictive_company_guard' },
      { table: 'public.gone', policy: 'p', reason: 'restrictive_company_guard' },
    ]
    const result = check.evaluateRatchet([...open, read('public.d')], { maxExceptions: 6, reasons, exceptions }, 6)
    expect(result.failures).toEqual([
      'exception public.c (p) has unknown reason "custom_bypass"',
      'exception public.p (p) has unknown reason "pending_schema_capture"',
      'duplicate exception public.gone (p)',
      'public.b (p) is listed as guarded, but no canonical restrictive company guard covers authenticated',
      'new open company read: public.d policy p (SELECT TO authenticated USING (true))',
      'stale exception public.gone (p) is no longer an open read; remove it (--prune)',
      'stale exception public.gone (p) is no longer an open read; remove it (--prune)',
    ])
  })

  it('requires maxExceptions to equal the entries and the script ceiling, so the JSON alone cannot raise it', () => {
    const entries = (n: number) => Array.from({ length: n }, (_, i) => ({ table: `public.t${i}`, policy: 'p', reason: 'restrictive_company_guard' }))
    const opens = (n: number) => Array.from({ length: n }, (_, i) => read(`public.t${i}`))
    expect(check.evaluateRatchet(opens(2), { maxExceptions: 2, exceptions: entries(2) }, 2).failures).toEqual([])
    expect(check.evaluateRatchet(opens(3), { maxExceptions: 3, exceptions: entries(3) }, 2).failures)
      .toEqual(['maxExceptions 3 must equal MAX_EXCEPTIONS_CEILING 2 in scripts/check-company-rls-using-true.cjs'])
    expect(check.evaluateRatchet(opens(3), { maxExceptions: 2, exceptions: entries(3) }, 2).failures)
      .toEqual(['exception list grew to 3, above maxExceptions 2'])
    expect(check.evaluateRatchet(opens(1), { maxExceptions: 2, exceptions: entries(1) }, 2).failures)
      .toEqual(['maxExceptions 2 is above the 1 listed exceptions; lower it (--prune)'])
    expect(check.evaluateRatchet([], { exceptions: [] }, 0).failures).toEqual(['maxExceptions must be a non-negative integer'])
  })
})

describe('command line', () => {
  function fixture(schemaSql: string, ratchet: Ratchet, ceiling: number, migrations: Record<string, string> = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'company-rls-ratchet-'))
    mkdirSync(join(dir, 'scripts', 'lib'), { recursive: true }); mkdirSync(join(dir, 'supabase', 'migrations'), { recursive: true })
    // CI preloads this relative boundary for every node child; keep it resolvable from the temp cwd.
    copyFileSync(resolve('scripts/lib/unit-loopback-network-boundary.cjs'), join(dir, 'scripts', 'lib', 'unit-loopback-network-boundary.cjs'))
    const copy = join(dir, 'scripts', 'check-company-rls-using-true.cjs')
    writeFileSync(copy, readFileSync(script, 'utf8').replace(/^const MAX_EXCEPTIONS_CEILING = \d+$/m, `const MAX_EXCEPTIONS_CEILING = ${ceiling}`))
    writeFileSync(join(dir, 'supabase', 'schema.sql'), schemaSql)
    writeFileSync(join(dir, 'scripts', 'supabase-types-manifest.json'), JSON.stringify({ latest_migration: '20990101000000_captured.sql' }))
    writeFileSync(join(dir, 'scripts', 'company-rls-using-true-ratchet.json'), JSON.stringify(ratchet))
    for (const [name, sql] of Object.entries({ '20990101000000_captured.sql': 'select 1;', ...migrations })) {
      writeFileSync(join(dir, 'supabase', 'migrations', name), sql)
    }
    return {
      dir,
      run: (...args: string[]) => spawnSync(process.execPath, [copy, ...args], { cwd: dir, encoding: 'utf8' }),
      ratchet: () => JSON.parse(readFileSync(join(dir, 'scripts', 'company-rls-using-true-ratchet.json'), 'utf8')) as Ratchet,
      ceiling: () => /^const MAX_EXCEPTIONS_CEILING = (\d+)$/m.exec(readFileSync(copy, 'utf8'))?.[1],
    }
  }
  const schemaSql = [table('public.brp', ['company_id']), guard('public.brp'),
    'CREATE POLICY p ON public.brp FOR SELECT TO authenticated USING (true);'].join('\n')
  const listed = { maxExceptions: 1, exceptions: [{ table: 'public.brp', policy: 'p', reason: 'restrictive_company_guard' }] }

  it('fails on an open read or run-time policy SQL in a migration that the schema capture does not show yet', () => {
    const f = fixture(schemaSql, listed, 1, {
      '20990102000000_new.sql': 'create table public.fresh (id uuid, company_id uuid);\ncreate policy fresh_open on public.fresh for select to authenticated using (true);',
      '20990103000000_dynamic.sql': "execute format('drop policy if exists %I on public.brp', 'p');",
      '20981231000000_older.sql': "create policy ignored_older on public.brp for select to anon using (true); execute 'create policy x';",
    })
    try {
      const result = f.run()
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('new open company read: public.fresh policy fresh_open')
      expect(result.stderr).toContain('20990103000000_dynamic.sql: policy SQL built at run time (drop policy)')
      expect(result.stderr).not.toContain('ignored_older')
      expect(result.stderr).not.toContain('20981231000000_older.sql')
    } finally {
      rmSync(f.dir, { recursive: true, force: true })
    }
  })

  it('--prune only removes stale entries, lowers the JSON and the script ceiling, and never adds an open read', () => {
    const f = fixture(schemaSql + '\n' + table('public.new', ['company_id']) + '\nCREATE POLICY q ON public.new FOR SELECT TO authenticated USING (true);',
      { maxExceptions: 2, exceptions: [...listed.exceptions, { table: 'public.gone', policy: 'p', reason: 'restrictive_company_guard' }] }, 2)
    try {
      const before = f.run()
      expect(before.status).toBe(1)
      expect(before.stderr).toContain('new open company read: public.new policy q')
      expect(before.stderr).toContain('stale exception public.gone (p)')

      expect(f.run('--prune').status).toBe(0)
      expect(f.ratchet()).toEqual({ maxExceptions: 1, exceptions: listed.exceptions })
      expect(f.ceiling()).toBe('1')
      const after = f.run()
      expect(after.status).toBe(1)
      expect(after.stderr).toContain('new open company read: public.new policy q')
      expect(after.stderr).not.toContain('stale exception')
      expect(after.stderr).not.toContain('maxExceptions')
    } finally {
      rmSync(f.dir, { recursive: true, force: true })
    }
  })
})

describe('repository', () => {
  it('passes: every open company read is a listed, guarded exception', () => {
    const result = spawnSync(process.execPath, [script], { encoding: 'utf8' })
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
  })

  it('locks the exception set: a subset of the baseline, with maxExceptions equal to the entries and the ceiling', () => {
    const ratchet = JSON.parse(readFileSync('scripts/company-rls-using-true-ratchet.json', 'utf8')) as Ratchet
    const keys = (ratchet.exceptions ?? []).map((entry) => `${entry.table}|${entry.policy}`)
    expect(keys.filter((entry) => !BASELINE.has(entry))).toEqual([])
    expect(new Set(keys).size).toBe(keys.length)
    expect(ratchet.maxExceptions).toBe(keys.length)
    expect(check.MAX_EXCEPTIONS_CEILING).toBe(keys.length)
    expect(check.MAX_EXCEPTIONS_CEILING).toBeLessThanOrEqual(BASELINE.size)
    expect(Object.keys(ratchet.reasons ?? {})).toEqual(['restrictive_company_guard'])
  })

  it('shows no open BRP read once the pending migration is applied to the captured schema', () => {
    const captured = (JSON.parse(readFileSync('scripts/supabase-types-manifest.json', 'utf8')) as { latest_migration: string }).latest_migration
    const migration = '20261208510000_ediel_brp_settings_company_select_policy.sql'
    const schema = check.parseSchema(readFileSync('supabase/schema.sql', 'utf8'))
    const state = migration > captured
      ? check.applyMigrations(schema, [{ name: migration, sql: readFileSync(`supabase/migrations/${migration}`, 'utf8') }])
      : schema
    expect(check.findOpenCompanyReads(state).filter((r) => r.table === 'public.ediel_brp_settings')).toEqual([])
    expect(state.issues ?? []).toEqual([])
  })

  it('parses every existing migration without crashing', () => {
    for (const name of readdirSync('supabase/migrations').filter((file) => file.endsWith('.sql'))) {
      expect(() => check.parseMigration(readFileSync(`supabase/migrations/${name}`, 'utf8')), name).not.toThrow()
    }
  }, 60_000)
})
