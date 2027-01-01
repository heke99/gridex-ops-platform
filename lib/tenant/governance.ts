import { readAllRows } from '@/lib/db/completeRead'
import { countError, isTimeLimit, readCompanyCounts, type CompanyCounts } from '@/lib/platform/companyCounts'
import { supabaseService } from '@/lib/supabase/service'
import { systemAccountIdInList, withoutSystemAccounts } from '@/lib/auth/systemAccounts'
import { mapWithConcurrency, readInOrder } from '@/lib/performance/mapWithConcurrency'

export type CompanyOperationalStatus =
  | 'active'
  | 'onboarding'
  | 'paused'
  | 'suspended'
  | 'closed'
  | 'archived'
  | 'pending_deletion'
  | 'deleted_test_only'

export type UserOperationalStatus =
  | 'active'
  | 'disabled'
  | 'removed_from_company'
  | 'invitation_revoked'
  | 'locked_security'

export type GovernanceEventAction =
  | 'SUPERADMIN_COMPANY_CREATED'
  | 'SUPERADMIN_COMPANY_PAUSED'
  | 'SUPERADMIN_COMPANY_REACTIVATED'
  | 'SUPERADMIN_COMPANY_SUSPENDED'
  | 'SUPERADMIN_COMPANY_CLOSED'
  | 'SUPERADMIN_COMPANY_ARCHIVED'
  | 'SUPERADMIN_COMPANY_DELETION_REQUESTED'
  | 'SUPERADMIN_COMPANY_DELETED_TEST_ONLY'
  | 'SUPERADMIN_DELETE_BLOCKED_DUE_TO_HISTORY'
  | 'SUPERADMIN_USER_DISABLED'
  | 'SUPERADMIN_USER_REACTIVATED'
  | 'SUPERADMIN_USER_REMOVED_FROM_COMPANY'
  | 'SUPERADMIN_ROLE_CHANGED'
  | 'SUPERADMIN_COMPANY_CONTACTS_ANONYMIZED'
  | 'SUPERADMIN_OPEN_TASKS_TRANSFERRED'
  | 'EDIEL_TEST_ATTEMPT_COMPLETED'
  | 'EDIEL_TEST_RESULTS_SYNCED'

export type GovernanceCount = {
  table: string
  label: string
  count: number
}

export type GovernanceCompany = {
  lifecycle_state_version?: number
  workspaceLegalCompanyId?: string | null
  id: string
  name: string
  legal_name: string | null
  slug: string | null
  org_number: string | null
  vat_number: string | null
  customer_number_prefix: string | null
  status: CompanyOperationalStatus
  status_reason: string | null
  primary_contact_email: string | null
  primary_contact_name: string | null
  support_email: string | null
  billing_contact_email: string | null
  phone: string | null
  website: string | null
  customer_service_hours: string | null
  address_line_1: string | null
  address_line_2: string | null
  postal_code: string | null
  city: string | null
  country_code: string | null
  complaints_contact_name: string | null
  complaints_email: string | null
  complaints_phone: string | null
  complaints_address_line_1: string | null
  complaints_address_line_2: string | null
  complaints_postal_code: string | null
  complaints_city: string | null
  complaints_country_code: string | null
  complaints_description: string | null
  data_protection_contact_name: string | null
  data_protection_email: string | null
  data_protection_phone: string | null
  data_protection_address_line_1: string | null
  data_protection_address_line_2: string | null
  data_protection_postal_code: string | null
  data_protection_city: string | null
  data_protection_country_code: string | null
  billing_contact_phone: string | null
  billing_address_line_1: string | null
  billing_address_line_2: string | null
  billing_postal_code: string | null
  billing_city: string | null
  billing_country_code: string | null
  billing_terms_summary: string | null
  created_at: string | null
  updated_at: string | null
  activeUsers: number
  pendingInvites: number | 'Ej tillgängligt'
  customers: number
  contractOffers: number
  publishedContractOffers: number
  customerContracts: number
  edielMessages: number
  meteringValues: number
  billingUnderlays: number
  partnerExports: number
  outboundRequests: number
  missingEdielProfile: boolean
  blockedBillingUnderlays: number
  latestAuditAt: string | null
  latestEdielAt: string | null
  deleteBlockers: GovernanceCount[]
  canHardDelete: boolean
}

type GovernanceCountKey = 'activeUsers' | 'customers' | 'contractOffers' | 'publishedContractOffers' | 'customerContracts' | 'edielMessages'
  | 'meteringValues' | 'billingUnderlays' | 'partnerExports' | 'outboundRequests' | 'blockedBillingUnderlays'
