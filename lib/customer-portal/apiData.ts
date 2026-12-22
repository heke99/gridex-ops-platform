import { ApiInputError } from '@/lib/api/strictRequest'
import { withCurrentRenewalPrice } from '@/lib/billing/renewedContractTerms'
import { supabaseService } from '@/lib/supabase/service'
import { meterValueWithinSupply, readCustomerSupplyWindows, supplyWindowBounds } from '@/lib/customer-portal/consumptionAccess'
import { listFormerSupplyPoints, takenOverSiteIds } from '@/lib/customer-portal/formerSupplyPoints'
import { requirePortalRetentionAccess } from '@/lib/ediel/retention/customerRecordClasses'
import { isMissingPortalSchemaError } from '@/lib/customer-portal/customerResolver'
import { PlatformSchemaNotReadyError } from '@/lib/platform/schemaReadiness'
import { PORTAL_PUBLISHED_INVOICE_STATUSES } from '@/lib/customer-portal/format'
import { withInvoiceCreditTotals } from '@/lib/customer-portal/invoiceCreditTotals'
import {
  buildPortalDatabasePage,
  decodePortalCursor,
  PortalCursorError,
  portalPageLimit,
} from '@/lib/customer-portal/keysetPagination'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { publicReference } from '@/lib/integrations/publicReferences'
import { portalReferenceLinksFromRows, type PortalReferenceLinks } from '@/lib/customer-portal/publicDto'

const PORTAL_BUNDLE_ROUTE = '/api/v1/customer/portal-bundle'
const bundleRetentionCheck = Symbol('bundleRetentionCheck')

export type PortalCustomerContext = {
  companyId: string
  customerId: string
  externalCustomerId: string | null
  customerNumber: string | null
  provider: string
  readonly [bundleRetentionCheck]?: () => Promise<void>
}

export function isMissingSchemaError(error: unknown): boolean {
  return isMissingPortalSchemaError(error)
}

export function portalContextFromResolved(input: {
  companyId: string
  customerId: string
  externalCustomerId?: string | null
  customerNumber?: string | null
  provider?: string | null
}): PortalCustomerContext {
  return {
    companyId: input.companyId,
    customerId: input.customerId,
    externalCustomerId: input.externalCustomerId ?? null,
    customerNumber: input.customerNumber ?? null,
    provider: input.provider ?? 'tenant_portal',
  }
}

/** A new Bundle request owns one lazy retention verification for its sections. */
export function portalBundleContextFromResolved(input: Parameters<typeof portalContextFromResolved>[0]): PortalCustomerContext {
  const context = portalContextFromResolved(input)
  let check: Promise<void> | undefined
  return Object.freeze({
    ...context,
    [bundleRetentionCheck]: () => {
      check ??= requirePortalRetentionAccess(context)
      return check
    },
  })
}

export function shouldLogPortalAccess(route: string): boolean {
  return route !== '/api/v1/customer/portal-bundle'
}

type PortalAccess = {
  context: PortalCustomerContext
  route: string
  action: string
  metadata?: Record<string, unknown>
}

async function writePortalAccess(input: PortalAccess) {
  // portal-bundle emits one request-level access log through externalApi.ts.
  // Suppress per-section rows here to avoid 10+ redundant DB roundtrips while
  // preserving standalone endpoint audit behavior unchanged.
  if (!shouldLogPortalAccess(input.route)) return

  await supabaseService.from('customer_portal_api_access_logs').insert({
    company_id: input.context.companyId,
    customer_id: input.context.customerId,
    external_customer_id: input.context.externalCustomerId,
    route: input.route,
    action: input.action,
    metadata: {
      customer_number: input.context.customerNumber,
      ...(input.metadata ?? {}),
    },
  }).then(() => null)
}

async function logPortalAccess(input: PortalAccess) {
  const sharedCheck = input.route === PORTAL_BUNDLE_ROUTE ? input.context[bundleRetentionCheck]?.() : undefined
  await (sharedCheck ?? requirePortalRetentionAccess(input.context))
  await writePortalAccess(input)
}

async function readWithPortalAccessOutcome<T>(input: PortalAccess, read: () => Promise<T>): Promise<T> {
  let outcome: 'succeeded' | 'failed' = 'failed'
  try {
    const result = await read()
    outcome = 'succeeded'
    return result
  } finally {
    await writePortalAccess({ ...input, metadata: { ...input.metadata, outcome } }).catch(() => undefined)
  }
}

const CONTRACT_SELECT = [
  'id',
  'customer_contract_reference',
  'customer_id',
  'site_id',
  'customer_site_id',
  'metering_point_id',
  'status',
  'contract_number',
  'contract_name',
  'contract_type',
  'energy_direction',
  'auto_renew_enabled',
  'source_type',
  'starts_at',
  'expected_start_at',
  'requested_start_date',
  'requested_start_mode',
  'calculated_earliest_start_date',
  'confirmed_start_date',
  'confirmed_start_at',
  'actual_start_date',
  'actual_start_at',
  'ends_at',
  'signed_at',
  'withdrawal_deadline_at',
  'public_contract_offer_id',
  'offer_reference',
  'signature_snapshot_sha256',
  'legal_versions_snapshot',
  'price_plan_id',
  'price_plan_version_id',
  'contract_price_snapshot_id',
  'price_area_used',
  'grid_area_code_used',
  'resolution_status',
  'monthly_fee_sek',
  'invoice_fee_sek',
  'start_fee_sek',
  'admin_fee_sek',
  'break_fee_sek',
  'markup_ore_per_kwh',
  'spot_markup_ore_per_kwh',
  'variable_fee_ore_per_kwh',
  'fixed_price_ore_per_kwh',
  'green_fee_mode',
  'green_fee_value',
  'binding_months',
  'notice_months',
  'terms_version',
  'metadata',
  'created_at',
].join(',')

