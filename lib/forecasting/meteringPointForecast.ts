import { supabaseService } from '@/lib/supabase/service'
import { addMonths, asNumber, monthEndExclusive, monthStart } from '@/lib/analytics/utils'
import { getMonthlyWeightBasis, monthlyWeightPercent } from '@/lib/forecasting/consumptionProfiles'
import { stockholmLocalToUtc } from '@/lib/time/stockholm'
import { resolveManagedDataQualityIssue, upsertManagedDataQualityIssue } from '@/lib/analytics/dataQuality'

export type MeteringPointForecastResult = {
  forecastKwh: number | null
  confidenceScore: number
  method: 'history' | 'annual_estimate' | 'hybrid' | 'missing_basis'
  issues: string[]
}

type MeteringPointRow = {
  id: string
  customer_id: string | null
  site_id: string | null
  grid_owner_id: string | null
  bidding_zone_code: string | null
  estimated_annual_consumption_kwh: number | null
  annual_consumption_kwh?: number | null
  consumption_profile_id: string | null
  start_date: string | null
  end_date: string | null
}

function daysBetween(start: Date, end: Date): number {
  return Math.max(0, Math.ceil((end.getTime() - start.getTime()) / 86400000))
}

function activeDaysFactor(periodStart: string, periodEnd: string, startDate?: string | null, endDate?: string | null): number {
  const start = new Date(`${periodStart}T00:00:00.000Z`)
  const end = new Date(`${periodEnd}T00:00:00.000Z`)
  const activeStart = startDate ? new Date(`${startDate}T00:00:00.000Z`) : start
  const activeEnd = endDate ? new Date(`${endDate}T00:00:00.000Z`) : end
  const clippedStart = activeStart > start ? activeStart : start
  const clippedEnd = activeEnd < end ? activeEnd : end
  const totalDays = daysBetween(start, end) || 1
  return Math.min(1, Math.max(0, daysBetween(clippedStart, clippedEnd) / totalDays))
}

async function createMissingBasisIssue(companyId: string, meteringPointId: string, periodMonth: string): Promise<void> {
  await upsertManagedDataQualityIssue({
    companyId,
    entityId: meteringPointId,
    issueType: 'forecast_basis_missing',
    periodMonth,
    message: 'Prognosunderlag saknas för mätpunkten.',
  })
}

/** Call only after the forecast row that proves the basis has been stored. */
export async function resolveMissingBasisIssue(companyId: string, meteringPointId: string, periodMonth: string): Promise<void> {
  await resolveManagedDataQualityIssue({ companyId, entityId: meteringPointId, issueType: 'forecast_basis_missing', periodMonth })
}

function stockholmMidnight(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number)
  return stockholmLocalToUtc({ year, month, day }).toISOString()
}

const numeric = (value: unknown): value is number | string => typeof value === 'number'
  || typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)

type HistoryMonth = { month: string; kwh: number; complete: boolean }

/** A month is only comparable when its values cover practically all of it. */
const COMPLETE_MONTH_COVERAGE = 0.99

/** Swedish calendar months from first to last, both included, read in one statement. */
async function historyMonths(companyId: string, meteringPointId: string, first: string, last: string): Promise<HistoryMonth[]> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
    name: 'gridex_forecast_metering_history_v1',
    args: { p_company_id: string; p_metering_point_id: string; p_from: string; p_to: string },
  ) => PromiseLike<{ data: unknown; error: unknown }>
  const { data, error } = await rpc('gridex_forecast_metering_history_v1', {
    p_company_id: companyId, p_metering_point_id: meteringPointId, p_from: first, p_to: last,
  })
  if (error) throw error
  const invalid = () => new Error('forecast_metering_history_result_invalid')
  if (!Array.isArray(data) || data.length > 12) throw invalid()
  return data.map((value: unknown, index) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid()
    const { month, total_kwh: total, coverage } = value as Record<string, unknown>
    if (typeof month !== 'string' || month < first || month > last
      || index > 0 && month <= (data[index - 1] as { month: string }).month
      || !numeric(total) || !Number.isFinite(Number(total)) || !numeric(coverage) || !Number.isFinite(Number(coverage))) throw invalid()
    return { month, kwh: Number(total), complete: Number(coverage) >= COMPLETE_MONTH_COVERAGE }
  })
}

/** One aggregate row covers the complete existing raw selection in one SQL
 * statement. Never fall back to a capped raw list when its evidence fails. */