/** I bolagslistan kan antalen vara okända (null) för ett bolag som inte hann läsas. */
export type GovernanceCompanyListRow = Omit<GovernanceCompany, GovernanceCountKey | 'missingEdielProfile'>
  & Record<GovernanceCountKey, number | null> & { missingEdielProfile: boolean | null }

export type CompanyUserGovernanceRow = {
  membershipId: string
  companyId: string
  userId: string
  email: string | null
  fullName: string | null
  membershipRole: string
  roleKey: string | null
  status: string
  invitedEmail: string | null
  invitedAt: string | null
  acceptedAt: string | null
  disabledAt: string | null
  removedAt: string | null
  userStatus: UserOperationalStatus | null
  authStatus: 'auth_ok' | 'missing_auth_user' | 'auth_lookup_failed'
  authEmail: string | null
}

type CountFilter = {
  column: string
  value: string | number | boolean | string[]
  op?: 'eq' | 'in' | 'neq' | 'not_in'
}

type CompanyRow = {
  lifecycle_state_version?: number
  workspace_owner?: string | null
  id: string
  name: string
  legal_name?: string | null
  slug?: string | null
  org_number?: string | null
  vat_number?: string | null
  customer_number_prefix?: string | null
  status?: string | null
  status_reason?: string | null
  primary_contact_email?: string | null
  primary_contact_name?: string | null
  phone?: string | null
  website?: string | null
  customer_service_hours?: string | null
  billing_contact_email?: string | null
  support_email?: string | null
  address_line_1?: string | null
  address_line_2?: string | null
  postal_code?: string | null
  city?: string | null
  country_code?: string | null
  complaints_contact_name?: string | null
  complaints_email?: string | null
  complaints_phone?: string | null
  complaints_address_line_1?: string | null
  complaints_address_line_2?: string | null
  complaints_postal_code?: string | null
  complaints_city?: string | null
  complaints_country_code?: string | null
  complaints_description?: string | null
  data_protection_contact_name?: string | null
  data_protection_email?: string | null
  data_protection_phone?: string | null
  data_protection_address_line_1?: string | null
  data_protection_address_line_2?: string | null
  data_protection_postal_code?: string | null
  data_protection_city?: string | null
  data_protection_country_code?: string | null
  billing_contact_phone?: string | null
  billing_address_line_1?: string | null
  billing_address_line_2?: string | null
  billing_postal_code?: string | null
  billing_city?: string | null
  billing_country_code?: string | null
  billing_terms_summary?: string | null
  ediel_id?: string | null
  actor_role?: string | null
  sender_sub_address?: string | null
  ediel_mailbox?: string | null
  operating_environment?: string | null
  production_status?: string | null
  live_ediel_enabled?: boolean | null
  live_approved_at?: string | null
  live_blocked_reason?: string | null
  production_ediel_id?: string | null
  production_mailbox?: string | null
  production_application_reference?: string | null
  production_counterparty_ediel_id?: string | null
  branding?: Record<string, unknown> | null
  created_at?: string | null
  updated_at?: string | null
}

const HISTORY_TABLES: Array<{ table: string; label: string }> = [
  { table: 'customers', label: 'kunder' },
  { table: 'customer_contracts', label: 'avtal' },
  { table: 'customer_authorization_documents', label: 'fullmakter/dokument' },
  { table: 'powers_of_attorney', label: 'fullmakter' },
  { table: 'supplier_switch_requests', label: 'switchärenden' },
  { table: 'grid_owner_data_requests', label: 'nätägarförfrågningar' },
  { table: 'ediel_messages', label: 'Ediel-meddelanden' },
  { table: 'metering_values', label: 'mätvärden' },
  { table: 'billing_underlays', label: 'faktureringsunderlag' },
  { table: 'partner_exports', label: 'exporthistorik' },
  { table: 'outbound_requests', label: 'utskick' },
]

export const BLOCKED_TENANT_WRITE_STATUSES = new Set<CompanyOperationalStatus>([
  'paused',
  'suspended',
  'closed',
  'archived',
  'pending_deletion',
  'deleted_test_only',
])

export function normalizeCompanyStatus(value: string | null | undefined): CompanyOperationalStatus {
  if (
    value === 'active' ||
    value === 'onboarding' ||
    value === 'paused' ||
    value === 'suspended' ||
    value === 'closed' ||
    value === 'archived' ||
    value === 'pending_deletion' ||
    value === 'deleted_test_only'
  ) {
    return value
  }

  if (value === 'inactive') return 'suspended'
  return 'active'
}

