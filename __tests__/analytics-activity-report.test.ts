vi.mock('@/lib/analytics/activityScope', () => ({ resolveActivityScope: vi.fn() }))
import { describe as describeEdiel, expect as expectEdiel, it as itEdiel, vi } from 'vitest'
import { readEdielMetrics } from '@/lib/analytics/activityReport'
import { tenantSelect as selectEdiel } from '@/lib/supabase/tenantQuery'

vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: vi.fn() }))

const edielPeriod = {
  from: '2027-01-01',
  to: '2027-01-01',
  start: '2026-12-31T23:00:00Z',
  end: '2027-01-01T23:00:00Z',
}
function edielDb(rows: Record<string, unknown>[], error = false) {
  vi.mocked(selectEdiel).mockImplementation((company, table, columns) => {
    expectEdiel(table).toBe('ediel_messages')
    expectEdiel(columns).not.toMatch(/payload|customer|email/)
    let page = rows.filter((r) => r.company_id === company)
    const query = {
      eq(k: string, v: unknown) {
        page = page.filter((r) => r[k] === v)
        return query
      },
      gt(k: string, v: string) {
        page = page.filter((r) => String(r[k]) > v)
        return query
      },
      gte(k: string, v: string) {
        page = page.filter((r) => String(r[k]) >= v)
        return query
      },
      lt(k: string, v: string) {
        page = page.filter((r) => String(r[k]) < v)
        return query
      },
      order(k: string) {
        page.sort((a, b) => String(a[k]).localeCompare(String(b[k])))
        return query
      },
      limit(size: number) {
        return Promise.resolve({ data: page.slice(0, Math.min(2, size)), error: error ? {} : null })
      },
    }
    return query as unknown as ReturnType<typeof selectEdiel>
  })
}
describeEdiel('Ediel-statistik', () => {
  const sent = {
    company_id: 'a',
    environment: 'production',
    test_flag: 0,
    message_family: 'PRODAT',
    message_code: 'Z03',
    direction: 'outbound',
    message_sent_at: edielPeriod.start,
    requires_aperak: true,
    status: 'sent',
  }
  itEdiel('läser alla sidor och håller bolag, testtrafik, tid och kvittensutfall isär', async () => {
    edielDb([
      { ...sent, id: '01', status: 'acknowledged', acknowledged_at: '2026-12-31T23:03:00Z' },
      { ...sent, id: '02', status: 'failed', aperak_status: 'failed' },
      { ...sent, id: '03', status: 'failed' },
      { ...sent, id: '04', aperak_status: 'pending' },
      { ...sent, id: '05', company_id: 'b' },
      { ...sent, id: '06', test_flag: 1 },
      { ...sent, id: '07', message_sent_at: edielPeriod.end },
      { ...sent, id: '08', environment: 'test' },
      {
        ...sent,
        id: '09',
        direction: 'inbound',
        message_received_at: edielPeriod.start,
        validated_at: '2026-12-31T23:04:00Z',
      },
      {
        ...sent,
        id: '10',
        direction: 'inbound',
        message_received_at: edielPeriod.start,
        validated_at: '2026-12-31T22:04:00Z',
        message_code: 'secret',
      },
    ])
    const metrics = await readEdielMetrics('a', edielPeriod)
    expectEdiel(metrics).toMatchObject({
      'Ediel skickade': 4,
      'Ediel mottagna': 2,
      'Skickade PRODAT Z03': 4,
      'Godkända utskick': 1,
      'Avvisade utskick': 1,
      'Inväntar kvittens': 1,
      'Tidsatta valideringar': 1,
      'Svarstid till godkänd kvittens (min)': 3,
      'Handläggning till validering (min)': 4,
    })
    expectEdiel(JSON.stringify(metrics)).not.toContain('secret')
  })
  itEdiel('visar ingen påhittad svarstid och tillåter inte partiella svar vid fel', async () => {
    edielDb([])
    expectEdiel((await readEdielMetrics('a', edielPeriod))['Svarstid till godkänd kvittens (min)']).toBeNull()
    edielDb([], true)
    await expectEdiel(readEdielMetrics('a', edielPeriod)).rejects.toThrow()
  })
})