const CONTRACT_LEGACY_SELECT = [
  'id',
  'customer_id',
  'site_id',
  'metering_point_id',
  'status',
  'contract_number',
  'contract_name',
  'contract_type',
  'starts_at',
  'ends_at',
  'signed_at',
  'monthly_fee_sek',
  'invoice_fee_sek',
  'start_fee_sek',
  'admin_fee_sek',
  'break_fee_sek',
  'spot_markup_ore_per_kwh',
  'variable_fee_ore_per_kwh',
  'fixed_price_ore_per_kwh',
  'green_fee_mode',
  'green_fee_value',
  'binding_months',
  'notice_months',
  'created_at',
].join(',')

const CONTRACT_SELECTS = [
  `${CONTRACT_SELECT},notice_days`,
  CONTRACT_SELECT,
  `${CONTRACT_LEGACY_SELECT},energy_direction,auto_renew_enabled`,
  CONTRACT_LEGACY_SELECT,
]

type ListResult = { data: Array<Record<string, unknown>> | null; error: unknown | null }
type PortalListQuery = () => Promise<ListResult>

export type PortalDatabasePageInput = {
  limit?: number | null
  cursor?: string | null
}

async function portalTablePage(input: {
  context: PortalCustomerContext
  resource: string
  table: string
  selects: string[]
  orderColumn: string
  /** The order column is NOT NULL, so the default DESC order matches its keyset index. */
  orderColumnNotNull?: boolean
  page: PortalDatabasePageInput
  statuses?: readonly string[]
  /** Only these ids (a filtered history, AVT-100); the cursor is bound to the filter through resource. */
  ids?: readonly string[]
}) {
  const limit = portalPageLimit(input.page.limit)
  let cursor: ReturnType<typeof decodePortalCursor>
  try {
    cursor = decodePortalCursor({
      cursor: input.page.cursor,
      companyId: input.context.companyId,
      customerId: input.context.customerId,
      resource: input.resource,
    })
  } catch (error) {
    if (!(error instanceof PortalCursorError)) throw error
    throw new ApiInputError('Ogiltig sidmarkör.', error.code, error.status, error.field)
  }
  const rows = await listWithSchemaFallback(input.selects.map((select) => async () => {
    let query = supabaseService
      .from(input.table)
      .select(select)
      .eq('company_id', input.context.companyId)
      .eq('customer_id', input.context.customerId)
    if (input.statuses) query = query.in('status', input.statuses)
    if (input.ids) query = query.in('id', input.ids)
    if (cursor) {
      // The redundant upper bound lets Postgres start the index range at the cursor.
      query = query.lte(input.orderColumn, cursor.orderValue).or(
        `${input.orderColumn}.lt.${cursor.orderValue},and(${input.orderColumn}.eq.${cursor.orderValue},id.lt.${cursor.id})`,
      )
    }
    return await query
      .order(input.orderColumn, input.orderColumnNotNull ? { ascending: false } : { ascending: false, nullsFirst: false })
      .order('id', { ascending: false })
      .limit(limit + 1) as ListResult
  }))
  return buildPortalDatabasePage(rows, {
    limit,
    companyId: input.context.companyId,
    customerId: input.context.customerId,
    resource: input.resource,
    orderColumn: input.orderColumn,
  })
}

export function portalQueryErrorMetadata(error: unknown): Record<string, unknown> {
  const maybe = error as { code?: string; message?: string; details?: string; hint?: string } | null
  return {
    code: maybe?.code ?? null,
    message: maybe?.message ?? String(error ?? 'unknown_error'),
    details: maybe?.details ?? null,
    hint: maybe?.hint ?? null,
  }
}

// Clamps an optional caller-provided section limit to a safe range. When no
// limit is supplied the section keeps its existing default so the default
// portal-bundle response shape and size remain unchanged.
export function clampSectionLimit(limit: number | null | undefined, fallback: number, max = 500): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) return fallback
  return Math.min(Math.max(Math.trunc(limit), 1), max)
}

async function listWithSchemaFallback(queries: PortalListQuery[]): Promise<Array<Record<string, unknown>>> {
  let lastSchemaError: unknown = null
  for (const query of queries) {
    const result = await query()
    if (!result.error) return result.data ?? []
    if (!isMissingSchemaError(result.error)) throw result.error
    lastSchemaError = result.error
  }
  throw new PlatformSchemaNotReadyError(
    'Kundportalens kanoniska läsmodell saknas eller är inte synkad.',
    portalQueryErrorMetadata(lastSchemaError),
  )
}

export async function listPortalContracts(context: PortalCustomerContext, route = '/api/v1/customer/contracts') {
  await logPortalAccess({ context, route, action: 'read_contracts' })
  return withCurrentRenewalPrice(context.companyId, await listWithSchemaFallback(CONTRACT_SELECTS.map(select => async () => await supabaseService
    .from('customer_contracts')
    .select(select)
    .eq('company_id', context.companyId)
    .eq('customer_id', context.customerId)
    .order('created_at', { ascending: false })
    .limit(100) as ListResult)))
}

export async function listPortalContractsPage(
  context: PortalCustomerContext,
  page: PortalDatabasePageInput,
  route = '/api/v1/customer/contracts',
  links?: PortalReferenceLinks,
  facilityReference?: string | null,
) {
  await logPortalAccess({ context, route, action: 'read_contracts_page' })
  // AVT-100: one facility's contract history, paged like the whole list.
  // The facility is named by its stored reference (GET /sites) or by the
  // derived reference of the website application answer.
  let ids: string[] | undefined
  let resource = 'contracts'
  if (facilityReference) {
    if (!links) throw new Error('portal_reference_links_required')
    const site = resolvePortalFacility(links, facilityReference)
    if (!site) throw new ApiInputError('Anläggningen saknas.', 'facility_not_found', 404, 'facility_reference')
    ids = links.contracts.filter((contract) => contract.siteId === site.id).map((contract) => contract.id)
    resource = `contracts:facility:${site.id}`
  }
  const found = await portalTablePage({
    context, page, resource, table: 'customer_contracts',
    selects: CONTRACT_SELECTS, orderColumn: 'created_at', ids,
  })
  return { ...found, items: await withCurrentRenewalPrice(context.companyId, found.items) }
}

/** A facility of the links by its stored or its derived public reference. */
export function resolvePortalFacility(links: PortalReferenceLinks, reference: string): { id: string } | null {
  const wanted = reference.trim()
  return links.sites.find((site) => site.reference === wanted
    || publicReference('facility', links.companyId, site.id) === wanted) ?? null
}

