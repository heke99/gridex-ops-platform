import { supabaseService } from '@/lib/supabase/service'
import { tenantUpdate } from '@/lib/supabase/tenantQuery'
import { monthEndExclusive, monthStart } from '@/lib/analytics/utils'
import { actualKwhForPeriod, calculateMeteringPointForecast, resolveMissingBasisIssue } from '@/lib/forecasting/meteringPointForecast'
import { buildCompanyMonthlyMetrics, hasCustomerAnalyticsData } from '@/lib/analytics/monthlyMetricsBuilder'

type SourceCustomer = { company_id: string; source: string | null }
type ForecastPoint = {
  id: string
  customer_id: string | null
  site_id: string | null
  grid_owner_id: string | null
  bidding_zone_code: string | null
  lifecycle_supply_fraction: number | null
  metering_point_status?: string | null
  metering_method?: string | null
  customer_type?: string | null
  source_customer: SourceCustomer | SourceCustomer[] | null
}

/** A single SQL statement supplies both the bounded JSON snapshot and its
 * complete count. Refuse incomplete evidence before producing any items. */
async function forecastPointInventory(companyId: string, periodStart: string, periodEnd: string): Promise<ForecastPoint[]> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
    name: 'gridex_forecast_point_inventory_v2',
    args: { p_company_id: string; p_period_start: string; p_period_end: string },
  ) => PromiseLike<{ data: unknown; error: unknown }>
  const { data, error } = await rpc('gridex_forecast_point_inventory_v2', {
    p_company_id: companyId, p_period_start: periodStart, p_period_end: periodEnd,
  })
  if (error) throw error
  const invalid = () => new Error('forecast_point_inventory_result_invalid')
  const row = Array.isArray(data) && data.length === 1 ? data[0] : null
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw invalid()
  const { points, total_count: countValue } = row as Record<string, unknown>
  if (typeof countValue !== 'number' && !(typeof countValue === 'string' && /^\d+$/.test(countValue))) throw invalid()
  const count = Number(countValue)
  if (!Number.isSafeInteger(count) || count < 0 || count > 10000 || !Array.isArray(points) || points.length !== count) throw invalid()
  const nullableString = (value: unknown) => value === null || typeof value === 'string'
  const validCustomer = (value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false
    const customer = value as Record<string, unknown>
    return customer.company_id === companyId && nullableString(customer.source)
  }
  let previousId: string | null = null
  for (const value of points) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid()
    const point = value as Record<string, unknown>
    const fraction = point.lifecycle_supply_fraction
    if (fraction !== null && (typeof fraction !== 'number' || !Number.isFinite(fraction) || fraction <= 0 || fraction > 1)) throw invalid()
    if (typeof point.id !== 'string' || !point.id || previousId !== null && point.id <= previousId
      || !['customer_id', 'site_id', 'grid_owner_id', 'bidding_zone_code'].every(key => nullableString(point[key]))
      || !(point.source_customer === null || (Array.isArray(point.source_customer)
        ? point.source_customer.every(validCustomer) : validCustomer(point.source_customer)))) throw invalid()
    previousId = point.id
  }
  return points as ForecastPoint[]
}

/** Longer than any request may run, so an active run is never closed. */
const STALE_RUN_MS = 6 * 60 * 60 * 1000

export class ForecastRunSkippedError extends Error {
  readonly reason = 'no_customer_data' as const

  constructor() {
    super('Prognosen hoppades över eftersom bolaget saknar verklig kunddata.')
    this.name = 'ForecastRunSkippedError'
  }
}

export async function createForecastRun(input: {
  companyId: string
  periodStart: string
  periodEnd?: string
  forecastType?: 'consumption' | 'purchase' | 'revenue'
  createdBy?: string | null
}): Promise<string> {
  const periodStart = monthStart(input.periodStart)
  const periodEnd = input.periodEnd ?? monthEndExclusive(periodStart)
  // A process that died cannot close its own run. Nothing runs this long.
  const { error: staleError } = await tenantUpdate(input.companyId, 'forecast_runs', { status: 'failed', updated_at: new Date().toISOString() })
    .eq('status', 'running')
    .lt('created_at', new Date(Date.now() - STALE_RUN_MS).toISOString())
  if (staleError) throw staleError
  const { data, error } = await supabaseService
    .from('forecast_runs')
    .insert({
      company_id: input.companyId,
      forecast_type: input.forecastType ?? 'consumption',
      period_start: periodStart,
      period_end: periodEnd,
      status: 'running',
      method: 'hybrid',
      created_by: input.createdBy ?? null,
    })
    .select('id')
    .single()

  if (error) throw error
  return data.id
}

type ForecastItemsInput = {
  companyId: string
  forecastRunId: string
  periodStart: string
  periodEnd?: string
  scheduledMonth?: boolean
}

