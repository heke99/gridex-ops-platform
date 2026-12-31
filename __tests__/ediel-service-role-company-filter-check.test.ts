// ediel-defect: C2-TJANSTEROLL-BOLAGSFILTER
// Rättningsplan steg 1, "Klart när: noll tjänsterollsfrågor utan bolagsfilter i
// lib/ediel och lib/inbound-mail, kontrollerat i CI".
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

type Chain = { table: string; operation: string; line: number; filtered: boolean; detail: string; marker?: string | null }
type Located = Chain & { file: string }
type Entry = { file: string; table: string; count?: number; kommenterade?: number; reason: string; note?: string }
type Baseline = { maxExceptions?: number; reasons?: Record<string, string>; exceptions?: Entry[] }
type Check = {
  MAX_EXCEPTIONS_CEILING: number
  MAX_ATT_RATTA_CEILING: number
  LEGITIMATE_REASONS: Set<string>
  KNOWN_REASONS: Set<string>
  ROOTS: string[]
  analyzeSource(source: string, fileName?: string): Chain[]
  scan(root?: string): Located[]
  evaluateBaseline(chains: Located[], baseline: Baseline, ceiling?: number, relations?: Map<string, boolean>, attRattaCeiling?: number | null):
    { failures: string[]; notices: string[]; actual: Map<string, number>; commented: Map<string, number>; attRatta: number }
  relationsWithCompany(schemaSql: string): Map<string, boolean>
}

const script = resolve('scripts/check-ediel-service-role-company-filter.cjs')
const baselinePath = 'scripts/ediel-service-role-company-filter-baseline.json'
const check = createRequire(import.meta.url)(script) as Check

const one = (body: string) => {
  const chains = check.analyzeSource(`import { supabaseService } from '@/lib/supabase/service'\n${body}`)
  expect(chains).toHaveLength(1)
  return chains[0]
}
const fn = (body: string) => `export async function f(companyId: string, id: string, input: Record<string, unknown>) {\n${body}\n}`

describe('company filter on a supabaseService.from() chain', () => {
  it('recognises only the exact company directory id when reading one company', () => {
    const validate = (query: string) => one(fn('await supabaseService.' + query)).filtered
    expect(validate("from('companies').select('id').eq('id', companyId)")).toBe(true)
    expect(validate("from('companies').select('id').eq('id', id)")).toBe(false)
    expect(validate("from('companies').select('id').in('id', [companyId, id])")).toBe(false)
    expect(validate("from('companies').update({name:'x'}).eq('id', companyId)")).toBe(false)
    expect(validate("from('ediel_mailboxes').select('*').eq('id', companyId)")).toBe(false)
  })

  it.each([
    ["await supabaseService.from('t').select('*').eq('id', id).eq('company_id', companyId)", 'select'],
    ["await supabaseService\n  .from('t')\n  .select('*')\n  .in('company_id', [companyId])", 'select'],
    ["await supabaseService.from('t').update({ a: 1 }).eq('id', id).eq('company_id', companyId)", 'update'],
    ["await supabaseService.from('t').delete().match({ id, company_id: companyId })", 'delete'],
    ["await supabaseService.from('t').select('*').filter('company_id', 'eq', companyId)", 'select'],
    ["await supabaseService.from('t').select('*').or(`company_id.eq.${companyId},and(company_id.is.null,scope.eq.platform_shared)`)", 'select'],
    ["await supabaseService.from('t').select('*').or(`company_id.is.null,${postgrestEq('company_id', companyId)}`)", 'select'],
    ["await (supabaseService.from('t') as any).select('*').eq('company_id', companyId)", 'select'],
    ["await supabaseService.schema('gridex').from('t').select('*').eq('company_id', companyId)", 'select'],
  ])('%s is filtered', (statement, operation) => {
    expect(one(fn(statement))).toMatchObject({ filtered: true, operation })
  })

  it.each([
    ["await supabaseService.from('t').select('*').eq('id', id)", 'inget bolagsfilter'],
    ["await supabaseService.from('t').update({ company_id: companyId }).eq('id', id)", 'inget bolagsfilter'],
    ["await supabaseService.from('t').delete().eq('id', id)", 'inget bolagsfilter'],
    ["await supabaseService.from('t').select('*').neq('company_id', companyId)", 'inget bolagsfilter'],
    ["await supabaseService.from('t').select('*').not('company_id', 'is', null)", 'inget bolagsfilter'],
    ["await supabaseService.from('t').select('*').is('company_id', null)", 'company_id IS NULL'],
    ["await supabaseService.from('t').select('*').or(`company_id.eq.${companyId},status.eq.open`)", 'inget bolagsfilter'],
    ["await supabaseService.from('t').select('*').or('company_id.is.null,ediel_message_id.is.null')", 'inget bolagsfilter'],
    ["await supabaseService.from('t').select('*').eq('other_company_id', companyId)", 'inget bolagsfilter'],
    ["await supabaseService.from('t').select('*').eq(column, companyId)", 'inget bolagsfilter'],
  ])('%s is not filtered', (statement, detail) => {
    expect(one(fn(statement))).toMatchObject({ filtered: false, detail })
  })

  it('reads the table name, schema and line, and marks a table name that is not a literal', () => {
    expect(one(fn("\n\nawait supabaseService.from('ediel_messages').select('*')"))).toMatchObject({ table: 'ediel_messages', line: 5 })
    expect(one(fn("await supabaseService.schema('gridex').from('rules').select('*')")).table).toBe('gridex.rules')
    expect(one(`const TABLE = 'ediel_outbox'\n${fn('await supabaseService.from(TABLE).select()')}`).table).toBe('ediel_outbox')
    expect(one('export const read = (table: string) => supabaseService.from(table).select()').table).toBe('(dynamisk: table)')
  })

  it('follows a local alias of the service client and ignores other clients and rpc', () => {
    expect(one(fn("const db = supabaseService as unknown as Loose\nawait db.from('t').select('*')")).filtered).toBe(false)
    const none = check.analyzeSource(fn("await tenantDb(companyId).from('t').select('*')\nawait supabaseService.rpc('x', { p_company_id: companyId })\nawait other.from('t').select('*')"))
    expect(none).toEqual([])
  })
})

