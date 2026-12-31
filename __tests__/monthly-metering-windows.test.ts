import { beforeEach, expect, it, vi } from 'vitest'
import { addDays } from '@/lib/billing/underlayIntervals'
import { deliveryMeteringPeriods } from '@/lib/billing/deliveryMeteringPeriods'
import { internalMeteringWindows } from '@/lib/billing/monthlyMeteringWindows'
import { runMeteringMarketDataAutopilot } from '@/lib/metering/monthlyAutopilot'

const io = vi.hoisted(() => ({
  periods: vi.fn(), civil: vi.fn(), edges: vi.fn(), task: vi.fn(), request: vi.fn(), prepare: vi.fn(), route: vi.fn(), enabled: vi.fn(), openCase: vi.fn(), document: vi.fn(),
  rows: {} as Record<string, Record<string, unknown>[]>,
}))
vi.mock('@/lib/billing/underlayEngine', () => ({ loadSupplyPeriods: io.periods }))
vi.mock('@/lib/customers/dataTasks', () => ({ createCustomerDataTask: io.task }))
vi.mock('@/lib/cis/db', () => ({ createGridOwnerDataRequest: io.request }))
vi.mock('@/lib/cis/edielAutomation', () => ({ ensureAndPrepareUtiltsFromDataRequest: io.prepare }))
vi.mock('@/lib/cis/db-routes', () => ({ findBestCommunicationRoute: io.route }))
vi.mock('@/lib/metering/requestSettings', () => ({ automaticMeteringRequestsEnabled: io.enabled, meteringRequestEnvironment: async () => 'production' }))
vi.mock('@/lib/metering/mailRequest/store', () => ({ hasOpenMeteringCase: io.openCase }))
vi.mock('@/lib/ediel/flows/shared', () => ({ resolveOutboundRuntimeEnvironment: async () => 'production' }))
vi.mock('@/lib/ediel/utilts/e73LocationReview', () => ({ staffE73Document: io.document }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { async rpc(name: string, args: { p_period_ids: string[] }) {
  if (name === 'gridex_read_billing_month_edges_v1') return { data: (await io.edges()).filter((edge: { period_id: string }) => args.p_period_ids.includes(edge.period_id)), error: null }
  if (name !== 'gridex_read_billing_civil_month_authority_v1') throw new Error(name)
  const civil: Set<string> = await io.civil()
  const periods: Array<Record<string, unknown>> = await io.periods()
  return { data: periods.filter(row => civil.has(String(row.id)) && args.p_period_ids.includes(String(row.id)))
    .map(row => ({ period_id: row.id, market_start_at: row.market_start_at, source_message_id: row.source_message_id })), error: null }
}, from(table: string) {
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
  io.edges.mockResolvedValue([])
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

// Bolag med fakturafil: samma leveransperiod som fakturaunderlaget.
const exported = { ...options, internalDrafts: false, now: new Date('2026-12-15T10:00:00Z') }
const hoursBetween = (from: string, to: string) => {
  const start = Date.parse(from)
  return Array.from({ length: (Date.parse(to) - start) / 3600000 }, (_, i) => ({ ...owner, id: String(i).padStart(3, '0'),
    revision_status: 'current', quantity_kwh: '1', status: 'valid',
    period_start: new Date(start + i * 3600000).toISOString(), period_end: new Date(start + (i + 1) * 3600000).toISOString() }))
}
const MONTH = ['2026-10-31T23:00:00.000Z', '2026-11-30T23:00:00.000Z'] as const
const START = '2026-11-14T00:00:00+01:00', END = '2026-11-20T00:00:00+01:00'
const ended = { ...period, status: 'ended', start_date: '2026-01-01', market_start_at: '2026-01-01T00:00:00+01:00', end_date: '2026-11-19', market_end_at: END }
const deliveries = [
  ['start mitt i månaden', { ...period, market_start_at: START }, START, MONTH[1]],
  ['slut mitt i månaden', ended, MONTH[0], END],
  ['start och slut i månaden', { ...ended, start_date: '2026-11-14', market_start_at: START }, START, END],
  ['hel månad', { ...period, market_start_at: '2026-01-01T00:00:00+01:00' }, ...MONTH],
] as const

it.each(deliveries)('fakturafil: %s är klar med periodens alla timmar', async (_name, supply, from, to) => {
  io.periods.mockResolvedValue([supply])
  io.rows.customer_contracts = [{ ...contract, starts_at: supply.market_start_at.slice(0, 10) }]
  io.rows.normalized_metering_values_readable_v1 = hoursBetween(from, to)
  expect(await runMeteringMarketDataAutopilot(exported)).toMatchObject({ checked: 1, complete: 1, review: 0, requested: 0, stopped: 0 })
  expect(io.task).not.toHaveBeenCalled()
  expect(io.request).not.toHaveBeenCalled()
})

it.each(deliveries.flatMap(row => (['första', 'mellersta', 'sista'] as const).map(hour => [...row, hour] as const)))(
  'fakturafil: %s spärras när en timme saknas (%5$s)', async (_name, supply, from, to, hour) => {
    io.enabled.mockResolvedValue(false)
    io.periods.mockResolvedValue([supply])
    io.rows.customer_contracts = [{ ...contract, starts_at: supply.market_start_at.slice(0, 10) }]
    const all = hoursBetween(from, to)
    all.splice(hour === 'första' ? 0 : hour === 'sista' ? all.length - 1 : Math.floor(all.length / 2), 1)
    io.rows.normalized_metering_values_readable_v1 = all
    expect(await runMeteringMarketDataAutopilot(exported)).toMatchObject({ checked: 1, complete: 0, review: 1 })
    expect(io.task).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ companyId: 'our', customerId: 'buyer',
      taskType: 'contact_grid_owner', description: expect.stringContaining('Begär mätvärden för 2026-11') }))
  })

it.each([
  ['start utan klockslag', [{ ...period, market_start_at: '2026-11-14' }]],
  ['start saknas', [{ ...period, market_start_at: null, start_date: '2026-11-14' }]],
  ['okänd källa', [{ ...period, source: 'manual', market_start_at: START, start_date: '2026-11-14' }]],
  ['slut utan klockslag', [{ ...ended, market_end_at: '2026-11-20' }]],
  ['slut saknas', [{ ...ended, market_end_at: null }]],
  ['pågående avslut utan källa', [{ ...ended, status: 'ending' }]],
  ['överlappande leveranser', [ended, { ...period, id: 'second', market_start_at: START }]],
  ['kundbyte där det första slutet är okänt', [{ ...ended, customer_id: 'other', market_end_at: null }, { ...period, id: 'second', market_start_at: END }]],
  ['annan kund', [{ ...ended, customer_id: 'other' }]],
  ['annat bolag', [{ ...ended, company_id: 'other' }]],
])('fakturafil: %s ger kontroll av hela månaden', async (_name, periods) => {
  io.enabled.mockResolvedValue(false)
  io.periods.mockResolvedValue(periods)
  io.rows.customer_contracts = [{ ...contract, starts_at: '2026-01-01' }]
  expect((await deliveryMeteringPeriods('our', '2026-11', [point])).size).toBe(0)
  io.rows.normalized_metering_values_readable_v1 = hoursBetween(START, END)
  expect((await runMeteringMarketDataAutopilot(exported)).review).toBe(1)
  io.rows.normalized_metering_values_readable_v1 = hoursBetween(...MONTH)
  expect((await runMeteringMarketDataAutopilot(exported)).complete).toBe(1)
})

it('fakturafil: sommarmånaden räknas i normaltid som underlaget', async () => {
  io.periods.mockResolvedValue([{ ...period, market_start_at: '2026-01-01T00:00:00+01:00' }])
  expect((await deliveryMeteringPeriods('our', '2026-07', [point])).get('meter')?.map(row => row.expectedPeriod)).toEqual([{ start: '2026-06-30T23:00:00.000Z', end: '2026-07-31T23:00:00.000Z' }])
  io.civil.mockResolvedValue(new Set(['supply']))
  expect((await deliveryMeteringPeriods('our', '2026-07', [point])).get('meter')?.map(row => row.expectedPeriod)).toEqual([{ start: '2026-06-30T22:00:00.000Z', end: '2026-07-31T22:00:00.000Z' }])
})

it.each([['terminated', 'monthly', 1], ['terminated', 'quarter_hour', 0], ['active', 'quarter_hour', 0]] as const)(
  'fakturafil: ett %s avtal med %s avgör upplösningen för timvärden', async (status, interval_resolution, complete) => {
    io.enabled.mockResolvedValue(false)
    io.periods.mockResolvedValue([ended])
    io.rows.customer_contracts = [{ ...contract, status, starts_at: '2026-11-14' }]
    io.rows.contract_price_snapshots = [{ ...snapshot, snapshot_json: { interval_resolution } }]
    io.rows.normalized_metering_values_readable_v1 = hoursBetween(MONTH[0], END)
    expect(await runMeteringMarketDataAutopilot(exported)).toMatchObject({ complete, review: 1 - complete })
  })

it.each(['inget', 'första', 'andra', 'fel kund'] as const)('fakturafil: kundbyte i månaden prövar varje kunds period, fel: %s', async fault => {
  io.enabled.mockResolvedValue(false)
  io.periods.mockResolvedValue([{ ...ended, id: 'first', customer_id: 'before', contract_id: 'earlier' }, { ...period, market_start_at: END }])
  io.rows.customer_contracts = [{ ...contract, starts_at: '2026-11-20' }, { ...contract, id: 'earlier', customer_id: 'before', status: 'terminated', contract_price_snapshot_id: 'older' }]
  io.rows.contract_price_snapshots = [snapshot, { ...snapshot, id: 'older', customer_id: 'before', contract_id: 'earlier' }]
  const first = hoursBetween(MONTH[0], END).map(row => ({ ...row, id: 'a' + row.id, customer_id: 'before' }))
  const second = hoursBetween(END, MONTH[1]).map(row => ({ ...row, id: 'b' + row.id }))
  if (fault === 'första') first.pop()
  if (fault === 'andra') second.shift()
  if (fault === 'fel kund') first[first.length - 1].customer_id = 'buyer'
  io.rows.normalized_metering_values_readable_v1 = [...first, ...second]
  expect((await deliveryMeteringPeriods('our', '2026-11', [point])).get('meter')).toHaveLength(2)
  const result = await runMeteringMarketDataAutopilot(exported)
  expect(result).toMatchObject({ checked: 2, complete: fault === 'inget' ? 2 : 1, review: fault === 'första' || fault === 'andra' ? 1 : 0, stopped: fault === 'fel kund' ? 1 : 0 })
  // Bara kunden vars period har felet får beslutet och uppgiften.
  const affected = fault === 'inget' ? [] : [fault === 'andra' ? 'buyer' : 'before']
  expect(result.decisions.filter(row => row.decision !== 'AUTO').map(row => row.customerId)).toEqual(affected)
  expect(io.task.mock.calls.map(([task]) => task.customerId)).toEqual(fault === 'fel kund' ? [] : affected)
})

const swap = (missing: { before?: boolean; buyer?: boolean }, resolution = 'monthly') => {
  io.periods.mockResolvedValue([{ ...ended, id: 'first', customer_id: 'before', contract_id: 'earlier' }, { ...period, market_start_at: END }])
  io.rows.customer_contracts = [{ ...contract, starts_at: '2026-11-20' }, { ...contract, id: 'earlier', customer_id: 'before', status: 'terminated', contract_price_snapshot_id: 'older' }]
  io.rows.contract_price_snapshots = [snapshot, { ...snapshot, id: 'older', customer_id: 'before', contract_id: 'earlier', snapshot_json: { interval_resolution: resolution } }]
  io.rows.normalized_metering_values_readable_v1 = [
    ...hoursBetween(MONTH[0], END).map(row => ({ ...row, id: 'a' + row.id, customer_id: 'before' })).slice(missing.before ? 1 : 0),
    ...hoursBetween(END, MONTH[1]).map(row => ({ ...row, id: 'b' + row.id })).slice(missing.buyer ? 1 : 0)]
}

it('fakturafil: vid kundbyte begärs inget i den nya kundens namn när bara den utflyttades värden saknas', async () => {
  swap({ before: true })
  const result = await runMeteringMarketDataAutopilot(exported)
  expect(result.decisions.map(row => [row.customerId, row.decision])).toEqual([['buyer', 'AUTO'], ['before', 'REVIEW']])
  for (const send of [io.route, io.document, io.request, io.prepare]) expect(send).not.toHaveBeenCalled()
  // Anläggningen hör nu till den nya kunden och följer inte med till den utflyttades uppgift.
  expect(io.task).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ companyId: 'our', customerId: 'before', customerSiteId: null, meteringPointId: 'meter',
    taskType: 'contact_grid_owner', requirePersisted: true, description: expect.stringContaining('Begär mätvärden för 2026-11') }))
})