const REFERENCE_LINK_LIMIT = 1000

/**
 * AVT-087 / AVT-090: the stored references of the customer's contracts and
 * facilities in the company. Two bounded reads through tenantSelect; a schema
 * without the reference columns falls back to the derived references, the same
 * as GET /contracts and GET /sites.
 */
export async function loadPortalReferenceLinks(context: PortalCustomerContext): Promise<PortalReferenceLinks> {
  const read = async (table: string, selects: string[]) => listWithSchemaFallback(selects.map((select) => async () =>
    await tenantSelect(context.companyId, table, select)
      .eq('customer_id', context.customerId)
      .order('created_at', { ascending: false })
      .limit(REFERENCE_LINK_LIMIT) as ListResult))
  const [contracts, sites] = await Promise.all([
    read('customer_contracts', ['id,customer_id,customer_contract_reference,customer_site_id,site_id', 'id,customer_id,site_id']),
    read('customer_sites', ['id,customer_id,facility_reference', 'id,customer_id']),
  ])
  const own = (row: Record<string, unknown>) => row.customer_id === context.customerId
  return portalReferenceLinksFromRows(context.companyId, context.customerId, contracts.filter(own), sites.filter(own))
}

const SITE_SELECT = 'id,facility_reference,customer_id,status,site_name,facility_id,normalized_facility_id,site_type,street,postal_code,city,country,price_area_code,grid_area_code,grid_owner_id,resolution_status,move_in_date,move_out_date,annual_consumption_kwh,metadata,created_at'
const SITE_LEGACY_SELECT = 'id,customer_id,status,site_name,facility_id,site_type,street,postal_code,city,country,price_area_code,grid_owner_id,move_in_date,move_out_date,annual_consumption_kwh,created_at'
const SITE_MINIMAL_SELECT = 'id,customer_id,status,site_name,facility_id,street,postal_code,city,country,price_area_code,created_at'
// Keep the richest compatible projection when only care_of is missing.
// former_facility_id: a customer whose facility has been taken over keeps the ID of the own facility.
const SITE_SELECTS = [SITE_SELECT, SITE_LEGACY_SELECT, SITE_MINIMAL_SELECT]
  .flatMap((select) => [`${select},former_facility_id,care_of`, `${select},former_facility_id`, `${select},care_of`, select])

export async function listPortalSites(context: PortalCustomerContext, route = '/api/v1/customer/sites') {
  await logPortalAccess({ context, route, action: 'read_sites' })
  return listWithSchemaFallback(SITE_SELECTS.map((select) => async () =>
    await supabaseService
      .from('customer_sites')
      .select(select)
      .eq('company_id', context.companyId)
      .eq('customer_id', context.customerId)
      .order('created_at', { ascending: false })
      .limit(100) as ListResult,
  ))
}

export async function listPortalSitesPage(
  context: PortalCustomerContext,
  page: PortalDatabasePageInput,
  route = '/api/v1/customer/sites',
) {
  await logPortalAccess({ context, route, action: 'read_sites_page' })
  return portalTablePage({
    context, page, resource: 'sites', table: 'customer_sites',
    selects: SITE_SELECTS, orderColumn: 'created_at',
  })
}

const WEBSITE_APPLICATION_SELECT = 'id,customer_site_id,metering_point_id,contract_id,status,grid_area_code,price_area_code,resolution_status,facility_data_verified_at,created_at,updated_at'
const WEBSITE_APPLICATION_MINIMAL_SELECT = 'id,customer_site_id,metering_point_id,contract_id,status,created_at,updated_at'

export async function listPortalWebsiteApplications(context: PortalCustomerContext, route = '/api/v1/customer/portal-bundle') {
  await logPortalAccess({ context, route, action: 'read_website_applications' })
  return listWithSchemaFallback([
    async () => await supabaseService
      .from('website_customer_applications')
      .select(WEBSITE_APPLICATION_SELECT)
      .eq('company_id', context.companyId)
      .eq('customer_id', context.customerId)
      .order('created_at', { ascending: false })
      .limit(20) as ListResult,
    async () => await supabaseService
      .from('website_customer_applications')
      .select(WEBSITE_APPLICATION_MINIMAL_SELECT)
      .eq('company_id', context.companyId)
      .eq('customer_id', context.customerId)
      .order('created_at', { ascending: false })
      .limit(20) as ListResult,
  ])
}

// company_id and customer_id are filtered on in every projection, so each schema has them.
const METERING_VALUES_SELECT = 'id,company_id,customer_id,customer_site_id,site_id,metering_point_id,facility_id,price_area,grid_area,period_start,period_end,resolution,quantity_kwh,quality_status,source_type,status,direction,created_at'
const METERING_VALUES_LEGACY_SELECT = 'id,company_id,customer_id,metering_point_id,customer_site_id,facility_id,price_area,period_start,period_end,quantity_kwh,resolution,status,created_at'
const METERING_VALUES_MINIMAL_SELECT = 'id,company_id,customer_id,metering_point_id,period_start,period_end,quantity_kwh,status,created_at'

export async function listPortalMeteringValues(context: PortalCustomerContext, route = '/api/v1/customer/metering-values', limit?: number | null) {
  await logPortalAccess({ context, route, action: 'read_metering_values' })
  const rowLimit = clampSectionLimit(limit, 500)
  const projections = [METERING_VALUES_SELECT, METERING_VALUES_LEGACY_SELECT, METERING_VALUES_MINIMAL_SELECT]
  const scope = { companyId: context.companyId, customerId: context.customerId }
  // A value is stored under the point's owner; the customer sees it only within its own deliveries.
  // The windows bound the query first, so the row limit is spent on the customer's own candidates.
  const windows = await readCustomerSupplyWindows(scope)
  const bounds = supplyWindowBounds(windows)
  if (!bounds) return []
  const rows = await listWithSchemaFallback(projections.map(columns => async () => {
    let query = supabaseService
      .from('normalized_metering_values')
      .select(columns)
      .eq('company_id', context.companyId)
      .eq('customer_id', context.customerId)
      .eq('revision_status', 'current')
      .gte('period_start', bounds.from)
    if (bounds.to) query = query.lt('period_start', bounds.to)
    return await query
      .order('period_start', { ascending: false })
      .limit(rowLimit) as ListResult
  }))
  return rows.filter(row => meterValueWithinSupply(scope, row, windows))
}

