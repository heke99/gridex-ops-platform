import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  months: {} as Record<string, number>,
  annualEstimate: 0,
  resolution: vi.fn(),
  finding: vi.fn(),
  valueError: false as boolean | string,
}))
vi.mock('@/lib/analytics/dataQuality', () => ({
  resolveManagedDataQualityIssue: io.resolution,
  upsertManagedDataQualityIssue: io.finding,
}))
vi.mock('@/lib/forecasting/consumptionProfiles', () => ({ getMonthlyWeightBasis: async () => ({ kind: 'saved' }), monthlyWeightPercent: () => 10 }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    async rpc(name: string, args: { p_from: string; p_to: string }) {
      if (name !== 'gridex_forecast_metering_history_v1') throw new Error('unexpected_rpc:' + name)
      return {
        data: Object.entries(io.months).filter(([month]) => month >= args.p_from && month <= args.p_to).sort()
          .map(([month, kwh]) => ({ month, total_kwh: kwh, value_count: 1, coverage: 1 })),
        error: io.valueError ? { message: typeof io.valueError === 'string' ? io.valueError : 'database_read_failed' } : null,
      }
    },
    from(table: string) {
      if (table === 'metering_points') {
        const query = {
          select: () => query,
          eq: () => query,
          maybeSingle: async () => ({ data: {
            id: 'point', estimated_annual_consumption_kwh: io.annualEstimate,
            customer_sites: null, start_date: null, end_date: null, consumption_profile_id: null,
          }, error: null }),
        }
        return query
      }
      throw new Error('unexpected_table:' + table)
    },
  },
}))

import { calculateMeteringPointForecast } from '@/lib/forecasting/meteringPointForecast'
import { resolveBiddingZone } from '@/lib/analytics/biddingZoneResolver'

describe('forecast producers report healthy and failed quality windows', () => {
  beforeEach(() => {
    io.months = {}
    io.annualEstimate = 0
    io.valueError = false
    io.resolution.mockReset().mockResolvedValue(undefined)
    io.finding.mockReset().mockResolvedValue(undefined)
  })

  it.each([
    { months: ['2025-10-01'], estimate: 0, method: 'history' },
    { months: ['2026-07-01', '2026-08-01', '2026-09-01'], estimate: 0, method: 'hybrid' },
    { months: [], estimate: 1200, method: 'annual_estimate' },
  ])('leaves the issue to the stored row for $method/$months', async ({ months, estimate, method }) => {
    io.months = Object.fromEntries(months.map(month => [month, 120]))
    io.annualEstimate = estimate
    const result = await calculateMeteringPointForecast({ companyId: 'company', meteringPointId: 'point', periodStart: '2026-10-01', periodEnd: '2026-11-01' })
    expect(result.method).toBe(method)
    expect(result.forecastKwh).toBeGreaterThan(0)
    // PROD-144: beräkningen stänger inget. Raden måste vara sparad först (prognos-underlag-och-status.test.ts).
    expect(io.resolution).not.toHaveBeenCalled()
    expect(io.finding).not.toHaveBeenCalled()
  })

  it('records missing basis for only the evaluated month', async () => {
    const result = await calculateMeteringPointForecast({ companyId: 'company', meteringPointId: 'point', periodStart: '2026-10-01', periodEnd: '2026-11-01' })
    expect(result.method).toBe('missing_basis')
    expect(io.finding).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ companyId: 'company', entityId: 'point', issueType: 'forecast_basis_missing', periodMonth: '2026-10-01' }))
    expect(io.resolution).not.toHaveBeenCalled()
  })

  it('does not clear an issue when reading forecast evidence fails', async () => {
    io.valueError = true
    await expect(calculateMeteringPointForecast({ companyId: 'company', meteringPointId: 'point', periodStart: '2026-10-01', periodEnd: '2026-11-01' })).rejects.toMatchObject({ message: 'database_read_failed' })
    expect(io.resolution).not.toHaveBeenCalled()
    expect(io.finding).not.toHaveBeenCalled()
  })

  it.each([
    'relation metering_values does not exist',
    'column value_kwh does not exist',
    'Could not find the quantity_kwh column in the schema cache',
  ])('keeps existing basis findings when evidence fails with %s despite an annual estimate', async message => {
    io.valueError = message
    io.annualEstimate = 1200
    await expect(calculateMeteringPointForecast({ companyId: 'company', meteringPointId: 'point', periodStart: '2026-10-01', periodEnd: '2026-11-01' })).rejects.toMatchObject({ message })
    expect(io.resolution).not.toHaveBeenCalled()
    expect(io.finding).not.toHaveBeenCalled()
  })

  it('does not create an aggregate missing-zone issue before a physical meter exists', async () => {
    expect((await resolveBiddingZone({ companyId: 'company' })).source).toBe('unknown')
    expect(io.finding).not.toHaveBeenCalled()
  })

  it('reports missing bidding zone through the shared managed source identity', async () => {
    expect((await resolveBiddingZone({ companyId: 'company', meteringPointId: 'point' })).source).toBe('unknown')
    expect(io.finding).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ companyId: 'company', entityId: 'point', issueType: 'missing_bidding_zone' }))
  })
})
