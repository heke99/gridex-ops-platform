import { supabaseService } from '@/lib/supabase/service'
import { monthStart } from '@/lib/analytics/utils'

// Forecast schedulers and SQL snapshot builders share the same source gate.
// Empty tenant configuration must not be mistaken for a customer portfolio.
export async function hasCustomerAnalyticsData(companyId: string): Promise<boolean> {
  const { data, error } = await supabaseService.rpc('gridex_company_has_customer_data', {
    p_company_id: companyId,
  })
  if (error) throw error
  if (typeof data !== 'boolean') throw new Error('Invalid customer analytics source result')
  return data
}

// Company, customer, bidding-zone and grid-owner monthly metrics plus the customer
// portfolio snapshot, computed set-based in one transaction in the database
// (gridex_rebuild_company_analytics_month). Consumption comes from the monthly rollup
// metering_point_monthly_consumption, so totals are never truncated by API row limits.
type MonthlyAnalyticsStatus = 'completed' | 'skipped'

export function buildCompanyMonthlyMetrics(companyId: string, month: string): Promise<void>
export function buildCompanyMonthlyMetrics(companyId: string, month: string, options: { receipt: true }): Promise<MonthlyAnalyticsStatus>
export async function buildCompanyMonthlyMetrics(
  companyId: string,
  month: string,
  options?: { receipt: true }
): Promise<void | MonthlyAnalyticsStatus> {
  const selectedMonth = monthStart(month)
  const { data, error } = await supabaseService.rpc('gridex_rebuild_company_analytics_month', {
    p_company_id: companyId,
    p_month: selectedMonth,
  })
  if (error) throw error
  if (options?.receipt) {
    if (data?.month !== selectedMonth || (data.skipped !== undefined && data.skipped !== 'no_customer_data')) {
      throw new Error('Invalid monthly analytics receipt')
    }
    return data.skipped === 'no_customer_data' ? 'skipped' : 'completed'
  }
}

// Late values for older months: re-reads consumption for the range and updates only the outcome in
// the months whose totals changed. Customer counts and forecasts stored for the month stay as they were.
export async function refreshMeteringActuals(companyId: string, fromMonth: string, toMonth: string): Promise<void> {
  const { error } = await supabaseService.rpc('gridex_refresh_metering_actuals_v1' as never, {
    p_company_id: companyId,
    p_from_month: monthStart(fromMonth),
    p_to_month: monthStart(toMonth),
  } as never)
  if (error) throw error
}

// Re-reads hourly values for a range of months (late corrections, initial backfill).
export async function rebuildMeteringMonthlyConsumption(companyId: string, fromMonth: string, toMonth: string): Promise<void> {
  const { error } = await supabaseService.rpc('gridex_rebuild_metering_monthly_consumption', {
    p_company_id: companyId,
    p_from_month: monthStart(fromMonth),
    p_to_month: monthStart(toMonth),
  })
  if (error) throw error
}
