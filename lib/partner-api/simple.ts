import { inspectPdfStructure } from '@/lib/documents/pdfStructure'
import { clientOrServerRequestId } from '@/lib/api/requestId'
import { partnerRateLimitHeaders } from '@/lib/partner-api/rateLimitHeaders'
import { createHash, randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { effectivePowerOfAttorneyStatus } from '@/lib/customers/poaReadiness'
import { PoaApiValidityError, resolveApiPoaValidity, type PoaApiValidity } from '@/lib/customers/poaApiValidity'
import { storedPoaScopes } from '@/lib/customers/poaPurposes'
import { PARTNER_POA_SCOPE_BY_TRANSACTION, PartnerPoaScopeError, partnerPoaFacilityLookup, partnerPoaPurposes, partnerPoaScopeDeclaration,
  partnerPoaSignedScopes, sameScopeList } from './poaScope'
import { z } from 'zod'
import {
  ApiInputError,
  executeIdempotentPortalWrite,
  IdempotentWriteNotStartedError,
  readJsonObject,
  requireIdempotencyKey,
  requireIsoDate,
} from '@/lib/api/strictRequest'
import {
  logIntegrationApiRequest,
  requireIntegrationApiAccess,
  type IntegrationApiClient,
  type IntegrationScopeRequirement,
} from '@/lib/integrations/apiAuth'
import { assertPublicWebhookTarget } from '@/lib/integrations/publicWebhookTransport'
import { supabaseService } from '@/lib/supabase/service'
import { isCompanyPrefixedStorageObject, normalizedStorageObjectName } from '@/lib/tenant/storageObjectScope'
import { buildPortalDatabasePage, decodePortalCursor, encodePortalCursor, PortalCursorError } from '@/lib/customer-portal/keysetPagination'
import { readDefaultPartnerOfferReferences } from './defaultOffer'
import { PARTNER_API_VERSION, partnerOpenApi } from './openApi'
import {
  MAX_PARTNER_MEASUREMENT_PAGE_SIZE,
  partnerMeasurementAfterFilter,
  partnerMeasurementsWithinSupply,
  partnerSeriesReference,
  readCompletePartnerMeasurements,
  readPartnerMeasurementPage,
  readPartnerSupplyWindows,
  type PartnerMeasurementKey,
} from './measurementRead'
import { supplyWindowBounds } from '@/lib/customer-portal/consumptionAccess'
import { partnerSale, sendPartnerSigningLink } from './contractSignature'
import { signingLinkSale } from '@/lib/customer-contracts/apiSalesChannel'
import { requirePartnerOfferDirection } from './offerDirection'
import { PARTNER_VISIBLE_INVOICE_STATUSES, calendarDaysInclusive, stockholmDayStartUtc, stockholmInvoiceDate, stockholmNextDayStartUtc } from './partnerTime'

const POA_BUCKET = 'customer-documents'
const MAX_POA_BYTES = 5 * 1024 * 1024
const MAX_INVOICE_PDF_BYTES = 15 * 1024 * 1024
const MAX_MEASUREMENT_DAYS = 366
const SITE_INVOICE_PAGE_SIZE = 100
const SIMPLE_MEASUREMENT_DIRECTIONS = ['consumption', 'production'] as const
/** Optional continuation for site invoice lists; the V1 body shape stays `{ invoices }`. */
export const PARTNER_NEXT_CURSOR_HEADER = 'X-Gridex-Next-Cursor'
const NULL_ISSUED_AT_CURSOR = 'issued_at:null'
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const siteInvoicePageSchema = z.array(z.object({
  id: z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/),
  invoice_reference: z.string(),
  invoice_number: z.string().nullable(),
  amount_inc_vat: z.union([z.number(), z.string()]).nullable(),
  currency: z.string().nullable(),
  due_date: z.string().nullable(),
  issued_at: z.string().min(1).nullable(),
  status: z.enum(PARTNER_VISIBLE_INVOICE_STATUSES),
})).max(SITE_INVOICE_PAGE_SIZE + 1)

const SIMPLE_WEBHOOK_EVENTS = {
  CUSTOMER_CREATED: 'customer.created',
  CUSTOMER_UPDATED: 'customer.updated',
  SITE_CREATED: 'site.created',
  SITE_UPDATED: 'site.updated',
  POWER_OF_ATTORNEY_CREATED: 'power_of_attorney.created',
  CONTRACT_CREATED: 'contract.created',
  CONTRACT_STATUS_CHANGE: 'contract.status_changed',
  INVOICE_CREATED: 'invoice.created',
  INVOICE_UPDATED: 'invoice.updated',
} as const

type Json = Record<string, unknown>
type SimpleMethod = 'GET' | 'POST' | 'DELETE'
type CustomerType = 'private' | 'business'
type SiteType = 'consumption' | 'production'

class SimplePartnerApiError extends Error {
  status: number
  code: string
  field?: string

  constructor(message: string, code: string, status = 400, field?: string) {
    super(message)
    this.name = 'SimplePartnerApiError'
    this.status = status
    this.code = code
    this.field = field
  }
}

function record(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Json
    : {}
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function digits(value: unknown): string | null {
  const normalized = String(value ?? '').replace(/\D/g, '')
  return normalized || null
}

function requestId(request: NextRequest): string {
  return clientOrServerRequestId(request.headers)
}

function assertNoTenantSelectors(value: unknown, path = '$') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoTenantSelectors(item, `${path}[${index}]`))
    return
  }
  if (!value || typeof value !== 'object') return
  for (const [key, nested] of Object.entries(value as Json)) {
    if (key === 'company_id' || key === 'tenant_id' || key === 'tenant_reference') {
      throw new SimplePartnerApiError(
        'Company selection is not accepted by the Partner API.',
        'tenant_selection_forbidden',
        422,
        `${path}.${key}`,
      )
    }
    assertNoTenantSelectors(nested, `${path}.${key}`)
  }
}

function ensureKeys(body: Json, allowed: readonly string[]) {
  const allow = new Set(allowed)
  const invalid = Object.keys(body).find((key) => !allow.has(key))
  if (invalid) {
    throw new SimplePartnerApiError(`Unsupported field: ${invalid}`, 'unsupported_field', 422, invalid)
  }
}

function assertOpaquePublicPayload(value: unknown, path = '$') {
  if (typeof value === 'string' && UUID_PATTERN.test(value)) {
    throw new Error(`simple_partner_api_internal_uuid_leak:${path}`)
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertOpaquePublicPayload(item, `${path}[${index}]`))
    return
  }
  if (!value || typeof value !== 'object') return
  for (const [key, nested] of Object.entries(value as Json)) {
    if (['company_id', 'tenant_id', 'api_client_id', 'customer_id_internal', 'site_id_internal'].includes(key)) {
      throw new Error(`simple_partner_api_internal_field_leak:${path}.${key}`)
    }
    assertOpaquePublicPayload(nested, `${path}.${key}`)
  }
}

function simpleJson(body: Json, status: number, id: string, extraHeaders: Record<string, string> = {}): NextResponse {
  if (status < 400) assertOpaquePublicPayload(body)
  const payload = status >= 400
    ? { ...body, request_id: id }
    : body
  return NextResponse.json(payload, {
    status,
    headers: {
      ...extraHeaders,
      'Cache-Control': 'no-store',
      'X-Request-ID': id,
      'X-Gridex-API-Version': PARTNER_API_VERSION,
    },
  })
}

