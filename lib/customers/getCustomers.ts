import { databaseSearch, ID_CHUNK_SIZE, readAllRows, readByIds } from '@/lib/db/completeRead'
import { supabaseService } from '@/lib/supabase/service'
import type { LatestContractBucketFilter } from '@/lib/customer-contracts/db'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { maskProtectedCustomers, protectedCustomerIds } from '@/lib/customers/protectedIdentity'
import { isMissingRelationError } from '@/lib/tenant/scope'
import {
  CONTRACT_BILLING_SELECTION, hasUniformConsolidatedInvoice, readCompletePages,
  summarizeSelectedContractBillingPreferences,
  type ContractBillingPreferenceRow, type ContractBillingSummary,
} from '@/lib/customers/contractBillingSummary'

export type CustomerListRow = {
  id: string
  company_id?: string | null
  customer_type: string | null
  status: string | null
  possible_duplicate?: boolean | null
  duplicate_review_status?: string | null
  contract_billing_summary?: ContractBillingSummary
  intake_status?: string | null
  intake_missing_fields?: unknown
  has_missing_grid_owner?: boolean
  has_signed_power_of_attorney?: boolean
  first_name: string | null
  last_name: string | null
  full_name: string | null
  company_name: string | null
  email: string | null
  phone: string | null
  personal_number: string | null
  org_number: string | null
  customer_number: string | null
  apartment_number: string | null
  created_at: string
  site_count: number
  active_site_count: number
  metering_point_count: number
  active_metering_point_count: number
  contract_count: number | null
  source: string | null
  is_test_data?: boolean | null
}

type RawCustomerRow = Record<string, unknown> & { id?: string }

const HIDDEN_CUSTOMER_STATUSES = ['archived', 'deleted', 'deleted_test_only', 'pending_deletion']
const STATUS_COUNT_KEYS: Exclude<CustomerStatusFilter, 'all'>[] = [
  'draft',
  'pending_verification',
  'active',
  'inactive',
  'moved',
  'terminated',
  'blocked',
  'archived',
]
const CUSTOMER_SUMMARY_COLUMNS = [
  'id',
  'customer_type',
  'status',
  'first_name',
  'last_name',
  'full_name',
  'company_name',
  'email',
  'phone',
  'personal_number',
  'org_number',
  'customer_number',
  'created_at',
  'company_id',
]
const STAFF_CUSTOMER_SUMMARY_SELECT = CUSTOMER_SUMMARY_COLUMNS.join(',')
const CUSTOMER_LIST_SELECT = [
  ...CUSTOMER_SUMMARY_COLUMNS,
  'possible_duplicate',
  'duplicate_review_status',
  'intake_status',
  'intake_missing_fields',
  'apartment_number',
  'source',
  'is_test_data',
].join(',')

type CustomerSiteCountRow = {
  id: string
  customer_id: string | null
  status: string | null
  grid_owner_id?: string | null
}

type MeteringPointCountRow = {
  id: string
  site_id: string | null
  status: string | null
}

export type CustomerTypeFilter = 'all' | 'private' | 'business' | 'association'

export type CustomerFlagFilter =
  | 'all'
  | 'possible_duplicate'
  | 'multi_site'
  | 'multi_contract'
  | 'consolidated_invoice'
  | 'missing_authorization'
  | 'missing_grid_owner'
  | 'ready_for_switch'
  | 'billing_ready'
  | 'test_customers'

type GetCustomersOptions = {
  query?: string | null
  companyId?: string | null
  customerType?: CustomerTypeFilter
  flag?: CustomerFlagFilter
}

type CustomerQueryResult = {
  data?: unknown[] | null
  error: unknown
  count?: number | null
}

type CustomerQuery = PromiseLike<CustomerQueryResult> & {
  eq: (column: string, value: string) => CustomerQuery
  not: (column: string, operator: string, value: unknown) => CustomerQuery
  or: (filters: string) => CustomerQuery
  is: (column: string, value: boolean | null) => CustomerQuery
  in: (column: string, values: string[]) => CustomerQuery
  order: (column: string, options?: { ascending?: boolean }) => CustomerQuery
  range: (from: number, to: number) => CustomerQuery
}

