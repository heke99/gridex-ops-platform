import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runMeteringMarketDataAutopilot } from '@/lib/metering/monthlyAutopilot'

type Interval = {
  id: string
  company_id: string
  customer_id: string | null
  metering_point_id: string
  period_start: string
  period_end: string
  quantity_kwh: string
  direction?: string
  quality_status: '21' | '56' | '46' | null
  source_type?: string
  status?: string
  revision_status: 'current' | 'replaced' | 'superseded' | 'void'
}

type PageRead = { startAfter: string | null; order: string | null; revision: string | null; ids: string[] }
const io = vi.hoisted(() => ({
  production: false,
  meterCannotDeliver: false,
  mailCases: [] as Array<{ id: string; status: string }>,
  rows: [] as Interval[],
  pages: [] as PageRead[],
  serverCap: 1000,
  nextPageError: null as string | null,
  repeatPage: false,
  createRequest: vi.fn(),
  prepareRequest: vi.fn(),
  createTask: vi.fn(),
  taskApi: vi.fn(),
}))

vi.mock('@/lib/metering/requestSettings', () => ({ automaticMeteringRequestsEnabled: async () => true, meteringRequestEnvironment: async () => 'test' }))
vi.mock('@/lib/ediel/utilts/e73LocationReview', async original => ({ ...await original<object>(), staffE73Document: async () => 'document' }))
vi.mock('@/lib/cis/db', () => ({ createGridOwnerDataRequest: io.createRequest }))
vi.mock('@/lib/ediel/flows/shared', () => ({ resolveOutboundRuntimeEnvironment: async () => 'test' }))
vi.mock('@/lib/cis/edielAutomation', () => ({ ensureAndPrepareUtiltsFromDataRequest: io.prepareRequest }))
vi.mock('@/lib/customers/dataTasks', () => ({ createCustomerDataTask: io.createTask }))
vi.mock('@/lib/metering/contractMeteringResolution', async original => ({
  ...await original<object>(),
  loadMeteringResolutionRequirements: async () => new Map([[
    point, { contractResolution: 'quarter_hour', requestResolution: 'quarter_hour', source: 'synthetic-contract', meterCannotDeliver: io.meterCannotDeliver },
  ]]),
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('https://metering-fixture.invalid', 'unit-only', {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: serveLocalQuery },
  }) }
})

function fixtureId(number: number): string {
  return `00000000-0000-4000-8000-${number.toString(16).padStart(12, '0')}`
}

const company = fixtureId(10_000)
const point = fixtureId(10_001)
const customer = fixtureId(10_002)
const site = fixtureId(10_003)
const gridOwner = fixtureId(10_004)
const month = '2028-02'
const start = '2028-01-31T23:00:00.000Z'
const end = '2028-02-29T23:00:00.000Z'
const quarterCount = 2784
const quarterMs = 15 * 60_000
const isoAt = (index: number) => new Date(Date.parse(start) + index * quarterMs).toISOString()

function interval(index: number, quantity = '1'): Interval {
  return {
    id: fixtureId(2 * (index + 1)),
    company_id: company,
    customer_id: customer,
    metering_point_id: point,
    period_start: isoAt(index),
    period_end: isoAt(index + 1),
    quantity_kwh: quantity,
    quality_status: null,
    revision_status: 'current',
  }
}

function completeMonth(quantity = '1'): Interval[] {
  return Array.from({ length: quarterCount }, (_, index) => interval(index, quantity))
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
}