function normalizedError(error: unknown): { status: number; code: string; message: string; field?: string } {
  if (error instanceof SimplePartnerApiError) return error
  if (error instanceof PortalCursorError) return { status: 400, code: error.code, message: error.message, field: error.field }
  if (error instanceof ApiInputError) {
    return {
      status: error.status,
      code: error.code,
      message: error.message,
      ...(error.field ? { field: error.field } : {}),
    }
  }

  const message = String((error as { message?: unknown } | null)?.message ?? '')
  const known: Array<[RegExp, number, string, string]> = [
    [/partner_api_site_offer_direction_mismatch/i, 422, 'site_offer_direction_mismatch', 'The site electricity type does not match the selected published offer.'],
    [/partner_api_offer_direction_unavailable/i, 503, 'offer_direction_unavailable', 'The selected offer energy direction could not be verified.'],
    // The selected offer renews automatically without a bindable renewal term (API01.01); older stacks raise the contract guard text.
    [/partner_api_offer_renewal_term_missing|auto_renew_term_months or binding_months must be set when auto_renew_enabled/i, 422, 'offer_renewal_term_missing', 'The selected offer renews automatically but has no renewal term; the offer must be corrected before contracts can be created.'],
    [/partner_api_offer_not_found/i, 404, 'offer_not_found', 'No published API offer is available for this customer type.'],
    [/partner_api_customer_email_required/i, 422, 'customer_email_required', 'email is required.'],
    [/partner_api_customer_identity_number_required/i, 422, 'soc_id_required', 'soc_id is required for PRIVATE customers.'],
    [/partner_api_customer_organization_number_required/i, 422, 'soc_id_required', 'soc_id is required for COMPANY customers.'],
    [/partner_api_site_address_required/i, 422, 'site_address_required', 'Site address, zip_code and city are required.'],
    [/sales_channel_evidence_incomplete/i, 422, 'sales_channel_evidence_incomplete', 'sales_channel lacks evidence required for this customer. Check customer_type and send sales_channel.call_at.'],
    [/duplicate key|23505/i, 409, 'resource_conflict', 'The resource already exists.'],
  ]
  const match = known.find(([pattern]) => pattern.test(message))
  if (match) return { status: match[1], code: match[2], message: match[3] }

  return {
    status: 500,
    code: 'partner_api_internal_error',
    message: 'The request could not be completed.',
  }
}

async function auth(
  request: NextRequest,
  scopes: IntegrationScopeRequirement,
): Promise<
  | { ok: true; client: IntegrationApiClient; startedAt: number; id: string }
  | { ok: false; response: NextResponse }
> {
  const startedAt = Date.now()
  const id = requestId(request)
  const result = await requireIntegrationApiAccess(request, scopes)
  if (!result.ok) {
    await logIntegrationApiRequest({
      client: result.client ?? null,
      request,
      statusCode: result.status,
      startedAt,
      errorCode: result.errorCode,
      metadata: { request_id: id, api_surface: 'partner_v1_simple' },
    }).catch(() => undefined)
    return {
      ok: false,
      response: simpleJson({ error: { code: result.errorCode, message: result.error } }, result.status, id, partnerRateLimitHeaders(result)),
    }
  }
  return { ok: true, client: result.client, startedAt, id }
}

async function successLog(input: {
  request: NextRequest
  client: IntegrationApiClient
  startedAt: number
  status: number
  operation: string
  id: string
}) {
  await logIntegrationApiRequest({
    client: input.client,
    request: input.request,
    statusCode: input.status,
    startedAt: input.startedAt,
    metadata: {
      request_id: input.id,
      api_surface: 'partner_v1_simple',
      operation: input.operation,
    },
  }).catch(() => undefined)
}

async function failureResponse(input: {
  request: NextRequest
  client: IntegrationApiClient | null
  startedAt: number
  id: string
  error: unknown
}) {
  const error = normalizedError(input.error)
  await logIntegrationApiRequest({
    client: input.client,
    request: input.request,
    statusCode: error.status,
    startedAt: input.startedAt,
    errorCode: error.code,
    metadata: { request_id: input.id, api_surface: 'partner_v1_simple' },
  }).catch(() => undefined)
  if (error.status >= 500) {
    console.error('[partner-api-simple] request failed', {
      requestId: input.id,
      path: input.request.nextUrl.pathname,
      error: input.error,
    })
  }
  return simpleJson({
    error: {
      code: error.code,
      message: error.message,
      ...(error.field ? { field: error.field } : {}),
    },
  }, error.status, input.id)
}

function normalizeCustomerType(value: unknown): CustomerType {
  const normalized = String(value ?? 'PRIVATE').trim().toUpperCase()
  if (normalized === 'PRIVATE') return 'private'
  if (normalized === 'COMPANY') return 'business'
  throw new SimplePartnerApiError('customer_type must be PRIVATE or COMPANY.', 'customer_type_invalid', 422, 'customer_type')
}

function normalizeSiteType(value: unknown): SiteType {
  const normalized = String(value ?? 'CONSUMPTION').trim().toUpperCase()
  if (normalized === 'CONSUMPTION') return 'consumption'
  if (normalized === 'PRODUCTION') return 'production'
  throw new SimplePartnerApiError('site_electricity_type must be CONSUMPTION or PRODUCTION.', 'site_electricity_type_invalid', 422, 'site_electricity_type')
}

function normalizePoaType(value: unknown): 'web' | 'paper' | 'audio' {
  const normalized = String(value ?? 'WEB').trim().toUpperCase()
  if (normalized === 'WEB') return 'web'
  if (normalized === 'PAPER') return 'paper'
  if (normalized === 'AUDIO') return 'audio'
  throw new SimplePartnerApiError('poa_type must be WEB, PAPER or AUDIO.', 'poa_type_invalid', 422, 'poa_type')
}

function normalizeTransactionType(value: unknown): 'SWITCH' | 'MOVE_OUT' {
  const normalized = String(value ?? 'SWITCH').trim().toUpperCase()
  if (normalized === 'SWITCH' || normalized === 'MOVE_OUT') return normalized
  throw new SimplePartnerApiError('transaction_type must be SWITCH or MOVE_OUT.', 'transaction_type_invalid', 422, 'transaction_type')
}

function customerInput(body: Json) {
  ensureKeys(body, [
    'first_name', 'last_name', 'soc_id', 'customer_type', 'company_name',
    'invoice_address', 'zip_code', 'city', 'country', 'email', 'cell_phone',
  ])
  const customerType = normalizeCustomerType(body.customer_type)
  const socId = digits(body.soc_id)
  const email = text(body.email)?.toLowerCase() ?? null
  const firstName = text(body.first_name)
  const lastName = text(body.last_name)
  const companyName = text(body.company_name)
  if (!socId || socId.length < 10) {
    throw new SimplePartnerApiError('soc_id is required.', 'soc_id_required', 422, 'soc_id')
  }
  if (!email || !email.includes('@')) {
    throw new SimplePartnerApiError('email is required.', 'customer_email_required', 422, 'email')
  }
  if (customerType === 'private' && (!firstName || !lastName)) {
    throw new SimplePartnerApiError('first_name and last_name are required for PRIVATE customers.', 'customer_name_required', 422)
  }
  if (customerType === 'business' && !companyName) {
    throw new SimplePartnerApiError('company_name is required for COMPANY customers.', 'company_name_required', 422, 'company_name')
  }
  return {
    customerType,
    socId,
    email,
    firstName,
    lastName,
    companyName,
    invoiceAddress: text(body.invoice_address),
    zipCode: text(body.zip_code),
    city: text(body.city),
    country: (text(body.country) ?? 'SE').toUpperCase(),
    phone: text(body.cell_phone),
  }
}

function siteInput(body: Json) {
  ensureKeys(body, ['address', 'zip_code', 'city', 'country', 'site_electricity_type'])
  const address = text(body.address)
  const zipCode = text(body.zip_code)
  const city = text(body.city)
  if (!address || !zipCode || !city) {
    throw new SimplePartnerApiError('address, zip_code and city are required.', 'site_address_required', 422)
  }
  return {
    address,
    zipCode,
    city,
    country: (text(body.country) ?? 'SE').toUpperCase(),
    siteType: normalizeSiteType(body.site_electricity_type),
  }
}

function stableExternalCustomerId(clientId: string, request: NextRequest): string {
  const key = requireIdempotencyKey(request)
  return `partner_${createHash('sha256').update(`${clientId}:${key}`).digest('hex').slice(0, 32)}`
}

