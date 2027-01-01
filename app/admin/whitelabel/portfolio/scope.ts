import { getWhiteLabelPortfolioOverview, listReadableWhiteLabelPlatforms, type WhiteLabelTenantRow } from '@/lib/analytics/customerPortfolio'
import { buildCsv, readPortfolioExportRange } from '@/lib/analytics/utils'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function readSelectionId(params: URLSearchParams, key: 'platform' | 'company') {
  const values = params.getAll(key)
  if (!values.length || (values.length === 1 && values[0] === '')) return null
  return values.length === 1 && UUID.test(values[0]) ? values[0].toLowerCase() : undefined
}

export async function resolveWhiteLabelPortfolio(params: URLSearchParams, allowDefaultPlatform = false) {
  const platformId = readSelectionId(params, 'platform')
  const companyId = readSelectionId(params, 'company')
  if (platformId === undefined || companyId === undefined || (!platformId && !allowDefaultPlatform)) {
    return { state: 'invalid' as const, message: 'Plattforms- eller bolagsvalet är ogiltigt.' }
  }
  const range = readPortfolioExportRange(params)
  if (!range) return { state: 'invalid' as const, message: 'Månaden måste anges som ÅÅÅÅ-MM.' }

  const platforms = await listReadableWhiteLabelPlatforms()
  const platform = platformId ? platforms.find(row => row.id === platformId) : platforms[0]
  if (!platform) {
    return platformId
      ? { state: 'stale_platform' as const, message: 'Den valda plattformen är inte tillgänglig.', month: range.month }
      : { state: 'no_platform' as const, message: 'Du är inte medlem i någon white-label-plattform.' }
  }

  const tenants = await getWhiteLabelPortfolioOverview(platform.id, range.month)
  if (!tenants) {
    return {
      state: 'incomplete' as const,
      message: 'Det gick inte att verifiera hela portföljen.',
      platforms,
      platform,
      month: range.month,
    }
  }
  const selected = companyId ? tenants.find(row => row.companyId === companyId) : null
  if (companyId && !selected) {
    return {
      state: 'stale_company' as const,
      message: 'Det valda bolaget är inte tillgängligt på den valda plattformen.',
      platform,
      month: range.month,
    }
  }
  return { state: 'ready' as const, ...range, platforms, platform, tenants, selected: selected ?? null }
}

const metricColumns = {
  activeCustomers: 'aktiva_kunder',
  newCustomers: 'nya_kunder',
  churnedCustomers: 'lamnade_kunder',
  netChange: 'netto',
  poaRequested: 'fullmakter_begarda',
  poaActive: 'fullmakter_giltiga',
  meteringRequestsTotal: 'matvardesbegaran',
  forecastMonthKwh: 'prognos_manad_kwh',
  forecast3mKwh: 'prognos_3m_kwh',
  forecast6mKwh: 'prognos_6m_kwh',
  forecast12mKwh: 'prognos_12m_kwh',
} as const

type Metrics = Pick<WhiteLabelTenantRow, keyof typeof metricColumns>
const metricKeys = Object.keys(metricColumns) as Array<keyof Metrics>

export function summarizeWhiteLabelOverview(tenants: WhiteLabelTenantRow[]) {
  const totals = Object.fromEntries(metricKeys.map(key => [key, 0])) as Record<keyof Metrics, number>
  for (const tenant of tenants) {
    for (const key of metricKeys) totals[key] += tenant[key] ?? 0
  }
  return totals
}

export function whiteLabelOverviewCsv(platformId: string, month: string, tenants: WhiteLabelTenantRow[]) {
  const headers = ['typ', 'manad', 'plattform_id', 'bolag_id', 'bolag', ...Object.values(metricColumns)]
  const row = (type: 'bolag' | 'plattform_total', metrics: Metrics, companyId = '', companyName = '') => ({
    typ: type,
    manad: month.slice(0, 7),
    plattform_id: platformId,
    bolag_id: companyId,
    bolag: companyName,
    ...Object.fromEntries(metricKeys.map(key => [metricColumns[key], metrics[key]])),
  })
  return buildCsv(headers, [
    ...tenants.map(tenant => row('bolag', tenant, tenant.companyId, tenant.companyName)),
    row('plattform_total', summarizeWhiteLabelOverview(tenants)),
  ])
}