it('fakturafil: båda kunderna får beslut vid kundbyte men bara en begäran skapas', async () => {
  swap({ before: true, buyer: true })
  io.request.mockImplementation(async input => ({ id: 'request', automation_origin: input.automationOrigin, automation_key: input.automationKey,
    authorization_document_id: input.authorizationDocumentId, request_payload: input.requestPayload }))
  const result = await runMeteringMarketDataAutopilot(exported)
  expect(result).toMatchObject({ requested: 1, review: 1, complete: 0 })
  expect(result.decisions.map(row => [row.customerId, row.decision, row.dataRequestId])).toEqual([['buyer', 'RETRY', 'request'], ['before', 'REVIEW', 'request']])
  expect(io.request).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ customerId: 'buyer' }))
  expect(io.prepare).toHaveBeenCalledOnce()
  expect(io.task).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ customerId: 'before', description: expect.stringContaining('Begär inte värdena igen') }))
})

it('fakturafil: den utflyttades eget avtal avgör upplösningen för den perioden', async () => {
  io.enabled.mockResolvedValue(false)
  swap({}, 'quarter_hour')
  expect((await runMeteringMarketDataAutopilot(exported)).decisions).toMatchObject([
    { customerId: 'buyer', decision: 'AUTO', issueCodes: [] }, { customerId: 'before', decision: 'REVIEW', issueCodes: ['metering_resolution_insufficient'] }])
  // Kan avtalet inte läsas lånas aldrig den nya kundens lägre krav.
  io.rows.customer_contracts = io.rows.customer_contracts.filter(row => row.id !== 'earlier')
  expect((await runMeteringMarketDataAutopilot(exported)).decisions[1]).toMatchObject({ customerId: 'before', decision: 'REVIEW' })
})