export function isCompanyOperationalForWrites(status: string | null | undefined): boolean {
  return !BLOCKED_TENANT_WRITE_STATUSES.has(normalizeCompanyStatus(status))
}

export function getCompanyStatusCopy(status: string | null | undefined) {
  const normalized = normalizeCompanyStatus(status)

  const copy: Record<CompanyOperationalStatus, { label: string; tone: string; description: string }> = {
    active: {
      label: 'Aktivt',
      tone: 'border-emerald-200 bg-emerald-50 text-emerald-800',
      description: 'Bolaget kan skapa kunder, skicka Ediel, köra switchar och exportera underlag.',
    },
    onboarding: {
      label: 'Onboarding',
      tone: 'border-sky-200 bg-sky-50 text-sky-800',
      description: 'Bolaget är under uppsättning och kan arbeta operativt.',
    },
    paused: {
      label: 'Pausat',
      tone: 'border-amber-200 bg-amber-50 text-amber-800',
      description: 'Ny drift är stoppad. Historik ligger kvar i läsläge.',
    },
    suspended: {
      label: 'Avstängt',
      tone: 'border-red-200 bg-red-50 text-red-800',
      description: 'Bolaget är permanent stoppat men historiken bevaras.',
    },
    closed: {
      label: 'Stängt',
      tone: 'border-red-300 bg-red-100 text-red-900',
      description: 'Bolaget är terminalt stängt för nyförsäljning. Historik och juridisk retention bevaras.',
    },
    archived: {
      label: 'Arkiverat',
      tone: 'border-slate-200 bg-slate-50 text-slate-700',
      description: 'Bolaget är dolt från daglig drift men historik finns kvar.',
    },
    pending_deletion: {
      label: 'Radering begärd',
      tone: 'border-orange-200 bg-orange-50 text-orange-800',
      description: 'Bolaget väntar på raderingskontroll. Historiska kopplingar blockerar hård radering.',
    },
    deleted_test_only: {
      label: 'Raderat testbolag',
      tone: 'border-slate-300 bg-slate-100 text-slate-700',
      description: 'Endast för test-/felregistrering utan historik.',
    },
  }

  return copy[normalized]
}

async function safeCount(table: string, filters: CountFilter[] = []): Promise<number> {
  try {
    let query = supabaseService.from(table).select('id', { count: 'exact', head: true })

    for (const filter of filters) {
      if (filter.op === 'in' && Array.isArray(filter.value)) {
        query = query.in(filter.column, filter.value)
      } else if (filter.op === 'neq') {
        query = query.neq(filter.column, filter.value as string | number | boolean)
      } else if (filter.op === 'not_in') {
        query = query.not(filter.column, 'in', String(filter.value))
      } else {
        query = query.eq(filter.column, filter.value as string | number | boolean)
      }
    }

    const { count, error, status } = await query
    if (error) throw countError(error, status)
    if (typeof count !== 'number') throw new Error('Antalet kunde inte läsas.')
    return count
  } catch (error) {
    // Bara en tabell som inte finns är tom. Ett läsfel får aldrig se ut som noll och öppna för radering.
    if (['42P01', '42703', 'PGRST205'].includes((error as { code?: string } | null)?.code ?? '')) return 0
    throw error
  }
}

async function countPendingCompanyInvitations(companyId: string): Promise<number | 'Ej tillgängligt'> {
  try {
    const { tenantSelect } = await import('@/lib/supabase/tenantQuery')
    const { count, error } = await tenantSelect(companyId, 'company_invitations', 'id', { count: 'exact', head: true })
      .eq('status', 'pending')
      .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)

    return !error && count !== null && Number.isSafeInteger(count) && count >= 0 ? count : 'Ej tillgängligt'
  } catch {
    return 'Ej tillgängligt'
  }
}

async function latestTimestamp(table: string, companyId: string, column = 'created_at'): Promise<string | null> {
  try {
    const { data, error } = await supabaseService
      .from(table)
      .select(column)
      .eq('company_id', companyId)
      .order(column, { ascending: false })
      .limit(1)
      .maybeSingle()

    if (error || !data) return null
    const row = data as unknown as Record<string, unknown>
    return typeof row[column] === 'string' ? row[column] : null
  } catch {
    return null
  }
}

