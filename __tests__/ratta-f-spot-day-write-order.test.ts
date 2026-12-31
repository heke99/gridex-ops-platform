// OPS-146 och OPS-147: ett avbrott mellan prisrader och dygnskvitto får inte lämna dygnet verifierat, och ett byte
// mellan kvart och timme får inte lämna två upplösningar kvar.
import { beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const store = vi.hoisted(() => ({ days: [] as Record<string, unknown>[], months: [] as Record<string, unknown>[], intervals: [] as Record<string, unknown>[], failDay: false, updates: 0 }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  const rows = () => table === 'spot_price_intervals' ? store.intervals : table === 'spot_price_daily_summaries' ? store.days : table === 'spot_price_monthly_summaries' ? store.months : []
  const tests: Array<(row: Row) => boolean> = []
  let action: 'read' | 'delete' | Row = 'read'
  const match = (row: Row) => tests.every((test) => test(row))
  const run = () => {
    if (action === 'delete') { store.intervals = store.intervals.filter((row) => !match(row)); return { data: null, error: null } }
    if (action !== 'read') { store.updates += 1; for (const row of rows().filter(match)) Object.assign(row, action); return { data: null, error: null } }
    return { data: rows().filter(match), error: null }
  }
  const b: Record<string, unknown> = {
    select: () => b, order: () => b,
    eq: (k: string, v: unknown) => { tests.push((row) => row[k] === v); return b },
    neq: (k: string, v: unknown) => { tests.push((row) => row[k] !== v); return b },
    in: (k: string, v: unknown[]) => { tests.push((row) => v.includes(row[k])); return b },
    gte: (k: string, v: string) => { tests.push((row) => Date.parse(String(row[k])) >= Date.parse(v)); return b },
    lt: (k: string, v: string) => { tests.push((row) => Date.parse(String(row[k])) < Date.parse(v)); return b },
    update: (value: Row) => { action = value; return b },
    delete: () => { action = 'delete'; return b },
    insert: async () => ({ error: null }),
    maybeSingle: async () => ({ data: rows().find(match) ?? null, error: null }),
    then: (done: (value: unknown) => unknown) => Promise.resolve(run()).then(done),
    upsert: async (value: Row | Row[]) => {
      if (table === 'spot_price_daily_summaries' && store.failDay) return { error: new Error('avbrott') }
      const keys = table === 'spot_price_intervals' ? ['source', 'price_area', 'time_start', 'time_end'] : ['source', 'price_area', 'price_date']
      for (const row of [value].flat()) {
        const old = rows().find((current) => keys.every((key) => current[key] === row[key]))
        if (old) Object.assign(old, row)
        else rows().push({ ...row })
      }
      return { error: null }
    },
  }
  return b
} } }))
vi.mock('@/lib/pricing/spot/spotImportJobs', () => ({
  claimSpotImportJob: async () => ({ claimed: true, id: 'job', status: 'running', attemptCount: 1, correlationId: 'c' }),
  completeSpotImportJob: async () => undefined, failSpotImportJob: async () => 'retry_scheduled',
}))
import { importSpotPricesForDayArea } from '@/lib/pricing/spot/spotPriceImporter'

const DAY = '2026-12-10'
const rows = (minutes: number, price: number) => Array.from({ length: 1440 / minutes }, (_, index) => {
  const at = (n: number) => new Date(Date.parse(`${DAY}T00:00:00+01:00`) + n * minutes * 60_000).toISOString()
  return { SEK_per_kWh: price, EUR_per_kWh: price / 10, EXR: 10, time_start: at(index), time_end: at(index + 1) }
})
const load = (minutes: number, price: number, force = true) => importSpotPricesForDayArea({
  calendarDate: DAY, priceArea: 'SE3', force,
  fetchImpl: (async () => new Response(JSON.stringify(rows(minutes, price)), { headers: { 'content-type': 'application/json' } })) as typeof fetch,
})
beforeEach(() => { store.days = []; store.months = []; store.intervals = []; store.failDay = false; store.updates = 0; vi.spyOn(console, 'error').mockImplementation(() => undefined); vi.spyOn(console, 'info').mockImplementation(() => undefined) })

it('ett avbrott efter prisraderna gör dygnet ofullständigt, och nästa vanliga läsning lagar det', async () => {
  expect((await load(15, 0.5)).status).toBe('verified')
  store.failDay = true
  await load(15, 0.8)
  expect(store.intervals.every((row) => row.sek_per_kwh === 0.8)).toBe(true)
  expect(store.days[0]).toMatchObject({ status: 'incomplete', verified_at: null })
  store.failDay = false
  expect((await load(15, 0.8, false)).status).toBe('verified')
  expect(store.days[0]).toMatchObject({ status: 'verified', average_sek_per_kwh: 0.8 })
})

it('en omläsning med samma priser rör inte det verifierade dygnet', async () => {
  await load(15, 0.5)
  await load(15, 0.5)
  expect(store.updates).toBe(0)
  expect(store.days[0].status).toBe('verified')
})

it.each([[15, 60, 24], [60, 15, 96]])('byte från %s till %s minuter lämnar bara den nya upplösningen', async (from, to, count) => {
  await load(from, 0.5)
  store.intervals.push({ source: 'annan', price_area: 'SE3', time_start: `${DAY}T10:00:00.000Z`, time_end: `${DAY}T10:15:00.000Z`, resolution: from === 15 ? 'quarter_hour' : 'hourly' })
  await load(to, 0.5)
  expect(store.intervals.filter((row) => row.source !== 'annan')).toHaveLength(count)
  // En annan källas rader rörs inte.
  expect(store.intervals.filter((row) => row.source === 'annan')).toHaveLength(1)
})

it('en låst månad behåller sina priser vid omläsning, men en annan låst månad eller ett annat elområde hindrar inget', async () => {
  const month = { source: 'elprisetjustnu', price_area: 'SE3', billing_month: '2026-12', status: 'locked' }
  await load(15, 0.5)
  store.months = [{ ...month, billing_month: '2026-11' }, { ...month, price_area: 'SE4' }]
  await load(15, 0.6)
  expect(store.intervals[0].sek_per_kwh).toBe(0.6)
  store.months = [month]
  const before = structuredClone({ days: store.days, intervals: store.intervals })
  expect(await load(60, 0.9)).toMatchObject({ imported: 0, status: 'completed' })
  expect({ days: store.days, intervals: store.intervals }).toEqual(before)
})

it('en månad som låses medan priserna hämtas behåller sina priser och sitt dygnskvitto', async () => {
  await load(15, 0.5)
  const before = structuredClone({ days: store.days, intervals: store.intervals })
  const result = await importSpotPricesForDayArea({ calendarDate: DAY, priceArea: 'SE3', force: true, fetchImpl: (async () => {
    store.months = [{ source: 'elprisetjustnu', price_area: 'SE3', billing_month: '2026-12', status: 'locked' }]
    return new Response(JSON.stringify(rows(15, 0.9)), { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch })
  expect(result).toMatchObject({ imported: 0, status: 'completed' })
  expect({ days: store.days, intervals: store.intervals }).toEqual(before)
})