it('fakturafil: ett läsfel för den ena kunden hindrar inte den andra', async () => {
  io.enabled.mockResolvedValue(false)
  swap({ before: true, buyer: true })
  io.task.mockRejectedValueOnce(new Error('avbrott'))
  const result = await runMeteringMarketDataAutopilot(exported)
  expect(result.failedCustomerIds).toEqual(['buyer'])
  // Den nya kundens uppgift säger redan att värdena ska begäras. Den andra ska inte leda till en begäran till.
  expect(io.task).toHaveBeenLastCalledWith(expect.objectContaining({ customerId: 'before', description: expect.stringContaining('Begär inte värdena igen') }))
  expect(result.decisions.map(row => row.customerId)).toEqual(['buyer', 'before'])
})

it.each([false, true])('fakturafil: exakt kundbyte den första prövar bara den utflyttades november, saknad timme %s', async missing => {
  swap({})
  const old = { ...ended, id: 'first', customer_id: 'before', contract_id: 'earlier', end_date: '2026-11-30', market_end_at: MONTH[1] }
  const next = { ...period, start_date: '2026-12-01', market_start_at: MONTH[1] }
  // Den nya leveransen finns bara om frågan också läser månadens bortre gräns.
  io.periods.mockImplementationOnce(async (_company, _from, through) => through >= next.start_date ? [old, next] : [old])
  io.rows.normalized_metering_values_readable_v1 = hoursBetween(...MONTH).map(row => ({ ...row, customer_id: 'before' })).slice(missing ? 1 : 0)
  const result = await runMeteringMarketDataAutopilot(exported)
  expect(result.decisions.map(row => [row.customerId, row.decision])).toEqual([['before', missing ? 'REVIEW' : 'AUTO']])
  expect(io.request).not.toHaveBeenCalled()
  expect(io.task.mock.calls.map(([task]) => task.customerId)).toEqual(missing ? ['before'] : [])
})

