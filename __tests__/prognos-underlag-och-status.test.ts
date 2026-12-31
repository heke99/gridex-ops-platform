/* eslint-disable @typescript-eslint/no-explicit-any -- begränsad databasport */
// PROD-95, 124, 131, 143, 144, 208, 209, 329: prognosens underlag, säkerhet och körningsstatus.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  months: {} as Record<string, { kwh: number; coverage: number }>, annual: 0, profile: 'missing' as 'missing' | 'saved',
  periodArgs: [] as any[], log: [] as string[], runs: [] as any[], items: [] as any[], metricsFail: false, insertFail: false,
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/analytics/dataQuality', () => ({
  upsertManagedDataQualityIssue: async () => { io.log.push('avvikelse') },
  resolveManagedDataQualityIssue: async () => { io.log.push('avvikelse stängd') },
}))
vi.mock('@/lib/analytics/monthlyMetricsBuilder', () => ({
  buildCompanyMonthlyMetrics: async () => { if (io.metricsFail) throw new Error('nyckeltal misslyckades') },
  hasCustomerAnalyticsData: async () => true,
}))
vi.mock('@/lib/forecasting/consumptionProfiles', () => ({
  getMonthlyWeightBasis: async () => ({ kind: io.profile }),
  monthlyWeightPercent: () => io.profile === 'missing' ? 100 / 12 : 12,
  getMonthlyWeightPercent: async () => 100 / 12,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  async rpc(name: string, args: any) {
    if (name === 'gridex_forecast_metering_history_v1') {
      return { data: Object.entries(io.months).filter(([month]) => month >= args.p_from && month <= args.p_to).sort()
        .map(([month, row]) => ({ month, total_kwh: String(row.kwh), value_count: 1, coverage: String(row.coverage) })), error: null }
    }
    if (name === 'gridex_forecast_metering_period_totals_v1') { io.periodArgs.push(args); return { data: [{ total_kwh: 0, value_count: 0 }], error: null } }
    if (name === 'gridex_forecast_point_inventory_v2') return { data: [{ total_count: 1, points: [{ id: 'punkt', customer_id: 'kund', site_id: null, grid_owner_id: null,
      bidding_zone_code: 'SE3', lifecycle_supply_fraction: null, metering_point_status: 'active', metering_method: 'quarter', customer_type: 'private',
      source_customer: { company_id: 'bolag', source: null } }] }], error: null }
    throw new Error('oväntat anrop ' + name)
  },
  from(table: string) {
    const tests: Array<(row: any) => boolean> = []
    let patch: any = null, insert: any = null
    const q: any = {
      select: () => q, single: () => q, maybeSingle: () => q,
      update: (value: any) => { patch = value; return q }, insert: (value: any) => { insert = value; return q },
      eq: (key: string, value: unknown) => { tests.push(row => row[key] === value); return q },
      lt: (key: string, value: string) => { tests.push(row => row[key] < value); return q },
      then(resolve: any, reject: any) {
        let result: any = { data: null, error: null }
        if (table === 'metering_points') result.data = { id: 'punkt', estimated_annual_consumption_kwh: io.annual, consumption_profile_id: null, start_date: null, end_date: null, customer_sites: null }
        else if (table === 'forecast_runs' && insert) { const row = { id: 'ny', created_at: new Date().toISOString(), ...insert }; io.runs.push(row); result.data = row }
        else if (table === 'forecast_runs') io.runs.filter(row => tests.every(test => test(row))).forEach(row => Object.assign(row, patch))
        else if (table === 'forecast_run_items') { if (io.insertFail) result = { data: null, error: new Error('raden sparades inte') }; else { io.items.push(insert); io.log.push('rad sparad') } }
        return Promise.resolve(result).then(resolve, reject)
      },
    }
    return q
  },
} }))

import { actualKwhForPeriod, calculateMeteringPointForecast } from '@/lib/forecasting/meteringPointForecast'
import { createForecastRun, generateForecastRunItems } from '@/lib/forecasting/forecastRuns'