describe('insert and upsert payloads', () => {
  it.each([
    "await supabaseService.from('t').insert({ company_id: companyId, a: 1 })",
    "await supabaseService.from('t').insert({ 'company_id': null, a: 1 }).select('id').single()",
    "await supabaseService.from('t').insert([{ company_id: companyId }, { company_id: companyId }])",
    "await supabaseService.from('t').upsert(rows.map((row) => ({ ...row, company_id: companyId })), { onConflict: 'id' })",
    "await supabaseService.from('t').insert(rows.map((row) => { return { company_id: companyId, row } }))",
    "const payload = cleanObject({ company_id: companyId, a: input.a })\nawait supabaseService.from('t').insert(payload)",
    "const base = { company_id: companyId }\nawait supabaseService.from('t').insert({ ...base, a: 1 })",
    "const rows = [input.a ? { company_id: companyId, a: 1 } : null, { company_id: companyId }].filter(Boolean)\nawait supabaseService.from('t').upsert(rows)",
    "const rows: Row[] = []\nfor (const a of list) rows.push({ company_id: companyId, a })\nawait supabaseService.from('t').insert(rows)",
  ])('%s carries company_id', (statement) => {
    expect(one(fn(statement))).toMatchObject({ filtered: true })
  })

  it.each([
    ["await supabaseService.from('t').insert({ a: 1 })", 'payload utan company_id'],
    ["await supabaseService.from('t').insert([{ company_id: companyId }, { a: 1 }])", 'payload utan company_id'],
    ["await supabaseService.from('t').insert({ a: 1 }).eq('company_id', companyId)", 'payload utan company_id'],
    ["await supabaseService.from('t').insert(input)", 'payload ej utläsbar (byggs utanför anropet)'],
    ["await supabaseService.from('t').insert({ ...input, a: 1 })", 'payload ej utläsbar (byggs utanför anropet)'],
    ["await supabaseService.from('t').insert(build({ company_id: companyId }))", 'payload ej utläsbar (byggs utanför anropet)'],
    ["const rows: Row[] = []\nrows.push({ company_id: companyId })\nrows.push({ a: 1 })\nawait supabaseService.from('t').insert(rows)", 'payload utan company_id'],
  ])('%s does not', (statement, detail) => {
    expect(one(fn(statement))).toMatchObject({ filtered: false, detail })
  })
})