// Public projection (API-161): only the columns publicPortalInvoice maps.
const CUSTOMER_INVOICE_PUBLIC_LEGACY_SELECT = [
  'id', 'invoice_reference', 'invoice_number', 'period_start', 'period_end',
  'amount_ex_vat', 'vat_amount', 'amount_inc_vat', 'currency', 'due_date', 'issued_at',
  'paid_at', 'status', 'created_at',
].join(',')
const CUSTOMER_INVOICE_PUBLIC_SELECT = `${CUSTOMER_INVOICE_PUBLIC_LEGACY_SELECT},partner_invoice_reference,total_kwh`
// The detail route additionally needs source_system to hide price-series test PDFs.
const CUSTOMER_INVOICE_PUBLIC_DETAIL_SELECT = `${CUSTOMER_INVOICE_PUBLIC_SELECT},source_system`

export async function listPortalInvoices(context: PortalCustomerContext, route = '/api/v1/customer/invoices') {
  await logPortalAccess({ context, route, action: 'read_invoices' })

  const invoices = await listWithSchemaFallback([
    async () => await supabaseService
      .from('customer_invoices')
      .select(CUSTOMER_INVOICE_PUBLIC_SELECT)
      .eq('company_id', context.companyId)
      .eq('customer_id', context.customerId)
      .in('status', PORTAL_PUBLISHED_INVOICE_STATUSES)
      .order('period_start', { ascending: false, nullsFirst: false })
      .limit(100) as ListResult,
    async () => await supabaseService
      .from('customer_invoices')
      .select(CUSTOMER_INVOICE_PUBLIC_LEGACY_SELECT)
      .eq('company_id', context.companyId)
      .eq('customer_id', context.customerId)
      .in('status', PORTAL_PUBLISHED_INVOICE_STATUSES)
      .order('period_start', { ascending: false, nullsFirst: false })
      .limit(100) as ListResult,
  ])

  return withInvoiceCreditTotals(context.companyId, invoices)
}

export async function listPortalInvoicesPage(
  context: PortalCustomerContext,
  page: PortalDatabasePageInput,
  route = '/api/v1/customer/invoices',
) {
  await logPortalAccess({ context, route, action: 'read_invoices_page' })
  const result = await portalTablePage({
    context, page, resource: 'invoices', table: 'customer_invoices',
    selects: [CUSTOMER_INVOICE_PUBLIC_SELECT, CUSTOMER_INVOICE_PUBLIC_LEGACY_SELECT],
    orderColumn: 'created_at',
    orderColumnNotNull: true,
    statuses: PORTAL_PUBLISHED_INVOICE_STATUSES,
  })
  return { ...result, items: await withInvoiceCreditTotals(context.companyId, result.items) }
}

export async function getPortalInvoiceByReference(
  context: PortalCustomerContext,
  invoiceReference: string,
  route = '/api/v1/customer/invoices/[id]',
) {
  await logPortalAccess({ context, route, action: 'read_invoice', metadata: { invoice_reference: invoiceReference } })
  const result = await supabaseService
    .from('customer_invoices')
    .select(CUSTOMER_INVOICE_PUBLIC_DETAIL_SELECT)
    .eq('company_id', context.companyId)
    .eq('customer_id', context.customerId)
    .eq('invoice_reference', invoiceReference)
    .in('status', PORTAL_PUBLISHED_INVOICE_STATUSES)
    .maybeSingle()
  if (result.error) {
    if (isMissingSchemaError(result.error)) {
      throw new PlatformSchemaNotReadyError('Canonical invoice_reference is not deployed.', portalQueryErrorMetadata(result.error))
    }
    throw result.error
  }
  const invoice = (result.data ?? null) as Record<string, unknown> | null
  if (!invoice) return null
  const [withCredit] = await withInvoiceCreditTotals(context.companyId, [invoice])
  return withCredit
}

const CUSTOMER_INVOICE_SELECT = 'id,invoice_reference,customer_id,agreement_id,contract_id,customer_contract_id,billing_underlay_id,invoice_export_item_id,canonical_export_item_id,partner_export_id,partner_invoice_reference,invoice_number,period_start,period_end,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,currency,due_date,issued_at,paid_at,status,pdf_url,source_system,metadata,created_at'
const CUSTOMER_INVOICE_MINIMAL_SELECT = 'id,invoice_reference,customer_id,invoice_number,period_start,period_end,amount_ex_vat,vat_amount,amount_inc_vat,currency,due_date,issued_at,paid_at,status,pdf_url,created_at'

export async function getPortalInvoice(context: PortalCustomerContext, invoiceId: string, route = '/api/v1/customer/invoices/[id]') {
  await logPortalAccess({ context, route, action: 'read_invoice', metadata: { invoice_id: invoiceId } })

  const invoices = await listWithSchemaFallback([
    async () => await supabaseService
      .from('customer_invoices')
      .select(CUSTOMER_INVOICE_SELECT)
      .eq('company_id', context.companyId)
      .eq('customer_id', context.customerId)
      .eq('id', invoiceId)
      .in('status', PORTAL_PUBLISHED_INVOICE_STATUSES)
      .limit(1) as ListResult,
    async () => await supabaseService
      .from('customer_invoices')
      .select(CUSTOMER_INVOICE_MINIMAL_SELECT)
      .eq('company_id', context.companyId)
      .eq('customer_id', context.customerId)
      .eq('id', invoiceId)
      .in('status', PORTAL_PUBLISHED_INVOICE_STATUSES)
      .limit(1) as ListResult,
  ])
  return invoices[0] ?? null
}