const forecast = () => calculateMeteringPointForecast({ companyId: 'bolag', meteringPointId: 'punkt', periodStart: '2026-10-01', periodEnd: '2026-11-01' })
const generate = () => generateForecastRunItems({ companyId: 'bolag', forecastRunId: 'ny', periodStart: '2026-10-01' })
const full = (kwh: number) => ({ kwh, coverage: 1 })
beforeEach(() => { Object.assign(io, { months: {}, annual: 0, profile: 'missing', periodArgs: [], log: [], runs: [], items: [], metricsFail: false, insertFail: false }) })

describe('underlaget för en prognos', () => {
  it('utfallet läses mellan svenska midnätter, även över sommartidens slut', async () => {
    await actualKwhForPeriod('bolag', 'punkt', '2026-10-01', '2026-11-01')
    expect(io.periodArgs[0]).toMatchObject({ p_period_start: '2026-09-30T22:00:00.000Z', p_period_end: '2026-10-31T23:00:00.000Z' })
  })

  it('tolv månaders medel kräver tolv hela månader', async () => {
    for (let month = 1; month <= 12; month += 1) io.months[`${month >= 10 ? 2025 : 2026}-${String(month).padStart(2, '0')}-01`] = full(month === 10 ? 0 : 120)
    expect(await forecast()).toMatchObject({ forecastKwh: 110, confidenceScore: 85, method: 'history' })
    delete io.months['2026-03-01']
    expect(await forecast()).toMatchObject({ forecastKwh: 120, confidenceScore: 75, method: 'hybrid' })
  })

  it('två månaders värden delas inte med tolv', async () => {
    Object.assign(io.months, { '2026-01-01': full(300), '2026-02-01': full(100) })
    expect(await forecast()).toMatchObject({ forecastKwh: 200, confidenceScore: 50 })
  })

  it('en halv månad i fjol används inte som hel, men en hel används', async () => {
    io.annual = 1200
    io.months['2025-10-01'] = { kwh: 50, coverage: 0.5 }
    const partial = await forecast()
    expect(partial.method).toBe('annual_estimate')
    expect(partial.issues).toContain('incomplete_history')
    io.months['2025-10-01'] = full(100)
    expect(await forecast()).toMatchObject({ forecastKwh: 100, confidenceScore: 95, method: 'history' })
  })

  it('årsuppgift utan profil får lägre säkerhet än med profil', async () => {
    io.annual = 1200
    expect(await forecast()).toMatchObject({ confidenceScore: 50, issues: ['consumption_profile_missing'] })
    io.profile = 'saved'
    expect(await forecast()).toMatchObject({ confidenceScore: 70, issues: [] })
  })
})

describe('körningens status', () => {
  it('sparar egenskaperna och stänger avvikelsen först när raden finns', async () => {
    io.months['2025-10-01'] = full(100)
    io.runs = [{ id: 'ny', company_id: 'bolag', status: 'running' }]
    await generate()
    expect(io.log).toEqual(['rad sparad', 'avvikelse stängd'])
    expect(io.items[0]).toMatchObject({ metering_point_status: 'active', metering_method: 'quarter', customer_type: 'private', filter_basis_recorded: true })
    expect(io.runs[0].status).toBe('completed')
  })

  it.each(['insertFail', 'metricsFail'] as const)('blir misslyckad vid %s och lämnar avvikelsen öppen om raden saknas', async failure => {
    io.months['2025-10-01'] = full(100)
    io[failure] = true
    io.runs = [{ id: 'ny', company_id: 'bolag', status: 'running' }, { id: 'annan', company_id: 'bolag', status: 'completed' }]
    await expect(generate()).rejects.toThrow()
    expect(io.runs.map(run => run.status)).toEqual(['failed', 'completed'])
    if (failure === 'insertFail') expect(io.log).not.toContain('avvikelse stängd')
  })

  it('en avbruten gammal körning stängs men inte en pågående eller ett annat bolags', async () => {
    const old = new Date(Date.now() - 7 * 3_600_000).toISOString(), recent = new Date(Date.now() - 60_000).toISOString()
    io.runs = [{ id: 1, company_id: 'bolag', status: 'running', created_at: old }, { id: 2, company_id: 'bolag', status: 'running', created_at: recent },
      { id: 3, company_id: 'annat', status: 'running', created_at: old }]
    await createForecastRun({ companyId: 'bolag', periodStart: '2026-10-01' })
    expect(io.runs.map(run => run.status)).toEqual(['failed', 'running', 'running', 'running'])
  })
})
