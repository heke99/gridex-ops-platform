import { beforeEach, expect, it, vi } from 'vitest'
import { internalMeteringWindows } from '@/lib/billing/monthlyMeteringWindows'
import { runMeteringMarketDataAutopilot } from '@/lib/metering/monthlyAutopilot'

const io = vi.hoisted(() => ({
  periods: vi.fn(), civil: vi.fn(), task: vi.fn(), request: vi.fn(), prepare: vi.fn(),
  rows: {} as Record<string, Record<string, unknown>[]>,
}))
vi.mock('@/lib/billing/underlayEngine', () => ({ loadSupplyPeriods: io.periods }))
vi.mock('@/lib/billing/civilMonthAuthority', () => ({ loadBillingCivilMonthAuthority: io.civil }))
vi.mock('@/lib/customers/dataTasks', () => ({ createCustomerDataTask: io.task }))
vi.mock('@/lib/cis/db', () => ({ createGridOwnerDataRequest: io.request }))
vi.mock('@/lib/cis/edielAutomation', () => ({ ensureAndPrepareUtiltsFromDataRequest: io.prepare }))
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

it.each(['lucka', 'komplett', 'osäkert avtal', 'ingen bekräftelse', 'externt flöde', 'annat bolag', 'produktion', 'vilande'])(
  'utkast till mätpunkt efter leveransstart, %s', async mode => {
    io.rows.metering_points = [{ ...point, status: mode === 'vilande' ? 'inactive' : 'draft',
      company_id: mode === 'annat bolag' ? 'other' : 'our',
      measurement_type: mode === 'produktion' ? 'production' : 'consumption' }]
    if (mode === 'osäkert avtal') io.rows.contract_price_snapshots = []
    if (mode === 'ingen bekräftelse') io.periods.mockResolvedValue([{ ...period, source_message_id: null }])
    if (mode !== 'komplett') io.rows.normalized_metering_values_readable_v1 = readings.slice(1)
    const result = await runMeteringMarketDataAutopilot({ ...options, internalDrafts: mode !== 'externt flöde',
      now: new Date('2026-12-17T11:00:00Z') })
    const review = mode === 'lucka', stopped = mode === 'osäkert avtal', complete = mode === 'komplett'
    expect(result).toMatchObject({ checked: Number(review || stopped || complete), requested: 0,
      review: Number(review), stopped: Number(stopped), complete: Number(complete) })
    if (review || stopped) {
      expect(io.task).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        companyId: 'our', customerId: 'buyer', customerSiteId: 'home', meteringPointId: 'meter',
        taskType: 'invoice_review_required', requirePersisted: true, matchDescription: true,
        description: expect.stringContaining(review ? 'Mätvärden saknas för leveransperioden för 2026-11.' : 'Kontrollera kund, avtal och leveransperiod'),
      }))
    } else expect(io.task).not.toHaveBeenCalled()
    expect(io.request).not.toHaveBeenCalled()
    expect(io.prepare).not.toHaveBeenCalled()
  })