const DOCUMENT_SELECT = 'id,document_type,title,file_name,mime_type,file_size_bytes,status,public_url,source_system,source,power_of_attorney_id,customer_site_id,metering_point_id,contract_id,customer_contract_id,document_version,created_at'
const DOCUMENT_LEGACY_SELECT = 'id,document_type,title,file_name,mime_type,file_size_bytes,public_url,source_system,power_of_attorney_id,created_at'
const DOCUMENT_MINIMAL_SELECT = 'id,document_type,title,file_name,power_of_attorney_id,created_at'
const AUTH_DOCUMENT_SELECT = 'id,document_type,status,title,file_name,mime_type,file_size_bytes,reference,power_of_attorney_id,customer_contract_id,metering_point_id,uploaded_at,created_at'

export async function listPortalDocuments(context: PortalCustomerContext, route = '/api/v1/customer/documents', limit?: number | null) {
  await logPortalAccess({ context, route, action: 'read_documents' })
  const rowLimit = clampSectionLimit(limit, 100)
  const customerDocuments = await listWithSchemaFallback([
    async () => await supabaseService
      .from('customer_documents')
      .select(DOCUMENT_SELECT)
      .eq('company_id', context.companyId)
      .eq('customer_id', context.customerId)
      .order('created_at', { ascending: false })
      .limit(rowLimit) as ListResult,
    async () => await supabaseService
      .from('customer_documents')
      .select(DOCUMENT_LEGACY_SELECT)
      .eq('company_id', context.companyId)
      .eq('customer_id', context.customerId)
      .order('created_at', { ascending: false })
      .limit(rowLimit) as ListResult,
    async () => await supabaseService
      .from('customer_documents')
      .select(DOCUMENT_MINIMAL_SELECT)
      .eq('company_id', context.companyId)
      .eq('customer_id', context.customerId)
      .order('created_at', { ascending: false })
      .limit(rowLimit) as ListResult,
  ])

  const authorizationDocuments = await listWithSchemaFallback([
    async () => await supabaseService
      .from('customer_authorization_documents')
      .select(AUTH_DOCUMENT_SELECT)
      .eq('company_id', context.companyId)
      .eq('customer_id', context.customerId)
      .neq('status', 'archived')
      .order('created_at', { ascending: false })
      .limit(rowLimit) as ListResult,
  ])

  const normalizedAuthorizationDocuments: Array<Record<string, unknown>> = authorizationDocuments.map((row) => ({
    ...row,
    source_system: row.source_system ?? 'customer_authorization_documents',
    source: row.source ?? 'customer_authorization_documents',
    public_url: row.public_url ?? null,
  }))

  const documents: Array<Record<string, unknown>> = [
    ...customerDocuments,
    ...normalizedAuthorizationDocuments,
  ]

  const seen = new Set<string>()
  return documents
    .filter((row) => {
      const id = String(row.id ?? '')
      const key = String(row.power_of_attorney_id ?? id)
      if (key && seen.has(key)) return false
      if (key) seen.add(key)
      return true
    })
    .sort((a, b) => String(b.created_at ?? b.uploaded_at ?? '').localeCompare(String(a.created_at ?? a.uploaded_at ?? '')))
}

export async function listPortalDocumentsPage(
  context: PortalCustomerContext,
  page: PortalDatabasePageInput,
  route = '/api/v1/customer/documents',
) {
  await requirePortalRetentionAccess(context)
  const limit = portalPageLimit(page.limit)
  const cursor = decodePortalCursor({
    cursor: page.cursor, companyId: context.companyId, customerId: context.customerId, resource: 'documents',
  })
  return readWithPortalAccessOutcome({ context, route, action: 'read_documents_page' }, async () => {
    const { data, error } = await supabaseService.rpc('portal_customer_documents_page_v1', {
      p_company_id: context.companyId,
      p_customer_id: context.customerId,
      p_cursor_created_at: cursor?.orderValue ?? null,
      p_cursor_source_rank: cursor?.sourceRank ?? null,
      p_cursor_id: cursor?.id ?? null,
      p_limit: limit + 1,
    })
    if (error) throw new PlatformSchemaNotReadyError('Canonical document pagination is unavailable.', portalQueryErrorMetadata(error))
    return buildPortalDatabasePage((data ?? []) as unknown as Array<Record<string, unknown>>, {
      limit, companyId: context.companyId, customerId: context.customerId,
      resource: 'documents', orderColumn: 'created_at', sourceRankColumn: 'source_rank',
    })
  })
}

const DOCUMENT_CANONICAL_RESOURCE = 'documents:canonical-v2'

export async function listCompatiblePortalDocuments(
  context: PortalCustomerContext,
  page: PortalDatabasePageInput,
  startCanonical: boolean,
) {
  if (!page.cursor && !startCanonical) return listPortalDocumentsPage(context, page)
  let cursor
  try {
    cursor = decodePortalCursor({
      cursor: page.cursor, companyId: context.companyId, customerId: context.customerId,
      resource: DOCUMENT_CANONICAL_RESOURCE,
    })
  } catch (error) {
    if (error instanceof PortalCursorError) {
      return listPortalDocumentsPage(context, page)
    }
    throw error
  }
  await requirePortalRetentionAccess(context)
  const limit = portalPageLimit(page.limit)
  const parameters = {
    p_company_id: context.companyId,
    p_customer_id: context.customerId,
    p_cursor_created_at: cursor?.orderValue ?? null,
    p_cursor_source_rank: cursor?.sourceRank ?? null,
    p_cursor_id: cursor?.id ?? null,
    p_limit: limit + 1,
  }
  return readWithPortalAccessOutcome({ context, route: '/api/v1/customer/documents', action: 'read_documents_page' }, async () => {
    const { data, error } = await supabaseService.rpc('portal_customer_documents_page_v2', parameters)
    if (isPortalDocumentRetentionError(error)) throw error
    if (error || !Array.isArray(data)) {
      throw new PlatformSchemaNotReadyError('Canonical document pagination is unavailable.', portalQueryErrorMetadata(error))
    }
    if (data.length > limit + 1 || data.some(row => !row || typeof row !== 'object' ||
        typeof row.public_reference_source !== 'string' || typeof row.cursor_created_at !== 'string' ||
        typeof row.cursor_id !== 'string' || ![1, 2, 3].includes(row.cursor_source_rank))) {
      throw new PlatformSchemaNotReadyError('Canonical document pagination returned an invalid projection.')
    }
    return buildPortalDatabasePage(data as Record<string, unknown>[], {
      limit, companyId: context.companyId, customerId: context.customerId,
      resource: DOCUMENT_CANONICAL_RESOURCE, orderColumn: 'cursor_created_at',
      sourceRankColumn: 'cursor_source_rank', idColumn: 'cursor_id',
    })
  })
}

