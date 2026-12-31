import { beforeEach, expect, it, vi } from 'vitest'
import { internalMeteringWindows } from '@/lib/billing/monthlyMeteringWindows'
import { runMeteringMarketDataAutopilot } from '@/lib/metering/monthlyAutopilot'

const io = vi.hoisted(() => ({
  periods: vi.fn(), civil: vi.fn(), task: vi.fn(), request: vi.fn(), prepare: vi.fn(), route: vi.fn(), enabled: vi.fn(), openCase: vi.fn(), document: vi.fn(),
  rows: {} as Record<string, Record<string, unknown>[]>,
}))
vi.mock('@/lib/billing/underlayEngine', () => ({ loadSupplyPeriods: io.periods }))
vi.mock('@/lib/billing/civilMonthAuthority', () => ({ loadBillingCivilMonthAuthority: io.civil }))
vi.mock('@/lib/customers/dataTasks', () => ({ createCustomerDataTask: io.task }))
vi.mock('@/lib/cis/db', () => ({ createGridOwnerDataRequest: io.request }))
vi.mock('@/lib/cis/edielAutomation', () => ({ ensureAndPrepareUtiltsFromDataRequest: io.prepare }))
vi.mock('@/lib/cis/db-routes', () => ({ findBestCommunicationRoute: io.route }))
vi.mock('@/lib/metering/requestSettings', () => ({ automaticMeteringRequestsEnabled: io.enabled, meteringRequestEnvironment: async () => 'production' }))
vi.mock('@/lib/metering/mailRequest/store', () => ({ hasOpenMeteringCase: io.openCase }))
vi.mock('@/lib/ediel/flows/shared', () => ({ resolveOutboundRuntimeEnvironment: async () => 'production' }))
vi.mock('@/lib/ediel/utilts/e73LocationReview', () => ({ staffE73Document: io.document }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  let data = io.rows[table]
  if (!data) throw new Error(table)
  return {
    select() { return this }, order() { return this },
    eq(key: string, value: string) { data = data.filter(row => row[key] === value); return this },
    in(key: string, values: unknown[]) { data = data.filter(row => values.includes(row[key])); return this },
    lt(key: string, value: string) { data = data.filter(row => String(row[key]) < value); return this },
    gt(key: string, value: string) { data = data.filter(row => String(row[key]) > value); return this },
    range() { return this }, limit() { return this },
    then(resolve: (result: unknown) => void) { resolve({ data, error: null }) },
  }
} } }))

const owner = { company_id: 'our', customer_id: 'buyer', metering_point_id: 'meter' }
const point = { ...owner, id: 'meter', measurement_type: 'consumption', product_direction: null, reading_frequency: 'hourly',
  status: 'active', grid_owner_id: 'network', customer_site_id: 'home' }
const period = { ...owner, id: 'supply', contract_id: 'signed', source_process: 'supplier_switch_confirmation',
  source: 'ediel_qualified_source', source_message_id: 'inbound', status: 'active', market_start_at: '2026-11-30T00:00:00+01:00' }
const contract = { ...owner, id: 'signed', energy_direction: 'consumption', status: 'signed', contract_type: 'fixed', contract_price_snapshot_id: 'locked', starts_at: '2026-11-30' }
const snapshot = { ...owner, id: 'locked', contract_id: 'signed', valid_from: '2026-11-30', snapshot_json: { interval_resolution: 'monthly' } }
const options = { companyId: 'our', actorUserId: 'operator', billingMonth: '2026-11', internalDrafts: true, now: new Date('2026-12-01T10:00:00Z') }
const readings = Array.from({ length: 24 }, (_, i) => ({
  ...owner, id: String(i).padStart(3, '0'), revision_status: 'current', quantity_kwh: '1', status: 'valid',
  period_start: new Date(Date.UTC(2026, 10, 29, 23 + i)).toISOString(),
  period_end: new Date(Date.UTC(2026, 10, 30, i)).toISOString(),
}))
beforeEach(() => {
  vi.clearAllMocks()
  io.periods.mockResolvedValue([period])
  io.civil.mockResolvedValue(new Set())
  io.enabled.mockResolvedValue(true)
  io.openCase.mockResolvedValue(false)
  io.route.mockResolvedValue({ id: 'route', grid_owner_id: 'network' })
  io.document.mockResolvedValue('agreement')
  io.request.mockRejectedValue(new Error('stop'))
  io.rows = { customer_contracts: [contract], contract_price_snapshots: [snapshot],
    metering_points: [point], normalized_metering_values_readable_v1: readings }
})