async function serveLocalQuery(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input.toString())
  expect(url.origin).toBe('https://metering-fixture.invalid')
  if (url.pathname === '/rest/v1/customer_data_tasks' || url.pathname === '/rest/v1/customer_operation_tasks') {
    return io.taskApi(url, init)
  }
  const query = url.searchParams
  // Leveransernas versionstid är okänd i detta prov: överlappet får då inte väljas bort.
  if (url.pathname.endsWith('/rpc/gridex_read_metering_value_versions_v1')) return Response.json({})
  expect(query.get('company_id')).toBe(`eq.${company}`)
  if (url.pathname === '/rest/v1/metering_points') {
    if (io.production) expect(query.get('select')?.split(',')).toEqual(expect.arrayContaining(['product_direction', 'measurement_type']))
    return json([{ product_direction: io.production ? 'production' : null, id: point, customer_id: customer, site_id: site, grid_owner_id: gridOwner, status: 'active' }])
  }
  if (url.pathname === '/rest/v1/customer_supply_periods') return json([])
  if (url.pathname === '/rest/v1/metering_request_cases') {
    expect([query.get('metering_point_id'), query.get('period_start'), query.get('period_end')]).toEqual([`eq.${point}`, `lt.${end}`, `gt.${start}`])
    return json(io.mailCases)
  }
  expect(url.pathname).toBe('/rest/v1/normalized_metering_values_readable_v1')
  expect(query.get('metering_point_id')).toBe(`in.(${point})`)
  expect(query.get('period_start')).toBe(`lt.${end}`)
  expect(query.get('period_end')).toBe(`gt.${start}`)

  expect(query.get('select')?.split(',')).toContain('customer_id')
  const revision = query.get('revision_status')
  const order = query.get('order')
  const startAfter = query.get('id')?.slice('gt.'.length) ?? null
  if (startAfter && io.nextPageError) return json({ code: io.nextPageError, message: 'synthetic next page unavailable' }, 500)

  const rows = io.rows.filter(row => row.company_id === company && row.metering_point_id === point &&
    row.period_start < end && row.period_end > start && (!revision || revision === `eq.${row.revision_status}`) &&
    (!startAfter || io.repeatPage || row.id > startAfter))
  if (order === 'id.asc') rows.sort((left, right) => left.id.localeCompare(right.id))
  const selected = rows.slice(0, Math.min(io.serverCap, Number(query.get('limit') ?? io.serverCap)))
  io.pages.push({ startAfter, order, revision, ids: selected.map(row => row.id) })
  const columns = query.get('select')?.split(',') ?? []
  return json(selected.map(row => Object.fromEntries(columns.map(column => [column, row[column as keyof Interval]]))))
}

beforeEach(() => {
  io.production = false
  io.meterCannotDeliver = false
  io.mailCases = []
  io.taskApi.mockReset()
  io.rows = []
  io.pages = []
  io.serverCap = 1000
  io.nextPageError = null
  io.repeatPage = false
  io.createRequest.mockReset().mockImplementation(async input => ({ id: 'synthetic-request',
    automation_origin: input.automationOrigin, authorization_document_id: input.authorizationDocumentId, automation_key: input.automationKey, request_payload: input.requestPayload,
  }))
  io.prepareRequest.mockReset().mockResolvedValue(undefined)
  io.createTask.mockReset().mockResolvedValue(undefined)
})

function decide() {
  return runMeteringMarketDataAutopilot({
    communicationRouteByPoint: new Map([[point, 'test-route']]),
    companyId: company, billingMonth: month, actorUserId: 'synthetic-actor', now: new Date('2028-03-15T12:00:00+01:00'),
  })
}

function expectWholeMonthRequest() {
  expect(io.createRequest).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    customerId: customer, siteId: site, meteringPointId: point, requestedPeriodStart: start, requestedPeriodEnd: end,
    automationKey: `meter-values:${company}:${point}:${month}`, requestScope: 'meter_values',
  }))
  expect(io.prepareRequest).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ utiltsCode: 'E73', periodStart: start, periodEnd: end }))
}