function isPortalDocumentRetentionError(error: { message?: string } | null): boolean {
  return error?.message === 'portal_customer_retention_access_revoked'
    || error?.message === 'customer_record_customer_scope_required'
}

export async function readPortalDocumentReferenceAlias(
  context: PortalCustomerContext,
  reference: string,
): Promise<{ kind: 'unmatched' | 'unavailable' | 'ambiguous' } |
           { kind: 'matched'; document: Record<string, unknown> }> {
  await requirePortalRetentionAccess(context)
  const parameters = { p_company_id: context.companyId, p_customer_id: context.customerId, p_public_reference: reference }
  const { data, error } = await supabaseService.rpc('portal_customer_document_reference_v2', parameters)
  if (isPortalDocumentRetentionError(error)) throw error
  if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
    throw new PlatformSchemaNotReadyError('Document reference resolution is unavailable.', portalQueryErrorMetadata(error))
  }
  const payload = data as { kind?: unknown; document?: unknown }
  if (payload.kind === 'matched' && payload.document && typeof payload.document === 'object' && !Array.isArray(payload.document)) {
    await logPortalAccess({ context, route: '/api/v1/customer/documents', action: 'read_document_reference' })
    return { kind: 'matched', document: payload.document as Record<string, unknown> }
  }
  if (payload.kind === 'unmatched' || payload.kind === 'unavailable' || payload.kind === 'ambiguous') return { kind: payload.kind }
  throw new PlatformSchemaNotReadyError('Document reference resolution returned an invalid projection.')
}

const POA_SELECT = 'id,contract_id,customer_site_id,site_id,metering_point_id,scope,status,signed_at,accepted_at,valid_from,valid_to,valid_until,expires_at,revoked_at,legal_text_version_id,scope_summary,created_at'
const POA_SIGNED_SELECT = `${POA_SELECT},signed_scope_snapshot`
const POA_CURRENT_SELECT = 'id,contract_id,customer_site_id,scope,status,accepted_at,valid_until,legal_text_version_id,scope_summary,created_at'
const POA_MINIMAL_SELECT = 'id,contract_id,customer_site_id,scope,status,created_at'

export async function listPortalPowersOfAttorney(context: PortalCustomerContext, route = '/api/v1/customer/powers-of-attorney') {
  await logPortalAccess({ context, route, action: 'read_powers_of_attorney' })
  return listWithSchemaFallback([POA_SIGNED_SELECT, POA_SELECT, POA_CURRENT_SELECT, POA_MINIMAL_SELECT].map(select => async () => await supabaseService
    .from('powers_of_attorney')
    .select(select)
    .eq('company_id', context.companyId)
    .eq('customer_id', context.customerId)
    .order('created_at', { ascending: false })
    .limit(100) as ListResult))
}

export async function listPortalPowersOfAttorneyPage(
  context: PortalCustomerContext,
  page: PortalDatabasePageInput,
  route = '/api/v1/customer/powers-of-attorney',
) {
  await logPortalAccess({ context, route, action: 'read_powers_of_attorney_page' })
  return portalTablePage({
    context, page, resource: 'powers-of-attorney', table: 'powers_of_attorney',
    selects: [POA_SIGNED_SELECT, POA_SELECT, POA_CURRENT_SELECT, POA_MINIMAL_SELECT], orderColumn: 'created_at',
  })
}

const METERING_POINT_SELECT = 'id,customer_id,site_id,customer_site_id,metering_point_id,meter_point_id,ediel_metering_point_id,site_facility_id,status,measurement_type,reading_frequency,grid_owner_id,grid_area_code,price_area_code,start_date,end_date,verification_status,onboarding_status,data_quality_status,created_at'
const METERING_POINT_LEGACY_SELECT = 'id,customer_id,site_id,metering_point_id,meter_point_id,ediel_metering_point_id,site_facility_id,status,measurement_type,reading_frequency,grid_owner_id,price_area_code,start_date,end_date,created_at'
const METERING_POINT_MINIMAL_SELECT = 'id,customer_id,site_id,metering_point_id,meter_point_id,status,price_area_code,created_at'
const SITE_METERING_POINT_PAGE_SIZE = 500
const MAX_SITE_METERING_POINTS = 10_000
const MAX_SITE_METERING_POINT_PAGES = 100

// A partial or inconsistent multi-page read; an ordinary first-read failure keeps its own error.
class SiteMeteringPointsIncompleteError extends Error {}

type MeteringPointPageResult = ListResult & { count: number | null }

async function readCompleteSiteMeteringPoints(
  readPage: (lastId: string | null) => Promise<MeteringPointPageResult>,
): Promise<ListResult> {
  const points: Array<Record<string, unknown>> = []
  let lastId: string | null = null
  let total: number | null = null

  for (let page = 0; page < MAX_SITE_METERING_POINT_PAGES; page += 1) {
    const result = await readPage(lastId)
    if (result.error) {
      if (page === 0) return result // Only the first response can select a legacy projection.
      throw new SiteMeteringPointsIncompleteError('Site metering point page failed after a partial read')
    }

    const { data, count } = result
    if (page === 0 && Array.isArray(data) && data.length === 0 && count === null) {
      return { data: [], error: null }
    }
    if (!Array.isArray(data) || count === null || !Number.isSafeInteger(count) ||
        count < data.length || data.length > SITE_METERING_POINT_PAGE_SIZE) {
      throw new SiteMeteringPointsIncompleteError('Invalid site metering point page')
    }
    total ??= count
    if (total > MAX_SITE_METERING_POINTS || points.length + count !== total) {
      throw new SiteMeteringPointsIncompleteError('Site metering point total is too large or changed during read')
    }

    for (const point of data) {
      const id = point.id
      if (typeof id !== 'string' || !id || (lastId !== null && id <= lastId)) {
        throw new SiteMeteringPointsIncompleteError('Site metering point cursor did not advance')
      }
      lastId = id
      points.push(point)
    }
    if (points.length === total) return { data: points, error: null }
    if (data.length === 0) throw new SiteMeteringPointsIncompleteError('Site metering point page was incomplete')
  }

  throw new SiteMeteringPointsIncompleteError('Site metering point page limit reached')
}