import { aggregateActivity, filterMandates } from '@/lib/analytics/activityReport'
itEdiel('weights durations, preserves unknown counts and only displays selected mandates', () => {
  const key = 'Svarstid till godkänd kvittens (min)'
  const weight = 'Tidsatta godkända kvittenser'
  const result = aggregateActivity([
    { [key]: 5, [weight]: 1, Avslut: 2, 'Skickade PRODAT': 3 },
    { [key]: 25, [weight]: 3, Avslut: null },
  ])
  expectEdiel(result).toMatchObject({ [key]: 20, Avslut: null, 'Skickade PRODAT': 3 })
  const values = { 'Signerade fullmakter': 2, 'Återkallade fullmakter': 1, Avslut: 0 }
  expectEdiel(filterMandates(values, 'signed')).toEqual({ 'Signerade fullmakter': 2, Avslut: 0 })
  expectEdiel(filterMandates(values, 'revoked')).toEqual({ 'Återkallade fullmakter': 1, Avslut: 0 })
})

import { activityReport } from '@/lib/analytics/activityReport'
import { resolveActivityScope } from '@/lib/analytics/activityScope'
import { readActivityMetrics } from '@/lib/analytics/activityMetrics'
vi.mock('@/lib/analytics/activityMetrics', () => ({ readActivityMetrics: vi.fn() }))

itEdiel('only counts the verified group and refuses to publish after membership changes', async () => {
  const scope = {
    companies: [
      { id: 'a', name: 'Alfa' },
      { id: 'b', name: 'Beta' },
    ],
    platforms: [],
    platformId: 'p',
  }
  const access = vi.mocked(resolveActivityScope).mockResolvedValue(scope)
  edielDb([])
  const metrics = vi.mocked(readActivityMetrics).mockImplementation(async (id) => ({
    Avslut: id === 'a' ? 1 : 2,
    'Aktiva kunder vid periodstart': id === 'a' ? 10 : 50,
    'Kundbortfall (%)': id === 'a' ? 10 : 4,
    'Signerade fullmakter': 2,
    'Återkallade fullmakter': 7,
    'Aktiva avtal nu': 6,
  }))
  const params = new URLSearchParams('date=2026-03-20&platform=p')
  const result = await activityReport('whitelabel', params)
  expectEdiel(result.mandate).toBe('signed')
  expectEdiel(result.lines.find((r) => r.key === 'Avslut')).toMatchObject({ current: 3, previous: 3 })
  expectEdiel(result.lines.find((r) => r.key === 'Kundbortfall (%)')?.current).toBe(5)
  expectEdiel(result.lines.find((r) => r.key === 'Aktiva avtal nu')?.previous).toBeNull()
  expectEdiel(result.lines.some((r) => r.key === 'Återkallade fullmakter')).toBe(false)
  expectEdiel(metrics).toHaveBeenCalledTimes(4)
  access.mockResolvedValueOnce(scope).mockResolvedValueOnce({ ...scope, companies: [scope.companies[0]] })
  await expectEdiel(activityReport('whitelabel', params)).rejects.toThrow('Bolagsurvalet')
})