describe('ordinary metering autopilot completeness through the PostgREST client', () => {
  it.each([fixtureId(50_000), null])('stops before approval or E73 when a later page has a different or unknown customer (%s)', async customerId => {
    io.rows = completeMonth()
    io.rows[1000].customer_id = customerId
    const result = await decide()
    expect(result.stopped).toBe(1)
    expect(result.decisions).toMatchObject([{ meteringPointId: point, decision: 'STOP', issueCodes: ['unsafe_metering_scope'] }])
    expect(io.createRequest).not.toHaveBeenCalled()
    expect(io.prepareRequest).not.toHaveBeenCalled()
  })

  it.each([['1', 1000], ['0', 1000], ['1', 73]] as const)('accepts a complete month with quantity %s and a server cap of %s', async (quantity, cap) => {
    const current = completeMonth(quantity)
    io.serverCap = cap
    io.rows = [...current].reverse()
    const row = current[0]
    io.rows.push(
      { ...row, id: fixtureId(3), revision_status: 'replaced' },
      { ...row, id: fixtureId(5), revision_status: 'superseded' },
      { ...row, id: fixtureId(7), revision_status: 'void' },
      { ...row, id: fixtureId(9), company_id: fixtureId(20_000) },
      { ...row, id: fixtureId(11), metering_point_id: fixtureId(20_001) },
      { ...row, id: fixtureId(13), period_start: end, period_end: isoAt(quarterCount + 1) },
    )
    const outcome = await decide()
    expect(outcome.decisions).toMatchObject([{ meteringPointId: point, decision: 'AUTO', issueCodes: [] }])
    expect(io.createRequest).not.toHaveBeenCalled()
    expect(io.prepareRequest).not.toHaveBeenCalled()
    expect(io.createTask).not.toHaveBeenCalled()
    expect(io.pages.flatMap(page => page.ids)).toEqual(current.map(value => value.id))
    expect(io.pages).toHaveLength(Math.ceil(quarterCount / cap) + 1)
    expect(io.pages.every(page => page.revision === 'eq.current' && page.order === 'id.asc')).toBe(true)
  })

  it.each([1, 2, 3])('requests data when %s required quarters are missing', async missing => {
    io.serverCap = 50_000
    io.rows = completeMonth().filter((_, index) => index < 999 || index >= 999 + missing)
    const outcome = await decide()
    expect(outcome.decisions).toMatchObject([{ meteringPointId: point, decision: 'RETRY', issueCodes: ['metering_gap'] }])
    expectWholeMonthRequest()
    expect(io.createTask).not.toHaveBeenCalled()
  })

  it('begär inte en tom månad igen medan ett ärende om perioden är öppet', async () => {
    io.mailCases = [{ id: fixtureId(20_000), status: 'behover_atgard' }]
    const result = await decide()
    expect(io.createRequest).not.toHaveBeenCalled()
    expect(JSON.stringify(result)).toContain('"REVIEW"')
  })

  it('requests data for an empty month rather than treating absent values as zero', async () => {
    const outcome = await decide()
    expect(outcome.decisions).toMatchObject([{ meteringPointId: point, decision: 'RETRY', issueCodes: ['metering_values_missing'] }])
    expectWholeMonthRequest()
  })

  // Rättningsplanen: G2-E73-TIDPUNKT (steg 11): före den femte vardagen efter perioden köas ingen E73.
  it('waits without a data request before five business days after the period', async () => {
    const outcome = await runMeteringMarketDataAutopilot({ companyId: company, billingMonth: month, actorUserId: 'synthetic-actor', now: new Date('2028-03-03T12:00:00+01:00') })
    expect(outcome.decisions).toMatchObject([{ meteringPointId: point, decision: 'WAIT', issueCodes: ['metering_values_missing'] }])
    expect(outcome.requested).toBe(0)
    expect(io.createRequest).not.toHaveBeenCalled()
    expect(io.prepareRequest).not.toHaveBeenCalled()
  })

  it('keeps both same-time current rows across the page edge so genuine overlap still needs review', async () => {
    const current = completeMonth()
    const duplicate = { ...current[999], id: fixtureId(2001) }
    io.rows = [duplicate, ...current.reverse()]
    const outcome = await decide()
    expect(outcome.decisions).toMatchObject([{ decision: 'REVIEW', issueCodes: ['metering_overlap'] }])
    expect(io.pages[0].ids.at(-1)).toBe(fixtureId(2000))
    expect(io.pages[1].startAfter).toBe(fixtureId(2000))
    expect(io.pages[1].ids[0]).toBe(duplicate.id)
    expect(io.createTask).toHaveBeenCalledTimes(1)
    expect(io.createRequest).not.toHaveBeenCalled()
  })

  it.each(['XX000', '42703'])('fails an intermediate page with %s before using partial data', async code => {
    io.rows = completeMonth()
    io.nextPageError = code
    await expect(decide()).rejects.toMatchObject({ code })
    expect(io.createRequest).not.toHaveBeenCalled()
    expect(io.createTask).not.toHaveBeenCalled()
  })

  it('fails if the server page does not advance', async () => {
    io.rows = completeMonth()
    io.repeatPage = true
    await expect(decide()).rejects.toThrow('metering_completeness_cursor_not_advanced')
    expect(io.createRequest).not.toHaveBeenCalled()
    expect(io.createTask).not.toHaveBeenCalled()
  })
})