it('fakturafil: underlag och mätvärdesstopp för samma utflyttade kund räknas tillsammans en gång', async () => {
  const { countMeteringStops } = await import('@/lib/billing/stoppedCustomers')
  swap({ before: true })
  const metering = await runMeteringMarketDataAutopilot(exported)
  const underlays = { results: [{ underlayId: 'stopped', status: 'needs_review' }] }
  io.rows.billing_underlays = [{ company_id: 'our', id: 'stopped', customer_id: 'before' }]
  expect(metering.review).toBe(1)
  expect(await countMeteringStops('our', metering, underlays, new Set())).toBe(0)
  io.rows.billing_underlays[0].customer_id = 'buyer'
  expect(await countMeteringStops('our', metering, underlays, new Set())).toBe(1)
})

it.each(['lucka', 'annan kund', 'fel bolag', 'okänd källa', 'dubbel start'])('fakturafil: %s styrker inte ett byte vid månadsskiftet', async reason => {
  const old = { ...ended, customer_id: 'before', end_date: '2026-11-30', market_end_at: MONTH[1] }
  const next = { ...period, start_date: '2026-12-01', market_start_at: MONTH[1] as string }
  if (reason === 'lucka') next.market_start_at = '2026-11-30T23:00:00.000001Z'
  if (reason === 'annan kund') next.customer_id = 'other'
  if (reason === 'fel bolag') next.company_id = 'other'
  if (reason === 'okänd källa') next.source = 'unknown'
  io.periods.mockResolvedValue(reason === 'dubbel start' ? [old, next, { ...next, id: 'second' }] : [old, next])
  expect((await deliveryMeteringPeriods('our', '2026-11', [point])).has('meter')).toBe(false)
})