import { exportActivity } from '@/lib/analytics/activityExport'
import { mandates } from '@/lib/analytics/activityReport'
itEdiel.each(['company', 'whitelabel', 'platform'] as const)(
  'publishes all terminations together on the page and in CSV and XLSX for every mandate option (%s)',
  async (mode) => {
    const key = 'Uppsägningar (alla typer)'
    const companies = mode === 'company' ? [{ id: 'a', name: 'Alfa' }] : [{ id: 'a', name: 'Alfa' }, { id: 'b', name: 'Beta' }]
    vi.mocked(resolveActivityScope).mockReset().mockResolvedValue({ companies, platforms: [], platformId: 'p' })
    edielDb([])
    vi.mocked(readActivityMetrics).mockReset().mockImplementation(async (id, period) => ({
      [key]: (id === 'a' ? 2 : 3) + (period.from.startsWith('2026-03') ? 10 : 0),
      'Signerade fullmakter': 1,
      'Återkallade fullmakter': 1,
    }))
    const total = mode === 'company' ? 12 : 25
    const before = mode === 'company' ? 2 : 5
    for (const mandate of Object.keys(mandates)) {
      const params = new URLSearchParams(`date=2026-03-20&platform=p&expected_company_id=a&mandate=${mandate}`)
      const lines = (await activityReport(mode, params)).lines.filter((line) => line.key === key)
      expectEdiel(lines[0]).toMatchObject({ current: total, previous: before })
      expectEdiel(lines).toHaveLength(companies.length > 1 ? 3 : 1)
      params.set('format', 'csv')
      const csv = await (await exportActivity(mode, params)).text()
      const company = companies.length > 1 ? 'Samtliga valda bolag' : 'Alfa'
      expectEdiel(csv).toContain(`${company};${key};${total};${before};2026-03-01;2026-03-31`)
      params.set('format', 'xlsx')
      const excel = await exportActivity(mode, params)
      expectEdiel(excel.status).toBe(200)
      const bytes = new Uint8Array(await excel.arrayBuffer())
      expectEdiel(bytes.slice(0, 2)).toEqual(new Uint8Array([80, 75]))
      // The workbook stores its sheet uncompressed with inline strings.
      expectEdiel(new TextDecoder().decode(bytes)).toContain(`<t>${key}</t>`)
    }
  },
)

// Ägarbeslut 2026-12-21: avvisade avtal och avbrutna kundflöden är inga uppsägningar.
// Kör de riktiga måtten genom rapporten, sidans rader och CSV/XLSX.
type ContractRow = Record<string, string | null>
function contractsDb(rows: ContractRow[]) {
  vi.mocked(selectEdiel).mockImplementation(((company: string, table: string) => {
    let page = table === 'customer_contracts' ? rows.filter((r) => r.company_id === company) : []
    const compare = (cell: unknown, op: string, value: string) => {
      if (op === 'not.is') return value === 'null' && cell != null
      if (cell == null) return false
      const [a, b] = /T/.test(value) ? [Date.parse(String(cell)), Date.parse(value)] : [String(cell), value]
      return op === 'gte' ? a >= b : op === 'lte' ? a <= b : op === 'lt' ? a < b : op === 'gt' ? a > b : op === 'neq' ? a !== b : false
    }
    const query = {
      eq(k: string, v: unknown) { page = page.filter((r) => r[k] === v); return query },
      neq(k: string, v: unknown) { page = page.filter((r) => r[k] !== v); return query },
      is(k: string, v: null) { expectEdiel(v).toBeNull(); page = page.filter((r) => r[k] == null); return query },
      in(k: string, vs: unknown[]) { page = page.filter((r) => vs.includes(r[k])); return query },
      gte(k: string, v: string) { page = page.filter((r) => compare(r[k], 'gte', v)); return query },
      lte(k: string, v: string) { page = page.filter((r) => compare(r[k], 'lte', v)); return query },
      lt(k: string, v: string) { page = page.filter((r) => compare(r[k], 'lt', v)); return query },
      gt(k: string, v: string) { page = page.filter((r) => compare(r[k], 'gt', v)); return query },
      or(condition: string, options?: unknown) {
        if (table !== 'customer_contracts') return query
        expectEdiel(options).toBeUndefined()
        const groups = [...condition.matchAll(/and\(([^()]*)\)/g)].map(([, body]) => body.split(',').map((part) => {
          const [, column, op, value] = /^([a-z_]+)\.(gte|lte|lt|gt|neq|not\.is)\.(.+)$/.exec(part) ?? []
          expectEdiel(column, part).toBeTruthy()
          return { column, op, value }
        }))
        page = page.filter((r) => groups.some((g) => g.every(({ column, op, value }) => compare(r[column], op, value))))
        return query
      },
      order: () => query,
      limit: () => query,
      then(resolve: (value: unknown) => void) { resolve({ data: page, count: page.length, error: null }) },
    }
    return query as unknown as ReturnType<typeof selectEdiel>
  }) as unknown as typeof selectEdiel)
}