describe('UTILTS observation review by billing month', () => {
  beforeEach(async () => {
    const tasks = await vi.importActual<typeof import('@/lib/customers/dataTasks')>('@/lib/customers/dataTasks')
    io.createTask.mockImplementation(tasks.createCustomerDataTask)
    io.rows = completeMonth()
    Object.assign(io.rows[1000], { source_type: 'ediel_utilts', quality_status: '21' })
  })

  it.each(['21', '56'] as const)('retains the current review for %s despite another open month and skips a replaced reading', async quality => {
    io.rows[1000].quality_status = quality
    const saved: Record<string, string>[] = []
    io.taskApi.mockImplementation((url: URL, init: RequestInit) => {
      if (init.method === 'POST') {
        expect(url.pathname).toBe('/rest/v1/customer_data_tasks')
        saved.push(JSON.parse(String(init.body)))
        return new Response(null, { status: 201 })
      }
      const q = url.searchParams
      expect(q.get('company_id')).toBe('eq.' + company)
      expect(q.get('customer_id')).toBe('eq.' + customer)
      expect(q.get('metering_point_id')).toBe('eq.' + point)
      expect(q.get('task_type')).toBe('eq.invoice_review_required')
      if (url.pathname.endsWith('/customer_operation_tasks')) return json([])
      const existing = [{ description: 'Mätvärden för 2028-01 kräver granskning innan fakturering: metering_estimated.' }, ...saved]
      return json(existing.filter(row => !q.has('description') || q.get('description') === 'eq.' + row.description))
    })
    for (let attempt = 0; attempt < 2; attempt++) {
      expect((await decide()).decisions).toMatchObject([{ decision: 'REVIEW', issueCodes: ['metering_estimated'] }])
    }
    expect(saved).toMatchObject([{
      company_id: company, customer_id: customer, customer_site_id: site, metering_point_id: point, priority: 'high',
      task_type: 'invoice_review_required', description: expect.stringContaining(month),
    }])
    io.rows[1000].revision_status = 'replaced'
    io.rows.push({ ...interval(1000), id: fixtureId(2003) })
    expect((await decide()).decisions).toMatchObject([{ decision: 'AUTO', issueCodes: [] }])
    expect(io.createTask).toHaveBeenCalledTimes(2)
    expect(io.createRequest).not.toHaveBeenCalled()
    expect(io.prepareRequest).not.toHaveBeenCalled()
  })

  it('fails the run if neither task store accepted the review', async () => {
    io.taskApi.mockImplementation((_url: URL, init: RequestInit) =>
      init.method === 'POST' ? json({ code: '42P01', message: 'synthetic storage outage' }, 400) : json([]))
    await expect(decide()).rejects.toThrow('Handläggningsuppgiften kunde inte sparas.')
    expect(io.createRequest).not.toHaveBeenCalled()
    expect(io.prepareRequest).not.toHaveBeenCalled()
  })
})

it('stops automation before approval or an E73 request when a later page has a quarantined quarter', async () => {
  io.rows = completeMonth()
  io.rows[1000].status = 'quarantined'
  expect((await decide()).decisions).toMatchObject([{ decision: 'STOP', issueCodes: ['unsafe_metering_scope'] }])
  expect(io.createRequest).not.toHaveBeenCalled()
  expect(io.prepareRequest).not.toHaveBeenCalled()
  io.rows[1000].revision_status = 'replaced'
  io.rows.push({ ...interval(1000), id: fixtureId(2003), status: 'stored' })
  expect((await decide()).decisions).toMatchObject([{ decision: 'AUTO', issueCodes: [] }])
})

// r4456: PM.14, NY.61
describe('production month', () => {
  beforeEach(() => {
    io.production = true
    io.rows = completeMonth('0').map(row => ({ ...row, source_type: 'ediel_utilts', direction: 'production' }))
  })
  it('accepts zero injection and asks for a missing quarter on this point only', async () => {
    expect((await decide()).complete).toBe(1)
    io.rows.splice(1001, 1)
    expect((await decide()).requested).toBe(1)
    expectWholeMonthRequest()
  })
  it.each([{ direction: 'consumption' }, { quality_status: '46' }, { quantity_kwh: '-1' }] as const)(
    'stops an unreliable series without preparing an E73 %j', async patch => {
      Object.assign(io.rows[1001], patch)
      expect((await decide()).stopped).toBe(1)
      expect(io.prepareRequest).not.toHaveBeenCalled()
    })
  it('does not count an hour as four quarters', async () => {
    io.rows.splice(0, 4, { ...io.rows[0], period_end: isoAt(4) })
    expect((await decide()).stopped).toBe(1)
    expect(io.prepareRequest).not.toHaveBeenCalled()
  })
})

// r4456: F1b
it('lämnar källfel utanför mätuppgiften och månadskörningen', async () => {
  io.createRequest.mockRejectedValueOnce(new Error('UNB+SYNTHETIC 19000101-0000 Provgränd'))
  const outcome = await decide()
  expect(outcome.review).toBe(1)
  expect(io.createTask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({companyId:company,taskType:'contact_grid_owner'}))
  expect(JSON.stringify([outcome,io.createTask.mock.calls])).not.toMatch(/UNB\+|19000101|Provgränd/)
  expect(io.prepareRequest).not.toHaveBeenCalled()
})

it('fel upplösning på mätaren ger ett ärende, aldrig ett klart besked', async () => {
  io.meterCannotDeliver = true
  io.rows = completeMonth()
  const outcome = await decide()
  expect(outcome.decisions).toMatchObject([{ meteringPointId: point, decision: 'REVIEW', issueCodes: ['metering_point_resolution_mismatch'] }])
  expect(io.createTask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ companyId: company, meteringPointId: point, taskType: 'contact_grid_owner' }))
  expect(io.createRequest).not.toHaveBeenCalled()
})