describe('builders stored in a variable', () => {
  it('counts the filter added on the variable later in the same function', () => {
    expect(one(fn("let query = supabaseService.from('t').select('*').eq('id', id)\nquery = query.eq('company_id', companyId)\nreturn query.limit(1)")))
      .toMatchObject({ filtered: true, operation: 'select' })
    expect(one(fn("const builder = supabaseService.from('t')\nreturn builder.update({ a: 1 }).eq('id', id).eq('company_id', companyId)")))
      .toMatchObject({ filtered: true, operation: 'update' })
    expect(one(fn("const update = supabaseService.from('t').update({ a: 1 }).eq('id', id)\nconst scoped = update.eq('company_id', companyId)\nreturn scoped.select('*')")))
      .toMatchObject({ filtered: true })
  })

  it('does not accept a filter that is only added in a conditional branch', () => {
    for (const body of [
      "let query = supabaseService.from('t').select('*')\nif (companyId) query = query.eq('company_id', companyId)\nreturn query",
      "let query = supabaseService.from('t').select('*')\nquery = companyId ? query.eq('company_id', companyId) : query\nreturn query",
      "let query = supabaseService.from('t').select('*')\ncompanyId && (query = query.eq('company_id', companyId))\nreturn query",
      "let query = supabaseService.from('t').select('*')\nfor (const c of list) query = query.eq('company_id', c)\nreturn query",
    ]) {
      expect(one(fn(body)), body).toMatchObject({ filtered: false, detail: 'bolagsfilter endast i villkorlig gren' })
    }
  })

  it('accepts a branch pair that scopes to the company or to company-less rows, never wider', () => {
    expect(one(fn("let query = supabaseService.from('t').select('*')\nquery = companyId ? query.eq('company_id', companyId) : query.is('company_id', null)\nreturn query")))
      .toMatchObject({ filtered: true })
    expect(one(fn("let query = supabaseService.from('t').select('*')\nif (companyId) query = query.eq('company_id', companyId)\nelse query = query.is('company_id', null)\nreturn query")))
      .toMatchObject({ filtered: true })
    expect(one(fn("let query = supabaseService.from('t').select('*')\nif (companyId) query = query.eq('company_id', companyId)\nelse query = query.eq('id', id)\nreturn query")))
      .toMatchObject({ filtered: false })
  })

  it('applies calls chained on a ?: to both of its branches', () => {
    expect(one(fn("const messages = supabaseService.from('t')\nreturn (input.raw ? messages.select('a,raw') : messages.select('a')).eq('company_id', companyId)")))
      .toMatchObject({ filtered: true, operation: 'select' })
  })

  it('judges every query built by a () => supabaseService.from() factory', () => {
    expect(one(fn("const scope = () => supabaseService.from('t')\nawait scope().select('*').eq('company_id', companyId)\nawait scope().update({ a: 1 }).eq('id', id).eq('company_id', companyId)")))
      .toMatchObject({ filtered: true })
    expect(one(fn("const scope = () => supabaseService.from('t')\nawait scope().select('*').eq('company_id', companyId)\nawait scope().update({ a: 1 }).eq('id', id)")))
      .toMatchObject({ filtered: false, operation: 'update' })
  })

  it('does not credit a filter on another query, in another function or passed to a helper', () => {
    const chains = check.analyzeSource(`import { supabaseService } from '@/lib/supabase/service'
      export async function a(id: string) { const query = supabaseService.from('t').select('*').eq('id', id); return query }
      export async function b(companyId: string) { const query = supabaseService.from('u').select('*'); return query.eq('company_id', companyId) }
      export async function c(id: string, companyId: string) { let query = supabaseService.from('v').select('*'); query = applyCompanyScope(query, companyId); return query }`)
    expect(chains.map((chain) => [chain.table, chain.filtered])).toEqual([['t', false], ['u', true], ['v', false]])
    // Two same-named variables in sibling blocks are two queries.
    const blocks = check.analyzeSource(`import { supabaseService } from '@/lib/supabase/service'
      export async function d(id: string, companyId: string, first: boolean) {
        if (first) { const query = supabaseService.from('t').select('*').eq('id', id); return query.limit(1) }
        { const query = supabaseService.from('u').select('*'); return query.eq('company_id', companyId) }
      }`)
    expect(blocks.map((chain) => [chain.table, chain.filtered])).toEqual([['t', false], ['u', true]])
  })
})