it.each([
  ['juni, marknadstid', '2026-06', '2026-05-31T23:00:00.000Z', '2026-06-30T23:00:00.000Z', 'ended', 'inbound'],
  ['juni, avslut pågår', '2026-06', '2026-05-31T23:00:00.000Z', '2026-06-30T23:00:00.000Z', 'ending', 'inbound'],
  ['juni, civil tid', '2026-06', '2026-05-31T22:00:00.000Z', '2026-06-30T22:00:00.000Z', 'ended', null],
  ['mars, civil tid', '2026-03', '2026-02-28T23:00:00.000Z', '2026-03-31T22:00:00.000Z', 'ended', null],
  ['november, vintertid', '2026-11', MONTH[0], MONTH[1], 'ended', 'inbound'],
] as const)('fakturafil: %s vid byte kräver sista timmen av den utflyttade kunden', async (_title, month, start, end, status, message) => {
  swap({})
  const through = addDays(end.slice(0, 10), 1)
  const old = { ...ended, id: 'first', customer_id: 'before', contract_id: 'earlier', status,
    source_message_id: message, source_end_message_id: 'end', start_date: month + '-01', actual_start_date: month + '-01',
    market_start_at: start, end_date: end.slice(0, 10), market_end_at: end }
  if (status === 'ending') Object.assign(old, { start_date: ended.start_date, actual_start_date: ended.start_date, market_start_at: ended.market_start_at })
  const next = { ...period, start_date: through, market_start_at: end }
  io.periods.mockResolvedValue([old, next])
  const hours = hoursBetween(start, end).map(row => ({ ...row, customer_id: 'before' }))
  for (const missing of [true, false]) {
    io.rows.normalized_metering_values_readable_v1 = missing ? hours.slice(0, -1) : hours
    const result = await runMeteringMarketDataAutopilot({ ...exported, billingMonth: month })
    expect(result.decisions.map(row => [row.customerId, row.decision])).toEqual([['before', missing ? 'REVIEW' : 'AUTO']])
  }
  expect(io.task.mock.calls.map(([task]) => task.customerId)).toEqual(['before'])
  expect(io.request).not.toHaveBeenCalled()
})

it('fakturafil: bekräftat byte i juni en timme före marknadens midnatt godtas inte som ett helt marknadsdygn', async () => {
  const cutoff = '2026-06-30T22:00:00.000Z'
  io.periods.mockResolvedValue([
    { ...ended, customer_id: 'before', actual_start_date: '2026-01-01', end_date: '2026-06-30', source_end_message_id: 'end', market_end_at: cutoff },
    { ...period, id: 'later', start_date: '2026-07-01', market_start_at: cutoff },
  ])
  expect((await deliveryMeteringPeriods('our', '2026-06', [point])).has('meter')).toBe(false)
  io.civil.mockResolvedValue(new Set(['supply']))
  expect((await deliveryMeteringPeriods('our', '2026-06', [point])).get('meter')).toMatchObject([
    { customerId: 'before', expectedPeriod: { start: '2026-05-31T22:00:00.000Z', end: cutoff } },
  ])
})

it('fakturafil: sparad gräns vid månadsskiftet har företräde framför marknadstid', async () => {
  const end = '2026-06-30T22:00:00.000Z'
  const start = '2026-05-31T22:00:00.000Z'
  io.periods.mockResolvedValue([
    { ...ended, customer_id: 'before', end_date: '2026-06-30', source_end_message_id: 'end', market_end_at: end },
    { ...period, id: 'later', start_date: '2026-07-01', market_start_at: end },
  ])
  io.edges.mockResolvedValue([{ period_id: 'supply', starts_at: start, ends_at: end }])
  expect((await deliveryMeteringPeriods('our', '2026-06', [point])).get('meter')).toMatchObject([
    { customerId: 'before', expectedPeriod: { start, end } },
  ])
})