itEdiel.each(['company', 'whitelabel'] as const)(
  'visar avvisade och avbrutna avtal som eget mått och inte som uppsägningar, per bolag (%s)',
  async (mode) => {
    const actual = await vi.importActual<typeof import('@/lib/analytics/activityMetrics')>('@/lib/analytics/activityMetrics')
    vi.mocked(readActivityMetrics).mockReset().mockImplementation(actual.readActivityMetrics)
    const companies = mode === 'company' ? [{ id: 'a', name: 'Alfa' }] : [{ id: 'a', name: 'Alfa' }, { id: 'b', name: 'Beta' }]
    vi.mocked(resolveActivityScope).mockReset().mockResolvedValue({ companies, platforms: [], platformId: 'p' })
    const row = (company: string, id: string, fields: ContractRow): ContractRow => ({
      company_id: company, id, customer_id: 'k' + id, status: 'active', termination_notice_date: null, withdrawal_requested_at: null, ...fields,
    })
    contractsDb([
      // Alfa: en avvisad ansökan och en ånger i mars, en avvisad i februari.
      row('a', 'a1', { status: 'cancelled', rejected_reason: 'Nekad', termination_notice_date: '2026-03-05' }),
      row('a', 'a2', { status: 'cancelled', termination_reason: 'customer_withdrawal', withdrawal_requested_at: '2026-03-10T10:00:00Z', termination_notice_date: '2026-03-10' }),
      row('a', 'a3', { status: 'cancelled', termination_reason: 'customer_request', termination_notice_date: '2026-02-12' }),
      // Beta: kundens uppsägning och ett avbrutet kundflöde i mars.
      row('b', 'b1', { termination_notice_date: '2026-03-20' }),
      row('b', 'b2', { status: 'cancelled', termination_reason: 'customer_request', termination_notice_date: '2026-03-21' }),
      // Ett bolag utanför urvalet räknas aldrig.
      row('c', 'c1', { status: 'cancelled', rejected_reason: 'Nekad', termination_notice_date: '2026-03-05' }),
      row('c', 'c2', { termination_notice_date: '2026-03-05' }),
    ])
    const params = new URLSearchParams('date=2026-03-20&platform=p&expected_company_id=a')
    const lines = (await activityReport(mode, params)).lines
    const pick = (company: string, key: string) => lines.find((line) => line.company === company && line.key === key)
    const terminations = 'Uppsägningar (alla typer)'
    const rejected = 'Avvisade och avbrutna avtal'
    expectEdiel(pick('Alfa', terminations)).toMatchObject({ current: 1, previous: 0 })
    expectEdiel(pick('Alfa', rejected)).toMatchObject({ current: 1, previous: 1 })
    if (mode === 'whitelabel') {
      expectEdiel(pick('Beta', terminations)).toMatchObject({ current: 1, previous: 0 })
      expectEdiel(pick('Beta', rejected)).toMatchObject({ current: 1, previous: 0 })
      expectEdiel(pick('Samtliga valda bolag', terminations)).toMatchObject({ current: 2, previous: 0 })
      expectEdiel(pick('Samtliga valda bolag', rejected)).toMatchObject({ current: 2, previous: 1 })
    } else {
      expectEdiel(lines.some((line) => line.company !== 'Alfa')).toBe(false)
    }
    expectEdiel(vi.mocked(selectEdiel).mock.calls.every(([company]) => company !== 'c')).toBe(true)
    params.set('format', 'csv')
    const csv = await (await exportActivity(mode, params)).text()
    const total = mode === 'company' ? 'Alfa' : 'Samtliga valda bolag'
    const count = mode === 'company' ? 1 : 2
    expectEdiel(csv).toContain(`${total};${rejected};${count};1;2026-03-01;2026-03-31`)
    expectEdiel(csv).toContain(`${total};${terminations};${count};0;2026-03-01;2026-03-31`)
    params.set('format', 'xlsx')
    const bytes = new Uint8Array(await (await exportActivity(mode, params)).arrayBuffer())
    expectEdiel(new TextDecoder().decode(bytes)).toContain(`<t>${rejected}</t>`)
  },
)