it('kontrollerar bara leveransdygnet, med avtalet som börjar den dagen', async () => {
  const result = await runMeteringMarketDataAutopilot(options)
  expect(result).toMatchObject({ complete: 1, checked: 1, stopped: 0, review: 0, requested: 0 })
  expect(io.task).not.toHaveBeenCalled()
  expect(io.request).not.toHaveBeenCalled()
})

it.each(['2026-03', '2026-10'])('använder verifierad civil månad för %s, annars Ediels normaltid', async month => {
  io.rows.customer_contracts = [{ ...contract, starts_at: '2026-01-01' }]
  io.rows.contract_price_snapshots = [{ ...snapshot, valid_from: '2026-01-01' }]
  io.periods.mockResolvedValue([{ ...period, market_start_at: '2026-01-01T00:00:00+01:00' }])
  const get = async () => (await internalMeteringWindows('our', month, [point])).get('meter')!.expectedPeriod
  const normal = await get()
  io.civil.mockResolvedValue(new Set(['supply']))
  const civil = await get()
  const hours = (w: typeof normal) => (Date.parse(w.end) - Date.parse(w.start)) / 3600000
  expect(hours(normal)).toBe(744)
  expect(hours(civil)).toBe(month === '2026-03' ? 743 : 745)
})

it.each(['production','mixed','unknown'])('avgränsar aldrig %s till ett förbrukningsavtal', async measurement_type => {
  expect((await internalMeteringWindows('our','2026-11',[{ ...point, measurement_type }])).size).toBe(0)
  expect(io.periods).not.toHaveBeenCalled()
})

it.each([null, '2026-12-10'])('använder verifierad verklig start före planerad start %s', async starts_at => {
  io.rows.customer_contracts = [{ ...contract, starts_at, actual_start_date: '2026-11-30' }]
  expect((await runMeteringMarketDataAutopilot(options)).complete).toBe(1)
})

it('lämnar andra avslutade perioder på ordinarie kontroll', async () => {
  io.periods.mockResolvedValue([{ ...period, status: 'ended', start_date: '2026-10-01', end_date: '2026-11-02' }])
  expect((await internalMeteringWindows('our', '2026-11', [point])).size).toBe(0)
})

it.each(['produktionsavtal','senare bekräftad start','kundbyte','annat avtal','fel bolag','osignerat','utgånget pris','saknat pris','annan kund'])('stoppar %s', async reason => {
  if (reason === 'produktionsavtal') io.rows.customer_contracts = [{ ...contract, energy_direction: 'production' }]
  if (reason === 'senare bekräftad start') io.rows.customer_contracts = [{ ...contract, ediel_confirmed_start_at: '2026-12-01' }]
  if (reason === 'kundbyte') io.periods.mockResolvedValue([period, { ...period, id: 'second', customer_id: 'other' }])
  if (reason === 'annat avtal') io.periods.mockResolvedValue([{ ...period, customer_contract_id: 'other' }])
  if (reason === 'fel bolag') io.rows.customer_contracts = [{ ...contract, company_id: 'other' }]
  if (reason === 'osignerat') io.rows.customer_contracts = [{ ...contract, status: 'pending_signature' }]
  if (reason === 'utgånget pris') io.rows.contract_price_snapshots = [{ ...snapshot, valid_to: '2026-11-29' }]
  if (reason === 'saknat pris') io.rows.contract_price_snapshots = []
  if (reason === 'annan kund') io.rows.contract_price_snapshots = [{ ...snapshot, customer_id: 'other' }]
  expect((await runMeteringMarketDataAutopilot(options)).stopped).toBe(1)
  expect(io.request).not.toHaveBeenCalled()
  expect(io.task).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'our', customerId: 'buyer', requirePersisted: true }))
})

it.each(['mätlucka','kvartskrav','månadsavläsning','karantän','annan kund'])('spärrar %s även före E73-fristen', async reason => {
  if (reason === 'mätlucka') io.rows.normalized_metering_values_readable_v1 = readings.slice(1)
  if (reason === 'kvartskrav' || reason === 'månadsavläsning') {
    io.rows.contract_price_snapshots = [{ ...snapshot, snapshot_json: { interval_resolution: 'quarter_hour' } }]
  }
  if (reason === 'månadsavläsning') io.rows.metering_points = [{ ...point, reading_frequency: 'monthly' }]
  if (reason === 'karantän') io.rows.normalized_metering_values_readable_v1 = [{ ...readings[0], status: 'quarantined' }, ...readings.slice(1)]
  if (reason === 'annan kund') io.rows.normalized_metering_values_readable_v1 = [{ ...readings[0], customer_id: 'other' }, ...readings.slice(1)]
  const result = await runMeteringMarketDataAutopilot(options)
  expect(result.review + result.stopped).toBe(1)
  expect(result.complete).toBe(0)
  expect(io.task).toHaveBeenCalledWith(expect.objectContaining({ taskType: 'invoice_review_required',
    description: expect.stringContaining('2026-11'), matchDescription: true, requirePersisted: true }))
  expect(io.request).not.toHaveBeenCalled()
  expect(io.prepare).not.toHaveBeenCalled()
})