export async function actualKwhForPeriod(companyId: string, meteringPointId: string, start: string, end: string): Promise<number | null> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
    name: 'gridex_forecast_metering_period_totals_v1',
    args: { p_company_id: string; p_metering_point_id: string; p_period_start: string; p_period_end: string },
  ) => PromiseLike<{ data: unknown; error: unknown }>
  const { data, error } = await rpc('gridex_forecast_metering_period_totals_v1', {
    p_company_id: companyId,
    p_metering_point_id: meteringPointId,
    p_period_start: stockholmMidnight(start),
    p_period_end: stockholmMidnight(end),
  })
  if (error) throw error
  const row = Array.isArray(data) && data.length === 1 ? data[0] : null
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('forecast_metering_period_totals_result_invalid')
  const { total_kwh: totalValue, value_count: countValue } = row as Record<string, unknown>
  if (!numeric(totalValue) || !numeric(countValue)) throw new Error('forecast_metering_period_totals_result_invalid')
  const total = Number(totalValue)
  const count = Number(countValue)
  if (!Number.isFinite(total) || !Number.isSafeInteger(count) || count < 0 || count === 0 && total !== 0) {
    throw new Error('forecast_metering_period_totals_result_invalid')
  }
  // The SQL zero for an empty selection is an aggregate identity. A
  // period without raw values has no observed actual to store or compare.
  return count === 0 ? null : total
}

export async function calculateMeteringPointForecast(input: {
  companyId: string
  meteringPointId: string
  periodStart: string
  periodEnd: string
  lifecycleSupplyFraction?: number
}): Promise<MeteringPointForecastResult> {
  const periodStart = monthStart(input.periodStart)
  const periodEnd = input.periodEnd || monthEndExclusive(periodStart)
  const { data, error } = await supabaseService
    .from('metering_points')
    .select('id, customer_id, site_id, grid_owner_id, bidding_zone_code, estimated_annual_consumption_kwh, consumption_profile_id, start_date, end_date, customer_sites!metering_points_company_site_fk(annual_consumption_kwh)')
    .eq('company_id', input.companyId)
    .eq('id', input.meteringPointId)
    .maybeSingle()

  if (error) throw error
  if (!data) return { forecastKwh: null, confidenceScore: 0, method: 'missing_basis', issues: ['metering_point_missing'] }

  const mp = data as unknown as MeteringPointRow & { customer_sites?: { annual_consumption_kwh?: number | null } | Array<{ annual_consumption_kwh?: number | null }> }
  const supplyFraction = input.lifecycleSupplyFraction ?? 1
  const lifecycleIssues = supplyFraction < 1 ? ['partial_active_period'] : []
  // The same month last year decides most points; read the other months only when it does not.
  const sameMonth = addMonths(periodStart, -12)
  const history = await historyMonths(input.companyId, input.meteringPointId, sameMonth, sameMonth)
  if (history[0]?.complete && history[0].kwh > 0) {
    return { forecastKwh: history[0].kwh * supplyFraction, confidenceScore: 95, method: 'history', issues: lifecycleIssues }
  }
  history.push(...await historyMonths(input.companyId, input.meteringPointId, addMonths(sameMonth, 1), addMonths(periodStart, -1)))
  const complete = history.filter(row => row.complete)
  const average = (rows: HistoryMonth[]) => rows.reduce((sum, row) => sum + row.kwh, 0) / rows.length
  // Every average is divided by the months that actually contain complete values.
  if (complete.length === 12 && average(complete) > 0) {
    return { forecastKwh: average(complete) * supplyFraction, confidenceScore: 85, method: 'history', issues: ['average_last_12_months', ...lifecycleIssues] }
  }
  const lastThree = complete.filter(row => row.month >= addMonths(periodStart, -3))
  if (lastThree.length === 3 && average(lastThree) > 0) {
    return { forecastKwh: average(lastThree) * supplyFraction, confidenceScore: 75, method: 'hybrid', issues: ['partial_history', ...lifecycleIssues] }
  }
  const incompleteIssues = history.length > complete.length ? ['incomplete_history'] : []

  const site = Array.isArray(mp.customer_sites) ? mp.customer_sites[0] : mp.customer_sites
  const annualEstimate = asNumber(mp.estimated_annual_consumption_kwh ?? site?.annual_consumption_kwh)
  if (annualEstimate > 0) {
    const monthNumber = Number(periodStart.slice(5, 7))
    const basis = await getMonthlyWeightBasis(input.companyId, mp.consumption_profile_id, monthNumber)
    const weight = monthlyWeightPercent(basis)
    const factor = input.lifecycleSupplyFraction ?? activeDaysFactor(periodStart, periodEnd, mp.start_date, mp.end_date)
    return {
      forecastKwh: annualEstimate * (weight / 100) * factor,
      // Without a profile every month gets the same share, so the season is unknown.
      confidenceScore: basis.kind === 'missing' ? 50 : 70,
      method: 'annual_estimate',
      issues: [...(basis.kind === 'missing' ? ['consumption_profile_missing'] : []), ...incompleteIssues, ...(factor < 1 ? ['partial_active_period'] : [])],
    }
  }

  // A shorter or broken history is the last resort and always marked as uncertain.
  if (complete.length > 0 && average(complete) > 0) {
    return { forecastKwh: average(complete) * supplyFraction, confidenceScore: 50, method: 'hybrid', issues: ['partial_history', ...incompleteIssues, ...lifecycleIssues] }
  }

  await createMissingBasisIssue(input.companyId, input.meteringPointId, periodStart)
  return { forecastKwh: null, confidenceScore: 0, method: 'missing_basis', issues: ['forecast_basis_missing', ...incompleteIssues] }
}