function listMeteringPointsBySites(context: PortalCustomerContext, siteIds: string[]) {
  const idFilter = siteIds.join(',')
  const read = (select: string, hasCustomerSiteId: boolean) => async () => {
    const scopedQuery = (count?: 'exact') => {
      const query = supabaseService.from('metering_points').select(select, count ? { count } : undefined)
        .eq('company_id', context.companyId)
      const linked = hasCustomerSiteId
        ? query.or(`customer_site_id.in.(${idFilter}),and(customer_site_id.is.null,site_id.in.(${idFilter}))`)
        : query.in('site_id', siteIds)
      // Historical rows can inherit the verified site's owner when no point customer is recorded.
      return linked.or(`customer_id.eq.${context.customerId},customer_id.is.null`)
    }
    return readCompleteSiteMeteringPoints(async (lastId) => {
      const query = scopedQuery('exact').order('id', { ascending: true }).limit(SITE_METERING_POINT_PAGE_SIZE)
      return await (lastId === null ? query : query.gt('id', lastId)) as MeteringPointPageResult
    })
  }

  return listWithSchemaFallback([
    read(METERING_POINT_SELECT, true),
    read(`${METERING_POINT_LEGACY_SELECT},customer_site_id`, true),
    read(`${METERING_POINT_MINIMAL_SELECT},customer_site_id`, true),
    read(METERING_POINT_LEGACY_SELECT, false),
    read(METERING_POINT_MINIMAL_SELECT, false),
  ])
}

function listMeteringPointsByCustomer(context: PortalCustomerContext) {
  const read = (select: string) => async () => readCompleteSiteMeteringPoints(async (lastId) => {
    const query = supabaseService.from('metering_points').select(select, { count: 'exact' })
      .eq('company_id', context.companyId)
      .eq('customer_id', context.customerId)
      .order('id', { ascending: true })
      .limit(SITE_METERING_POINT_PAGE_SIZE)
    return await (lastId === null ? query : query.gt('id', lastId)) as MeteringPointPageResult
  })
  return listWithSchemaFallback([
    read(METERING_POINT_SELECT),
    read(METERING_POINT_LEGACY_SELECT),
    read(METERING_POINT_MINIMAL_SELECT),
  ])
}

/** Points the customer still has a supply on although they are registered on the customer who takes over. */
async function withFormerSupplyPoints(context: PortalCustomerContext, sites: Array<Record<string, unknown>>, points: Array<Record<string, unknown>>) {
  const former = await listFormerSupplyPoints({ companyId: context.companyId, customerIds: [context.customerId], siteIds: takenOverSiteIds(sites), columns: METERING_POINT_SELECT })
  const seen = new Set(points.map((point) => point.id))
  return [...points, ...former.filter((point) => !seen.has(point.id))]
}

function incompleteMeteringPointsError(error: unknown): unknown {
  return error instanceof SiteMeteringPointsIncompleteError
    ? new ApiInputError('Mätpunkterna kunde inte hämtas fullständigt. Försök igen.', 'site_metering_points_read_incomplete', 503)
    : error
}

export async function listPortalMeteringPoints(context: PortalCustomerContext, sites: Array<Record<string, unknown>> = [], route = '/api/v1/customer/sites') {
  await logPortalAccess({ context, route, action: 'read_metering_points' })
  const siteIds = sites.map((site) => String(site.id ?? '')).filter(Boolean)
  // A complete, bounded read replaces the former 100-row preview; a partial read fails closed.
  try {
    return siteIds.length === 0
      ? await listMeteringPointsByCustomer(context)
      : await withFormerSupplyPoints(context, sites, await listMeteringPointsBySites(context, siteIds))
  } catch (error) {
    throw incompleteMeteringPointsError(error)
  }
}

export async function listPortalMeteringPointsForSites(
  context: PortalCustomerContext,
  sites: Array<Record<string, unknown>>,
  route = '/api/v1/customer/sites',
) {
  await requirePortalRetentionAccess(context)
  const siteIds = sites.map((site) => String(site.id ?? '')).filter(Boolean)
  if (siteIds.length === 0) return []
  return readWithPortalAccessOutcome({ context, route, action: 'read_metering_points_for_site_page' }, async () => {
    try {
      return await withFormerSupplyPoints(context, sites, await listMeteringPointsBySites(context, siteIds))
    } catch (error) {
      if (!(error instanceof SiteMeteringPointsIncompleteError)) throw error
      // API-154: never return a silently truncated metering point list for a complete site page.
      throw new ApiInputError('Mätpunkterna för anläggningarna kunde inte hämtas fullständigt. Försök igen.', 'site_metering_points_read_incomplete', 503)
    }
  })
}

// Note: the unused createPortalRequest helper (writing customer_portal_requests,
// a table nothing read) was removed. Profile updates / move-outs are recorded
// as customer_portal_completions with linked ops cases.

const LEGAL_ACCEPTANCE_SELECT = 'id,acceptance_type,legal_bundle_version_document_id,legal_module_key,legal_document_version,legal_document_sha256,request_id,trace_id,legal_text_version_id,contract_id,contract_application_id,accepted_at,source,snapshot,metadata,created_at'
const LEGAL_ACCEPTANCE_LEGACY_SELECT = 'id,acceptance_type,legal_text_version_id,contract_id,contract_application_id,accepted_at,snapshot,metadata,created_at'
const LEGAL_ACCEPTANCE_MINIMAL_SELECT = 'id,acceptance_type,accepted_at,metadata,created_at'

