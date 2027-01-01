import { readAllRows } from '@/lib/db/completeRead'
import { mapWithConcurrency, readInOrder } from '@/lib/performance/mapWithConcurrency'
import { countError, isTimeLimit, readCompanyCounts, type CompanyCounts } from '@/lib/platform/companyCounts'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { getActiveCustomerCounts } from '@/lib/analytics/customerPortfolio'
import { excludeSystemAccounts } from '@/lib/auth/systemAccounts'
import { unstable_cache } from 'next/cache'
import { supabaseService } from '@/lib/supabase/service'

export type TenantUsageStatsRow = {
  companyId: string
  companyName: string
  companyStatus: string | null
  /** null betyder att antalet inte kunde läsas. Det är aldrig samma sak som noll. */
  customers: number | null
  activeCustomers: number
  contracts: number | null
  sites: number | null
  meteringPoints: number | null
  authorizations: number | null
  infoRequests: number | null
  meteringPermissions: number | null
  meteringValues: number | null
  supplierSwitches: number | null
  edielMessages: number | null
  prodat: number | null
  utilts: number | null
  contrl: number | null
  aperak: number | null
  billingUnderlays: number | null
  billingExportRuns: number | null
  partnerExports: number | null
  authorizationScopes: number | null
  powerOfAttorneys: number | null
  customerBlockers: number | null
  openCustomerCases: number | null
  waitingInfoRequests: number | null
  openSupplierSwitches: number | null
  blockedBillingRows: number | null
  users: number | null
  activeUsers: number | null
  // Older cached rows and existing consumers keep the numeric fields above.
  membershipCounts?: { total: number | null; active: number | null }
  adminUsageEvents: number | null
  billableUsageEvents: number | null
  lastActivityAt: string | null
}

export type TenantOperationalUsageRow = Pick<
  TenantUsageStatsRow,
  'companyId' | 'companyName' | 'customerBlockers' | 'waitingInfoRequests' | 'blockedBillingRows' | 'lastActivityAt'
>

function isMissingRelationError(error: unknown): boolean {
  const maybe = error as { code?: string; message?: string } | null
  return Boolean(
    maybe &&
      (maybe.code === '42P01' ||
        maybe.code === '42703' ||
        maybe.code === 'PGRST205' ||
        /does not exist|schema cache|relation .* does not exist/i.test(maybe.message ?? ''))
  )
}

async function safeCount(table: string, filters: Array<{ column: string; value: string | number | boolean | null }> = []): Promise<number | null> {
  try {
    let query = supabaseService.from(table).select('id', { count: 'exact', head: true })
    for (const filter of filters) {
      query = filter.value === null ? query.is(filter.column, null) : query.eq(filter.column, filter.value)
    }
    const { count, error, status } = await query
    if (error) {
      if (isMissingRelationError(error)) return 0
      if (isTimeLimit(countError(error, status))) return null
      throw error
    }
    return count ?? 0
  } catch (error) {
    if (isMissingRelationError(error)) return 0
    throw error
  }
}

async function countMemberships(companyId: string, activeOnly = false): Promise<number | null> {
  // Keep the response body for missing-schema errors; a HEAD response can omit it.
  let query = excludeSystemAccounts(
    tenantSelect(companyId, 'company_memberships', 'id', { count: 'exact' })
      .limit(1)
  )
  if (activeOnly) query = query.eq('status', 'active')

  const { count, data, error } = await query
  if (error) {
    if (error.code === '42P01' || error.code === '42703' || error.code === 'PGRST205' || isTimeLimit(error)) return null
    throw error
  }
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 || !Array.isArray(data)) return null
  if (count === 0) return data.length === 0 ? 0 : null
  const row = data[0]
  if (data.length !== 1 || !row || typeof row !== 'object' || !('id' in row)) return null
  return typeof row.id === 'string' && row.id.length > 0 ? count : null
}