async function resolveCustomer(companyId: string, reference: string) {
  const result = await supabaseService
    .from('customers')
    .select('id,customer_reference,customer_number,external_customer_id,customer_type,status,first_name,last_name,company_name,identity_number,organization_number,email,phone,billing_street,billing_postal_code,billing_city,billing_country')
    .eq('company_id', companyId)
    .eq('customer_reference', reference)
    .maybeSingle()
  if (result.error) throw result.error
  if (!result.data) throw new SimplePartnerApiError('Customer not found.', 'customer_not_found', 404)
  return result.data
}

async function resolveSite(companyId: string, reference: string) {
  const result = await supabaseService
    .from('customer_sites')
    .select('id,customer_id,facility_reference,facility_id,site_name,site_type,status,street,postal_code,city,country')
    .eq('company_id', companyId)
    .eq('facility_reference', reference)
    .maybeSingle()
  if (result.error) throw result.error
  if (!result.data) throw new SimplePartnerApiError('Site not found.', 'site_not_found', 404)
  return result.data
}

async function requireCustomerSite(companyId: string, customerReference: string, siteReference: string) {
  const customer = await resolveCustomer(companyId, customerReference)
  const site = await resolveSite(companyId, siteReference)
  if (String(site.customer_id) !== String(customer.id)) {
    throw new SimplePartnerApiError('Site not found for customer.', 'site_not_found', 404)
  }
  return { customer, site }
}

function preparePoaPdf(companyId: string, value: unknown, extension: unknown) {
  const raw = text(value)
  if (!raw) throw new SimplePartnerApiError('file_base64 is required.', 'poa_file_required', 422, 'file_base64')
  const ext = (text(extension) ?? 'pdf').toLowerCase().replace(/^\./, '')
  if (ext !== 'pdf') {
    throw new SimplePartnerApiError('Power of attorney uploads must be PDF.', 'poa_file_type_invalid', 422, 'file_extension')
  }
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(raw)) {
    throw new SimplePartnerApiError('file_base64 is invalid.', 'poa_file_base64_invalid', 422, 'file_base64')
  }
  const bytes = Buffer.from(raw.replace(/\s/g, ''), 'base64')
  if (!bytes.length || bytes.length > MAX_POA_BYTES) {
    throw new SimplePartnerApiError('Power of attorney PDF must be 5 MB or smaller.', 'poa_file_size_invalid', 413, 'file_base64')
  }
  if (!inspectPdfStructure(bytes).ok) {
    throw new SimplePartnerApiError('The uploaded file is not a PDF or is not a readable PDF document.', 'poa_file_signature_invalid', 422, 'file_base64')
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const path = `partner-api/${companyId}/${randomUUID()}.pdf`
  return { path, sha256: sha256, bytes }
}

type PreparedPoaPdf = { path: string; sha256: string; bytes: Buffer }

/** Stores a prepared PDF only after the idempotency claim was won (F37). */
async function storePoaPdf(file: PreparedPoaPdf) {
  const result = await supabaseService.storage.from(POA_BUCKET).upload(file.path, file.bytes, {
    contentType: 'application/pdf',
    upsert: false,
  })
  if (result.error) throw result.error
}

/**
 * Uploads the PDF and runs the mutation that links it. The upload is removed
 * only when the database definitively rejected the mutation; an exception
 * leaves the commit outcome unknown, so the file is kept (F18).
 */
async function withStoredPoaPdf<R extends { error: unknown }>(
  file: PreparedPoaPdf | null,
  mutate: () => PromiseLike<R>,
): Promise<R> {
  if (file) {
    // Upload failure happens before any business write: release the key.
    try {
      await storePoaPdf(file)
    } catch (error) {
      throw new IdempotentWriteNotStartedError(error)
    }
  }
  const result = await mutate()
  if (result.error && file && isDefinitiveDatabaseRejection(result.error)) await cleanupPoa(file.path)
  return result
}

/**
 * True only when the database answered with a verdict (SQLSTATE or PostgREST code). The
 * installed client also returns an error object for a lost transport response, where the
 * write may have committed and linked the file; such outcomes keep the upload (OPS-1811-28).
 */
export function isDefinitiveDatabaseRejection(error: unknown) {
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined
  return typeof code === 'string' && (/^[0-9A-Z]{5}$/.test(code) || /^PGRST\d+$/.test(code))
}

/** Stored POA scope per partner transaction type; a move-out never grants switch scope (OPS-1811-25). */
const POA_SCOPE_BY_TRANSACTION = PARTNER_POA_SCOPE_BY_TRANSACTION

/**
 * The frozen scope list of a partner fullmakt (owner decision 2026-12-19): a switch
 * covers the switch, grid-owner data and the current contract; the optional
 * facility_information_lookup adds metering data. Recorded by the database as
 * declared by the partner for its uploaded document (20261224570000).
 */
function simplePoaScopes(transactionType: 'SWITCH' | 'MOVE_OUT', value: unknown, field: string) {
  try {
    const facilityLookup = partnerPoaFacilityLookup(value)
    return { facilityLookup, scopes: partnerPoaSignedScopes(transactionType, facilityLookup) }
  } catch (error) {
    if (error instanceof PartnerPoaScopeError) throw new SimplePartnerApiError(error.message, error.code, 422, field)
    throw error
  }
}

async function cleanupPoa(path: string | null | undefined) {
  if (!path) return
  await supabaseService.storage.from(POA_BUCKET).remove([path]).catch(() => undefined)
}

async function readPrivateFile(bucket: string, path: string, maxBytes: number): Promise<Buffer> {
  const result = await supabaseService.storage.from(bucket).download(path)
  if (result.error || !result.data) throw result.error ?? new Error('storage_file_missing')
  if (result.data.size > maxBytes) {
    throw new SimplePartnerApiError('The requested document is too large.', 'document_too_large', 413)
  }
  return Buffer.from(await result.data.arrayBuffer())
}

async function resolveInvoicePdf(companyId: string, document: { file_path: string | null; metadata: unknown }) {
  const filePath = text(document.file_path)
  if (!filePath) throw new SimplePartnerApiError('Invoice PDF is not available.', 'invoice_pdf_not_available', 404)
  const metadata = record(document.metadata)
  const allowedBuckets = ['customer-documents', 'customer-contract-documents', 'contract-pdfs', 'billing-exports'] as const
  const configuredBucket = text(metadata.bucket)
  const candidates: Array<{ bucket: string; path: string }> = []

  if (configuredBucket && allowedBuckets.includes(configuredBucket as typeof allowedBuckets[number])) {
    candidates.push({ bucket: configuredBucket, path: filePath })
  }
  for (const bucket of allowedBuckets) {
    if (filePath.startsWith(`${bucket}/`)) {
      candidates.push({ bucket, path: filePath.slice(bucket.length + 1) })
    }
  }
  if (!filePath.includes('/')) {
    for (const bucket of allowedBuckets) candidates.push({ bucket, path: filePath })
  } else if (candidates.length === 0) {
    for (const bucket of allowedBuckets) candidates.push({ bucket, path: filePath })
  }
  // file_path and metadata.bucket are tenant-writable; the service-role reader
  // only follows object names under the API client company's own prefix.
  const scoped = candidates.filter(candidate => {
    const name = normalizedStorageObjectName(candidate.path)
    return name !== null && isCompanyPrefixedStorageObject(name, companyId)
  })
  if (scoped.length === 0) throw new SimplePartnerApiError('Invoice PDF is not available.', 'invoice_pdf_not_available', 404)
  candidates.splice(0, candidates.length, ...scoped)

  let documentError: SimplePartnerApiError | undefined
  let storageUnavailable = false
  for (const candidate of candidates) {
    try {
      return await readPrivateFile(candidate.bucket, candidate.path, MAX_INVOICE_PDF_BYTES)
    } catch (error) {
      if (error instanceof SimplePartnerApiError) {
        documentError ??= error
        continue
      }
      const { status, statusCode } = record(error)
      // Legacy Storage responses can use HTTP 400 with a specific missing-object code.
      const missing = status === 404 || (status === 400 && ['404', 'NoSuchKey', 'NoSuchBucket', 'not_found'].includes(String(statusCode)))
      storageUnavailable ||= !missing
    }
  }
  if (documentError) throw documentError
  if (storageUnavailable) {
    throw new SimplePartnerApiError('Invoice PDF Storage is temporarily unavailable.', 'invoice_pdf_storage_unavailable', 503)
  }
  throw new SimplePartnerApiError('Invoice PDF is not available.', 'invoice_pdf_not_available', 404)
}