const COMPANY_FULL_SELECT = 'id, name, legal_name, slug, org_number, vat_number, customer_number_prefix, status, status_reason, primary_contact_email, primary_contact_name, phone, website, customer_service_hours, billing_contact_email, billing_contact_phone, billing_address_line_1, billing_address_line_2, billing_postal_code, billing_city, billing_country_code, billing_terms_summary, support_email, address_line_1, address_line_2, postal_code, city, country_code, complaints_contact_name, complaints_email, complaints_phone, complaints_address_line_1, complaints_address_line_2, complaints_postal_code, complaints_city, complaints_country_code, complaints_description, data_protection_contact_name, data_protection_email, data_protection_phone, data_protection_address_line_1, data_protection_address_line_2, data_protection_postal_code, data_protection_city, data_protection_country_code, ediel_id, actor_role, sender_sub_address, ediel_mailbox, operating_environment, production_status, live_ediel_enabled, live_approved_at, live_blocked_reason, production_ediel_id, production_mailbox, production_application_reference, production_counterparty_ediel_id, branding, created_at, updated_at'
const COMPANY_SAFE_SELECT = 'id, name, slug, org_number, customer_number_prefix, status, status_reason, primary_contact_email, primary_contact_name, phone, website, created_at, updated_at'
const COMPANY_MINIMAL_SELECT = 'id, name, status'

async function selectCompanyById<Columns extends string>(companyId: string, select: Columns) {
  return supabaseService
    .from('companies')
    .select(select)
    .eq('id', companyId)
    .maybeSingle()
}

// Callers must resolve the contract's tenant before checking signing availability.
export async function canSendSignatureForCompany(companyId: string): Promise<boolean> {
  const { data, error } = await selectCompanyById(companyId, 'is_active,lifecycle_status,suspended_at')
  if (error) throw error
  return data?.is_active === true && data.lifecycle_status === 'active' && data.suspended_at === null
}

/** Ett bolag behöver kunna förbereda aktörsprovet innan det har öppnats för drift. */
export async function canPrepareActorTest(companyId: string): Promise<boolean> {
  const { data, error } = await selectCompanyById(companyId, 'status,is_active,is_paused,suspended_at')
  if (error) throw new Error('Det gick inte att kontrollera bolagets status.')
  return !!data && (data.status === 'active' || data.status === 'onboarding')
    && data.is_active === true && data.is_paused === false && data.suspended_at === null
}

export async function getCompanyById(companyId: string): Promise<CompanyRow | null> {
  const attempts = [COMPANY_FULL_SELECT, COMPANY_SAFE_SELECT, COMPANY_MINIMAL_SELECT]
  let lastError: unknown = null

  for (const select of attempts) {
    const { data, error } = await selectCompanyById(companyId, select)
    if (!error) return (data as CompanyRow | null) ?? null
    lastError = error
  }

  throw lastError
}

export async function getCompanyDeleteBlockers(companyId: string): Promise<GovernanceCount[]> {
  const counts = await mapWithConcurrency(HISTORY_TABLES, 6, async (item) => ({
      ...item,
      count: await safeCount(item.table, [{ column: 'company_id', value: companyId }]),
    }))

  return counts.filter((item) => item.count > 0)
}

type GovernanceCounts = {
  activeUsers: number
  pendingInvites: number | 'Ej tillgängligt'
  contractOffers: number
  publishedContractOffers: number
  blockedBillingUnderlays: number
  actorProfiles: number
  latestAuditAt: string | null
  latestEdielAt: string | null
  history: Record<string, number>
}

function governanceCounts(counts: CompanyCounts): GovernanceCounts {
  return {
    activeUsers: counts.count('activeMemberships'),
    pendingInvites: counts.count('pendingInvitations'),
    contractOffers: counts.count('contractOffers'),
    publishedContractOffers: counts.count('publishedContractOffers'),
    blockedBillingUnderlays: counts.count('blockedBillingUnderlays'),
    actorProfiles: counts.count('actorProfiles'),
    latestAuditAt: counts.at('auditAt'),
    latestEdielAt: counts.at('edielMessagesCreatedAt'),
    history: {
      customers: counts.count('customers'),
      customer_contracts: counts.count('contracts'),
      customer_authorization_documents: counts.count('authorizationDocuments'),
      powers_of_attorney: counts.count('powersOfAttorney'),
      supplier_switch_requests: counts.count('supplierSwitches'),
      grid_owner_data_requests: counts.count('gridOwnerRequests'),
      ediel_messages: counts.count('edielMessages'),
      metering_values: counts.count('meteringValues'),
      billing_underlays: counts.count('billingUnderlays'),
      partner_exports: counts.count('partnerExports'),
      outbound_requests: counts.count('outboundRequests'),
    },
  }
}

