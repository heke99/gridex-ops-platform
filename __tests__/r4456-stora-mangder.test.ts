// r4456: E03 (OPS-033) och F03 (OPS-056, OPS-161). Stora filer, många mätpunkter och många luckor.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parseCanonicalEdifactAst } from '@/lib/ediel/core/canonicalEdifactAst'
import { loadMeteringResolutionRequirements } from '@/lib/metering/contractMeteringResolution'
import { runBatch2CPeriodMotor } from '@/lib/operations/batch2cAutomation'

const io = vi.hoisted(() => ({ handle: vi.fn(), rpc: vi.fn(), scan: vi.fn(), calls: 0 }))
type Query = { table: string; op: string; values: Record<string, unknown>; filters: Record<string, unknown>; range?: [number, number]; after?: string; limit?: number }
vi.mock('@/lib/supabase/service', () => {
  const from = (table: string) => {
    const query: Query = { table, op: 'select', values: {}, filters: {} }
    const run = async () => { io.calls += 1; return io.handle(query) }
    const chain: Record<string, unknown> = {
      select: () => chain, order: () => chain,
      insert: (values: Record<string, unknown>) => { Object.assign(query, { op: 'insert', values }); return chain },
      upsert: (values: Record<string, unknown>) => { Object.assign(query, { op: 'upsert', values }); return chain },
      eq: (key: string, value: unknown) => { query.filters[key] = value; return chain },
      in: (key: string, value: unknown) => { query.filters[key] = value; return chain },
      range: (a: number, b: number) => { query.range = [a, b]; return chain },
      gt: (key: string, value: string) => { expect(key).toBe('id'); query.after = value; return chain },
      limit: (size: number) => { query.limit = size; return chain },
      single: run, maybeSingle: run,
      then: (done: (value: unknown) => unknown, fail: (reason: unknown) => unknown) => run().then(done, fail),
    }
    return chain
  }
  return { supabaseService: { from, rpc: async (...args: unknown[]) => { io.calls += 1; return io.rpc(...args) } } }
})
vi.mock('@/lib/operations/meteringPeriodScan', () => ({ scanMeteringPeriodPoints: io.scan }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => undefined }))

const file = (messages: number) => `UNB+UNOB:3+11111:14+22222:14+270101:0000+R'` + Array.from({ length: messages }, (_, i) =>
  `UNH+${i}+APERAK:D:96A:UN:EDIEL2'BGM+++34'RFF+ACW:${i}'LIN+1++A${i}'LIN+2++B${i}'UNT+6+${i}'`).join('') + `UNZ+${messages}+R'`

beforeEach(() => { io.calls = 0; io.handle.mockReset(); io.rpc.mockReset(); io.scan.mockReset() })

describe('E03: många delmeddelanden i en fil', () => {
  it('varje delmeddelande får sina egna segment, i ordning', () => {
    const ast = parseCanonicalEdifactAst(file(5))
    expect(ast.messages.map(message => message.segments.map(segment => segment.tag))).toEqual([
      ...Array.from({ length: 4 }, () => ['UNH', 'BGM', 'RFF', 'LIN', 'LIN', 'UNT']), ['UNH', 'BGM', 'RFF', 'LIN', 'LIN', 'UNT', 'UNZ'],
    ])
    expect(ast.messages[3].lineGroups.map(group => [group.itemId, group.segments.length])).toEqual([['A3', 1], ['B3', 2]])
    expect(parseCanonicalEdifactAst("LIN+1'QTY+136:1'").messages.map(message => message.segments.length)).toEqual([2])
  })
  it('tiden växer med filens längd, inte med längden gånger antalet delmeddelanden', () => {
    const small = file(1000), large = file(4000)
    const best = (raw: string) => Math.min(...Array.from({ length: 3 }, () => { const at = performance.now(); parseCanonicalEdifactAst(raw); return performance.now() - at }))
    best(small)
    expect(best(large) / best(small)).toBeLessThan(9)
  }, 60_000)
})