export type CustomerStatusFilter =
  | 'all'
  | 'draft'
  | 'pending_verification'
  | 'active'
  | 'inactive'
  | 'moved'
  | 'terminated'
  | 'blocked'
  | 'archived'

export type CustomerStatusCounts = {
  all: number
  draft: number
  pending_verification: number
  active: number
  inactive: number
  moved: number
  terminated: number
  blocked: number
  archived: number
}

type CustomerStatusCountsRpcRow = {
  all_count: number | string | null
  draft: number | string | null
  pending_verification: number | string | null
  active: number | string | null
  inactive: number | string | null
  moved: number | string | null
  terminated: number | string | null
  blocked: number | string | null
  archived: number | string | null
}

export type CustomerListPageResult = {
  rows: CustomerListRow[]
  total: number
  page: number
  pageSize: number
  totalPages: number
  counts: CustomerStatusCounts
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function booleanOrFalse(value: unknown): boolean {
  return value === true
}

function normalizeCustomerRow(row: RawCustomerRow): CustomerListRow {
  const firstName = stringOrNull(row.first_name)
  const lastName = stringOrNull(row.last_name)
  const fallbackFullName = [firstName, lastName].filter(Boolean).join(' ').trim()
  const fullName = stringOrNull(row.full_name) ?? (fallbackFullName.length > 0 ? fallbackFullName : null)

  return {
    id: String(row.id),
    company_id: typeof row.company_id === 'string' && row.company_id.trim() ? row.company_id.trim() : null,
    customer_type: stringOrNull(row.customer_type) ?? 'private',
    status: stringOrNull(row.status) ?? 'draft',
    possible_duplicate: booleanOrFalse(row.possible_duplicate),
    duplicate_review_status: stringOrNull(row.duplicate_review_status),
    intake_status: stringOrNull(row.intake_status),
    intake_missing_fields: row.intake_missing_fields ?? null,
    has_missing_grid_owner: false,
    has_signed_power_of_attorney: false,
    first_name: firstName,
    last_name: lastName,
    full_name: fullName,
    company_name: stringOrNull(row.company_name),
    email: stringOrNull(row.email),
    phone: stringOrNull(row.phone),
    personal_number: stringOrNull(row.personal_number),
    org_number: stringOrNull(row.org_number),
    customer_number: stringOrNull(row.customer_number),
    apartment_number: stringOrNull(row.apartment_number),
    source: stringOrNull(row.source),
    is_test_data: booleanOrFalse(row.is_test_data),
    created_at: stringOrNull(row.created_at) ?? new Date(0).toISOString(),
    site_count: 0,
    active_site_count: 0,
    metering_point_count: 0,
    active_metering_point_count: 0,
    contract_count: null,
  }
}

function matchesText(row: CustomerListRow, query: string): boolean {
  if (!query) return true
  const normalized = query.toLowerCase()
  return [
    row.full_name,
    row.company_name,
    row.email,
    row.phone,
    row.personal_number,
    row.org_number,
    row.customer_number,
    row.first_name,
    row.last_name,
  ]
    .filter(Boolean)
    .some((value) => String(value).toLowerCase().includes(normalized))
}

function matchesCustomerType(row: CustomerListRow, customerType: CustomerTypeFilter): boolean {
  if (customerType === 'all') return true
  if (customerType === 'private') return row.customer_type === 'private' || !row.customer_type
  return row.customer_type === customerType
}

function matchesStatus(row: CustomerListRow, status: CustomerStatusFilter): boolean {
  return status === 'all' || row.status === status
}

function matchesContract(row: CustomerListRow, filter: LatestContractBucketFilter): boolean {
  if (filter === 'all') return true
  const count = row.contract_billing_summary?.contractCount
  if (count == null) return false
  if (filter === 'none') return count === 0
  return count > 0
}

function matchesFlag(row: CustomerListRow, flag: CustomerFlagFilter): boolean {
  if (flag === 'all') return true
  if (flag === 'possible_duplicate') return Boolean(row.possible_duplicate)
  if (flag === 'multi_site') return row.site_count > 1
  if (flag === 'multi_contract') return (row.contract_billing_summary?.contractCount ?? 0) > 1
  if (flag === 'consolidated_invoice') return hasUniformConsolidatedInvoice(row.contract_billing_summary)
  if (flag === 'missing_grid_owner') return Boolean(row.has_missing_grid_owner)
  if (flag === 'missing_authorization') return !row.has_signed_power_of_attorney
  if (flag === 'ready_for_switch') {
    return row.site_count > 0 && row.metering_point_count > 0 && Boolean(row.has_signed_power_of_attorney) && !row.has_missing_grid_owner
  }
  if (flag === 'billing_ready') {
    return row.site_count > 0 && row.metering_point_count > 0 && (row.contract_count ?? 0) > 0 && !row.has_missing_grid_owner
  }
  if (flag === 'test_customers') return row.is_test_data === true || String(row.source ?? '').toLowerCase().includes('test')
  return true
}

function canUsePagedCustomerQuery(params: {
  query: string
  contractFilter: LatestContractBucketFilter
  flag: CustomerFlagFilter
}): boolean {
  return params.query.length === 0 && params.contractFilter === 'all' && params.flag === 'all'
}

function applyBaseCustomerFilters(
  query: CustomerQuery,
  companyId: string | null,
  includeHidden = false,
  excludeTestData = false
): CustomerQuery {
  let scopedQuery = query
    .not('company_id', 'is', null)
    .or('source.is.null,source.neq.ediel_portal_test')

  if (!includeHidden) {
    scopedQuery = scopedQuery.or(`status.is.null,status.not.in.(${HIDDEN_CUSTOMER_STATUSES.join(',')})`)
  }

  if (excludeTestData) {
    scopedQuery = scopedQuery
      .or('is_test_data.is.null,is_test_data.eq.false')
      .or('source.is.null,source.not.ilike.*test*')
  }

  if (companyId) scopedQuery = scopedQuery.eq('company_id', companyId)

  return scopedQuery
}

function applyCustomerTypeQueryFilter(
  query: CustomerQuery,
  customerType: CustomerTypeFilter
): CustomerQuery {
  if (customerType === 'all') return query
  if (customerType === 'private') return query.or('customer_type.is.null,customer_type.eq.private')
  return query.eq('customer_type', customerType)
}

function applyStatusQueryFilter(
  query: CustomerQuery,
  status: CustomerStatusFilter
): CustomerQuery {
  return status === 'all' ? query : query.eq('status', status)
}

async function countCustomersByStatus(params: {
  companyId: string | null
  customerType: CustomerTypeFilter
  excludeTestData: boolean
}): Promise<CustomerStatusCounts> {
  const { data, error } = await supabaseService
    .rpc('gridex_customer_status_counts_v1', {
      p_company_id: params.companyId,
      p_customer_type: params.customerType,
      p_exclude_test_data: params.excludeTestData,
    })
    .single()

  if (error) throw error

  const row = (data ?? {}) as Partial<CustomerStatusCountsRpcRow>
  const statusCounts = Object.fromEntries(
    STATUS_COUNT_KEYS.map((status) => [status, Number(row[status] ?? 0)])
  ) as Omit<CustomerStatusCounts, 'all'>

  return {
    all: Number(row.all_count ?? 0),
    ...statusCounts,
  }
}

async function loadPagedCustomerRows(params: {
  page: number
  pageSize: number
  status: CustomerStatusFilter
  companyId: string | null
  customerType: CustomerTypeFilter
  excludeTestData: boolean
}): Promise<{ rows: CustomerListRow[]; total: number; counts: CustomerStatusCounts }> {
  const from = (params.page - 1) * params.pageSize
  const to = from + params.pageSize - 1

  const query = applyStatusQueryFilter(
    applyCustomerTypeQueryFilter(
      applyBaseCustomerFilters(
        supabaseService.from('customers').select(CUSTOMER_LIST_SELECT, { count: 'exact' }) as unknown as CustomerQuery,
        params.companyId,
        params.status === 'archived',
        params.excludeTestData
      ),
      params.customerType
    ),
    params.status
  )
    .order('created_at', { ascending: false })
    .order('id', { ascending: true })
    .range(from, to)

  const [{ data, error, count }, counts, restricted] = await Promise.all([
    query,
    countCustomersByStatus({
      companyId: params.companyId,
      customerType: params.customerType,
      excludeTestData: params.excludeTestData,
    }),
    protectedCustomerIds(params.companyId),
  ])

  if (error) throw error

  const rows = ((data ?? []) as unknown as RawCustomerRow[])
    .filter((row) => typeof row.id === 'string')
    .map((row) => maskProtectedCustomers(normalizeCustomerRow(row), restricted, { table: 'customers' }))

  return {
    rows: await hydrateDerivedCustomerData(rows, params.companyId),
    total: count ?? rows.length,
    counts,
  }
}

/**
 * Databasen väljer ut kunder som kan passa. `matchesText` avgör sedan, efter att
 * skyddade kunders uppgifter har dolts. Längsta ordet räcker som urval eftersom
 * för- och efternamn kan ligga i olika fält.
 */
function customerSearchFilter(query: string): string | null {
  const word = query.split(/\s+/).reduce((longest, part) => part.length > longest.length ? part : longest, '')
  return databaseSearch(word, { texts: [
    'full_name', 'company_name', 'email', 'phone', 'personal_number', 'org_number', 'customer_number', 'first_name', 'last_name',
  ] })
}

/** Läser bolagets rader. Utan bolag läses alla, och det får bara plattformens vyer göra. */
function rowsOf(companyId: string | null, table: string, columns: string) {
  return companyId ? tenantSelect(companyId, table, columns) : supabaseService.from(table).select(columns)
}

/** Kunder i bolaget vars anläggning, mätpunkt eller gatuadress matchar. Bara sökord med en siffra slås upp här. */
async function customerIdsByFacility(companyId: string | null, query: string): Promise<Set<string>> {
  const found = new Set<string>()
  if (query.length < 3 || !/\d/.test(query)) return found
  const read = <Row>(table: 'customer_sites' | 'metering_points', columns: string, select: (query: CustomerQuery) => CustomerQuery, from: number, to: number) => {
    return select(rowsOf(companyId, table, columns) as unknown as CustomerQuery).order('id').range(from, to) as PromiseLike<{ data: Row[] | null; error: unknown }>
  }
  const matching = (texts: string[]) => {
    const filter = databaseSearch(query, { texts })
    return (rows: CustomerQuery) => filter ? rows.or(filter) : rows
  }
  type Site = { id: string; customer_id: string | null }
  const [sites, points] = await Promise.all([
    readAllRows<Site>((from, to) => read<Site>('customer_sites', 'id,customer_id', matching(['facility_id', 'site_name', 'street']), from, to)),
    readAllRows<{ id: string; site_id: string }>((from, to) => read('metering_points', 'id,site_id', matching(['meter_point_id', 'ediel_metering_point_id']), from, to)),
  ])
  const pointSites = await readByIds<Site>(points.map((point) => point.site_id),
    (ids, from, to) => read<Site>('customer_sites', 'id,customer_id', (rows) => rows.in('id', ids), from, to))
  for (const site of [...sites, ...pointSites]) if (site.customer_id) found.add(site.customer_id)
  return found
}

async function loadCustomerRows(
  companyId: string | null,
  options: { includeHidden: boolean; excludeTestData: boolean; customerType: CustomerTypeFilter; query: string; facilityCustomerIds?: ReadonlySet<string>; possibleDuplicate: boolean }
): Promise<CustomerListRow[]> {
  const search = customerSearchFilter(options.query)
  const readSelection = (select: (query: CustomerQuery) => CustomerQuery) => readCompletePages<RawCustomerRow & { id: string }>(async (from, to) => {
    let filtered = applyCustomerTypeQueryFilter(applyBaseCustomerFilters(
      supabaseService.from('customers').select(CUSTOMER_LIST_SELECT, { count: 'exact' }) as unknown as CustomerQuery,
      companyId, options.includeHidden, options.excludeTestData
    ), options.customerType)
    filtered = select(filtered)
    if (options.possibleDuplicate) filtered = filtered.is('possible_duplicate', true)
    const query = filtered.order('created_at', { ascending: false }).order('id', { ascending: true }).range(from, to)
    const result = await query
    return { data: result.data as Array<RawCustomerRow & { id: string }> | null, error: result.error, count: result.count ?? null }
  }, { pageSize: 1000, maxRows: 200_000, maxPages: 400 })
  const found = new Map<string, RawCustomerRow & { id: string }>()
  const facilityIds = [...options.facilityCustomerIds ?? []]
  const selections: Array<(query: CustomerQuery) => CustomerQuery> = [(query) => search ? query.or(search) : query]
  for (let from = 0; from < facilityIds.length; from += ID_CHUNK_SIZE) {
    const ids = facilityIds.slice(from, from + ID_CHUNK_SIZE)
    selections.push((query) => query.in('id', ids))
  }
  for (const selection of selections) {
    const read = await readSelection(selection)
    if (read.kind !== 'complete') throw new Error(`customer_list_complete_read_required:${read.reason}`)
    for (const row of read.rows) found.set(row.id, row)
  }
  const rows = [...found.values()]
  if (selections.length > 1) rows.sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')) || a.id.localeCompare(b.id))
  if (rows.some(row => !row.company_id || (companyId && row.company_id !== companyId))) {
    throw new Error('customer_list_company_scope_mismatch')
  }
  // R19. Restricted before the text search, so a name or number cannot find the customer.
  const restricted = await protectedCustomerIds(companyId)
  return rows.map((row) => maskProtectedCustomers(normalizeCustomerRow(row), restricted, { table: 'customers' }))
}

async function loadContractBillingSummaries(rows: CustomerListRow[], companyId: string | null): Promise<Map<string, ContractBillingSummary>> {
  const groups = new Map<string, string[]>()
  for (const row of rows) {
    const company = row.company_id
    if (!company || company.trim() !== company || (companyId && company !== companyId)) {
      throw new Error('contract_billing_summary_customer_scope_required')
    }
    groups.set(company, [...(groups.get(company) ?? []), row.id])
  }
  const summaries = new Map<string, ContractBillingSummary>()
  for (const [company, ids] of groups) {
    // Bounded .in() URLs; never combine tenants in a service-role contract read.
    for (let offset = 0; offset < ids.length; offset += 100) {
      const customerIds = ids.slice(offset, offset + 100)
      const read = await readCompletePages<ContractBillingPreferenceRow>(async (from, to) => {
        const result = await tenantSelect(company, 'customer_contracts',
          'id,company_id,customer_id,consolidated_invoice,billing_level', { count: 'exact' })
          .in('customer_id', customerIds).order('id', { ascending: true }).range(from, to)
        return { data: result.data as unknown as ContractBillingPreferenceRow[] | null, error: result.error, count: result.count }
      })
      if (read.kind === 'complete' && read.rows.some(contract =>
        contract.company_id !== company || !contract.customer_id || !customerIds.includes(contract.customer_id))) {
        throw new Error('contract_billing_summary_ownership_mismatch')
      }
      for (const customerId of customerIds) {
        summaries.set(customerId, summarizeSelectedContractBillingPreferences({
          companyId: company, customerId,
          read: read.kind === 'complete'
            ? { kind: 'complete', selection: CONTRACT_BILLING_SELECTION, rows: read.rows.filter(contract => contract.customer_id === customerId) }
            : { kind: 'unavailable', selection: CONTRACT_BILLING_SELECTION },
        }))
      }
    }
  }
  return summaries
}

async function hydrateDerivedCustomerData(rows: CustomerListRow[], companyId: string | null): Promise<CustomerListRow[]> {
  if (rows.length === 0) return rows
  if (rows.length > 100) {
    const hydrated: CustomerListRow[] = []
    for (let offset = 0; offset < rows.length; offset += 100) {
      hydrated.push(...await hydrateDerivedCustomerData(rows.slice(offset, offset + 100), companyId))
    }
    return hydrated
  }

  const customerIds = rows.map((row) => row.id)
  const byCustomerId = new Map(rows.map((row) => [row.id, row]))

  const siteContextPromise = (async () => {
    try {
      const sites = await readByIds<CustomerSiteCountRow>(customerIds, (ids, from, to) => {
        return rowsOf(companyId, 'customer_sites', 'id, customer_id, status, grid_owner_id').in('customer_id', ids)
          .order('id').range(from, to) as unknown as PromiseLike<{ data: CustomerSiteCountRow[] | null; error: unknown }>
      })
      const customerIdBySiteId = new Map<string, string>()
      const siteIds: string[] = []

      for (const site of sites) {
        if (!site.id || !site.customer_id || !byCustomerId.has(site.customer_id)) continue
        siteIds.push(site.id)
        customerIdBySiteId.set(site.id, site.customer_id)
      }

      return { sites, siteIds, customerIdBySiteId }
    } catch (error) {
      if (isMissingRelationError(error)) {
        return {
          sites: [] as CustomerSiteCountRow[],
          siteIds: [] as string[],
          customerIdBySiteId: new Map<string, string>(),
        }
      }
      throw error
    }
  })()

  const contractsPromise = loadContractBillingSummaries(rows, companyId)

  const powersOfAttorneyPromise = (async () => {
    try {
      return await readByIds<{ customer_id: string | null; status: string | null }>(customerIds, (ids, from, to) => supabaseService
        .from('powers_of_attorney')
        .select('id, customer_id, status')
        .in('customer_id', ids)
        .eq('status', 'signed')
        .order('id').range(from, to))
    } catch (error) {
      if (isMissingRelationError(error)) {
        return [] as Array<{ customer_id: string | null; status: string | null }>
      }
      throw error
    }
  })()

  const meteringPointsPromise = siteContextPromise.then(async ({ siteIds }) => {
    if (siteIds.length === 0) return [] as MeteringPointCountRow[]

    try {
      return await readByIds<MeteringPointCountRow>(siteIds, (ids, from, to) => supabaseService
        .from('metering_points')
        .select('id, site_id, status')
        .in('site_id', ids)
        .order('id').range(from, to))
    } catch (error) {
      if (isMissingRelationError(error)) return [] as MeteringPointCountRow[]
      throw error
    }
  })

  const [siteContext, contracts, powersOfAttorney, meteringPoints] = await Promise.all([
    siteContextPromise,
    contractsPromise,
    powersOfAttorneyPromise,
    meteringPointsPromise,
  ])

  for (const site of siteContext.sites) {
    if (!site.id || !site.customer_id) continue
    const customer = byCustomerId.get(site.customer_id)
    if (!customer) continue
    customer.site_count += 1
    if (site.status === 'active') customer.active_site_count += 1
    if (!site.grid_owner_id) customer.has_missing_grid_owner = true
  }

  for (const point of meteringPoints) {
    if (!point.site_id) continue
    const customerId = siteContext.customerIdBySiteId.get(point.site_id)
    if (!customerId) continue
    const customer = byCustomerId.get(customerId)
    if (!customer) continue
    customer.metering_point_count += 1
    if (point.status === 'active') customer.active_metering_point_count += 1
  }

  for (const customer of rows) {
    customer.contract_billing_summary = contracts.get(customer.id)
    // Unknown is distinct from a complete empty contract set.
    customer.contract_count = customer.contract_billing_summary?.contractCount ?? null
  }

  for (const poa of powersOfAttorney) {
    if (!poa.customer_id || poa.status !== 'signed') continue
    const customer = byCustomerId.get(poa.customer_id)
    if (customer) customer.has_signed_power_of_attorney = true
  }

  return Array.from(byCustomerId.values())
}

function emptyCounts(): CustomerStatusCounts {
  return {
    all: 0,
    draft: 0,
    pending_verification: 0,
    active: 0,
    inactive: 0,
    moved: 0,
    terminated: 0,
    blocked: 0,
    archived: 0,
  }
}

function buildCounts(rows: CustomerListRow[]): CustomerStatusCounts {
  const counts = emptyCounts()
  counts.all = rows.length
  for (const row of rows) {
    if (row.status === 'draft') counts.draft += 1
    if (row.status === 'pending_verification') counts.pending_verification += 1
    if (row.status === 'active') counts.active += 1
    if (row.status === 'inactive') counts.inactive += 1
    if (row.status === 'moved') counts.moved += 1
    if (row.status === 'terminated') counts.terminated += 1
    if (row.status === 'blocked') counts.blocked += 1
    if (row.status === 'archived') counts.archived += 1
  }
  return counts
}

export async function listCustomersPage(options: {
  query?: string | null
  page?: number
  pageSize?: number
  status?: CustomerStatusFilter
  contractFilter?: LatestContractBucketFilter
  companyId?: string | null
  customerType?: CustomerTypeFilter
  flag?: CustomerFlagFilter
  // Tenant registries hide test/dirty rows by default: is_test_data customers
  // only appear when explicitly requested (flag=test_customers) or when the
  // caller (platform diagnostics) opts in.
  excludeTestData?: boolean
} = {}): Promise<CustomerListPageResult> {
  const query = (options.query ?? '').trim()
  const page = Math.max(options.page ?? 1, 1)
  const pageSize = Math.min(Math.max(options.pageSize ?? 100, 1), 100)
  const status = options.status ?? 'all'
  const contractFilter = options.contractFilter ?? 'all'
  const customerType = options.customerType ?? 'all'
  const flag = options.flag ?? 'all'
  const companyId = options.companyId ?? null
  const excludeTestData = Boolean(options.excludeTestData) && flag !== 'test_customers'

  if (canUsePagedCustomerQuery({ query, contractFilter, flag })) {
    const pagedRows = await loadPagedCustomerRows({
      page,
      pageSize,
      status,
      companyId,
      customerType,
      excludeTestData,
    })
    const totalPages = Math.max(1, Math.ceil(pagedRows.total / pageSize))

    return {
      rows: pagedRows.rows,
      total: pagedRows.total,
      page,
      pageSize,
      totalPages,
      counts: pagedRows.counts,
    }
  }

  const includeHiddenRows = status === 'archived'
  const facilityCustomerIds = await customerIdsByFacility(companyId, query)
  if (facilityCustomerIds.size) {
    // En skyddad kund får inte hittas via adress eller anläggning.
    for (const id of await protectedCustomerIds(companyId)) facilityCustomerIds.delete(id)
  }
  const baseRows = await loadCustomerRows(companyId, {
    facilityCustomerIds,
    includeHidden: includeHiddenRows, excludeTestData, customerType, query, possibleDuplicate: flag === 'possible_duplicate',
  })
  const visibleRows = excludeTestData
    ? baseRows.filter((row) => !matchesFlag(row, 'test_customers'))
    : baseRows
  const hydrationCandidates = visibleRows.filter(
    (row) => (matchesText(row, query) || facilityCustomerIds.has(row.id)) && matchesCustomerType(row, customerType)
  )
  const hydratedRows = await hydrateDerivedCustomerData(hydrationCandidates, companyId)
  if (contractFilter !== 'all' || ['multi_contract', 'consolidated_invoice', 'billing_ready'].includes(flag)) {
    if (hydratedRows.some(row => row.contract_billing_summary?.contractCount == null)) {
      throw new Error('customer_list_contract_filter_complete_read_required')
    }
  }
  const counts = buildCounts(
    hydratedRows.filter((row) => matchesCustomerType(row, customerType) && matchesFlag(row, flag))
  )
  const filteredRows = hydratedRows.filter(
    (row) =>
      matchesStatus(row, status) &&
      matchesCustomerType(row, customerType) &&
      matchesContract(row, contractFilter) &&
      matchesFlag(row, flag)
  )

  const total = filteredRows.length
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const from = (page - 1) * pageSize

  return {
    rows: filteredRows.slice(from, from + pageSize),
    total,
    page,
    pageSize,
    totalPages,
    counts,
  }
}

export async function getCustomers(options: GetCustomersOptions = {}): Promise<CustomerListRow[]> {
  const result = await listCustomersPage({
    query: options.query,
    page: 1,
    pageSize: 100,
    status: 'all',
    contractFilter: 'all',
    companyId: options.companyId ?? null,
    customerType: options.customerType ?? 'all',
    flag: options.flag ?? 'all',
  })

  return result.rows
}

/** Complete, deterministic company search for staff; legacy OPS diagnostics retain the original API. */
export async function listCustomersPageForCompany(options: {
  companyId: string
  query?: string | null
  page?: number
  pageSize?: number
  status?: CustomerStatusFilter
  customerType?: CustomerTypeFilter
  summaryOnly?: boolean
  /** API-113: false reads page_size + 1 rows without the exact total. */
  includeTotal?: boolean
}): Promise<Omit<CustomerListPageResult, 'counts'> & { hasMore: boolean; totalKnown: boolean }> {
  if (!options.companyId.trim()) throw new Error('customer_company_scope_required')
  const page = options.page ?? 1
  const pageSize = options.pageSize ?? 100
  const db = tenantDb(options.companyId).unscoped() as unknown as {
    rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
  }
  const light = options.includeTotal === false
  const search = await db.rpc(light ? 'gridex_staff_customer_search_light_v1' : 'gridex_staff_customer_search_v1', {
    p_company_id: options.companyId,
    p_query: (options.query ?? '').trim(),
    p_page: page,
    p_page_size: pageSize,
    p_status: options.status ?? 'all',
    p_customer_type: options.customerType ?? 'all',
  })
  if (search.error) throw search.error
  const result = (search.data ?? {}) as { customer_ids?: unknown; total?: unknown; has_more?: unknown }
  if (!Array.isArray(result.customer_ids) || (light
    ? typeof result.has_more !== 'boolean'
    : !Number.isSafeInteger(result.total) || Number(result.total) < 0)) {
    throw new Error('staff_customer_search_result_invalid')
  }
  const ids = result.customer_ids.filter((id): id is string => typeof id === 'string')
  if (ids.length !== result.customer_ids.length || ids.length > pageSize) throw new Error('staff_customer_search_result_invalid')
  let total = light ? null : Number(result.total)
  let rows: CustomerListRow[] = []
  if (ids.length) {
    // Even the service-only search result is re-read with an explicit company predicate.
    const selection = options.summaryOnly ? STAFF_CUSTOMER_SUMMARY_SELECT : CUSTOMER_LIST_SELECT
    const selected = await tenantSelect(options.companyId, 'customers', selection).in('id', ids)
    if (selected.error) throw selected.error
    const byId = new Map(((selected.data ?? []) as unknown as RawCustomerRow[])
      .filter(row => typeof row.id === 'string').map(row => [row.id!, normalizeCustomerRow(row)]))
    // R19. The database search also matches names and numbers. A protected customer
    // is returned without personal data, and only for its own customer number.
    const restricted = await protectedCustomerIds(options.companyId)
    const search = (options.query ?? '').trim()
    const orderedRows = ids.flatMap(id => byId.has(id) ? [byId.get(id)!] : [])
      .filter(row => !search || !restricted.has(row.id) || row.customer_number === search)
      .map(row => maskProtectedCustomers(row, restricted, { table: 'customers' }))
    if (total !== null) total -= byId.size - orderedRows.length
    rows = options.summaryOnly ? orderedRows : await hydrateDerivedCustomerData(orderedRows, options.companyId)
  }
  if (total === null) {
    return { rows, total: 0, page, pageSize, totalPages: 0, hasMore: result.has_more === true, totalKnown: false }
  }
  return {
    rows, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)),
    hasMore: page * pageSize < total, totalKnown: true,
  }
}