async function readGovernanceCounts(companyId: string): Promise<GovernanceCounts> {
  const [
    activeUsers, pendingInvites, contractOffers, publishedContractOffers, actorProfiles,
    blockedBillingUnderlays, latestAuditAt, latestEdielAt,
  ] = await readInOrder([
    () => safeCount('company_memberships', [
      { column: 'company_id', value: companyId },
      { column: 'status', value: 'active' },
      { column: 'user_id', value: systemAccountIdInList(), op: 'not_in' },
    ]),
    () => countPendingCompanyInvitations(companyId),
    () => safeCount('contract_offers', [{ column: 'company_id', value: companyId }]),
    () => safeCount('public_contract_offers', [
      { column: 'company_id', value: companyId },
      { column: 'is_public', value: true },
    ]),
    () => safeCount('ediel_actor_settings', [
      { column: 'company_id', value: companyId },
      { column: 'is_active', value: true },
    ]),
    () => safeCount('billing_underlays', [
      { column: 'company_id', value: companyId },
      { column: 'readiness_status', value: 'export_ready', op: 'neq' },
    ]),
    () => latestTimestamp('audit_logs', companyId),
    () => latestTimestamp('ediel_messages', companyId),
  ])
  const history = await mapWithConcurrency(HISTORY_TABLES, 6, async ({ table }) =>
    [table, await safeCount(table, [{ column: 'company_id', value: companyId }])] as const)
  return {
    activeUsers, pendingInvites, contractOffers, publishedContractOffers, actorProfiles,
    blockedBillingUnderlays, latestAuditAt, latestEdielAt, history: Object.fromEntries(history),
  }
}

export async function getCompanyGovernanceSummary(company: CompanyRow, counted?: CompanyCounts): Promise<GovernanceCompany> {
  const {
    activeUsers, pendingInvites, contractOffers, publishedContractOffers, actorProfiles,
    blockedBillingUnderlays, latestAuditAt, latestEdielAt, history,
  } = counted ? governanceCounts(counted) : await readGovernanceCounts(company.id)
  const deleteBlockers: GovernanceCount[] = HISTORY_TABLES
    .map((item) => ({ ...item, count: history[item.table] ?? 0 }))
    .filter((item) => item.count > 0)

  return {
    id: company.id,
    name: company.name,
    legal_name: company.legal_name ?? null,
    slug: company.slug ?? null,
    org_number: company.org_number ?? null,
    workspaceLegalCompanyId: company.workspace_owner,
    lifecycle_state_version: company.lifecycle_state_version,
    vat_number: company.vat_number ?? null,
    customer_number_prefix: company.customer_number_prefix ?? null,
    status: normalizeCompanyStatus(company.status),
    status_reason: company.status_reason ?? null,
    primary_contact_email: company.primary_contact_email ?? null,
    primary_contact_name: company.primary_contact_name ?? null,
    support_email: company.support_email ?? null,
    billing_contact_email: company.billing_contact_email ?? null,
    phone: company.phone ?? null,
    website: company.website ?? null,
    customer_service_hours: company.customer_service_hours ?? null,
    address_line_1: company.address_line_1 ?? null,
    address_line_2: company.address_line_2 ?? null,
    postal_code: company.postal_code ?? null,
    city: company.city ?? null,
    country_code: company.country_code ?? null,
    complaints_contact_name: company.complaints_contact_name ?? null,
    complaints_email: company.complaints_email ?? null,
    complaints_phone: company.complaints_phone ?? null,
    complaints_address_line_1: company.complaints_address_line_1 ?? null,
    complaints_address_line_2: company.complaints_address_line_2 ?? null,
    complaints_postal_code: company.complaints_postal_code ?? null,
    complaints_city: company.complaints_city ?? null,
    complaints_country_code: company.complaints_country_code ?? null,
    complaints_description: company.complaints_description ?? null,
    data_protection_contact_name: company.data_protection_contact_name ?? null,
    data_protection_email: company.data_protection_email ?? null,
    data_protection_phone: company.data_protection_phone ?? null,
    data_protection_address_line_1: company.data_protection_address_line_1 ?? null,
    data_protection_address_line_2: company.data_protection_address_line_2 ?? null,
    data_protection_postal_code: company.data_protection_postal_code ?? null,
    data_protection_city: company.data_protection_city ?? null,
    data_protection_country_code: company.data_protection_country_code ?? null,
    billing_contact_phone: company.billing_contact_phone ?? null,
    billing_address_line_1: company.billing_address_line_1 ?? null,
    billing_address_line_2: company.billing_address_line_2 ?? null,
    billing_postal_code: company.billing_postal_code ?? null,
    billing_city: company.billing_city ?? null,
    billing_country_code: company.billing_country_code ?? null,
    billing_terms_summary: company.billing_terms_summary ?? null,
    created_at: company.created_at ?? null,
    updated_at: company.updated_at ?? null,
    activeUsers,
    pendingInvites,
    customers: history.customers ?? 0,
    contractOffers,
    publishedContractOffers,
    customerContracts: history.customer_contracts ?? 0,
    edielMessages: history.ediel_messages ?? 0,
    meteringValues: history.metering_values ?? 0,
    billingUnderlays: history.billing_underlays ?? 0,
    partnerExports: history.partner_exports ?? 0,
    outboundRequests: history.outbound_requests ?? 0,
    missingEdielProfile: actorProfiles === 0,
    blockedBillingUnderlays,
    latestAuditAt,
    latestEdielAt,
    deleteBlockers,
    canHardDelete: deleteBlockers.length === 0,
  }
}

