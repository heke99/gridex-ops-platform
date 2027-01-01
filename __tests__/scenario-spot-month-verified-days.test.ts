// scenario: 6
// Effektivisering 6: a month import for days that are already verified must not do
// one summary lookup per area and day. The verified set is read once for the month
// and areas; only missing or unverified days (or force) go through the day import.
import { beforeEach, expect, it, vi } from 'vitest'

type Call = { table: string; op: string; filters: Record<string, unknown> }
const io = vi.hoisted(() => ({ calls: [] as Call[], status: new Map<string, string>(), dayImports: [] as string[] }))
vi.mock('@/lib/pricing/spot/marketPreviewBuilder', () => ({ rebuildMarketPreviews: async () => [] }))
vi.mock('@/lib/pricing/spot/spotImportJobs', () => ({
  claimSpotImportJob: async (input: { priceArea: string; calendarDate: string }) => {
    io.dayImports.push(`${input.priceArea}:${input.calendarDate}`)
    return { claimed: false, status: 'already_running' }
  },
  completeSpotImportJob: async () => undefined,
  failSpotImportJob: async () => undefined,
}))
vi.mock('@/lib/supabase/service', () => {
  function builder(table: string) {
    const call: Call = { table, op: 'select', filters: {} }
    const chain: Record<string, unknown> = {}
    const result = () => {
      io.calls.push(call)
      if (table === 'spot_price_daily_summaries' && call.op === 'select') {
        const rows = [...io.status].map(([key, status]) => { const [price_area, price_date] = key.split(':'); return { price_area, price_date, status, source_checksum: 'x', interval_count: 96 } })
          .filter(row => (call.filters.price_area === undefined || row.price_area === call.filters.price_area)
            && (call.filters.price_date === undefined || row.price_date === call.filters.price_date))
        return { data: call.filters.price_date !== undefined ? rows[0] ?? null : rows, error: null }
      }
      if (table === 'spot_price_import_runs') return { data: { id: 'run-1' }, error: null }
      if (table === 'spot_price_monthly_summaries') return { data: { interval_count: 0, status: 'incomplete' }, error: null }
      return { data: [], error: null }
    }
    for (const method of ['select', 'gte', 'lt', 'lte', 'in', 'order', 'or', 'limit']) chain[method] = () => chain
    chain.eq = (column: string, value: unknown) => { call.filters[column] = value; return chain }
    for (const op of ['insert', 'update', 'upsert']) chain[op] = () => { call.op = op; return chain }
    chain.single = async () => result()
    chain.maybeSingle = async () => result()
    chain.then = (resolve: (value: unknown) => unknown) => resolve(result())
    return chain
  }
  return { supabaseService: { from: builder } }
})

import { importSpotPricesForMonth } from '@/lib/pricing/spot/spotPriceImporter'

const days = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`)
const perDaySummaryReads = () => io.calls.filter(c => c.table === 'spot_price_daily_summaries' && c.op === 'select' && c.filters.price_date !== undefined).length
beforeEach(() => { io.calls.length = 0; io.dayImports.length = 0; io.status = new Map() })

it('reads the verified set once when every day of the month is verified', async () => {
  for (const area of ['SE3', 'SE4']) for (const day of days) io.status.set(`${area}:${day}`, day === '2026-11-02' ? 'locked' : 'verified')
  await importSpotPricesForMonth({ billingMonth: '2026-11', priceAreas: ['SE3', 'SE4'] })
  expect(perDaySummaryReads()).toBe(0)
  expect(io.calls.filter(c => c.table === 'spot_price_daily_summaries' && c.op === 'select')).toHaveLength(1)
  expect(io.dayImports).toEqual([])
})

it('imports only the missing or unverified days', async () => {
  for (const day of days) io.status.set(`SE3:${day}`, 'verified')
  io.status.set('SE3:2026-11-14', 'complete')
  io.status.delete('SE3:2026-11-15')
  await importSpotPricesForMonth({ billingMonth: '2026-11', priceAreas: ['SE3'] })
  expect(io.dayImports).toEqual(['SE3:2026-11-14', 'SE3:2026-11-15'])
})

it('force still imports every day', async () => {
  for (const day of days) io.status.set(`SE3:${day}`, 'verified')
  await importSpotPricesForMonth({ billingMonth: '2026-11', priceAreas: ['SE3'], force: true })
  expect(io.dayImports).toHaveLength(30)
})

it('schedules two distinct areas at a time and keeps dates in order in each area', async () => {
  const priceAreas = ['SE1', 'SE2', 'SE3', 'SE4'] as const
  for (const area of priceAreas) for (const day of days.slice(2)) io.status.set(`${area}:${day}`, 'verified')
  const result = await importSpotPricesForMonth({ billingMonth: '2026-11', priceAreas: [...priceAreas], triggerSource: 'cron' })
  expect(io.dayImports).toEqual([
    'SE1:2026-11-01', 'SE2:2026-11-01', 'SE1:2026-11-02', 'SE2:2026-11-02',
    'SE3:2026-11-01', 'SE4:2026-11-01', 'SE3:2026-11-02', 'SE4:2026-11-02',
  ])
  expect(result.status).toBe('completed_with_warnings')
  expect(result.errors.filter(error => error.includes('täcker inte')).map(error => error.slice(0, 3))).toEqual(priceAreas)
})