describe('F03: många mätpunkter och luckor', () => {
  it('alla avtal läses också när de är fler än ett svar rymmer', async () => {
    const points = Array.from({ length: 1500 }, (_, i) => `p${String(i).padStart(4, '0')}`)
    io.handle.mockImplementation((query: Query) => {
      const ids = (query.filters.id ?? query.filters.metering_point_id) as string[]
      expect(query.filters.company_id).toBe('bolag')
      expect(ids.length).toBeLessThanOrEqual(200)
      const rows = query.table === 'metering_points' ? ids.map(id => ({ id, reading_frequency: null }))
        : ids.map(id => ({ id: `a-${id}`, customer_id: 'k', metering_point_id: id, contract_type: 'variable_quarter', price_snapshot: null, status: 'active', starts_at: '2026-01-01', ends_at: null, created_at: '2026-01-01' }))
      const after = query.after
      const page = after ? rows.filter(row => row.id > after) : rows
      return { data: page.slice(0, Math.min(query.limit ?? 1000, 1000)), error: null }
    })
    const found = await loadMeteringResolutionRequirements({ companyId: 'bolag', meteringPointIds: points })
    expect(found.size).toBe(1500)
    const answers = new Set([...found.values()].map(({ contractResolution, requestResolution }) => `${contractResolution}/${requestResolution}`))
    expect(answers.size).toBe(1)
  })

  // En mätpunkt kan ha många avtal bakåt i tiden. Det gällande ligger här sist i en grupp med fler än 1 000.
  const manyContracts = (failOnPage: number | null) => {
    const points = Array.from({ length: 100 }, (_, i) => `p${String(i).padStart(3, '0')}`)
    const rows = points.flatMap((id, i) => Array.from({ length: 12 }, (_, nr) => ({
      id: `a${String(nr).padStart(2, '0')}-${id}`, customer_id: 'k', metering_point_id: id, contract_type: nr === 11 && i === 99 ? 'variable_quarter' : 'fixed', price_snapshot: null, status: 'active',
      starts_at: `${2015 + nr}-01-01`, ends_at: null, created_at: `${2015 + nr}-01-01`,
    }))).sort((a, b) => a.id.localeCompare(b.id))
    let pages = 0
    io.handle.mockImplementation((query: Query) => {
      if (query.table === 'metering_points') return { data: points.map(id => ({ id, reading_frequency: null })), error: null }
      pages += 1
      if (pages === failOnPage) return { data: null, error: { message: 'sida två saknas' } }
      const after = query.after
      const page = after ? rows.filter(row => row.id > after) : rows
      return { data: page.slice(0, Math.min(query.limit ?? 1000, 1000)), error: null }
    })
    return { load: () => loadMeteringResolutionRequirements({ companyId: 'bolag', meteringPointIds: points, onDate: '2026-06-01' }), pages: () => pages }
  }
  it('läser alla sidor när en enda grupp har fler än 1 000 avtal', async () => {
    const { load, pages } = manyContracts(null)
    const found = await load()
    // Tre sidor om högst 500 avtal och en tom sida som bekräftar slutet.
    expect([found.size, pages()]).toEqual([100, 4])
    expect(found.get('p099')).toMatchObject({ contractResolution: 'quarter_hour' })
    expect(found.get('p098')?.contractResolution).not.toBe('quarter_hour')
  })
  it('fel på sida två stoppar läsningen i stället för att avtalen saknas', async () => {
    const { load, pages } = manyContracts(2)
    await expect(load()).rejects.toMatchObject({ message: 'sida två saknas' })
    expect(pages()).toBe(2)
  })

  const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`)
  const gaps = (known: boolean, outcome: 'held' | 'linked') => {
    io.scan.mockResolvedValue({ meteringPointsScanned: 100, pointsWithGaps: Array.from({ length: 100 }, (_, i) => ({
      point_id: `p${i}`, customer_id: 'k', site_id: 's', grid_owner_id: 'g', meter_point_id: `m${i}`, facility_id: null, missing_months: months.map(month => `${month}-01`),
    })) })
    const runs: Record<string, unknown>[] = []
    io.handle.mockImplementation((query: Query) => {
      if (query.table === 'operations_automation_runs') { runs.push(query.values); return { data: null, error: null } }
      if (query.op === 'upsert') return { data: known ? null : { id: `${query.values.metering_point_id}|${query.values.period_month}` }, error: null }
      if (Array.isArray(query.filters.metering_point_id)) return { data: known ? query.filters.metering_point_id.flatMap(id => (query.filters.period_month as string[]).map(month => ({ id: `${id}|${month}`, metering_point_id: id, period_month: month }))) : [], error: null }
      return { data: { id: `${query.filters.metering_point_id}|${query.filters.period_month}` }, error: null }
    })
    io.rpc.mockImplementation((_name: string, args: { p_gap_id: string }) => ({ data: { outcome, gapId: args.p_gap_id, requestCreated: false, caseCreated: false }, error: null }))
    return runs
  }
  const run = () => runBatch2CPeriodMotor({ companyId: 'bolag', actorUserId: 'person', periodMonths: months })

  it('en omkörning med 1 200 kända luckor läser dem i grupper och säger att de står still', async () => {
    const runs = gaps(true, 'held')
    const result = await run()
    expect(io.rpc).toHaveBeenCalledTimes(1200)
    expect(result.gapsCreated).toBe(0)
    expect(runs).toMatchObject([{ status: 'completed_with_flags', blockers_found: 1200 }])
    expect(io.calls).toBeLessThan(1_300)
  })
  it('nya luckor sparas och räknas en gång, och en ren omkörning har inga hinder', async () => {
    const fresh = gaps(false, 'held')
    expect((await run()).gapsCreated).toBe(1200)
    expect(fresh).toMatchObject([{ status: 'completed_with_flags', blockers_found: 1200 }])
    const clean = gaps(true, 'linked')
    await run()
    expect(clean).toMatchObject([{ status: 'completed', blockers_found: 0 }])
  })
})