/** Ett bolag med okända antal får aldrig se tomt eller raderbart ut. */
async function unknownGovernanceSummary(company: CompanyRow): Promise<GovernanceCompanyListRow> {
  return {
    ...await getCompanyGovernanceSummary(company, { count: () => 0, at: () => null }),
    activeUsers: null, pendingInvites: 'Ej tillgängligt', customers: null, contractOffers: null, publishedContractOffers: null,
    customerContracts: null, edielMessages: null, meteringValues: null, billingUnderlays: null, partnerExports: null,
    outboundRequests: null, blockedBillingUnderlays: null, missingEdielProfile: null, canHardDelete: false,
  }
}

const GOVERNANCE_SUMMARY_CONCURRENCY = 1

export async function listCompanyGovernanceSummaries(): Promise<GovernanceCompanyListRow[]> {
  const fields = 'id, lifecycle_state_version, name, legal_name, slug, org_number, vat_number, customer_number_prefix, status, status_reason, primary_contact_email, primary_contact_name, phone, website, customer_service_hours, billing_contact_email, billing_contact_phone, billing_address_line_1, billing_address_line_2, billing_postal_code, billing_city, billing_country_code, billing_terms_summary, support_email, address_line_1, address_line_2, postal_code, city, country_code, complaints_contact_name, complaints_email, complaints_phone, complaints_address_line_1, complaints_address_line_2, complaints_postal_code, complaints_city, complaints_country_code, complaints_description, data_protection_contact_name, data_protection_email, data_protection_phone, data_protection_address_line_1, data_protection_address_line_2, data_protection_postal_code, data_protection_city, data_protection_country_code, ediel_id, actor_role, sender_sub_address, ediel_mailbox, operating_environment, production_status, live_ediel_enabled, live_approved_at, live_blocked_reason, production_ediel_id, production_mailbox, production_application_reference, production_counterparty_ediel_id, branding, created_at, updated_at'
  const read = (columns: string) => readAllRows<CompanyRow>((from, to) => supabaseService
    .from('companies')
    .select(columns)
    .neq('status', 'deleted_test_only')
    .order('created_at', { ascending: false })
    .order('id', { ascending: true })
    .range(from, to))

  let companies: CompanyRow[]
  try {
    companies = await read(`${fields},workspace_owner:legal_company_id`)
  } catch (error) {
    // Keep the registry readable during rollout, without guessing owner relationships.
    const { code, message } = error as { code?: string; message?: string }
    if (code !== '42703' || !message?.includes('legal_company_id')) throw error
    companies = await read(fields)
  }

  const counts = await readCompanyCounts(companies.map((company) => company.id), 'governance')
  return mapWithConcurrency(companies, GOVERNANCE_SUMMARY_CONCURRENCY, (company): Promise<GovernanceCompanyListRow> =>
    getCompanyGovernanceSummary(company, counts?.get(company.id)).catch((error: unknown) => {
      if (isTimeLimit(error)) return unknownGovernanceSummary(company)
      throw error
    }))
}

export async function requireCompanyOperationalForWrites(companyId: string): Promise<CompanyRow> {
  const company = await getCompanyById(companyId)

  if (!company) {
    throw new Error('Bolaget hittades inte.')
  }

  if (!isCompanyOperationalForWrites(company.status)) {
    const copy = getCompanyStatusCopy(company.status)
    throw new Error(`${copy.label}: ny drift är blockerad för bolaget. Historik kan fortfarande läsas.`)
  }

  return company
}