async function safeLatestTimestamp(
  table: string,
  companyId: string,
  column = 'updated_at'
): Promise<string | null> {
  try {
    const { data, error } = await supabaseService
      .from(table)
      .select(column)
      .eq('company_id', companyId)
      .order(column, { ascending: false })
      .limit(1)
      .maybeSingle()

    if (error) {
      if (isMissingRelationError(error)) return null
      throw error
    }

    const value = (data as Record<string, unknown> | null)?.[column]
    return typeof value === 'string' && value.trim().length > 0 ? value : null
  } catch (error) {
    if (isMissingRelationError(error)) return null
    return null
  }
}

function latestTimestamp(values: Array<string | null | undefined>): string | null {
  const dates = values
    .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    .map((value) => ({ value, time: Date.parse(value) }))
    .filter((item) => !Number.isNaN(item.time))
    .sort((a, b) => b.time - a.time)

  return dates[0]?.value ?? null
}

function latestActivity(counts: CompanyCounts): string | null {
  return latestTimestamp(['usageEventsAt', 'customersAt', 'contractsAt', 'edielMessagesAt', 'exportRunsAt'].map(counts.at))
}

async function listCompanies(requireOperationalScope = false): Promise<Array<{ id: string; name: string | null; status: string | null }>> {
  const data = await readAllRows<{ id: string; name: string | null; status: string | null }>((from, to) => supabaseService
    .from('companies')
    .select('id, name, status')
    .order('created_at', { ascending: false })
    .order('id', { ascending: true })
    .range(from, to), { key: (row) => row }).catch((error: unknown) => {
    // Ett oläsbart svar avvisas med samma felkod som en ogiltig rad nedan.
    if (requireOperationalScope && error instanceof Error && !('code' in error)) return null
    throw error
  })

  if (requireOperationalScope) {
    const ids = new Set<string>()
    if (!Array.isArray(data) || data.some((row: unknown) => {
      if (!row || typeof row !== 'object') return true
      const { id, name } = row as Record<string, unknown>
      if (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return true
      if (name !== null && typeof name !== 'string') return true
      const key = id.toLowerCase()
      if (ids.has(key)) return true
      ids.add(key)
      return false
    })) {
      throw Object.assign(new Error('Current company inventory is unavailable'), { code: 'TENANT_OPERATIONAL_COMPANIES_UNAVAILABLE' })
    }
  }
  return data ?? []
}

async function operationalCount(table: string, companyId: string, status: string): Promise<number | null> {
  const { count, error, status: httpStatus } = await supabaseService
    .from(table)
    .select('id', { count: 'exact', head: true })
    .eq('company_id', companyId)
    .eq('status', status)

  if (isTimeLimit(countError(error, httpStatus))) return null
  if (error) throw error
  // Optional statistical relations may fall back to zero; actionable work may
  // only report zero after a successful exact count.
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
    throw Object.assign(new Error('Current operational count is unavailable'), { code: 'TENANT_OPERATIONAL_COUNT_UNAVAILABLE' })
  }
  return count
}

/** Fresh operational subset; statistics retain their separate five-minute cache.
 * This is not a complete inventory of every task family. */
export async function listTenantOperationalUsageStats(): Promise<TenantOperationalUsageRow[]> {
  const companies = await listCompanies(true)
  const counted = await readCompanyCounts(companies.map((company) => company.id), 'operational')
  // Reservvägen läser flera tabeller per bolag. Låt ett bolag i taget använda alla sex läsare.
  return mapWithConcurrency(companies, 1, async company => {
      const companyId = company.id
      const counts = counted?.get(companyId)
      if (counts) return {
        companyId,
        companyName: company.name ?? 'Bolag utan namn',
        customerBlockers: counts.count('openBlockers'),
        waitingInfoRequests: counts.count('waitingInfoRequests'),
        blockedBillingRows: counts.count('blockedExportItems'),
        lastActivityAt: latestActivity(counts),
      }
      const [customerBlockers, waitingInfoRequests, blockedBillingRows,
        latestUsageAt, latestCustomerAt, latestContractAt, latestEdielAt, latestExportAt] = await readInOrder([
        () => operationalCount('customer_blockers', companyId, 'open'),
        () => operationalCount('customer_info_requests', companyId, 'waiting_response'),
        () => operationalCount('billing_export_run_items', companyId, 'blocked'),
        () => safeLatestTimestamp('platform_usage_events', companyId, 'occurred_at'),
        () => safeLatestTimestamp('customers', companyId),
        () => safeLatestTimestamp('customer_contracts', companyId),
        () => safeLatestTimestamp('ediel_messages', companyId),
        () => safeLatestTimestamp('billing_export_runs', companyId),
      ])
      return {
        companyId,
        companyName: company.name ?? 'Bolag utan namn',
        customerBlockers,
        waitingInfoRequests,
        blockedBillingRows,
        lastActivityAt: latestTimestamp([latestUsageAt, latestCustomerAt, latestContractAt, latestEdielAt, latestExportAt]),
      }
  })
}

