import { readByIds } from '@/lib/db/completeRead'
import { readCompanyCounts } from '@/lib/platform/companyCounts'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { platformCompanyPage } from '@/lib/tenant/activeCompanies'
import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { monthStart, nullableNumber } from '@/lib/analytics/utils'
import { getMonthlyMetric } from '@/lib/analytics/db'

type PlatformAnalyticsCompany = { id: string; name: string | null; status: string | null; created_at: string | null }
// PostgreSQL emits lowercase, hyphenated UUID text irrespective of the UUID version.
// That fixed representation has the same order as the native UUID keyset.
const PLATFORM_COMPANY_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

async function readPlatformAnalyticsCompanies(): Promise<PlatformAnalyticsCompany[] | null> {
  const companies: PlatformAnalyticsCompany[] = []
  let cursor: string | undefined
  let total: number | undefined
  for (;;) {
    const { data, count, error } = await platformCompanyPage(cursor)
    if (error || !Array.isArray(data) || typeof count !== 'number' || !Number.isSafeInteger(count) ||
        count < data.length || count > 10_000) return null

    total ??= count
    if (companies.length + count !== total) return null
    for (const company of data) {
      if (!company || typeof company.id !== 'string' || company.id.length !== 36 ||
          !PLATFORM_COMPANY_UUID.test(company.id) || (cursor !== undefined && company.id <= cursor)) return null
      cursor = company.id
      companies.push(company)
    }
    if (companies.length === total) return companies
    if (!data.length) return null
  }
}

async function platformAnalyticsCount(
  table: 'ediel_messages' | 'gridex_actionable_data_quality_issues_v' | 'customers' | 'metering_points' | 'customer_blockers',
  companyId: string,
  status?: string | string[],
): Promise<number | null> {
  try {
    let query = tenantSelect(companyId, table, 'id', { count: 'exact', head: true })
    if (Array.isArray(status)) query = query.in('status', status)
    else if (status) query = query.eq('status', status)
    const { count, error } = await query
    return !error && count !== null && Number.isSafeInteger(count) && count >= 0 ? count : null
  } catch {
    return null
  }
}

type MonthlyMetric = { company_id: string; metering_values_missing: number | null; forecast_kwh: number | null; actual_kwh: number | null }

// Plattformens översikt läser avsiktligt flera bolag på en gång.
async function readMonthlyMetrics(companyIds: string[], month: string): Promise<Map<string, MonthlyMetric>> {
  const rows = await readByIds<MonthlyMetric>(companyIds, ids => tenantDb(ids[0]).unscoped().from('company_monthly_metrics')
    .select('company_id,metering_values_missing,forecast_kwh,actual_kwh').eq('month', monthStart(month)).in('company_id', ids),
  { key: row => row.company_id })
  return new Map(rows.map(row => [row.company_id, row]))
}

export async function readPlatformOverview(month = monthStart()) {
  const companies = await readPlatformAnalyticsCompanies().catch(() => null)
  if (companies === null) return null
  // Display the usual newest companies first. The page ranks open deviations separately.
  companies.sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? '') || a.id.localeCompare(b.id))
  // Bara en databas utan räkningen (null) går vidare till den äldre läsningen. Andra fel gör översikten oläsbar.
  const counted = await readCompanyCounts(companies.map(company => company.id), 'overview').catch(() => undefined)
  if (counted === undefined) return null
  const metrics = counted && await readMonthlyMetrics(companies.map(company => company.id), month).catch(() => null)
  return mapWithConcurrency(companies, 1, async company => {
    const counts = counted?.get(company.id)
    if (counts) {
      const { count } = counts
      const metric = metrics?.get(company.id)
      return {
        companyId: company.id,
        companyName: company.name ?? 'Bolag utan namn',
        companyStatus: company.status,
        failedEdiel: count('failedEdiel'),
        unresolvedEdiel: count('unresolvedEdiel'),
        openIssues: count('openIssues'),
        customers: count('customers'),
        meteringPoints: count('meteringPoints'),
        customerBlockers: count('openBlockers'),
        missingMeteringValues: nullableNumber(metric?.metering_values_missing),
        forecastKwh: nullableNumber(metric?.forecast_kwh),
        actualKwh: nullableNumber(metric?.actual_kwh),
      }
    }
    // Äldre databas, eller ett bolag som var för tungt. Ett fel visas då som okänt.
    const [failedEdiel, unresolvedEdiel, openIssues, customers, meteringPoints, customerBlockers] = await Promise.all([
      platformAnalyticsCount('ediel_messages', company.id, ['failed', 'error', 'rejected', 'blocked']),
      platformAnalyticsCount('ediel_messages', company.id, ['pending', 'queued', 'received', 'manual_review']),
      platformAnalyticsCount('gridex_actionable_data_quality_issues_v', company.id),
      platformAnalyticsCount('customers', company.id),
      platformAnalyticsCount('metering_points', company.id),
      platformAnalyticsCount('customer_blockers', company.id, 'open'),
    ])
    const metric = await getMonthlyMetric(company.id, month).catch(() => null)
    return {
      companyId: company.id,
      companyName: company.name ?? 'Bolag utan namn',
      companyStatus: company.status,
      failedEdiel,
      unresolvedEdiel,
      openIssues,
      customers,
      meteringPoints,
      customerBlockers,
      missingMeteringValues: nullableNumber(metric?.metering_values_missing),
      forecastKwh: nullableNumber(metric?.forecast_kwh),
      actualKwh: nullableNumber(metric?.actual_kwh),
    }
  })
}