async function storeEmptyPortfolio(
  input: ForecastItemsInput, pointIds: string[], periodStart: string, periodEnd: string,
): Promise<boolean> {
  const { data, error } = await supabaseService.rpc('gridex_store_missing_forecast_batch_v1' as never, {
    p_company_id: input.companyId, p_run_id: input.forecastRunId, p_point_ids: pointIds,
    p_period_start: periodStart, p_period_end: periodEnd,
  } as never)
  // Older deployments can continue to use individual point checks.
  if (error?.code === 'PGRST202') return false
  if (error) throw error
  const receipt = data as Record<string, unknown> | null
  if (receipt?.applied === false) return false
  if (receipt?.applied !== true || receipt.companyId !== input.companyId ||
    receipt.runId !== input.forecastRunId || receipt.items !== pointIds.length) {
    throw new Error('forecast_batch_receipt_invalid')
  }
  return true
}

/** A run is completed only when its rows and the key figures built from it are stored.
 * Every failure closes the run as failed; the previous completed run stays in use. */
export async function generateForecastRunItems(input: ForecastItemsInput): Promise<{ items: number; missing: number }> {
  try {
    return await storeForecastRunItems(input)
  } catch (error) {
    const { error: closeError } = await tenantUpdate(input.companyId, 'forecast_runs', { status: 'failed', completed_at: null, updated_at: new Date().toISOString() })
      .eq('id', input.forecastRunId)
    // The original failure is what the caller needs; a later run closes a stale row.
    if (closeError) console.error('[forecast] failed run could not be closed', { companyId: input.companyId, forecastRunId: input.forecastRunId })
    throw error
  }
}

async function storeForecastRunItems(input: ForecastItemsInput): Promise<{ items: number; missing: number }> {
  const periodStart = monthStart(input.periodStart)
  const periodEnd = input.periodEnd ?? monthEndExclusive(periodStart)
  const meteringPoints = await forecastPointInventory(input.companyId, periodStart, periodEnd)

  const selected = meteringPoints.filter(mp => {
    // The named composite FK prevents a parent from another company matching.
    // A retained production point without a parent still needs its diagnosis.
    const customers = Array.isArray(mp.source_customer) ? mp.source_customer : [mp.source_customer]
    return !customers.some(customer => customer?.company_id === input.companyId && customer.source === 'ediel_portal_test')
  })
  const stored = input.scheduledMonth && selected.length > 1 &&
    await storeEmptyPortfolio(input, selected.map(point => point.id), periodStart, periodEnd)
  let items = stored ? selected.length : 0
  let missing = items
  for (const mp of stored ? [] : selected) {
    const forecast = await calculateMeteringPointForecast({
      companyId: input.companyId,
      meteringPointId: mp.id,
      periodStart,
      periodEnd,
      ...(mp.lifecycle_supply_fraction === null ? {} : { lifecycleSupplyFraction: mp.lifecycle_supply_fraction }),
    })
    if (forecast.method === 'missing_basis') missing += 1

    const actualKwh = await actualKwhForPeriod(input.companyId, mp.id, periodStart, periodEnd)
    const diffKwh = actualKwh === null || forecast.forecastKwh === null ? null : actualKwh - forecast.forecastKwh
    const diffPercent = diffKwh === null || !forecast.forecastKwh ? null : (diffKwh / forecast.forecastKwh) * 100

    const { error: itemError } = await supabaseService
      .from('forecast_run_items')
      .insert({
        company_id: input.companyId,
        forecast_run_id: input.forecastRunId,
        customer_id: mp.customer_id,
        site_id: mp.site_id,
        metering_point_id: mp.id,
        grid_owner_id: mp.grid_owner_id,
        bidding_zone_code: mp.bidding_zone_code,
        period_start: periodStart,
        period_end: periodEnd,
        forecast_kwh: forecast.forecastKwh,
        actual_kwh: actualKwh,
        diff_kwh: diffKwh,
        diff_percent: diffPercent,
        confidence_score: forecast.confidenceScore,
        method: forecast.method,
        notes: forecast.issues.join(', '),
        // The properties the point had when the forecast was made.
        metering_point_status: mp.metering_point_status ?? null,
        metering_method: mp.metering_method ?? null,
        customer_type: mp.customer_type ?? null,
        filter_basis_recorded: true,
      } as never)

    if (itemError) throw itemError
    // The issue is closed only by the stored forecast.
    if (forecast.method !== 'missing_basis') await resolveMissingBasisIssue(input.companyId, mp.id, periodStart)
    items += 1
  }

  const { error: completionError } = await supabaseService
    .from('forecast_runs')
    .update({ status: 'completed', completed_at: new Date().toISOString() })
    .eq('id', input.forecastRunId)
    .eq('company_id', input.companyId)

  if (completionError) throw completionError
  await buildCompanyMonthlyMetrics(input.companyId, periodStart)
  return { items, missing }
}

export async function runCompanyForecast(input: {
  companyId: string
  periodStart: string
  periodEnd?: string
  createdBy?: string | null
}): Promise<{ forecastRunId: string; items: number; missing: number }> {
  if (!(await hasCustomerAnalyticsData(input.companyId))) throw new ForecastRunSkippedError()
  const forecastRunId = await createForecastRun(input)
  const result = await generateForecastRunItems({
    companyId: input.companyId,
    forecastRunId,
    scheduledMonth: !input.createdBy && !input.periodEnd,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
  })
  return { forecastRunId, ...result }
}