describe('baseline ratchet', () => {
  const chain = (file: string, table: string, detail = 'inget bolagsfilter'): Located =>
    ({ file, table, operation: 'select', line: 1, filtered: false, detail })
  const entry = (file: string, table: string, count = 1, reason = 'ATT_RATTA'): Entry => ({ file, table, count, reason })

  it('fails on a new file/table pair, a higher count, an unknown reason and a duplicate; a lower count is a notice', () => {
    const chains = [chain('a.ts', 't'), chain('a.ts', 't'), chain('b.ts', 't'), chain('new.ts', 'u'),
      { ...chain('ok.ts', 't'), filtered: true }]
    const result = check.evaluateBaseline(chains, { maxExceptions: 8, exceptions: [
      entry('a.ts', 't', 1), entry('b.ts', 't', 3), entry('c.ts', 't', 1, 'TILLFALLIGT'), entry('gone.ts', 't', 2), entry('gone.ts', 't', 1),
    ] }, 8)
    expect(result.failures).toEqual([
      'exception c.ts (t) has unknown reason "TILLFALLIGT"',
      'duplicate exception gone.ts (t)',
      'a.ts table t: 2 queries without company filter, the baseline allows 1 (1 select: inget bolagsfilter; 1 select: inget bolagsfilter)',
      'service-role query without company filter: new.ts table u (1 select: inget bolagsfilter)',
    ])
    expect(result.notices).toEqual(['b.ts table t: 1 unfiltered, down from 3', 'c.ts table t: 0 unfiltered, down from 1',
      'gone.ts table t: 0 unfiltered, down from 2', 'gone.ts table t: 0 unfiltered, down from 1'])
  })

  it('requires maxExceptions to equal the listed counts and the script ceiling, so the JSON alone cannot raise it', () => {
    const chains = [chain('a.ts', 't'), chain('a.ts', 't')]
    expect(check.evaluateBaseline(chains, { maxExceptions: 2, exceptions: [entry('a.ts', 't', 2)] }, 2).failures).toEqual([])
    expect(check.evaluateBaseline(chains, { maxExceptions: 2, exceptions: [entry('a.ts', 't', 2)] }, 1).failures)
      .toEqual(['maxExceptions 2 must equal MAX_EXCEPTIONS_CEILING 1 in scripts/check-ediel-service-role-company-filter.cjs'])
    expect(check.evaluateBaseline(chains, { maxExceptions: 1, exceptions: [entry('a.ts', 't', 2)] }, 1).failures)
      .toEqual(['the listed counts add up to 2, but maxExceptions is 1'])
    expect(check.evaluateBaseline(chains, { exceptions: [entry('a.ts', 't', 2)] }, 2).failures).toEqual(['maxExceptions must be a non-negative integer'])
    expect(check.evaluateBaseline(chains, { maxExceptions: 0, exceptions: [{ file: 'a.ts', table: 't', count: 0, reason: 'ATT_RATTA' }] }, 0).failures)
      .toContain('exception a.ts (t) needs a positive count')
  })

  it('ATT_RATTA has its own ceiling: a new or reclassified ATT_RATTA query fails, a fixed one is a notice', () => {
    const chains = [chain('a.ts', 't'), chain('b.ts', 't'), chain('b.ts', 't')]
    const baseline = { maxExceptions: 3, exceptions: [entry('a.ts', 't', 1, 'PLATTFORMSJOBB_ALLA_BOLAG'), entry('b.ts', 't', 2)] }
    expect(check.evaluateBaseline(chains, baseline, 3, new Map(), 2).failures).toEqual([])
    // The total is unchanged, but a listed platform job was relabelled as a defect to make room.
    const relabelled = { maxExceptions: 3, exceptions: [entry('a.ts', 't', 1), entry('b.ts', 't', 2)] }
    expect(check.evaluateBaseline(chains, relabelled, 3, new Map(), 2).failures)
      .toEqual(['3 queries are listed with reason ATT_RATTA, but MAX_ATT_RATTA_CEILING is 2; ATT_RATTA never grows'])
    expect(check.evaluateBaseline(chains, baseline, 3, new Map(), 5).notices).toContain('2 queries with reason ATT_RATTA, down from 5')
  })

  it('reads the reason from a service-role-undantag comment directly above the statement of the call', () => {
    const marked = one(`// service-role-undantag PLATTFORMSJOBB_ALLA_BOLAG: cronen läser alla bolag och larmar per bolag.
      const r = await supabaseService.from('ediel_messages').select('id')`)
    expect(marked).toMatchObject({ filtered: false, marker: 'PLATTFORMSJOBB_ALLA_BOLAG' })
    // No comment, a comment without an explanation, and a comment on another statement are no reason.
    expect(one("const r = await supabaseService.from('ediel_messages').select('id')").marker).toBeNull()
    expect(one(`// service-role-undantag PLATTFORMSJOBB_ALLA_BOLAG: ok
      const r = await supabaseService.from('ediel_messages').select('id')`).marker).toBeNull()
    expect(one(`// service-role-undantag PLATTFORMSJOBB_ALLA_BOLAG: cronen läser alla bolag och larmar per bolag.
      const other = 1
      const r = await supabaseService.from('ediel_messages').select('id')`).marker).toBeNull()
  })

  it('accepts a new legitimate query only with the comment at the call and a baseline entry with reason, note and kommenterade', () => {
    const J = 'PLATTFORMSJOBB_ALLA_BOLAG'
    const marked = (file: string, marker: string | null = J): Located => ({ ...chain(file, 't'), marker })
    const listed = (extra: Partial<Entry> = {}): Entry => ({ file: 'cron.ts', table: 't', kommenterade: 1, reason: J, note: 'Cronen läser alla bolag och larmar per bolag.', ...extra })
    const run = (chains: Located[], exceptions: Entry[], max = 0) => check.evaluateBaseline(chains, { maxExceptions: max, exceptions }, max, new Map(), 0)
    // Accepted, and outside both ceilings (maxExceptions 0, ATT_RATTA ceiling 0).
    expect(run([marked('cron.ts')], [listed()])).toMatchObject({ failures: [], notices: [] })
    // The comment alone is not enough: the pair must be listed.
    expect(run([marked('cron.ts')], []).failures)
      .toEqual(['commented service-role query is not listed in the baseline: cron.ts table t (1 select: PLATTFORMSJOBB_ALLA_BOLAG); add the pair with reason, note and kommenterade'])
    // A new entry without a reason fails, with or without the comment.
    expect(run([marked('cron.ts')], [listed({ reason: undefined as unknown as string })]).failures).toEqual([
      'exception cron.ts (t) has unknown reason "undefined"',
      'exception cron.ts (t): a commented query cannot have reason "undefined"',
      'cron.ts table t: the comment at line 1 says PLATTFORMSJOBB_ALLA_BOLAG, the baseline says undefined',
    ])
    expect(run([chain('cron.ts', 't')], [{ file: 'cron.ts', table: 't', count: 1 } as Entry], 1).failures)
      .toEqual(['exception cron.ts (t) has unknown reason "undefined"'])
    // The entry alone is not enough: without the comment the query is an ordinary new unfiltered query.
    expect(run([chain('cron.ts', 't')], [listed()]).failures).toEqual([
      'service-role query without company filter: cron.ts table t (1 select: inget bolagsfilter)',
      'exception cron.ts (t) lists 1 commented queries, but no call carries a service-role-undantag comment',
    ])
    // No note, a second commented query, a reason that differs from the comment, and ATT_RATTA as the reason.
    expect(run([marked('cron.ts')], [listed({ note: undefined })]).failures).toEqual(['exception cron.ts (t): a commented query needs a note that says why'])
    expect(run([marked('cron.ts'), marked('cron.ts')], [listed()]).failures)
      .toEqual(['cron.ts table t: 2 commented queries without company filter, the baseline lists 1 (1 select: PLATTFORMSJOBB_ALLA_BOLAG; 1 select: PLATTFORMSJOBB_ALLA_BOLAG)'])
    expect(run([marked('cron.ts')], [listed({ reason: 'BOLAGSUPPLOSNING_FORE_KANT_BOLAG' })]).failures)
      .toEqual(['cron.ts table t: the comment at line 1 says PLATTFORMSJOBB_ALLA_BOLAG, the baseline says BOLAGSUPPLOSNING_FORE_KANT_BOLAG'])
    expect(run([marked('cron.ts')], [listed({ reason: 'ATT_RATTA' })]).failures).toContain('exception cron.ts (t): a commented query cannot have reason "ATT_RATTA"')
    // A comment that names ATT_RATTA or an unknown reason is no comment: the query counts as an ordinary one.
    expect(run([marked('cron.ts', 'ATT_RATTA')], []).failures).toEqual(['service-role query without company filter: cron.ts table t (1 select: inget bolagsfilter)'])
    expect(run([marked('cron.ts', 'TILLFALLIGT')], []).failures).toEqual(['service-role query without company filter: cron.ts table t (1 select: inget bolagsfilter)'])
    // A second, uncommented query beside a listed commented one is still a new unfiltered query.
    expect(run([marked('cron.ts'), chain('cron.ts', 't')], [listed()]).failures)
      .toEqual(['service-role query without company filter: cron.ts table t (1 select: inget bolagsfilter)'])
    // A commented query that got its company filter is a notice; a mixed pair keeps its old count.
    expect(run([marked('cron.ts'), chain('cron.ts', 't')], [listed({ count: 1, kommenterade: 2 })], 1))
      .toMatchObject({ failures: [], notices: ['cron.ts table t: 1 commented, down from 2'] })
  })

  it('checks the two reasons that are claims about the schema and the code', () => {
    const relations = new Map([['platform_actors', false], ['ediel_messages', true]])
    const chains = [chain('a.ts', 'ediel_messages'), chain('b.ts', 'platform_actors'), chain('c.ts', 'ediel_messages', 'company_id IS NULL'),
      chain('d.ts', 'ediel_messages', 'company_id IS NULL'), chain('d.ts', 'ediel_messages')]
    const run = (exceptions: Entry[]) => check.evaluateBaseline(chains, { maxExceptions: 5, exceptions }, 5, relations).failures
    expect(run([entry('a.ts', 'ediel_messages'), entry('b.ts', 'platform_actors', 1, 'PLATTFORMSTABELL_UTAN_COMPANY_ID'),
      entry('c.ts', 'ediel_messages', 1, 'COMPANY_ID_NULL_UTTRYCKLIGT'), entry('d.ts', 'ediel_messages', 2)])).toEqual([])
    expect(run([entry('a.ts', 'ediel_messages', 1, 'PLATTFORMSTABELL_UTAN_COMPANY_ID'), entry('b.ts', 'platform_actors', 1, 'PLATTFORMSJOBB_ALLA_BOLAG'),
      entry('c.ts', 'ediel_messages', 1, 'COMPANY_ID_NULL_UTTRYCKLIGT'), entry('d.ts', 'ediel_messages', 2, 'COMPANY_ID_NULL_UTTRYCKLIGT')])).toEqual([
      'exception a.ts (ediel_messages) says the table has no company_id, but supabase/schema.sql shows one',
      'exception b.ts (platform_actors) has reason PLATTFORMSJOBB_ALLA_BOLAG, but the table has no company_id column; use PLATTFORMSTABELL_UTAN_COMPANY_ID',
      'exception d.ts (ediel_messages) says every query is scoped with company_id IS NULL, but one is not',
    ])
  })

  it('reads company_id from tables and view select lists of a pg_dump schema', () => {
    const relations = check.relationsWithCompany([
      'CREATE TABLE public.with_company (\n    id uuid NOT NULL,\n    company_id uuid\n);',
      'CREATE TABLE public.without_company (\n    id uuid NOT NULL,\n    parent_company_id uuid\n);',
      'CREATE VIEW public.scoped_v WITH (security_invoker=\'true\') AS\n SELECT m.id,\n    m.company_id\n   FROM public.with_company m;',
      'CREATE VIEW public.open_v AS\n SELECT a.id\n   FROM public.without_company a\n  WHERE (a.id IN ( SELECT w.company_id FROM public.with_company w));',
    ].join('\n\n'))
    expect([...relations]).toEqual([['with_company', true], ['without_company', false], ['scoped_v', true], ['open_v', false]])
  })
})