export async function logTenantGovernanceEvent(input: {
  action: GovernanceEventAction
  actorUserId: string | null
  companyId?: string | null
  targetUserId?: string | null
  reason?: string | null
  metadata?: Record<string, unknown>
}) {
  const metadata = input.metadata ?? {}

  try {
    await supabaseService.from('tenant_governance_events').insert({
      company_id: input.companyId ?? null,
      target_user_id: input.targetUserId ?? null,
      actor_user_id: input.actorUserId,
      action: input.action,
      reason: input.reason ?? null,
      metadata,
    })
  } catch {
    // Do not block the operational action if the optional governance table is not deployed yet.
  }

  try {
    await supabaseService.from('audit_logs').insert({
      actor_user_id: input.actorUserId,
      company_id: input.companyId ?? null,
      entity_type: input.targetUserId ? 'user' : 'company',
      entity_id: input.targetUserId ?? input.companyId ?? null,
      action: input.action,
      new_values: {
        reason: input.reason ?? null,
        ...metadata,
      },
    })
  } catch {
    // Older installs may not have the same audit_logs shape. Governance event above remains source of truth.
  }
}

type RawCompanyMembership = {
  membershipId: string
  companyId: string
  userId: string
  membershipRole: string
  roleKey: string | null
  status: string
  invitedEmail: string | null
  invitedAt: string | null
  acceptedAt: string | null
  disabledAt: string | null
  removedAt: string | null
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null
}

function chunkStrings(values: string[], size: number): string[][] {
  const chunks: string[][] = []
  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size))
  }
  return chunks
}

async function loadAuthEmailsById(userIds: string[]): Promise<Map<string, { email: string | null; status: 'auth_ok' | 'missing_auth_user' | 'auth_lookup_failed' }>> {
  const authEmailById = new Map<string, { email: string | null; status: 'auth_ok' | 'missing_auth_user' | 'auth_lookup_failed' }>()
  const uniqueIds = Array.from(new Set(userIds.filter((value) => value.length > 0 && !value.includes('@'))))

  for (const idChunk of chunkStrings(uniqueIds, 10)) {
    await mapWithConcurrency(idChunk, 6, async (userId) => {
        try {
          const { data, error } = await supabaseService.auth.admin.getUserById(userId)
          if (!error && data.user?.id) {
            authEmailById.set(userId, { email: data.user.email ?? null, status: 'auth_ok' })
          } else {
            authEmailById.set(userId, { email: null, status: 'missing_auth_user' })
          }
        } catch {
          authEmailById.set(userId, { email: null, status: 'auth_lookup_failed' })
        }
      })
  }

  return authEmailById
}

function normalizeMembershipRole(row: Record<string, unknown>): string {
  const direct = stringOrNull(row.membership_role)
  if (direct) return direct

  const legacyRole = stringOrNull(row.role)
  if (!legacyRole) return 'member'
  if (legacyRole === 'company_admin') return 'admin'
  if (legacyRole === 'operations_manager' || legacyRole === 'operations_agent') return 'operations'
  if (legacyRole === 'customer_service_agent' || legacyRole === 'support') return 'support'
  if (legacyRole === 'finance_readonly' || legacyRole === 'executive_readonly') return 'viewer'
  return legacyRole
}

function normalizeRoleKeyFromMembership(row: Record<string, unknown>): string | null {
  const direct = stringOrNull(row.role_key)
  if (direct) return direct

  const legacyRole = stringOrNull(row.role)
  if (!legacyRole) return null
  if (legacyRole === 'owner' || legacyRole === 'admin' || legacyRole === 'company_admin') return 'company_admin'
  if (legacyRole === 'operations') return 'operations_manager'
  if (legacyRole === 'support' || legacyRole === 'customer_service') return 'customer_service_agent'
  if (legacyRole === 'finance') return 'finance_readonly'
  return legacyRole
}

