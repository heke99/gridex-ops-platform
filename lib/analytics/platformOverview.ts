import { supabaseService } from '@/lib/supabase/service'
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
    let query = supabaseService.from('companies')
      .select('id,name,status,created_at', { count: 'exact' })
      .order('id', { ascending: true })
      .limit(250)
    if (cursor !== undefined) query = query.gt('id', cursor)
    const { data, count, error } = await query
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
    let query = supabaseService.from(table).select('id', { count: 'exact', head: true }).eq('company_id', companyId)
    if (Array.isArray(status)) query = query.in('status', status)
    else if (status) query = query.eq('status', status)
    const { count, error } = await query
    return !error && count !== null && Number.isSafeInteger(count) && count >= 0 ? count : null
  } catch {
    return null
  }
}

export async function readPlatformOverview(month = monthStart()) {
  const companies = await readPlatformAnalyticsCompanies().catch(() => null)
  if (companies === null) return null
  // Display the usual newest companies first. The page ranks open deviations separately.
  companies.sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? '') || a.id.localeCompare(b.id))
  return mapWithConcurrency(companies, 8, async company => {
    const [failedEdiel, unresolvedEdiel, openIssues, customers, meteringPoints, customerBlockers, metric] = await Promise.all([
      platformAnalyticsCount('ediel_messages', company.id, ['failed', 'error', 'rejected', 'blocked']),
      platformAnalyticsCount('ediel_messages', company.id, ['pending', 'queued', 'received', 'manual_review']),
      platformAnalyticsCount('gridex_actionable_data_quality_issues_v', company.id),
      platformAnalyticsCount('customers', company.id),
      platformAnalyticsCount('metering_points', company.id),
      platformAnalyticsCount('customer_blockers', company.id, 'open'),
      getMonthlyMetric(company.id, month).catch(() => null),
    ])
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