it('tillåter aldrig en sändningsväg i interna utkast', async () => {
  await expect(runMeteringMarketDataAutopilot({ ...options, communicationRouteByPoint: new Map([['meter','other']]) }))
    .rejects.toThrow('sändningsväg')
  expect(io.request).not.toHaveBeenCalled()
})

function draftGapRows() {
  io.rows.metering_points = [{ ...point, status: 'draft', site_id: 'home' }]
  io.rows.customer_sites = [{ id: 'home', company_id: 'our', customer_id: 'buyer', grid_owner_id: 'network' }]
  io.rows.billing_underlays = [{
    ...owner, id: 'gap', site_id: 'home', customer_site_id: 'home', supply_period_id: 'supply',
    contract_id: 'signed', customer_contract_id: 'signed', missing_values_count: 1,
    energy_direction: 'consumption', underlay_year: 2026, underlay_month: 11,
    status: 'pending', readiness_status: 'blocked', source_system: 'normalized_metering_values',
  }]
}

async function reviewGaps(ids = ['gap']) {
  const { reviewDraftPointGaps } = await import('@/lib/billing/monthlyMeteringWindows')
  const before = structuredClone(io.rows)
  try {
    await reviewDraftPointGaps('our', '2026-11', 'operator', ids)
  } finally {
    expect(io.rows).toEqual(before)
    expect(io.request).not.toHaveBeenCalled()
    expect(io.prepare).not.toHaveBeenCalled()
  }
}

it('skapar precis ett internt ärende på rätt kund trots dubbla underlag över en sidgräns', async () => {
  draftGapRows()
  io.rows.billing_underlays.push({ ...io.rows.billing_underlays[0], id: 'second' })
  await reviewGaps([...Array<string>(100).fill('gap'), 'second', 'gap'])
  expect(io.task).toHaveBeenCalledTimes(1)
  expect(io.task).toHaveBeenCalledWith({
    companyId: 'our', customerId: 'buyer', customerSiteId: 'home', meteringPointId: 'meter',
    taskType: 'invoice_review_required', priority: 'high', matchDescription: true,
    requirePersisted: true, onWriteError: 'stop', actorUserId: 'operator',
    description: 'Mätvärden saknas för leveransperioden för 2026-11. Kontrollera mätvärden och avtal på kundkortet innan fakturering.',
  })
})

it('behandlar inte ett misslyckat ärende som sparat', async () => {
  draftGapRows()
  io.task.mockRejectedValueOnce(new Error('review_write_failed'))
  await expect(reviewGaps()).rejects.toThrow('review_write_failed')
  expect(io.task).toHaveBeenCalledTimes(1)
})

it('plockar inte upp spärrade underlag utanför körningen', async () => {
  draftGapRows()
  await reviewGaps([])
  await reviewGaps(['unrelated'])
  expect(io.task).not.toHaveBeenCalled()
})

it('gör inget månadsärende vid två motstridiga leveransperioder', async () => {
  draftGapRows()
  io.periods.mockResolvedValue([period, { ...period, id: 'conflict' }])
  await reviewGaps()
  expect(io.task).not.toHaveBeenCalled()
})

it.each(['customer_sites', 'metering_points', 'billing_underlays', 'customer_contracts', 'contract_price_snapshots'])(
  'avstår från månadsärende när %s saknas', async table => {
    draftGapRows()
    io.rows[table] = []
    await reviewGaps()
    expect(io.task).not.toHaveBeenCalled()
  })

it.each(['company_id', 'customer_id', 'grid_owner_id', 'id'])(
  'avstår även när både underlag och mätpunkt anger samma felaktiga anläggning med avvikande %s', async field => {
    draftGapRows()
    const wrongSite = { site_id: 'wrong', customer_site_id: 'wrong' }
    for (const table of ['metering_points', 'billing_underlays']) Object.assign(io.rows[table][0], wrongSite)
    io.rows.customer_sites.push({ ...io.rows.customer_sites[0], id: 'wrong', [field]: 'other' })
    await reviewGaps()
    expect(io.task).not.toHaveBeenCalled()
  })