async function listTenantUsageStatsUncached(): Promise<TenantUsageStatsRow[]> {
  const companies = await listCompanies()
  // Supplied customers today: the shared Kundportfölj definition, one batch call.
  const activeCounts = await getActiveCustomerCounts(companies.map((company) => company.id))

  const counted = await readCompanyCounts(companies.map((company) => company.id), 'usage')
  // Äldre databas utan den samlade räkningen: och bolag som var för tunga för den: ett bolag åt gången.
  return mapWithConcurrency(companies, 1, async (company): Promise<TenantUsageStatsRow> => {
      const companyId = company.id
      const counts = counted?.get(companyId)
      if (counts) return {
        companyId: company.id,
        companyName: company.name ?? 'Bolag utan namn',
        companyStatus: company.status,
        customers: counts.count('customers'),
        activeCustomers: activeCounts.get(company.id)?.activeCustomers ?? 0,
        contracts: counts.count('contracts'),
        sites: counts.count('sites'),
        meteringPoints: counts.count('meteringPoints'),
        authorizations: counts.count('authorizationScopes'),
        infoRequests: counts.count('infoRequests'),
        meteringPermissions: counts.count('meteringPermissions'),
        meteringValues: counts.count('meteringValues'),
        supplierSwitches: counts.count('supplierSwitches'),
        edielMessages: counts.count('edielMessages'),
        prodat: counts.count('prodat'),
        utilts: counts.count('utilts'),
        contrl: counts.count('contrl'),
        aperak: counts.count('aperak'),
        billingUnderlays: counts.count('billingUnderlays'),
        billingExportRuns: counts.count('exportRuns'),
        partnerExports: counts.count('partnerExports'),
        authorizationScopes: counts.count('authorizationScopes'),
        powerOfAttorneys: counts.count('powersOfAttorney'),
        customerBlockers: counts.count('openBlockers'),
        openCustomerCases: counts.count('openTasks'),
        waitingInfoRequests: counts.count('waitingInfoRequests'),
        openSupplierSwitches: counts.count('waitingSupplierSwitches'),
        blockedBillingRows: counts.count('blockedExportItems'),
        users: counts.count('memberships'),
        activeUsers: counts.count('activeMemberships'),
        membershipCounts: { total: counts.count('memberships'), active: counts.count('activeMemberships') },
        adminUsageEvents: counts.count('usageEvents'),
        billableUsageEvents: counts.count('billableUsageEvents'),
        lastActivityAt: latestActivity(counts),
      }
      const [
        customers,
        activeCustomers,
        contracts,
        sites,
        meteringPoints,
        authorizations,
        infoRequests,
        meteringPermissions,
        meteringValues,
        supplierSwitches,
        edielMessages,
        prodat,
        utilts,
        contrl,
        aperak,
        billingUnderlays,
        billingExportRuns,
        partnerExports,
        powerOfAttorneys,
        customerBlockers,
        openCustomerCases,
        waitingInfoRequests,
        openSupplierSwitches,
        blockedBillingRows,
        totalMemberships,
        activeMemberships,
        adminUsageEvents,
        billableUsageEvents,
        latestUsageAt,
        latestCustomerAt,
        latestContractAt,
        latestEdielAt,
        latestExportAt,
      ] = await readInOrder([
        () => safeCount('customers', [{ column: 'company_id', value: companyId }]),
        () => Promise.resolve(activeCounts.get(companyId)?.activeCustomers ?? 0),
        () => safeCount('customer_contracts', [{ column: 'company_id', value: companyId }]),
        () => safeCount('customer_sites', [{ column: 'company_id', value: companyId }]),
        () => safeCount('metering_points', [{ column: 'company_id', value: companyId }]),
        () => safeCount('authorization_scopes', [{ column: 'company_id', value: companyId }]),
        () => safeCount('customer_info_requests', [{ column: 'company_id', value: companyId }]),
        () => safeCount('metering_permissions', [{ column: 'company_id', value: companyId }]),
        () => safeCount('metering_values', [{ column: 'company_id', value: companyId }]),
        () => safeCount('supplier_switch_requests', [{ column: 'company_id', value: companyId }]),
        () => safeCount('ediel_messages', [{ column: 'company_id', value: companyId }]),
        () => safeCount('ediel_messages', [{ column: 'company_id', value: companyId }, { column: 'message_family', value: 'PRODAT' }]),
        () => safeCount('ediel_messages', [{ column: 'company_id', value: companyId }, { column: 'message_family', value: 'UTILTS' }]),
        () => safeCount('ediel_messages', [{ column: 'company_id', value: companyId }, { column: 'message_family', value: 'CONTRL' }]),
        () => safeCount('ediel_messages', [{ column: 'company_id', value: companyId }, { column: 'message_family', value: 'APERAK' }]),
        () => safeCount('billing_underlays', [{ column: 'company_id', value: companyId }]),
        () => safeCount('billing_export_runs', [{ column: 'company_id', value: companyId }]),
        () => safeCount('partner_exports', [{ column: 'company_id', value: companyId }]),
        () => safeCount('powers_of_attorney', [{ column: 'company_id', value: companyId }]),
        () => safeCount('customer_blockers', [{ column: 'company_id', value: companyId }, { column: 'status', value: 'open' }]),
        () => safeCount('customer_operation_tasks', [{ column: 'company_id', value: companyId }, { column: 'status', value: 'open' }]),
        () => safeCount('customer_info_requests', [{ column: 'company_id', value: companyId }, { column: 'status', value: 'waiting_response' }]),
        () => safeCount('supplier_switch_requests', [{ column: 'company_id', value: companyId }, { column: 'status', value: 'waiting_response' }]),
        () => safeCount('billing_export_run_items', [{ column: 'company_id', value: companyId }, { column: 'status', value: 'blocked' }]),
        () => countMemberships(companyId),
        () => countMemberships(companyId, true),
        () => safeCount('platform_usage_events', [{ column: 'company_id', value: companyId }]),
        () => safeCount('platform_usage_events', [{ column: 'company_id', value: companyId }, { column: 'is_billable', value: true }]),
        () => safeLatestTimestamp('platform_usage_events', companyId, 'occurred_at'),
        () => safeLatestTimestamp('customers', companyId),
        () => safeLatestTimestamp('customer_contracts', companyId),
        () => safeLatestTimestamp('ediel_messages', companyId),
        () => safeLatestTimestamp('billing_export_runs', companyId),
      ])

      return {
        companyId,
        companyName: company.name ?? 'Bolag utan namn',
        companyStatus: company.status,
        customers,
        activeCustomers,
        contracts,
        sites,
        meteringPoints,
        authorizations,
        infoRequests,
        meteringPermissions,
        meteringValues,
        supplierSwitches,
        edielMessages,
        prodat,
        utilts,
        contrl,
        aperak,
        billingUnderlays,
        billingExportRuns,
        partnerExports,
        authorizationScopes: authorizations,
        powerOfAttorneys,
        customerBlockers,
        openCustomerCases,
        waitingInfoRequests,
        openSupplierSwitches,
        blockedBillingRows,
        users: totalMemberships ?? 0,
        activeUsers: activeMemberships ?? 0,
        membershipCounts: { total: totalMemberships, active: activeMemberships },
        adminUsageEvents,
        billableUsageEvents,
        lastActivityAt: latestTimestamp([latestUsageAt, latestCustomerAt, latestContractAt, latestEdielAt, latestExportAt]),
      }
  })
}

export const listTenantUsageStats = unstable_cache(
  listTenantUsageStatsUncached,
  ['tenant-usage-stats'],
  {
    revalidate: 300,
    tags: ['tenant-usage'],
  }
)