async function defaultOfferReference(client: IntegrationApiClient, customerType: CustomerType): Promise<string> {
  const metadata = client.metadata ?? {}
  const configured = text(metadata.partner_default_offer_reference ?? metadata.default_offer_reference)
  if (configured) return configured

  const references = await readDefaultPartnerOfferReferences(client.company_id, customerType)
  if (references.length === 1) return references[0]
  if (references.length === 0) {
    throw new SimplePartnerApiError('No published API offer is available.', 'offer_not_found', 404)
  }
  throw new SimplePartnerApiError(
    'This API credential has multiple published offers. Gridex must configure one default offer before contract registration.',
    'default_offer_not_configured',
    409,
  )
}

function simpleCustomerResponse(row: Record<string, unknown>): Json {
  const customerType = String(row.customer_type ?? '').toLowerCase()
  return {
    entity_id: row.customer_reference,
    first_name: row.first_name ?? null,
    last_name: row.last_name ?? null,
    soc_id: customerType === 'private' ? row.identity_number ?? null : row.organization_number ?? null,
    customer_type: customerType === 'private' ? 'PRIVATE' : 'COMPANY',
    company_name: row.company_name ?? null,
    invoice_address: row.billing_street ?? null,
    zip_code: row.billing_postal_code ?? null,
    city: row.billing_city ?? null,
    country: row.billing_country ?? null,
    email: row.email ?? null,
    cell_phone: row.phone ?? null,
  }
}

function simpleSiteResponse(row: Record<string, unknown>): Json {
  return {
    entity_id: row.facility_reference,
    address: row.street ?? null,
    zip_code: row.postal_code ?? null,
    city: row.city ?? null,
    country: row.country ?? null,
    site_electricity_type: String(row.site_type ?? 'consumption').toUpperCase(),
  }
}