function normalizeCompanyMembershipRow(row: Record<string, unknown>): RawCompanyMembership {
  const membershipId = String(row.id ?? `${row.company_id ?? 'company'}-${row.user_id ?? row.invited_email ?? 'unknown'}`)
  const userId = String(row.user_id ?? row.invited_user_id ?? row.email ?? row.invited_email ?? membershipId)

  return {
    membershipId,
    companyId: String(row.company_id ?? ''),
    userId,
    membershipRole: normalizeMembershipRole(row),
    roleKey: normalizeRoleKeyFromMembership(row),
    status: String(row.status ?? 'active'),
    invitedEmail: stringOrNull(row.invited_email) ?? stringOrNull(row.email),
    invitedAt: stringOrNull(row.invited_at) ?? stringOrNull(row.created_at),
    acceptedAt: stringOrNull(row.accepted_at) ?? stringOrNull(row.joined_at) ?? stringOrNull(row.created_at),
    disabledAt: stringOrNull(row.disabled_at),
    removedAt: stringOrNull(row.removed_at),
  }
}

async function loadCompanyMembershipRows(companyId: string): Promise<RawCompanyMembership[]> {
  const attempts = [
    {
      select: 'id, company_id, user_id, membership_role, role_key, status, invited_email, invited_at, accepted_at, disabled_at, removed_at',
      orderColumn: 'invited_at',
    },
    {
      select: 'id, company_id, user_id, membership_role, status, invited_at, accepted_at',
      orderColumn: 'invited_at',
    },
    {
      select: 'id, company_id, user_id, role, status, created_at, updated_at',
      orderColumn: 'created_at',
    },
    {
      select: 'id, company_id, user_id, role',
      orderColumn: null,
    },
  ]

  let lastError: unknown = null

  for (const attempt of attempts) {
    let query = supabaseService
      .from('company_memberships')
      .select(attempt.select)
      .eq('company_id', companyId)

    if (attempt.orderColumn) {
      query = query.order(attempt.orderColumn, { ascending: false })
    }

    const { data, error } = await query
    if (!error) {
      return withoutSystemAccounts((data ?? []) as unknown as Array<Record<string, unknown> & { user_id?: string | null }>).map(normalizeCompanyMembershipRow)
    }

    lastError = error
  }

  // Some older installs had invitations but no stable membership query shape. Do not let the
  // superadmin users page crash; show pending invitations as rows instead.
  try {
    const { data, error } = await supabaseService
      .from('company_invitations')
      .select('id, company_id, invited_user_id, invited_email, email, role_key, membership_role, status, created_at, accepted_at')
      .eq('company_id', companyId)
      .order('created_at', { ascending: false })

    if (!error) return ((data ?? []) as unknown as Array<Record<string, unknown>>).map(normalizeCompanyMembershipRow)
  } catch {
    // Keep throwing the original membership error below.
  }

  throw lastError
}

export async function listCompanyUsersForGovernance(companyId: string): Promise<CompanyUserGovernanceRow[]> {
  const memberships = await loadCompanyMembershipRows(companyId)
  const userIds = memberships
    .map((row) => row.userId)
    .filter((value) => value.length > 0 && !value.includes('@'))

  const profileById = new Map<string, { email: string | null; fullName: string | null; userStatus: UserOperationalStatus | null }>()

  if (userIds.length > 0) {
    const profileAttempts = [
      'id, email, full_name, user_status',
      'id, email, full_name',
      'id, email',
    ]

    // query-loop-budget: bounded-schema-fallback max=3
    for (const select of profileAttempts) {
      try {
        const { data, error } = await supabaseService
          .from('user_profiles')
          .select(select)
          .in('id', userIds)

        if (error) continue

        for (const profile of ((data ?? []) as unknown as Array<Record<string, unknown>>)) {
          profileById.set(String(profile.id), {
            email: stringOrNull(profile.email),
            fullName: stringOrNull(profile.full_name),
            userStatus: typeof profile.user_status === 'string' ? (profile.user_status as UserOperationalStatus) : null,
          })
        }
        break
      } catch {
        // Try next profile shape.
      }
    }
  }

  const authLookupIds = userIds
  const authEmailById = authLookupIds.length > 0
    ? await loadAuthEmailsById(authLookupIds)
    : new Map<string, { email: string | null; status: 'auth_ok' | 'missing_auth_user' | 'auth_lookup_failed' }>()

  return memberships.map((row) => {
    const profile = profileById.get(row.userId)
    return {
      ...row,
      email: profile?.email ?? authEmailById.get(row.userId)?.email ?? row.invitedEmail,
      fullName: profile?.fullName ?? null,
      userStatus: profile?.userStatus ?? null,
      authStatus: row.userId.includes('@') ? 'missing_auth_user' : (authEmailById.get(row.userId)?.status ?? (profile?.email ? 'auth_ok' : 'auth_lookup_failed')),
      authEmail: authEmailById.get(row.userId)?.email ?? null,
    }
  })
}