export async function listPortalLegalAcceptances(context: PortalCustomerContext, route = '/api/v1/customer/legal-acceptances') {
  await logPortalAccess({ context, route, action: 'read_legal_acceptances' })
  return listWithSchemaFallback([
    async () => await supabaseService
      .from('customer_legal_acceptances')
      .select(LEGAL_ACCEPTANCE_SELECT)
      .eq('company_id', context.companyId)
      .eq('customer_id', context.customerId)
      .order('accepted_at', { ascending: false })
      .limit(100) as ListResult,
    async () => await supabaseService
      .from('customer_legal_acceptances')
      .select(LEGAL_ACCEPTANCE_LEGACY_SELECT)
      .eq('company_id', context.companyId)
      .eq('customer_id', context.customerId)
      .order('accepted_at', { ascending: false })
      .limit(100) as ListResult,
    async () => await supabaseService
      .from('customer_legal_acceptances')
      .select(LEGAL_ACCEPTANCE_MINIMAL_SELECT)
      .eq('company_id', context.companyId)
      .eq('customer_id', context.customerId)
      .order('accepted_at', { ascending: false })
      .limit(100) as ListResult,
  ])
}

export async function listPortalLegalAcceptancesPage(
  context: PortalCustomerContext,
  page: PortalDatabasePageInput,
  route = '/api/v1/customer/legal-acceptances',
) {
  await logPortalAccess({ context, route, action: 'read_legal_acceptances_page' })
  return portalTablePage({
    context, page, resource: 'legal-acceptances', table: 'customer_legal_acceptances',
    selects: [LEGAL_ACCEPTANCE_SELECT, LEGAL_ACCEPTANCE_LEGACY_SELECT, LEGAL_ACCEPTANCE_MINIMAL_SELECT],
    orderColumn: 'accepted_at',
    orderColumnNotNull: true,
  })
}

const EVENT_SELECT = 'id,event_type,source,payload,metadata,occurred_at,created_at'
const EVENT_LEGACY_SELECT = 'id,event_type,payload,metadata,created_at'
const DOMAIN_EVENT_SELECT = 'id,event_type,source,payload,occurred_at,created_at'

export async function listPortalEvents(context: PortalCustomerContext, route = '/api/v1/customer/events', limit?: number | null) {
  await logPortalAccess({ context, route, action: 'read_events' })
  const rowLimit = clampSectionLimit(limit, 100)
  const customerEvents = await listWithSchemaFallback([
    async () => await supabaseService
      .from('customer_events')
      .select(EVENT_SELECT)
      .eq('company_id', context.companyId)
      .eq('customer_id', context.customerId)
      .order('occurred_at', { ascending: false })
      .limit(rowLimit) as ListResult,
    async () => await supabaseService
      .from('customer_events')
      .select(EVENT_LEGACY_SELECT)
      .eq('company_id', context.companyId)
      .eq('customer_id', context.customerId)
      .order('created_at', { ascending: false })
      .limit(rowLimit) as ListResult,
  ])

  const domainEvents = await listWithSchemaFallback([
    async () => await supabaseService
      .from('domain_events')
      .select(DOMAIN_EVENT_SELECT)
      .eq('company_id', context.companyId)
      .eq('subject_customer_id', context.customerId)
      .order('occurred_at', { ascending: false })
      .limit(rowLimit) as ListResult,
  ])

  const seen = new Set<string>()
  return [...customerEvents, ...domainEvents]
    .filter((row) => {
      const id = String(row.id ?? '')
      if (!id) return true
      if (seen.has(id)) return false
      seen.add(id)
      return true
    })
    .sort((a, b) => String(b.occurred_at ?? b.created_at ?? '').localeCompare(String(a.occurred_at ?? a.created_at ?? '')))
    .slice(0, rowLimit)
}

export async function listPortalEventsPage(
  context: PortalCustomerContext,
  page: PortalDatabasePageInput,
  route = '/api/v1/customer/events',
) {
  await logPortalAccess({ context, route, action: 'read_events_page' })
  const limit = portalPageLimit(page.limit)
  const cursor = decodePortalCursor({
    cursor: page.cursor, companyId: context.companyId, customerId: context.customerId, resource: 'events',
  })
  const { data, error } = await supabaseService.rpc('portal_customer_events_page_v1', {
    p_company_id: context.companyId,
    p_customer_id: context.customerId,
    p_cursor_occurred_at: cursor?.orderValue ?? null,
    p_cursor_source_rank: cursor?.sourceRank ?? null,
    p_cursor_id: cursor?.id ?? null,
    p_limit: limit + 1,
  })
  if (error) throw new PlatformSchemaNotReadyError('Canonical event pagination is unavailable.', portalQueryErrorMetadata(error))
  return buildPortalDatabasePage((data ?? []) as unknown as Array<Record<string, unknown>>, {
    limit, companyId: context.companyId, customerId: context.customerId,
    resource: 'events', orderColumn: 'occurred_at', sourceRankColumn: 'source_rank',
  })
}

// Public projection (API-179): publicPortalNotification maps no action_url/metadata.
const NOTIFICATION_SELECT = 'id,type,title,message,status,read_at,created_at'
const NOTIFICATION_LEGACY_SELECT = 'id,type,title,message,status,created_at'

export async function listPortalNotifications(context: PortalCustomerContext, route = '/api/v1/customer/notifications') {
  await logPortalAccess({ context, route, action: 'read_notifications' })
  return listWithSchemaFallback([
    async () => await supabaseService
      .from('customer_notifications')
      .select(NOTIFICATION_SELECT)
      .eq('company_id', context.companyId)
      .eq('customer_id', context.customerId)
      .order('created_at', { ascending: false })
      .limit(100) as ListResult,
    async () => await supabaseService
      .from('customer_notifications')
      .select(NOTIFICATION_LEGACY_SELECT)
      .eq('company_id', context.companyId)
      .eq('customer_id', context.customerId)
      .order('created_at', { ascending: false })
      .limit(100) as ListResult,
  ])
}

export async function listPortalNotificationsPage(
  context: PortalCustomerContext,
  page: PortalDatabasePageInput,
  route = '/api/v1/customer/notifications',
) {
  await logPortalAccess({ context, route, action: 'read_notifications_page' })
  return portalTablePage({
    context, page, resource: 'notifications', table: 'customer_notifications',
    selects: [NOTIFICATION_SELECT, NOTIFICATION_LEGACY_SELECT], orderColumn: 'created_at',
  })
}