// The command-line tests start node children that load the TypeScript parser; they get a wider timeout for a loaded runner.
describe('command line', () => {
  function fixture(files: Record<string, string>, baseline: Baseline, ceiling: number) {
    const dir = mkdtempSync(join(tmpdir(), 'service-role-company-filter-'))
    mkdirSync(join(dir, 'scripts', 'lib'), { recursive: true })
    // CI preloads this relative boundary for every node child; keep it resolvable from the temp cwd.
    copyFileSync(resolve('scripts/lib/unit-loopback-network-boundary.cjs'), join(dir, 'scripts', 'lib', 'unit-loopback-network-boundary.cjs'))
    const copy = join(dir, 'scripts', 'check-ediel-service-role-company-filter.cjs')
    writeFileSync(copy, readFileSync(script, 'utf8')
      .replace(/^const MAX_EXCEPTIONS_CEILING = \d+$/m, `const MAX_EXCEPTIONS_CEILING = ${ceiling}`)
      .replace("require('typescript')", `require(${JSON.stringify(resolve('node_modules/typescript'))})`))
    writeFileSync(join(dir, baselinePath), JSON.stringify(baseline))
    for (const [name, source] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true })
      writeFileSync(join(dir, name), source)
    }
    return {
      dir,
      run: (...args: string[]) => spawnSync(process.execPath, [copy, ...args], { cwd: dir, encoding: 'utf8' }),
      baseline: () => JSON.parse(readFileSync(join(dir, baselinePath), 'utf8')) as Baseline,
      ceiling: () => /^const MAX_EXCEPTIONS_CEILING = (\d+)$/m.exec(readFileSync(copy, 'utf8'))?.[1],
      write: (name: string, source: string) => writeFileSync(join(dir, name), source),
    }
  }
  const open = "import { supabaseService } from '@/lib/supabase/service'\nexport const a = (id: string) => supabaseService.from('ediel_messages').select('*').eq('id', id)\n"
  const scoped = "import { supabaseService } from '@/lib/supabase/service'\nexport const a = (id: string, c: string) => supabaseService.from('ediel_messages').select('*').eq('id', id).eq('company_id', c)\n"

  it('fails on a new unfiltered query in lib/ediel or lib/inbound-mail and ignores other directories', () => {
    const f = fixture({ 'lib/ediel/a.ts': open, 'lib/inbound-mail/b.ts': open, 'lib/billing/c.ts': open, 'lib/ediel/ok.ts': scoped },
      { maxExceptions: 1, exceptions: [{ file: 'lib/ediel/a.ts', table: 'ediel_messages', count: 1, reason: 'ATT_RATTA' }] }, 1)
    try {
      const result = f.run()
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('service-role query without company filter: lib/inbound-mail/b.ts table ediel_messages (2 select: inget bolagsfilter)')
      expect(result.stderr).not.toContain('lib/billing')
      expect(result.stderr).not.toContain('lib/ediel/a.ts')
      const list = f.run('--list')
      expect(list.status).toBe(0)
      expect(list.stdout).toContain('2 of 3 supabaseService.from() chains have no company filter.')
    } finally {
      rmSync(f.dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('--prune only lowers: it locks in a fixed query, lowers the JSON and the script ceiling, and never adds a new one', () => {
    const f = fixture({ 'lib/ediel/a.ts': open, 'lib/ediel/b.ts': open, 'lib/ediel/new.ts': open }, { maxExceptions: 2, exceptions: [
      { file: 'lib/ediel/a.ts', table: 'ediel_messages', count: 1, reason: 'ATT_RATTA' },
      { file: 'lib/ediel/b.ts', table: 'ediel_messages', count: 1, reason: 'PLATTFORMSJOBB_ALLA_BOLAG', note: 'kept' },
    ] }, 2)
    try {
      f.write('lib/ediel/a.ts', scoped)
      expect(f.run('--prune').status).toBe(0)
      expect(f.baseline()).toEqual({ maxExceptions: 1, exceptions: [
        { file: 'lib/ediel/b.ts', table: 'ediel_messages', count: 1, reason: 'PLATTFORMSJOBB_ALLA_BOLAG', note: 'kept' }] })
      expect(f.ceiling()).toBe('1')
      const after = f.run()
      expect(after.status).toBe(1)
      expect(after.stderr).toContain('service-role query without company filter: lib/ediel/new.ts table ediel_messages')
      expect(after.stderr).not.toContain('maxExceptions')
    } finally {
      rmSync(f.dir, { recursive: true, force: true })
    }
  }, 60_000)
})

describe('repository', () => {
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8')) as Baseline & { exceptions: Entry[]; reasons: Record<string, string> }

  it('passes: every service-role query without a company filter is a listed exception', () => {
    const result = spawnSync(process.execPath, [script], { encoding: 'utf8' })
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('none new')
  }, 60_000)

  it('locks the list: counts equal maxExceptions and the script ceiling, reasons are the documented ones', () => {
    const total = baseline.exceptions.reduce((sum, entry) => sum + (entry.count ?? 0), 0)
    expect(baseline.maxExceptions).toBe(total)
    expect(check.MAX_EXCEPTIONS_CEILING).toBe(total)
    // The first baseline (2026-12-10) was 233. Lower these bounds when --prune lowers the ceilings; they never rise.
    expect(check.MAX_EXCEPTIONS_CEILING).toBeLessThanOrEqual(203)
    // ATT_RATTA (defects waiting for a fix) has its own ceiling: no new ATT_RATTA query.
    const attRatta = baseline.exceptions.filter((entry) => entry.reason === 'ATT_RATTA').reduce((sum, entry) => sum + (entry.count ?? 0), 0)
    expect(check.MAX_ATT_RATTA_CEILING).toBe(attRatta)
    expect(check.MAX_ATT_RATTA_CEILING).toBeLessThanOrEqual(104)
    // Queries added after the first baseline: a legitimate reason, a note, and the reason in a comment at
    // every such call (the check itself fails when the comment and the entry disagree).
    const commented = baseline.exceptions.filter((entry) => entry.kommenterade !== undefined)
    for (const entry of commented) {
      expect(check.LEGITIMATE_REASONS.has(entry.reason), `${entry.file} ${entry.table}`).toBe(true)
      expect(entry.note, `${entry.file} ${entry.table}`).toBeTruthy()
      const source = readFileSync(entry.file, 'utf8')
      expect(source.split(`// service-role-undantag ${entry.reason}: `).length - 1, `${entry.file} ${entry.table}`).toBeGreaterThanOrEqual(1)
    }
    // The hold may only update an unassigned original. No general allowance for this pair.
    const hold = commented.find(entry => entry.file === 'lib/inbound-mail/unattributedPackagingHold.ts')
    expect(hold?.reason).toBe('COMPANY_ID_NULL_UTTRYCKLIGT')
    expect(hold?.count).toBeUndefined()
    expect(commented.map((entry) => `${entry.file}|${entry.table}|${entry.kommenterade}`)).toEqual([
      'lib/ediel/capabilityGates.ts|tenant_ediel_profiles|1',
      'lib/ediel/certificates/proactiveRecipientRefresh.ts|ediel_certificates|1',
      'lib/ediel/energySharing/sModeEndWatch.ts|ediel_energy_sharing_s_activations|1',
      'lib/ediel/ops/driftAlarms.ts|ediel_inbound_poll_runs|1',
      'lib/ediel/ops/driftAlarms.ts|ediel_mailboxes|1',
      'lib/ediel/ops/driftAlarms.ts|ediel_messages|3',
      'lib/ediel/ops/driftAlarms.ts|inbound_processing_jobs|1',
      'lib/ediel/outbox/readinessGuard.ts|platform_actor_routes|1',
      'lib/ediel/routeMaterializer.ts|tenant_actor_roles|1',
      'lib/ediel/security/privateCertificateStore.ts|ediel_certificates|1',
      'lib/inbound-mail/unattributedPackagingHold.ts|inbound_email_messages|1',
      'lib/inbound-mail/edielInboundProcessor.ts|inbound_email_messages|1',
      'lib/inbound-mail/edielMailboxPoller.part-1.ts|ediel_mailboxes|1',
      'lib/inbound-mail/interchangeReferenceReuse.ts|inbound_email_messages|1',
      'lib/ediel/testing/testCenterRuntimeChain.ts|companies|1',
      'lib/ediel/flows/switchEnvironment.ts|companies|1',
      'lib/ediel/operations/reviewReferredS02.ts|platform_actor_identifiers|1',
      "lib/ediel/security/certificateRenewal.ts|(dynamisk: table as 'ediel_certificates')|1",
      'lib/ediel/security/crlSourceProposals.ts|platform_actor_certificates|1',
      'lib/ediel/security/crlSourceProposals.ts|ediel_certificate_directory_cache|1',
      'lib/ediel/transport/productionRecipient.ts|ediel_messages|1',
      'lib/ediel/security/issuerInventoryProof.ts|actor_electricity_scope_classification_v|1',
      'lib/ediel/security/issuerInventoryProof.ts|platform_actor_identifiers|1',
      'lib/ediel/security/issuerInventoryProof.ts|platform_actor_certificates|1',
      'lib/ediel/security/issuerP12Evidence.ts|ediel_certificates|1',
      'lib/ediel/security/recipientCertificatePlaintext.ts|platform_actor_certificates|1',
      'lib/ediel/security/recipientCertificatePlaintext.ts|platform_actor_identifiers|1',
    ])
    expect(Object.keys(baseline.reasons).sort()).toEqual([...check.KNOWN_REASONS].sort())
    expect(new Set(baseline.exceptions.map((entry) => `${entry.file}|${entry.table}`)).size).toBe(baseline.exceptions.length)
    for (const entry of baseline.exceptions) {
      expect(check.ROOTS.some((root) => entry.file.startsWith(`${root}/`)), entry.file).toBe(true)
      if (['BOLAGSUPPLOSNING_FORE_KANT_BOLAG', 'PLATTFORMSJOBB_ALLA_BOLAG'].includes(entry.reason)) {
        expect(entry.note, `${entry.file} ${entry.table}`).toBeTruthy()
      }
    }
  })

  it('requires both known-company certificate queries to stay scoped and only neutral intake to be documented', () => {
    const file = 'lib/ediel/security/privateCertificateStore.ts'
    const table = 'ediel_certificates'
    const intake = 'BOLAGSUPPLOSNING_FORE_KANT_BOLAG'
    const entries = baseline.exceptions.filter(entry => entry.file === file && entry.table === table)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ reason: intake, kommenterade: 1 })
    expect(entries[0]?.count).toBeUndefined()
    const queries = check.analyzeSource(readFileSync(file, 'utf8'), file).filter(item => item.table === table)
    expect(queries.filter(query => query.filtered)).toHaveLength(2)
    expect(queries.filter(query => !query.filtered).map(query => query.marker)).toEqual([intake])
  })

  it('is wired into the tenant integrity workflow for both roots', () => {
    const workflow = readFileSync('.github/workflows/tenant-integrity-regression.yml', 'utf8')
    expect(workflow).toContain('run: node scripts/check-ediel-service-role-company-filter.cjs')
    for (const trigger of ["- 'lib/ediel/**'", "- 'lib/inbound-mail/**'", "- 'scripts/check-ediel-service-role-company-filter.cjs'",
      "- 'scripts/ediel-service-role-company-filter-baseline.json'"]) {
      expect(workflow.split(trigger).length - 1, trigger).toBe(2)
    }
  })
})

describe('tenantDb without automatic filtering',()=>{
  it.each([
    "tenantDb(companyId).unscoped().from('cases')",
    "const client = tenantDb(companyId).unscoped(); client.from('cases')",
    "const scoped = tenantDb(companyId); const client = scoped.unscoped(); client.from('cases')",
    "const scoped = tenantDb(companyId); scoped.unscoped().from('cases')",
    "import {tenantDb as tenant} from '@/lib/supabase/tenantDb'; tenant(companyId).unscoped().from('cases')",
  ])('checks %s',expr=>{
    expect(one(expr+".update({active:true}).eq('id',id)")).toMatchObject({table:'cases',operation:'update',filtered:false})
    expect(one(expr+".select('*').eq('company_id',companyId)")).toMatchObject({table:'cases',filtered:true})
  })
  it('distinguishes an explicit schema from unscoped() and a filtered tenant client',()=>{
    expect(one("tenantDb(a).unscoped().schema('ops').from('cases').delete()")).toMatchObject({table:'ops.cases',filtered:false})
    expect(check.analyzeSource("tenantDb(a).from('cases').select('*')")).toEqual([])
  })
})