async function createCustomer(request: NextRequest) {
  const context = await auth(request, ['partner_customers.write'])
  if (!context.ok) return context.response
  try {
    const body = await readJsonObject(request)
    assertNoTenantSelectors(body)
    const customer = customerInput(body)
    const externalCustomerId = stableExternalCustomerId(context.client.id, request)
    const write = await executeIdempotentPortalWrite<Json>({
      request,
      companyId: context.client.company_id,
      clientId: context.client.id,
      customerId: null,
      operation: '/api/partner/v1/customer',
      payload: body,
      execute: async () => {
        const result = await supabaseService
          .from('customers')
          .insert({
            company_id: context.client.company_id,
            customer_type: customer.customerType,
            status: 'active',
            first_name: customer.firstName,
            last_name: customer.lastName,
            full_name: customer.customerType === 'private'
              ? `${customer.firstName ?? ''} ${customer.lastName ?? ''}`.trim() || null
              : customer.companyName,
            company_name: customer.companyName,
            personal_number: customer.customerType === 'private' ? customer.socId : null,
            identity_number: customer.customerType === 'private' ? customer.socId : null,
            org_number: customer.customerType === 'business' ? customer.socId : null,
            organization_number: customer.customerType === 'business' ? customer.socId : null,
            email: customer.email,
            phone: customer.phone,
            source: 'api',
            acquisition_channel: 'partner_api',
            external_customer_id: externalCustomerId,
            billing_street: customer.invoiceAddress,
            billing_postal_code: customer.zipCode,
            billing_city: customer.city,
            billing_country: customer.country,
            metadata: { source_channel: 'partner_api', api_client_id: context.client.id, partner_surface: 'simple_v1' },
          })
          .select('customer_reference')
          .single()
        if (result.error) throw result.error
        return { statusCode: 201, body: { entity_id: result.data.customer_reference } }
      },
    })
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: write.statusCode, operation: 'customer.create', id: context.id })
    return simpleJson(write.body, write.statusCode, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

async function createSite(request: NextRequest, customerReference: string) {
  const context = await auth(request, ['partner_sites.write'])
  if (!context.ok) return context.response
  try {
    const body = await readJsonObject(request)
    assertNoTenantSelectors(body)
    const site = siteInput(body)
    const customer = await resolveCustomer(context.client.company_id, customerReference)
    const write = await executeIdempotentPortalWrite<Json>({
      request,
      companyId: context.client.company_id,
      clientId: context.client.id,
      customerId: String(customer.id),
      operation: '/api/partner/v1/customer/{customer_id}/site',
      payload: body,
      execute: async () => {
        const result = await supabaseService
          .from('customer_sites')
          .insert({
            company_id: context.client.company_id,
            customer_id: customer.id,
            site_name: `${site.address}, ${site.city}`,
            site_type: site.siteType,
            status: 'draft',
            street: site.address,
            address: site.address,
            postal_code: site.zipCode,
            city: site.city,
            country: site.country,
            metadata: { source_channel: 'partner_api', api_client_id: context.client.id, partner_surface: 'simple_v1' },
          })
          .select('facility_reference')
          .single()
        if (result.error) throw result.error
        return { statusCode: 201, body: { entity_id: result.data.facility_reference } }
      },
    })
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: write.statusCode, operation: 'site.create', id: context.id })
    return simpleJson(write.body, write.statusCode, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

/** The optional validity choice of a partner fullmakt (owner decision 2026-12-19); null = acceptance day and 12 months. */
function simplePoaValidity(value: unknown, acceptedAt: string, field: string): PoaApiValidity | null {
  try {
    return resolveApiPoaValidity(value, acceptedAt)
  } catch (error) {
    if (error instanceof PoaApiValidityError) throw new SimplePartnerApiError(error.message, error.code, 422, field)
    throw error
  }
}

async function createPowerOfAttorney(request: NextRequest, customerReference: string, siteReference: string) {
  const context = await auth(request, ['partner_power_of_attorney.write'])
  if (!context.ok) return context.response
  try {
    const body = await readJsonObject(request, 7 * 1024 * 1024)
    assertNoTenantSelectors(body)
    ensureKeys(body, ['poa_type', 'transaction_type', 'file_base64', 'file_extension', 'validity', 'facility_information_lookup'])
    const acceptedAt = new Date().toISOString()
    const validity = simplePoaValidity(body.validity, acceptedAt, 'validity')
    const { customer, site } = await requireCustomerSite(context.client.company_id, customerReference, siteReference)
    const poaType = normalizePoaType(body.poa_type)
    const transactionType = normalizeTransactionType(body.transaction_type)
    const poaScopes = simplePoaScopes(transactionType, body.facility_information_lookup, 'facility_information_lookup')
    const file = preparePoaPdf(context.client.company_id, body.file_base64, body.file_extension)
    const signerName = text(`${customer.first_name ?? ''} ${customer.last_name ?? ''}`)
      ?? text(customer.company_name)
      ?? 'Customer'
    const idempotencyPayload = {
      ...body,
      file_base64: `sha256:${file.sha256}`,
    }
    const write = await executeIdempotentPortalWrite<Json>({
      request,
      companyId: context.client.company_id,
      clientId: context.client.id,
      customerId: String(customer.id),
      operation: '/api/partner/v1/customer/{customer_id}/site/{site_id}/powerofattorney',
      payload: idempotencyPayload,
      execute: async () => {
        const result = await withStoredPoaPdf(file, () => supabaseService
          .from('powers_of_attorney')
          .insert({
            company_id: context.client.company_id,
            customer_id: customer.id,
            site_id: site.id,
            customer_site_id: site.id,
            scope: POA_SCOPE_BY_TRANSACTION[transactionType],
            status: 'signed',
            signed_at: acceptedAt,
            accepted_at: acceptedAt,
            // A validity choice is applied as resolved; the database verifies it (20261224420000).
            ...(validity ? { valid_from: validity.validFrom, valid_to: validity.validTo, valid_until: validity.validTo } : {}),
            signer_name: signerName,
            signer_identity_number: customer.customer_type === 'private' ? customer.identity_number : customer.organization_number,
            method: poaType,
            accepted_source: 'partner_api',
            source: 'partner_api',
            document_path: file.path,
            document_hash: file.sha256,
            // The partner's declared scope list for its uploaded document; the database
            // records that basis and refuses any other list (20261224570000).
            ...(poaScopes.scopes.length ? { signed_scope_snapshot: poaScopes.scopes } : {}),
            evidence_payload: {
              evidence_reference: `sha256:${file.sha256}`,
              transaction_type: transactionType,
              ...(validity ? { validity_choice: validity.choice } : {}),
              ...(poaScopes.scopes.length ? { scope_declaration: partnerPoaScopeDeclaration(poaScopes.facilityLookup) } : {}),
            },
            metadata: { source_channel: 'partner_api', api_client_id: context.client.id, partner_surface: 'simple_v1' },
            customer_number: customer.customer_number,
            external_customer_id: customer.external_customer_id,
          })
          .select('power_of_attorney_reference,scope,evidence_payload,valid_from,valid_to,valid_until,signed_scope_snapshot')
          .single())
        if (result.error) throw result.error
        // Read back both the stored scope and the transaction type for this intent.
        const stored = result.data as { power_of_attorney_reference: string; scope?: unknown; evidence_payload?: unknown
          valid_from?: string | null; valid_to?: string | null; valid_until?: string | null; signed_scope_snapshot?: unknown }
        if (stored.scope !== POA_SCOPE_BY_TRANSACTION[transactionType]
            || record(stored.evidence_payload).transaction_type !== transactionType
            || !sameScopeList(stored.signed_scope_snapshot, poaScopes.scopes)) {
          throw new Error('partner_poa_scope_readback_mismatch')
        }
        return { statusCode: 201, body: { entity_id: stored.power_of_attorney_reference,
          valid_from: stored.valid_from ?? null, valid_until: stored.valid_to ?? stored.valid_until ?? null,
          purposes: partnerPoaPurposes(poaScopes.scopes) } }
      },
    })
    if (write.replayed) {
      // Historical ledger hashes cover the body, not this site's path. Keep
      // those same-site retries working, but never replay another site's POA.
      const reference = text(write.body.entity_id)
      const replay = reference ? await supabaseService
        .from('powers_of_attorney')
        .select('power_of_attorney_reference')
        .eq('company_id', context.client.company_id)
        .eq('customer_id', customer.id)
        .eq('customer_site_id', site.id)
        .eq('power_of_attorney_reference', reference)
        .maybeSingle() : null
      if (replay?.error) throw replay.error
      if (!replay?.data) {
        throw new SimplePartnerApiError(
          'Idempotency-Key has already been used for another power of attorney resource.',
          'idempotency_conflict',
          409,
        )
      }
    }
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: write.statusCode, operation: 'power_of_attorney.create', id: context.id })
    return simpleJson(write.body, write.statusCode, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

async function createContract(request: NextRequest) {
  const context = await auth(request, ['partner_contracts.write'])
  if (!context.ok) return context.response
  try {
    const body = await readJsonObject(request, 7 * 1024 * 1024)
    assertNoTenantSelectors(body)
    ensureKeys(body, ['customer', 'site', 'power_of_attorney', 'send_signing_link', 'sales_channel'])
    if (body.send_signing_link !== undefined && typeof body.send_signing_link !== 'boolean') {
      throw new SimplePartnerApiError('send_signing_link must be true or false.', 'send_signing_link_invalid', 422, 'send_signing_link')
    }
    const sendSigningLink = body.send_signing_link === true
    const customerBody = record(body.customer)
    const siteBody = record(body.site)
    const poaBody = record(body.power_of_attorney)
    if (!Object.keys(customerBody).length) throw new SimplePartnerApiError('customer is required.', 'customer_required', 422, 'customer')
    if (!Object.keys(siteBody).length) throw new SimplePartnerApiError('site is required.', 'site_required', 422, 'site')
    const customer = customerInput(customerBody)
    const site = siteInput(siteBody)
    const externalCustomerId = stableExternalCustomerId(context.client.id, request)
    const { sale, invalid: saleInvalid } = partnerSale(body.sales_channel, {
      required: sendSigningLink, customerType: customer.customerType, organizationNumber: customer.customerType === 'business' ? customer.socId : null })

    let poaFile: PreparedPoaPdf | null = null
    let poaPayload: Json | undefined
    let poaIdempotency: Json | undefined
    let poaValidity: PoaApiValidity | null = null
    let poaFacilityLookup = false
    let poaPurposeList: ReturnType<typeof partnerPoaPurposes> = []
    if (Object.keys(poaBody).length) {
      ensureKeys(poaBody, ['poa_type', 'transaction_type', 'file_base64', 'file_extension', 'validity', 'facility_information_lookup'])
      poaValidity = simplePoaValidity(poaBody.validity, new Date().toISOString(), 'power_of_attorney.validity')
      const poaType = normalizePoaType(poaBody.poa_type)
      const transactionType = normalizeTransactionType(poaBody.transaction_type)
      const poaScopes = simplePoaScopes(transactionType, poaBody.facility_information_lookup, 'power_of_attorney.facility_information_lookup')
      poaFacilityLookup = poaScopes.facilityLookup
      poaPurposeList = partnerPoaPurposes(poaScopes.scopes)
      const file = preparePoaPdf(context.client.company_id, poaBody.file_base64, poaBody.file_extension)
      poaFile = file
        const signerName = customer.customerType === 'private'
        ? `${customer.firstName ?? ''} ${customer.lastName ?? ''}`.trim()
        : customer.companyName ?? 'Customer'
      poaPayload = {
        accepted: true,
        accepted_at: new Date().toISOString(),
        signer_name: signerName || 'Customer',
        signer_identity_number: customer.socId,
        poa_type: poaType,
        transaction_type: transactionType,
        evidence_reference: `sha256:${file.sha256}`,
        document_path: file.path,
        document_sha256: file.sha256,
        ...(poaFacilityLookup ? { facility_information_lookup: true } : {}),
      }
      poaIdempotency = {
        poa_type: poaType,
        transaction_type: transactionType,
        file_sha256: file.sha256,
        // Only present with a choice, so earlier requests keep their idempotency hash.
        ...(poaValidity ? { validity: poaValidity.choice } : {}),
        ...(poaFacilityLookup ? { facility_information_lookup: true } : {}),
      }
    }

    // OPS-1811-27: today's default offer is resolved inside the write, after a
    // completed identical request has been replayed by the idempotency ledger.
    const contractPayload = (offerReference: string): Json => ({
      offer_reference: offerReference,
      external_customer_id: externalCustomerId,
      customer: {
        external_customer_id: externalCustomerId,
        type: customer.customerType,
        first_name: customer.firstName,
        last_name: customer.lastName,
        company_name: customer.companyName,
        identity_number: customer.customerType === 'private' ? customer.socId : undefined,
        organization_number: customer.customerType === 'business' ? customer.socId : undefined,
        email: customer.email,
        cell_phone: customer.phone,
        invoice_address: customer.invoiceAddress,
        zip_code: customer.zipCode,
        city: customer.city,
        country: customer.country,
      },
      site: {
        electricity_type: site.siteType,
        street: site.address,
        address: site.address,
        postal_code: site.zipCode,
        city: site.city,
        country: site.country,
      },
      ...(poaPayload ? { power_of_attorney: poaPayload } : {}),
      metadata: { partner_surface: 'simple_v1' },
    })

    const write = await executeIdempotentPortalWrite<Json>({
      request,
      companyId: context.client.company_id,
      clientId: context.client.id,
      customerId: null,
      operation: '/api/partner/v1/contract',
      payload: {
        customer: customerBody,
        site: siteBody,
        ...(poaIdempotency ? { power_of_attorney: poaIdempotency } : {}),
        // Only present when asked for, so earlier requests keep their idempotency hash.
        ...(sendSigningLink ? { send_signing_link: true } : {}),
        ...(body.sales_channel !== undefined ? { sales_channel: body.sales_channel } : {}),
      },
      invalidRequest: saleInvalid,
      execute: async () => {
        // Nothing is written yet: release the key so a corrected publication can retry it.
        const offerReference = await defaultOfferReference(context.client, customer.customerType)
          .catch((error: unknown) => { throw new IdempotentWriteNotStartedError(error) })
        const rpcPayload = contractPayload(offerReference)
        await requirePartnerOfferDirection({
          companyId: context.client.company_id,
          offerReference,
          customerType: customer.customerType,
          siteType: site.siteType,
          field: 'site.site_electricity_type',
        })
        const result = await withStoredPoaPdf(poaFile, () => sale
          // The contract and how it was sold are stored in one transaction (20261224991000).
          ? supabaseService.rpc('gridex_create_partner_contract_with_sales_channel_v1', {
            p_company_id: context.client.company_id, p_api_client_id: context.client.id, p_payload: rpcPayload,
            p_poa_validity: poaValidity?.choice ?? null, p_poa_facility_lookup: poaFacilityLookup, p_price_consent: null,
            p_sales_method: 'signing_link', p_sales_registration: signingLinkSale(sale).registration,
          })
          : poaFacilityLookup
          // The declared facility lookup is frozen with the fullmakt and read back (20261224570000).
          ? supabaseService.rpc('gridex_create_partner_contract_with_poa_scope_v1', {
            p_company_id: context.client.company_id, p_api_client_id: context.client.id, p_payload: rpcPayload,
            p_poa_validity: poaValidity?.choice ?? null,
          })
          : poaValidity
          // The chosen fullmakt validity is applied and read back in the same transaction (20261224420000).
          ? supabaseService.rpc('gridex_create_partner_contract_with_poa_validity_v1', {
            p_company_id: context.client.company_id, p_api_client_id: context.client.id, p_payload: rpcPayload,
            p_poa_validity: poaValidity.choice,
          })
          : supabaseService.rpc('gridex_create_partner_contract_v1', {
            p_company_id: context.client.company_id,
            p_api_client_id: context.client.id,
            p_payload: rpcPayload,
          }))
        if (result.error) throw result.error
        const data = record(result.data)
        const poa = record(data.power_of_attorney)
        return {
          statusCode: 201,
          body: {
            entity_id: data.contract_reference,
            customer: { entity_id: record(data.customer).customer_reference },
            site: { entity_id: record(data.site).site_reference },
            power_of_attorney: data.power_of_attorney
              ? { entity_id: poa.power_of_attorney_reference,
                ...(poaValidity ? { valid_from: poa.valid_from ?? null, valid_until: poa.valid_until ?? null } : {}),
                purposes: poaPurposeList }
              : null,
            ...(sendSigningLink && sale ? { signing_link: await sendPartnerSigningLink({
              companyId: context.client.company_id, apiClientId: context.client.id, contractReference: data.contract_reference, sale }) } : {}),
          },
        }
      },
    })
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: write.statusCode, operation: 'contract.create', id: context.id })
    return simpleJson(write.body, write.statusCode, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

async function getContractState(request: NextRequest, contractReference: string) {
  const context = await auth(request, ['customer_contracts.read'])
  if (!context.ok) return context.response
  try {
    const result = await supabaseService
      .from('customer_contracts')
      .select('customer_contract_reference,status')
      .eq('company_id', context.client.company_id)
      .eq('customer_contract_reference', contractReference)
      .maybeSingle()
    if (result.error) throw result.error
    if (!result.data) throw new SimplePartnerApiError('Contract not found.', 'contract_not_found', 404)
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: 200, operation: 'contract.state', id: context.id })
    return simpleJson({ entity_id: result.data.customer_contract_reference, state: result.data.status }, 200, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

async function getCustomer(request: NextRequest, customerReference: string) {
  const context = await auth(request, ['customer_profile.read'])
  if (!context.ok) return context.response
  try {
    const customer = await resolveCustomer(context.client.company_id, customerReference)
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: 200, operation: 'customer.get', id: context.id })
    return simpleJson(simpleCustomerResponse(customer), 200, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

async function getSite(request: NextRequest, customerReference: string, siteReference: string) {
  const context = await auth(request, ['customer_sites.read'])
  if (!context.ok) return context.response
  try {
    const { site } = await requireCustomerSite(context.client.company_id, customerReference, siteReference)
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: 200, operation: 'site.get', id: context.id })
    return simpleJson(simpleSiteResponse(site), 200, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

async function getPowerOfAttorney(request: NextRequest, customerReference: string, siteReference: string) {
  const context = await auth(request, ['customer_power_of_attorney.read'])
  if (!context.ok) return context.response
  try {
    // API-110: include_document=false returns status and availability without reading Storage.
    const includeDocumentParam = request.nextUrl.searchParams.get('include_document')
    if (includeDocumentParam !== null && !['true', 'false'].includes(includeDocumentParam)) {
      throw new SimplePartnerApiError('include_document must be true or false.', 'include_document_invalid', 422, 'include_document')
    }
    const includeDocument = includeDocumentParam !== 'false'
    const { customer, site } = await requireCustomerSite(context.client.company_id, customerReference, siteReference)
    const result = await supabaseService
      .from('powers_of_attorney')
      .select('power_of_attorney_reference,status,valid_from,valid_to,valid_until,expires_at,revoked_at,method,document_path,evidence_payload,created_at,signed_scope_snapshot,scope_summary')
      .eq('company_id', context.client.company_id)
      .eq('customer_id', customer.id)
      .eq('customer_site_id', site.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (result.error) throw result.error
    if (!result.data) throw new SimplePartnerApiError('Power of attorney not found.', 'power_of_attorney_not_found', 404)
    const evidence = record(result.data.evidence_payload)
    const path = text(result.data.document_path)
    const file = path && includeDocument ? await readPrivateFile(POA_BUCKET, path, MAX_POA_BYTES) : null
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: 200, operation: 'power_of_attorney.get', id: context.id })
    return simpleJson({
      entity_id: result.data.power_of_attorney_reference,
      poa_type: String(result.data.method ?? 'web').toUpperCase(),
      transaction_type: String(evidence.transaction_type ?? 'SWITCH').toUpperCase(),
      file_base64: file ? file.toString('base64') : null,
      file_extension: file ? 'pdf' : null,
      // API01.03: expired from the validity boundary, not from when the sweep runs.
      status: effectivePowerOfAttorneyStatus(result.data, new Date()),
      valid_from: result.data.valid_from,
      valid_to: result.data.valid_to,
      revoked_at: result.data.revoked_at,
      purposes: partnerPoaPurposes(storedPoaScopes(result.data as Record<string, unknown>)),
      ...(includeDocument ? {} : { document_available: Boolean(path) }),
    }, 200, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

async function getInvoices(request: NextRequest, customerReference: string, siteReference: string) {
  const context = await auth(request, ['customer_invoices.read'])
  if (!context.ok) return context.response
  try {
    const { customer, site } = await requireCustomerSite(context.client.company_id, customerReference, siteReference)
    const fromDate = request.nextUrl.searchParams.get('from_date')
    const toDate = request.nextUrl.searchParams.get('to_date')
    const from = fromDate ? requireIsoDate(fromDate, 'from_date') : null
    const to = toDate ? requireIsoDate(toDate, 'to_date') : null
    // API-54: a reversed range is a client error, not an empty result.
    if (from && to && from > to) {
      throw new SimplePartnerApiError('from_date must be on or before to_date.', 'invoice_date_range_invalid', 422, 'from_date')
    }
    // The cursor is encrypted and bound to tenant, customer, site and the date filter.
    const cursorScope = {
      companyId: context.client.company_id,
      customerId: customer.id,
      resource: `partner_site_invoices:${site.id}:${from ?? ''}:${to ?? ''}`,
    }
    const cursor = decodePortalCursor({ ...cursorScope, cursor: request.nextUrl.searchParams.get('cursor') })
    const fromInstant = from ? stockholmDayStartUtc(from).toISOString() : null
    const untilInstant = to ? stockholmNextDayStartUtc(to).toISOString() : null
    const { data, error } = await supabaseService.rpc('gridex_read_partner_site_invoice_page_v1', {
      p_company_id: context.client.company_id,
      p_customer_id: customer.id,
      p_site_id: site.id,
      p_from_issued_at: fromInstant,
      p_until_issued_at: untilInstant,
      p_after_issued_at: cursor && cursor.orderValue !== NULL_ISSUED_AT_CURSOR ? cursor.orderValue : null,
      p_after_id: cursor?.id ?? null,
    })
    if (error) throw error
    const candidates = siteInvoicePageSchema.safeParse(data)
    if (!candidates.success || new Set(candidates.data.map((row) => row.id)).size !== candidates.data.length) {
      throw new Error('Unable to verify the site invoice page.')
    }
    const page = buildPortalDatabasePage(candidates.data.map((row) => ({
      ...row,
      cursor_order_value: row.issued_at ?? NULL_ISSUED_AT_CURSOR,
    })), { ...cursorScope, limit: SITE_INVOICE_PAGE_SIZE, orderColumn: 'cursor_order_value' })
    const invoices = page.items.map((row) => ({
      entity_id: row.invoice_reference,
      invoice_number: row.invoice_number,
      invoice_date: stockholmInvoiceDate(row.issued_at),
      due_date: row.due_date,
      amount: row.amount_inc_vat,
      currency: row.currency ?? 'SEK',
      status: row.status,
    }))
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: 200, operation: 'invoice.list', id: context.id })
    return simpleJson({ invoices }, 200, context.id, page.page.next_cursor ? { [PARTNER_NEXT_CURSOR_HEADER]: page.page.next_cursor } : {})
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

async function resolveInvoice(companyId: string, invoiceReference: string) {
  const result = await supabaseService
    .from('customer_invoices')
    .select('id,customer_id,invoice_reference,invoice_number,amount_inc_vat,currency,due_date,issued_at,status')
    .eq('company_id', companyId)
    .eq('invoice_reference', invoiceReference)
    .in('status', [...PARTNER_VISIBLE_INVOICE_STATUSES])
    .maybeSingle()
  if (result.error) throw result.error
  if (!result.data) throw new SimplePartnerApiError('Invoice not found.', 'invoice_not_found', 404)
  return result.data
}

async function getInvoice(request: NextRequest, invoiceReference: string) {
  const context = await auth(request, ['customer_invoices.read'])
  if (!context.ok) return context.response
  try {
    const invoice = await resolveInvoice(context.client.company_id, invoiceReference)
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: 200, operation: 'invoice.get', id: context.id })
    return simpleJson({
      entity_id: invoice.invoice_reference,
      invoice_number: invoice.invoice_number,
      invoice_date: stockholmInvoiceDate(invoice.issued_at),
      due_date: invoice.due_date,
      amount: invoice.amount_inc_vat,
      currency: invoice.currency ?? 'SEK',
      status: invoice.status,
    }, 200, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

async function getInvoicePdf(request: NextRequest, invoiceReference: string) {
  const context = await auth(request, ['customer_invoices.read'])
  if (!context.ok) return context.response
  try {
    const invoice = await resolveInvoice(context.client.company_id, invoiceReference)
    const document = await supabaseService
      .from('customer_invoice_documents')
      .select('id,file_path,metadata')
      .eq('company_id', context.client.company_id)
      .eq('invoice_id', invoice.id)
      .eq('document_type', 'invoice_pdf')
      // Only the invoice customer's rows, or legacy customer-less rows of this verified invoice.
      .or(invoice.customer_id ? `customer_id.eq.${invoice.customer_id},customer_id.is.null` : 'customer_id.is.null')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (document.error) throw document.error
    if (!document.data) throw new SimplePartnerApiError('Invoice PDF is not available.', 'invoice_pdf_not_available', 404)
    const { readInvoiceFileAvailability } = await import('@/lib/customer-portal/invoiceFileAvailability')
    const availability = await readInvoiceFileAvailability({
      companyId: context.client.company_id,
      retentionClass: 'customer_invoice_document_pdf_bytes',
      targetId: document.data.id,
    })
    if (availability === 'retired') {
      throw new SimplePartnerApiError('Invoice PDF is not available.', 'invoice_pdf_not_available', 404)
    }
    const file = await resolveInvoicePdf(context.client.company_id, document.data)
    if (!inspectPdfStructure(file).ok) {
      throw new SimplePartnerApiError('The stored invoice document is not a readable PDF.', 'invoice_pdf_invalid_document', 502)
    }
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: 200, operation: 'invoice.pdf', id: context.id })
    return simpleJson({
      entity_id: invoice.invoice_reference,
      file_base64: file.toString('base64'),
      file_extension: 'pdf',
    }, 200, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

async function getMeasurements(request: NextRequest, customerReference: string, siteReference: string) {
  const context = await auth(request, ['customer_metering.read'])
  if (!context.ok) return context.response
  try {
    const from = requireIsoDate(request.nextUrl.searchParams.get('from_date'), 'from_date')
    const to = requireIsoDate(request.nextUrl.searchParams.get('to_date'), 'to_date')
    const resolution = String(request.nextUrl.searchParams.get('resolution') ?? '1h').trim().toLowerCase()
    if (!['15m', '1h'].includes(resolution)) {
      throw new SimplePartnerApiError('resolution must be 15m or 1h.', 'resolution_invalid', 422, 'resolution')
    }
    // Europe/Stockholm calendar days, half-open [from 00:00, day after to 00:00) — DST days have 23/25 h.
    const days = calendarDaysInclusive(from, to)
    if (days < 1 || days > MAX_MEASUREMENT_DAYS) {
      throw new SimplePartnerApiError(`Date range must be 1-${MAX_MEASUREMENT_DAYS} days.`, 'measurement_range_invalid', 422)
    }
    const resolutionValues = resolution === '15m'
      ? ['15m', 'PT15M', 'quarterly']
      : ['1h', 'PT1H', 'hourly']
    // Optional client pagination (API-109). Without page_size/cursor the complete range is returned as before.
    const pageSizeParam = request.nextUrl.searchParams.get('page_size')
    const cursorParam = request.nextUrl.searchParams.get('cursor')
    const paged = pageSizeParam !== null || cursorParam !== null
    const pageSize = pageSizeParam === null ? MAX_PARTNER_MEASUREMENT_PAGE_SIZE : Number(pageSizeParam)
    if (!/^\d+$/.test(pageSizeParam ?? '1') || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PARTNER_MEASUREMENT_PAGE_SIZE) {
      throw new SimplePartnerApiError(`page_size must be an integer from 1 to ${MAX_PARTNER_MEASUREMENT_PAGE_SIZE}.`, 'page_size_invalid', 422, 'page_size')
    }
    // Validate the query before any customer/site lookup (API-107).
    const { customer, site } = await requireCustomerSite(context.client.company_id, customerReference, siteReference)
    // The cursor is encrypted and bound to tenant, customer, site, date range and resolution.
    const cursorScope = {
      companyId: context.client.company_id,
      customerId: String(customer.id),
      resource: `partner_site_measurements:${site.id}:${from}:${to}:${resolution}`,
    }
    const cursor = paged ? decodePortalCursor({ ...cursorScope, cursor: cursorParam }) : null
    // The customer's supply windows bound the read, so pages are spent on its own candidates.
    const owner = { companyId: context.client.company_id, customerId: String(customer.id) }
    const windows = await readPartnerSupplyWindows(owner)
    const bounds = supplyWindowBounds(windows)
    const readPage = (after: PartnerMeasurementKey | null, size: number) => {
      let query = supabaseService
        .from('normalized_metering_values')
        .select('id,company_id,customer_id,period_start,period_end,quantity_kwh,direction,metering_point_id')
        .eq('company_id', context.client.company_id)
        .eq('customer_site_id', site.id)
        // Only the current revision; replaced/superseded/void corrections are filtered before the limit.
        .eq('revision_status', 'current')
        // V1 vocabulary is gross CONSUMPTION/PRODUCTION. Net series are not part of this response
        // (they would otherwise be mislabelled or double counted against gross series).
        .in('direction', [...SIMPLE_MEASUREMENT_DIRECTIONS])
        .gte('period_start', stockholmDayStartUtc(from).toISOString())
        .lt('period_start', stockholmNextDayStartUtc(to).toISOString())
        .in('resolution', resolutionValues)
      if (bounds) query = query.gte('period_start', bounds.from)
      if (bounds?.to) query = query.lt('period_start', bounds.to)
      if (after) query = query.or(partnerMeasurementAfterFilter(after))
      return query
        .order('period_start', { ascending: true })
        .order('id', { ascending: true })
        .limit(size)
    }
    // Without a delivery there is nothing to read; the walk ends with an empty page.
    const page = paged
      ? bounds ? await readPartnerMeasurementPage(readPage, cursor ? { period_start: cursor.orderValue, id: cursor.id } : null, pageSize) : { rows: [], next: null }
      : null
    const completeRows = page ? [] : bounds ? await readCompletePartnerMeasurements(readPage) : []
    // Only the customer's own deliveries; a paged walk keeps the scanned page's continuation.
    const rows = partnerMeasurementsWithinSupply(owner, page ? page.rows : completeRows, windows)
    const measurements = rows.map((row) => ({
      timestamp: row.period_start,
      // quantity_kwh is the canonical kWh amount normalized at ingest (source Wh/MWh already converted);
      // the source unit column is provenance only and is never applied again.
      value: row.quantity_kwh === null || row.quantity_kwh === undefined ? null : Number(row.quantity_kwh),
      unit: 'kWh' as const,
      type: String(row.direction).toUpperCase(),
      // One series per metering point; several meters on a site can share a timestamp (API-51).
      series_id: partnerSeriesReference(context.client.company_id, row.metering_point_id),
    }))
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: 200, operation: 'measurement.list', id: context.id })
    if (!page) return simpleJson({ site_id: site.facility_reference, measurements }, 200, context.id)
    // Every non-empty page carries a continuation; only an empty page ends the walk, so a backend
    // that capped a page below page_size can never end the series early.
    const nextCursor = page.next
      ? encodePortalCursor({ ...cursorScope, tuple: { orderValue: page.next.period_start, id: page.next.id } })
      : null
    return simpleJson(
      { site_id: site.facility_reference, measurements, next_cursor: nextCursor },
      200,
      context.id,
      nextCursor ? { [PARTNER_NEXT_CURSOR_HEADER]: nextCursor } : {},
    )
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

async function createWebhook(request: NextRequest) {
  const context = await auth(request, ['partner_webhooks.manage'])
  if (!context.ok) return context.response
  try {
    const body = await readJsonObject(request)
    assertNoTenantSelectors(body)
    ensureKeys(body, ['webhook_event', 'target_url', 'notification_email', 'signing_secret'])
    const externalEvent = String(body.webhook_event ?? '').trim().toUpperCase() as keyof typeof SIMPLE_WEBHOOK_EVENTS
    const internalEvent = SIMPLE_WEBHOOK_EVENTS[externalEvent]
    if (!internalEvent) {
      throw new SimplePartnerApiError('webhook_event is invalid.', 'webhook_event_invalid', 422, 'webhook_event')
    }
    const targetUrl = text(body.target_url)
    if (!targetUrl) throw new SimplePartnerApiError('target_url is required.', 'webhook_target_required', 422, 'target_url')
    await assertPublicWebhookTarget(targetUrl)
    const notificationEmail = text(body.notification_email)?.toLowerCase() ?? null
    if (notificationEmail && !notificationEmail.includes('@')) {
      throw new SimplePartnerApiError('notification_email is invalid.', 'notification_email_invalid', 422, 'notification_email')
    }
    const signingSecret = text(body.signing_secret)
    if (!signingSecret || signingSecret.length < 32) {
      throw new SimplePartnerApiError('signing_secret must contain at least 32 characters.', 'webhook_secret_too_short', 422, 'signing_secret')
    }
    const payloadForIdempotency = {
      webhook_event: externalEvent,
      target_url: targetUrl,
      notification_email: notificationEmail,
      signing_secret: `sha256:${createHash('sha256').update(signingSecret).digest('hex')}`,
    }
    const write = await executeIdempotentPortalWrite<Json>({
      request,
      companyId: context.client.company_id,
      clientId: context.client.id,
      customerId: null,
      operation: '/api/partner/v1/webhook/subscription',
      payload: payloadForIdempotency,
      execute: async () => {
        const result = await supabaseService.rpc('gridex_create_partner_webhook_subscription_v1', {
          p_company_id: context.client.company_id,
          p_api_client_id: context.client.id,
          p_name: `Partner ${externalEvent}`,
          p_endpoint_url: targetUrl,
          p_event_types: [internalEvent],
          p_secret: signingSecret,
          p_description: notificationEmail ? `Notification email: ${notificationEmail}` : null,
        })
        if (result.error) throw result.error
        const data = record(result.data)
        return { statusCode: 201, body: { entity_id: data.webhook_subscription_reference } }
      },
    })
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: write.statusCode, operation: 'webhook.create', id: context.id })
    return simpleJson(write.body, write.statusCode, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

export async function handleSimplePartnerApi(
  request: NextRequest,
  method: SimpleMethod,
  path: string[] | undefined,
): Promise<NextResponse | null> {
  const segments = (path ?? []).filter(Boolean)

  if (method === 'GET' && segments.length === 1 && segments[0] === 'openapi.json') {
    return NextResponse.json(partnerOpenApi, {
      headers: {
        'Cache-Control': 'public, max-age=300, s-maxage=300',
        'X-Gridex-API-Version': PARTNER_API_VERSION,
      },
    })
  }

  if (method === 'POST' && segments.length === 1 && segments[0] === 'contract') {
    return createContract(request)
  }
  if (method === 'GET' && segments.length === 3 && segments[0] === 'contract' && segments[2] === 'state') {
    return getContractState(request, segments[1])
  }

  if (method === 'POST' && segments.length === 1 && segments[0] === 'customer') {
    return createCustomer(request)
  }
  if (method === 'GET' && segments.length === 2 && segments[0] === 'customer') {
    return getCustomer(request, segments[1])
  }
  if (method === 'POST' && segments.length === 3 && segments[0] === 'customer' && segments[2] === 'site') {
    return createSite(request, segments[1])
  }
  if (method === 'GET' && segments.length === 4 && segments[0] === 'customer' && segments[2] === 'site') {
    return getSite(request, segments[1], segments[3])
  }

  if (
    segments.length === 5 &&
    segments[0] === 'customer' &&
    segments[2] === 'site' &&
    segments[4] === 'powerofattorney'
  ) {
    if (method === 'POST') return createPowerOfAttorney(request, segments[1], segments[3])
    if (method === 'GET') return getPowerOfAttorney(request, segments[1], segments[3])
  }

  if (
    method === 'GET' &&
    segments.length === 5 &&
    segments[0] === 'customer' &&
    segments[2] === 'site' &&
    segments[4] === 'invoice'
  ) {
    return getInvoices(request, segments[1], segments[3])
  }

  if (
    method === 'GET' &&
    segments.length === 5 &&
    segments[0] === 'customer' &&
    segments[2] === 'site' &&
    segments[4] === 'measurement'
  ) {
    return getMeasurements(request, segments[1], segments[3])
  }

  if (method === 'GET' && segments.length === 2 && segments[0] === 'invoice') {
    return getInvoice(request, segments[1])
  }
  if (method === 'GET' && segments.length === 3 && segments[0] === 'invoice' && segments[2] === 'pdf') {
    return getInvoicePdf(request, segments[1])
  }

  if (method === 'POST' && segments.length === 2 && segments[0] === 'webhook' && segments[1] === 'subscription') {
    return createWebhook(request)
  }

  return null
}