const unrelatedGapRows: [string, Record<string, unknown>][] = [
  ...['billing_underlays', 'metering_points', 'customer_sites', 'customer_contracts', 'contract_price_snapshots', 'periods']
    .flatMap(table => ['company_id', 'customer_id'].map((key): [string, Record<string, unknown>] => [table, { [key]: 'other' }])),
  ['customer_sites', { grid_owner_id: null }],
  ['customer_sites', { grid_owner_id: 'other' }],
  ['metering_points', { customer_site_id: 'other' }],
  ['metering_points', { site_id: 'other' }],
  ['metering_points', { grid_owner_id: null }],
  ['metering_points', { status: 'active' }],
  ['metering_points', { status: 'connected' }],
  ['metering_points', { status: 'unknown' }],
  ['metering_points', { measurement_type: 'production' }],
  ['metering_points', { product_direction: 'production' }],
  ['billing_underlays', { site_id: 'other' }],
  ['billing_underlays', { customer_site_id: 'other' }],
  ['billing_underlays', { customer_site_id: null, site_id: null }],
  ['billing_underlays', { metering_point_id: 'other' }],
  ['billing_underlays', { contract_id: 'other' }],
  ['billing_underlays', { contract_id: null }],
  ['billing_underlays', { contract_id: null, customer_contract_id: null }],
  ['billing_underlays', { contract_id: 'other', customer_contract_id: null }],
  ['billing_underlays', { customer_contract_id: 'other' }],
  ['billing_underlays', { supply_period_id: 'other' }],
  ['billing_underlays', { underlay_month: 10 }],
  ['billing_underlays', { underlay_year: 2025 }],
  ['billing_underlays', { missing_values_count: 0 }],
  ['billing_underlays', { readiness_status: 'ready' }],
  ['billing_underlays', { status: 'approved' }],
  ['billing_underlays', { source_system: 'manual' }],
  ['billing_underlays', { energy_direction: 'production' }],
  ['periods', { contract_id: 'other' }],
  ['periods', { customer_contract_id: 'other' }],
  ['periods', { metering_point_id: 'other' }],
  ['periods', { source_message_id: null }],
  ['periods', { market_start_at: '2026-12-01T00:00:00+01:00' }],
  ['customer_contracts', { status: 'draft' }],
  ['customer_contracts', { metering_point_id: 'other' }],
  ['customer_contracts', { contract_price_snapshot_id: 'other' }],
  ['contract_price_snapshots', { contract_id: 'other' }],
  ['contract_price_snapshots', { valid_to: '2026-11-29' }],
]
it.each(unrelatedGapRows)('avstår från månadsärende för %s med %j', async (table, change) => {
  draftGapRows()
  if (table === 'periods') io.periods.mockResolvedValue([{ ...period, ...change }])
  else io.rows[table] = [{ ...io.rows[table][0], ...change }]
  await reviewGaps()
  expect(io.task).not.toHaveBeenCalled()
})

it('använder underlagets contract_id när customer_contract_id är null efter ordinarie skrivning', async () => {
  draftGapRows()
  io.rows.billing_underlays[0].customer_contract_id = null
  await reviewGaps()
  expect(io.task).toHaveBeenCalledTimes(1)
  expect(io.task).toHaveBeenCalledWith(expect.objectContaining({
    companyId: 'our', customerId: 'buyer', customerSiteId: 'home', meteringPointId: 'meter',
    taskType: 'invoice_review_required', requirePersisted: true, onWriteError: 'stop',
  }))
})

// A:s interna utkast och D:s väguppslag: en punkt utan leveransfönster får den vanliga kontrollen, men inget skickas.
const later = { ...options, now: new Date('2026-12-20T10:00:00Z') }
const withoutWindow = () => {
  io.periods.mockResolvedValue([])
  io.rows.normalized_metering_values_readable_v1 = []
}

it.each(['utan leveransfönster', 'produktion'])('interna utkast köar ingen begäran %s fast bolagets brytare är på', async reason => {
  withoutWindow()
  if (reason === 'produktion') io.rows.metering_points = [{ ...point, measurement_type: 'production', product_direction: 'production' }]
  const result = await runMeteringMarketDataAutopilot(later)
  expect(result).toMatchObject({ review: 1, requested: 0, complete: 0 })
  for (const send of [io.route, io.document, io.request, io.prepare]) expect(send).not.toHaveBeenCalled()
  expect(io.task).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ companyId: 'our', customerId: 'buyer', taskType: 'contact_grid_owner',
    requirePersisted: true, description: 'Begär mätvärden för 2026-11. Värden saknas från nätägaren. Månadens interna utkast skickar ingen begäran.' }))
})

it('samma punkt begärs i det vanliga månadsjobbet när brytaren är på', async () => {
  withoutWindow()
  await runMeteringMarketDataAutopilot({ ...later, internalDrafts: false })
  expect(io.route).toHaveBeenCalledOnce()
  expect(io.request).toHaveBeenCalledOnce()
})
