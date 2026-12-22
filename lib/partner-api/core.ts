import { parseSupplyStartType, supplyStartFieldsFromEntry } from '@/lib/operations/supplyStartType'
import { inspectPdfStructure } from '@/lib/documents/pdfStructure'
import { isDefinitiveDatabaseRejection } from '@/lib/partner-api/simple'
import { clientOrServerRequestId } from '@/lib/api/requestId'
import { partnerRateLimitHeaders } from '@/lib/partner-api/rateLimitHeaders'
import { createHash, randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { effectivePowerOfAttorneyStatus } from '@/lib/customers/poaReadiness'
import { PoaApiValidityError, apiPoaPeriodEnded, poaApiValidityElapsedError, resolveApiPoaValidity, type PoaApiValidity } from '@/lib/customers/poaApiValidity'
import { storedPoaScopes } from '@/lib/customers/poaPurposes'
import { PARTNER_POA_SCOPE_BY_TRANSACTION, PartnerPoaScopeError, partnerPoaFacilityLookup, partnerPoaPurposes, partnerPoaScopeDeclaration,
  partnerPoaSignedScopes, sameScopeList, type PartnerPoaTransactionType } from './poaScope'
import { assertPublicResponsePayload } from '@/lib/api/publicPayloadSafety'
import {
  ApiInputError,
  executeIdempotentPortalWrite,
  IdempotentWriteNotStartedError,
  readJsonObject,
  requireIsoDate,
} from '@/lib/api/strictRequest'
import {
  logIntegrationApiRequest,
  requireIntegrationApiAccess,
  type IntegrationApiClient,
  type IntegrationScopeRequirement,
} from '@/lib/integrations/apiAuth'
import { facilityIdRequestError } from '@/lib/api/facilityIdInput'
import { facilityIdFromInput } from '@/lib/identity/gsrn'
import { supabaseService } from '@/lib/supabase/service'
import { buildPortalDatabasePage, decodePortalCursor, PortalCursorError, type PortalCursorTuple } from '@/lib/customer-portal/keysetPagination'
import { PARTNER_API_VERSION, partnerOpenApi } from './openApi'
import { partnerMeasurementAfterFilter, partnerMeasurementsWithinSupply, readCompletePartnerMeasurements, readPartnerSupplyWindows } from './measurementRead'
import { supplyWindowBounds } from '@/lib/customer-portal/consumptionAccess'
import { checkPartnerPreContractInformation, partnerSale, sendPartnerSigningLink } from './contractSignature'
import { acceptedSale, apiSalesEvidenceGap, signingLinkSale } from '@/lib/customer-contracts/apiSalesChannel'
import { requirePartnerOfferDirection } from './offerDirection'
import { DYNAMIC_PRICE_RISK_TEXT_SHA256, DYNAMIC_PRICE_RISK_VERSION } from '@/lib/customer-legal/dynamicPriceConsent'
import { PARTNER_VISIBLE_INVOICE_STATUSES, calendarDaysInclusive, stockholmDayStartUtc, stockholmNextDayStartUtc } from './partnerTime'

const POA_BUCKET = 'customer-documents'
const MAX_POA_BYTES = 5 * 1024 * 1024
const MAX_MEASUREMENT_DAYS = 366

type Json = Record<string, unknown>

class PartnerApiError extends Error {
  status: number
  code: string
  field?: string
  constructor(message: string, code: string, status = 400, field?: string) {
    super(message)
    this.name = 'PartnerApiError'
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

function lower(value: unknown): string | null {
  return text(value)?.toLowerCase() ?? null
}

function digits(value: unknown): string | null {
  const normalized = String(value ?? '').replace(/\D/g, '')
  return normalized || null
}

function bool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}

function requestId(request: NextRequest): string {
  return clientOrServerRequestId(request.headers)
}

function safeError(error: unknown): { status: number; code: string; message: string; field?: string } {
  if (error instanceof PartnerApiError) return error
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
    [/partner_api_offer_not_found/i, 404, 'offer_not_found', 'The published offer was not found for this API client.'],
    [/partner_api_offer_reference_required/i, 422, 'offer_reference_required', 'offer_reference is required.'],
    [/partner_api_customer_email_required/i, 422, 'customer_email_required', 'customer.email is required.'],
    [/partner_api_external_customer_id_required/i, 422, 'external_customer_id_required', 'customer.external_customer_id is required.'],
    [/partner_api_customer_identity_number_required/i, 422, 'identity_number_required', 'Private customers require identity_number.'],
    [/partner_api_customer_organization_number_required/i, 422, 'organization_number_required', 'Business customers require organization_number.'],
    [/partner_api_site_address_required/i, 422, 'site_address_required', 'site street, postal_code and city are required.'],
    [/partner_api_agreement_evidence_required/i, 422, 'agreement_evidence_required', 'A signed agreement requires signer_name and evidence_reference.'],
    // Owner decision 2026-12-20: the database refuses a signed contract priced or settled per quarter-hour (or hour) without consent.
    [/dynamic_price_consent_outdated/i, 422, 'dynamic_price_consent_outdated', `agreement.dynamic_price_consent names another risk information version than the current one (${DYNAMIC_PRICE_RISK_VERSION}). Show the current risk information and ask for the consent again.`],
    [/dynamic_price_consent_required/i, 422, 'dynamic_price_consent_required', `The offer has a quarter-hour or hourly price or settlement. A signed agreement requires agreement.dynamic_price_consent = { accepted: true, risk_information_version: "${DYNAMIC_PRICE_RISK_VERSION}" }, given after the risk information. Without it, create the contract unsigned; the customer then consents when signing.`],
    [/partner_api_customer_type_invalid/i, 422, 'customer_type_invalid', 'customer.type must be private, business or association.'],
    [/partner_api_site_electricity_type_invalid/i, 422, 'site_electricity_type_invalid', 'site.electricity_type must be consumption or production.'],
    // The stored customer has another customer type than the request stated, so other rules apply.
    [/sales_channel_evidence_incomplete/i, 422, 'sales_channel_evidence_incomplete', 'sales_channel lacks evidence required for this customer. Check customer.type and send the call and offer times, or create the contract without agreement.accepted_at.'],
    [/duplicate key|23505/i, 409, 'resource_conflict', 'A resource with the same external reference already exists.'],
  ]
  const match = known.find(([pattern]) => pattern.test(message))
  if (match) return { status: match[1], code: match[2], message: match[3] }
  return {
    status: 500,
    code: 'partner_api_internal_error',
    message: 'The request could not be completed.',
  }
}

function partnerJson(body: Json, status = 200, id: string = randomUUID(), extraHeaders: Record<string, string> = {}): NextResponse {
  const envelope = {
    ...body,
    request_id: id,
    api_version: PARTNER_API_VERSION,
  }
  if (!('error' in envelope)) assertPublicResponsePayload(envelope)
  return NextResponse.json(envelope, {
    status,
    headers: {
      ...extraHeaders,
      'Cache-Control': 'no-store',
      'X-Request-ID': id,
      'X-Gridex-API-Version': PARTNER_API_VERSION,
    },
  })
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
      metadata: { request_id: id, api_surface: 'partner_v1' },
    })
    return {
      ok: false,
      response: partnerJson({
        error: {
          code: result.errorCode,
          message: result.error,
        },
      }, result.status, id, partnerRateLimitHeaders(result)),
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
      api_surface: 'partner_v1',
      operation: input.operation,
    },
  })
}

async function failureResponse(input: {
  request: NextRequest
  client: IntegrationApiClient | null
  startedAt: number
  id: string
  error: unknown
}) {
  const normalized = safeError(input.error)
  await logIntegrationApiRequest({
    client: input.client,
    request: input.request,
    statusCode: normalized.status,
    startedAt: input.startedAt,
    errorCode: normalized.code,
    metadata: { request_id: input.id, api_surface: 'partner_v1' },
  }).catch(() => undefined)
  if (normalized.status >= 500) {
    console.error('[partner-api] request failed', {
      requestId: input.id,
      path: input.request.nextUrl.pathname,
      error: input.error,
    })
  }
  return partnerJson({
    error: {
      code: normalized.code,
      message: normalized.message,
      ...(normalized.field ? { field: normalized.field } : {}),
    },
  }, normalized.status, input.id)
}

function ensureKeys(body: Json, allowed: string[]) {
  const allow = new Set(allowed)
  const invalid = Object.keys(body).find((key) => !allow.has(key))
  if (invalid) {
    throw new PartnerApiError(`Unsupported field: ${invalid}`, 'unsupported_field', 422, invalid)
  }
  if ('company_id' in body || 'tenant_id' in body) {
    throw new PartnerApiError(
      'Tenant selection is not accepted in request payloads.',
      'tenant_selection_forbidden',
      422,
    )
  }
}

function normalizeCustomerType(value: unknown): 'private' | 'business' | 'association' {
  const normalized = lower(value) === 'company' ? 'business' : lower(value) ?? 'private'
  if (!['private', 'business', 'association'].includes(normalized)) {
    throw new PartnerApiError('Invalid customer type.', 'customer_type_invalid', 422, 'type')
  }
  return normalized as 'private' | 'business' | 'association'
}

function normalizeSiteType(value: unknown): 'consumption' | 'production' {
  const normalized = lower(value) ?? 'consumption'
  if (!['consumption', 'production'].includes(normalized)) {
    throw new PartnerApiError('Invalid site electricity type.', 'site_electricity_type_invalid', 422, 'electricity_type')
  }
  return normalized as 'consumption' | 'production'
}

function customerWrite(body: Json) {
  ensureKeys(body, [
    'external_customer_id', 'type', 'customer_type', 'first_name', 'last_name',
    'company_name', 'identity_number', 'soc_id', 'organization_number', 'org_number',
    'email', 'phone', 'cell_phone', 'invoice_address', 'zip_code', 'city', 'country',
    'metadata',
  ])
  const customerType = normalizeCustomerType(body.type ?? body.customer_type)
  const externalCustomerId = text(body.external_customer_id)
  const email = lower(body.email)
  const identityNumber = digits(body.identity_number ?? body.soc_id)
  const organizationNumber = digits(body.organization_number ?? body.org_number)
  if (!externalCustomerId) throw new PartnerApiError('external_customer_id is required.', 'external_customer_id_required', 422)
  if (!email || !email.includes('@')) throw new PartnerApiError('email is required.', 'customer_email_required', 422)
  if (customerType === 'private' && (!identityNumber || identityNumber.length < 10)) {
    throw new PartnerApiError('identity_number is required.', 'identity_number_required', 422)
  }
  if (customerType !== 'private' && (!organizationNumber || organizationNumber.length < 10)) {
    throw new PartnerApiError('organization_number is required.', 'organization_number_required', 422)
  }
  const invoiceAddress = record(body.invoice_address)
  return {
    customerType,
    externalCustomerId,
    email,
    identityNumber,
    organizationNumber,
    firstName: text(body.first_name),
    lastName: text(body.last_name),
    companyName: text(body.company_name),
    phone: text(body.phone ?? body.cell_phone),
    billingStreet: text(invoiceAddress.street ?? body.invoice_address),
    billingPostalCode: text(invoiceAddress.postal_code ?? body.zip_code),
    billingCity: text(invoiceAddress.city ?? body.city),
    billingCountry: (text(invoiceAddress.country ?? body.country) ?? 'SE').toUpperCase(),
    metadata: record(body.metadata),
  }
}

async function resolveCustomer(companyId: string, reference: string) {
  const result = await supabaseService
    .from('customers')
    .select('id,customer_reference,customer_number,external_customer_id,customer_type,status,first_name,last_name,company_name,email,phone,billing_street,billing_postal_code,billing_city,billing_country')
    .eq('company_id', companyId)
    .eq('customer_reference', reference)
    .maybeSingle()
  if (result.error) throw result.error
  if (!result.data) throw new PartnerApiError('Customer not found.', 'customer_not_found', 404)
  return result.data
}

async function resolveSite(companyId: string, reference: string) {
  const result = await supabaseService
    .from('customer_sites')
    .select('id,customer_id,facility_reference,facility_id,site_name,site_type,status,street,postal_code,city,country,price_area_code,grid_area_code,annual_consumption_kwh,move_in_date,data_quality_status')
    .eq('company_id', companyId)
    .eq('facility_reference', reference)
    .maybeSingle()
  if (result.error) throw result.error
  if (!result.data) throw new PartnerApiError('Site not found.', 'site_not_found', 404)
  return result.data
}

async function resolveContract(companyId: string, reference: string) {
  const result = await supabaseService
    .from('customer_contracts')
    .select('id,customer_id,customer_site_id,customer_contract_reference,contract_number,status,status_reason_code,contract_name,contract_type,offer_reference,energy_direction,requested_start_date,confirmed_start_date,actual_start_date,signed_at,starts_at,ends_at,created_at,updated_at,customer_number')
    .eq('company_id', companyId)
    .eq('customer_contract_reference', reference)
    .maybeSingle()
  if (result.error) throw result.error
  if (!result.data) throw new PartnerApiError('Contract not found.', 'contract_not_found', 404)
  return result.data
}

function preparePoaPdf(companyId: string, value: unknown, extension: unknown) {
  const raw = text(value)
  if (!raw) return null
  const ext = (text(extension) ?? 'pdf').toLowerCase().replace(/^\./, '')
  if (ext !== 'pdf') {
    throw new PartnerApiError('Only PDF is accepted for power of attorney documents.', 'poa_file_type_invalid', 422, 'file_extension')
  }
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(raw)) {
    throw new PartnerApiError('file_base64 is invalid.', 'poa_file_base64_invalid', 422, 'file_base64')
  }
  const bytes = Buffer.from(raw.replace(/\s/g, ''), 'base64')
  if (!bytes.length || bytes.length > MAX_POA_BYTES) {
    throw new PartnerApiError('Power of attorney PDF must be between 1 byte and 5 MB.', 'poa_file_size_invalid', 413, 'file_base64')
  }
  if (!inspectPdfStructure(bytes).ok) {
    throw new PartnerApiError('The uploaded document is not a PDF or is not a readable PDF document.', 'poa_file_signature_invalid', 422, 'file_base64')
  }
  const digest = createHash('sha256').update(bytes).digest('hex')
  const path = `partner-api/${companyId}/${randomUUID()}.pdf`
  return { path, sha256: digest, bytes }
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

async function cleanupPoa(path: string | null | undefined) {
  if (!path) return
  await supabaseService.storage.from(POA_BUCKET).remove([path]).catch(() => undefined)
}

function publicCustomer(row: Record<string, unknown>) {
  return {
    customer_reference: row.customer_reference ?? null,
    customer_number: row.customer_number ?? null,
    external_customer_id: row.external_customer_id ?? null,
    type: row.customer_type ?? null,
    status: row.status ?? null,
    first_name: row.first_name ?? null,
    last_name: row.last_name ?? null,
    company_name: row.company_name ?? null,
    email: row.email ?? null,
    phone: row.phone ?? null,
    invoice_address: {
      street: row.billing_street ?? null,
      postal_code: row.billing_postal_code ?? null,
      city: row.billing_city ?? null,
      country: row.billing_country ?? null,
    },
  }
}

function publicSite(row: Record<string, unknown>) {
  return {
    site_reference: row.facility_reference ?? null,
    name: row.site_name ?? null,
    status: row.status ?? null,
    electricity_type: row.site_type ?? null,
    facility_id: row.facility_id ?? null,
    address: {
      street: row.street ?? null,
      postal_code: row.postal_code ?? null,
      city: row.city ?? null,
      country: row.country ?? null,
    },
    price_area: row.price_area_code ?? null,
    grid_area: row.grid_area_code ?? null,
    annual_consumption_kwh: row.annual_consumption_kwh ?? null,
    move_in_date: row.move_in_date ?? null,
    data_quality_status: row.data_quality_status ?? null,
  }
}

function publicContract(row: Record<string, unknown>) {
  return {
    contract_reference: row.customer_contract_reference ?? null,
    contract_number: row.contract_number ?? null,
    customer_number: row.customer_number ?? null,
    status: row.status ?? null,
    status_reason: row.status_reason_code ?? null,
    name: row.contract_name ?? null,
    contract_type: row.contract_type ?? null,
    offer_reference: row.offer_reference ?? null,
    electricity_type: row.energy_direction ?? null,
    requested_start_date: row.requested_start_date ?? null,
    confirmed_start_date: row.confirmed_start_date ?? null,
    actual_start_date: row.actual_start_date ?? null,
    signed_at: row.signed_at ?? null,
    starts_at: row.starts_at ?? null,
    ends_at: row.ends_at ?? null,
    created_at: row.created_at ?? null,
    updated_at: row.updated_at ?? null,
  }
}

async function createCustomer(request: NextRequest) {
  const context = await auth(request, ['partner_customers.write'])
  if (!context.ok) return context.response
  try {
    const body = await readJsonObject(request)
    const normalized = customerWrite(body)
    const write = await executeIdempotentPortalWrite<Json>({
      request,
      companyId: context.client.company_id,
      clientId: context.client.id,
      customerId: null,
      operation: '/api/partner/v1/customers',
      payload: body,
      execute: async () => {
        const result = await supabaseService
          .from('customers')
          .insert({
            company_id: context.client.company_id,
            customer_type: normalized.customerType,
            status: 'active',
            first_name: normalized.firstName,
            last_name: normalized.lastName,
            full_name: text(`${normalized.firstName ?? ''} ${normalized.lastName ?? ''}`),
            company_name: normalized.companyName,
            personal_number: normalized.customerType === 'private' ? normalized.identityNumber : null,
            identity_number: normalized.customerType === 'private' ? normalized.identityNumber : null,
            org_number: normalized.customerType === 'private' ? null : normalized.organizationNumber,
            organization_number: normalized.customerType === 'private' ? null : normalized.organizationNumber,
            email: normalized.email,
            phone: normalized.phone,
            source: 'api',
            acquisition_channel: 'partner_api',
            external_customer_id: normalized.externalCustomerId,
            billing_street: normalized.billingStreet,
            billing_postal_code: normalized.billingPostalCode,
            billing_city: normalized.billingCity,
            billing_country: normalized.billingCountry,
            metadata: {
              source_channel: 'partner_api',
              api_client_id: context.client.id,
              external_payload_metadata: normalized.metadata,
            },
          })
          .select('customer_reference,customer_number,external_customer_id')
          .single()
        if (result.error) throw result.error
        return { statusCode: 201, body: { data: result.data } }
      },
    })
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: write.statusCode, operation: 'customer.create', id: context.id })
    return partnerJson(write.body, write.statusCode, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

async function createSite(request: NextRequest) {
  const context = await auth(request, ['partner_sites.write'])
  if (!context.ok) return context.response
  try {
    const body = await readJsonObject(request)
    ensureKeys(body, [
      'customer_reference', 'name', 'electricity_type', 'site_electricity_type',
      'facility_id', 'address', 'street', 'postal_code', 'zip_code', 'city', 'country',
      'move_in_date', 'start_type', 'requested_start_date', 'annual_consumption_kwh',
    ])
    const customerReference = text(body.customer_reference)
    if (!customerReference) throw new PartnerApiError('customer_reference is required.', 'customer_reference_required', 422)
    const customer = await resolveCustomer(context.client.company_id, customerReference)
    const address = record(body.address)
    const street = text(address.street ?? body.street)
    const postalCode = text(address.postal_code ?? body.postal_code ?? body.zip_code)
    const city = text(address.city ?? body.city)
    if (!street || !postalCode || !city) throw new PartnerApiError('street, postal_code and city are required.', 'site_address_required', 422)
    const siteType = normalizeSiteType(body.electricity_type ?? body.site_electricity_type)
    const startType = parseSupplyStartType(body.start_type)
    if (body.start_type !== undefined && body.start_type !== null && !startType) {
      throw new PartnerApiError('start_type must be switch, move_in or takeover.', 'start_type_invalid', 422, 'start_type')
    }
    const supplyStart = supplyStartFieldsFromEntry({
      type: startType,
      moveInDate: body.move_in_date ? requireIsoDate(body.move_in_date, 'move_in_date') : null,
      requestedStartDate: body.requested_start_date ? requireIsoDate(body.requested_start_date, 'requested_start_date') : null,
    })
    const annual = body.annual_consumption_kwh === undefined || body.annual_consumption_kwh === null
      ? null
      : Number(body.annual_consumption_kwh)
    if (annual !== null && (!Number.isFinite(annual) || annual < 0)) {
      throw new PartnerApiError('annual_consumption_kwh must be a non-negative number.', 'annual_consumption_invalid', 422)
    }
    const write = await executeIdempotentPortalWrite<Json>({
      request,
      companyId: context.client.company_id,
      clientId: context.client.id,
      customerId: String(customer.id),
      operation: '/api/partner/v1/sites',
      payload: body,
      // A new request only: a completed one with the same key replays its answer.
      invalidRequest: facilityIdRequestError([{ value: body.facility_id, field: 'facility_id' }]),
      execute: async () => {
        const result = await supabaseService
          .from('customer_sites')
          .insert({
            company_id: context.client.company_id,
            customer_id: customer.id,
            site_name: text(body.name) ?? `${street}, ${city}`,
            site_type: siteType,
            status: 'draft',
            facility_id: facilityIdFromInput(body.facility_id === undefined || body.facility_id === null ? null : String(body.facility_id)),
            street,
            address: street,
            postal_code: postalCode,
            city,
            country: (text(address.country ?? body.country) ?? 'SE').toUpperCase(),
            move_in_date: supplyStart.move_in_date,
            annual_consumption_kwh: annual,
            metadata: { source_channel: 'partner_api', api_client_id: context.client.id, ...supplyStart.metadata },
          })
          .select('facility_reference,facility_id,site_name,site_type,status,street,postal_code,city,country,move_in_date,annual_consumption_kwh')
          .single()
        if (result.error) throw result.error
        return { statusCode: 201, body: { data: publicSite(result.data) } }
      },
    })
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: write.statusCode, operation: 'site.create', id: context.id })
    return partnerJson(write.body, write.statusCode, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

/**
 * The optional validity choice of a partner fullmakt (owner decision 2026-12-19); null = acceptance day and 12 months.
 * Not judged against today here: partnerPoaPeriodEnded does that after the idempotency lookup.
 */
function partnerPoaValidity(value: unknown, acceptedAt: string | null, field: string): PoaApiValidity | null {
  try {
    return resolveApiPoaValidity(value, acceptedAt, { today: null })
  } catch (error) {
    if (error instanceof PoaApiValidityError) throw new PartnerApiError(error.message, error.code, 422, field)
    throw error
  }
}

/** SWITCH or MOVE_OUT; anything else is refused before any write (OPS-1811-25, same rule as the simple surface). */
function partnerPoaTransactionType(value: unknown, field: string): PartnerPoaTransactionType {
  const normalized = (text(value) ?? 'SWITCH').toUpperCase()
  if (normalized === 'SWITCH' || normalized === 'MOVE_OUT') return normalized
  throw new PartnerApiError('transaction_type must be SWITCH or MOVE_OUT.', 'transaction_type_invalid', 422, field)
}

/**
 * The frozen scope list of a partner fullmakt (owner decision 2026-12-19): a switch
 * covers the switch, grid-owner data and the current contract; the optional
 * facility_information_lookup adds metering data. Recorded by the database as
 * declared by the partner for its uploaded document (20261222570000).
 */
function partnerPoaScopes(transactionType: PartnerPoaTransactionType, value: unknown, field: string) {
  try {
    const facilityLookup = partnerPoaFacilityLookup(value)
    return { facilityLookup, scopes: partnerPoaSignedScopes(transactionType, facilityLookup) }
  } catch (error) {
    if (error instanceof PartnerPoaScopeError) throw new PartnerApiError(error.message, error.code, 422, field)
    throw error
  }
}

/**
 * 422 power_of_attorney_validity_elapsed when the fullmakt period has already
 * ended (owner decision 2026-12-19): the chosen last day, or without a choice
 * the default last day from the Stockholm acceptance day, is before today in
 * Stockholm. Passed as invalidRequest, so only a new request is refused and a
 * completed request with the same key replays its stored answer.
 */
function partnerPoaPeriodEnded(validity: PoaApiValidity | null, acceptedAt: string | null, prefix: string): ApiInputError | undefined {
  const basis = apiPoaPeriodEnded({ validity, acceptedAt })
  if (!basis) return undefined
  const error = poaApiValidityElapsedError()
  return new ApiInputError(error.message, error.code, 422, `${prefix}${basis === 'validity' ? 'validity' : 'accepted_at'}`)
}

function poaNormalized(body: Json) {
  ensureKeys(body, [
    'customer_reference', 'site_reference', 'contract_reference', 'accepted', 'accepted_at',
    'signer_name', 'signer_identity_number', 'poa_type', 'transaction_type',
    'evidence_reference', 'file_base64', 'file_extension', 'validity', 'facility_information_lookup',
  ])
  if (bool(body.accepted) !== true) {
    throw new PartnerApiError('accepted must be true for a signed power of attorney.', 'power_of_attorney_not_accepted', 422, 'accepted')
  }
  const customerReference = text(body.customer_reference)
  const siteReference = text(body.site_reference)
  const signerName = text(body.signer_name)
  const evidenceReference = text(body.evidence_reference)
  if (!customerReference) throw new PartnerApiError('customer_reference is required.', 'customer_reference_required', 422)
  if (!siteReference) throw new PartnerApiError('site_reference is required.', 'site_reference_required', 422)
  if (!signerName) throw new PartnerApiError('signer_name is required.', 'signer_name_required', 422)
  if (!evidenceReference) throw new PartnerApiError('evidence_reference is required.', 'evidence_reference_required', 422)
  const acceptedAt = acceptedAtValue(body.accepted_at)
  const transactionType = partnerPoaTransactionType(body.transaction_type, 'transaction_type')
  return {
    customerReference,
    siteReference,
    contractReference: text(body.contract_reference),
    acceptedAt,
    validity: partnerPoaValidity(body.validity, acceptedAt, 'validity'),
    signerName,
    signerIdentityNumber: digits(body.signer_identity_number),
    poaType: lower(body.poa_type) ?? 'web',
    transactionType,
    poaScopes: partnerPoaScopes(transactionType, body.facility_information_lookup, 'facility_information_lookup'),
    evidenceReference,
  }
}

/** accepted_at must be an ISO 8601 timestamp with time zone that is not in the future. */
function acceptedAtValue(value: unknown): string {
  const raw = text(value)
  if (!raw) return new Date().toISOString()
  const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/
  const parsed = new Date(raw)
  if (!iso.test(raw) || Number.isNaN(parsed.getTime())) {
    throw new PartnerApiError('accepted_at must be an ISO 8601 timestamp with time zone.', 'accepted_at_invalid', 422, 'accepted_at')
  }
  if (parsed.getTime() > Date.now() + 5 * 60_000) {
    throw new PartnerApiError('accepted_at cannot be in the future.', 'accepted_at_invalid', 422, 'accepted_at')
  }
  return parsed.toISOString()
}

async function createPowerOfAttorney(request: NextRequest) {
  const context = await auth(request, ['partner_power_of_attorney.write'])
  if (!context.ok) return context.response
  try {
    const body = await readJsonObject(request, 7 * 1024 * 1024)
    const normalized = poaNormalized(body)
    const customer = await resolveCustomer(context.client.company_id, normalized.customerReference)
    const site = await resolveSite(context.client.company_id, normalized.siteReference)
    if (String(site.customer_id) !== String(customer.id)) {
      throw new PartnerApiError('Site does not belong to customer.', 'site_customer_mismatch', 409)
    }
    let contractId: string | null = null
    if (normalized.contractReference) {
      const contract = await resolveContract(context.client.company_id, normalized.contractReference)
      if (String(contract.customer_id) !== String(customer.id) || String(contract.customer_site_id ?? '') !== String(site.id)) {
        throw new PartnerApiError('Contract does not belong to customer/site.', 'contract_resource_mismatch', 409)
      }
      contractId = String(contract.id)
    }
    const file = preparePoaPdf(context.client.company_id, body.file_base64, body.file_extension)
    const idempotencyPayload = { ...body, file_base64: file ? `sha256:${file.sha256}` : null }
    const write = await executeIdempotentPortalWrite<Json>({
      request,
      companyId: context.client.company_id,
      clientId: context.client.id,
      customerId: String(customer.id),
      operation: '/api/partner/v1/powers-of-attorney',
      payload: idempotencyPayload,
      invalidRequest: partnerPoaPeriodEnded(normalized.validity, normalized.acceptedAt, ''),
      execute: async () => {
        const result = await withStoredPoaPdf(file, () => supabaseService
          .from('powers_of_attorney')
          .insert({
            company_id: context.client.company_id,
            customer_id: customer.id,
            site_id: site.id,
            customer_site_id: site.id,
            contract_id: contractId,
            customer_contract_id: contractId,
            // A move-out never gets supplier-switch scope (OPS-1811-25).
            scope: PARTNER_POA_SCOPE_BY_TRANSACTION[normalized.transactionType],
            status: 'signed',
            signed_at: normalized.acceptedAt,
            accepted_at: normalized.acceptedAt,
            // A validity choice is applied as resolved; the database verifies it (20261222420000).
            ...(normalized.validity ? { valid_from: normalized.validity.validFrom, valid_to: normalized.validity.validTo,
              valid_until: normalized.validity.validTo } : {}),
            signer_name: normalized.signerName,
            signer_identity_number: normalized.signerIdentityNumber,
            method: normalized.poaType,
            accepted_source: 'partner_api',
            source: 'partner_api',
            document_path: file?.path ?? null,
            document_hash: file?.sha256 ?? null,
            // The partner's declared scope list for its uploaded document; the database
            // records that basis and refuses any other list (20261222570000).
            ...(normalized.poaScopes.scopes.length ? { signed_scope_snapshot: normalized.poaScopes.scopes } : {}),
            evidence_payload: {
              evidence_reference: normalized.evidenceReference,
              transaction_type: normalized.transactionType,
              ...(normalized.validity ? { validity_choice: normalized.validity.choice } : {}),
              ...(normalized.poaScopes.scopes.length
                ? { scope_declaration: partnerPoaScopeDeclaration(normalized.poaScopes.facilityLookup) } : {}),
            },
            metadata: { source_channel: 'partner_api', api_client_id: context.client.id },
            customer_number: customer.customer_number,
            external_customer_id: customer.external_customer_id,
          })
          .select('power_of_attorney_reference,status,signed_at,method,valid_from,valid_to,valid_until,signed_scope_snapshot')
          .single())
        if (result.error) throw result.error
        const stored = record(result.data)
        if (!sameScopeList(stored.signed_scope_snapshot, normalized.poaScopes.scopes)) throw new Error('partner_poa_scope_readback_mismatch')
        return { statusCode: 201, body: { data: {
          power_of_attorney_reference: stored.power_of_attorney_reference, status: stored.status, signed_at: stored.signed_at,
          method: stored.method, valid_from: stored.valid_from ?? null, valid_until: stored.valid_to ?? stored.valid_until ?? null,
          purposes: partnerPoaPurposes(normalized.poaScopes.scopes),
        } } }
      },
    })
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: write.statusCode, operation: 'power_of_attorney.create', id: context.id })
    return partnerJson(write.body, write.statusCode, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

/**
 * agreement.dynamic_price_consent of a signed partner contract: null when not
 * sent (the database then refuses an offer that needs it); otherwise accepted
 * true and the current risk information version (and text checksum when sent).
 */
function partnerPriceConsent(value: unknown, acceptedAt: unknown): Json | null {
  if (value === undefined || value === null) return null
  const consent = record(value)
  if (!Object.keys(consent).length || consent.accepted !== true) {
    throw new PartnerApiError('agreement.dynamic_price_consent.accepted must be true.', 'dynamic_price_consent_required', 422, 'agreement.dynamic_price_consent')
  }
  const version = text(consent.risk_information_version)
  if (!version) {
    throw new PartnerApiError('agreement.dynamic_price_consent.risk_information_version is required.', 'dynamic_price_consent_required', 422, 'agreement.dynamic_price_consent')
  }
  if (version !== DYNAMIC_PRICE_RISK_VERSION || (consent.risk_text_sha256 !== undefined && consent.risk_text_sha256 !== DYNAMIC_PRICE_RISK_TEXT_SHA256)) {
    throw new PartnerApiError(`agreement.dynamic_price_consent names another risk information version than the current one (${DYNAMIC_PRICE_RISK_VERSION}).`,
      'dynamic_price_consent_outdated', 422, 'agreement.dynamic_price_consent')
  }
  const at = new Date(String(consent.consented_at ?? acceptedAt))
  if (Number.isNaN(at.getTime())) {
    throw new PartnerApiError('agreement.dynamic_price_consent.consented_at is invalid.', 'dynamic_price_consent_required', 422, 'agreement.dynamic_price_consent')
  }
  const consentedOn = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(at)
  return { accepted: true, risk_information_version: version, consented_on: consentedOn }
}

async function createContract(request: NextRequest) {
  const context = await auth(request, ['partner_contracts.write'])
  if (!context.ok) return context.response
  try {
    const body = await readJsonObject(request, 7 * 1024 * 1024)
    ensureKeys(body, [
      'offer_reference', 'external_customer_id', 'customer', 'site', 'agreement',
      'power_of_attorney', 'requested_start_date', 'requested_start_mode', 'metadata', 'sales_channel',
    ])
    const customerBody = record(body.customer)
    const customer = customerWrite({ ...customerBody, external_customer_id: customerBody.external_customer_id ?? body.external_customer_id })
    const siteBody = record(body.site)
    const siteType = normalizeSiteType(siteBody.electricity_type ?? siteBody.site_electricity_type)
    const siteAddress = record(siteBody.address)
    const siteStreet = text(
      siteAddress.street ??
      siteBody.street ??
      (typeof siteBody.address === 'string' ? siteBody.address : null),
    )
    const sitePostalCode = text(siteAddress.postal_code ?? siteBody.postal_code ?? siteBody.zip_code)
    const siteCity = text(siteAddress.city ?? siteBody.city)
    const siteCountry = (text(siteAddress.country ?? siteBody.country) ?? 'SE').toUpperCase()
    if (!siteStreet || !sitePostalCode || !siteCity) {
      throw new PartnerApiError(
        'site.address.street, postal_code and city are required.',
        'site_address_required',
        422,
        'site.address',
      )
    }
    body.site = {
      ...siteBody,
      street: siteStreet,
      address: siteStreet,
      postal_code: sitePostalCode,
      city: siteCity,
      country: siteCountry,
    }
    const offerReference = text(body.offer_reference)
    if (!offerReference) throw new PartnerApiError('offer_reference is required.', 'offer_reference_required', 422)
    if (body.requested_start_date) requireIsoDate(body.requested_start_date, 'requested_start_date')
    const startMode = lower(body.requested_start_mode) ?? 'earliest_possible'
    if (!['earliest_possible', 'specific_date'].includes(startMode)) {
      throw new PartnerApiError('requested_start_mode is invalid.', 'requested_start_mode_invalid', 422)
    }
    const agreement = record(body.agreement)
    // An accepted contract, or one the customer gets a link for, needs to say how it was sold (N37).
    const { sale, customerKind, invalid: saleInvalid } = partnerSale(body.sales_channel, {
      required: Boolean(agreement.accepted_at), customerType: customer.customerType, organizationNumber: customer.organizationNumber })
    if (agreement.accepted_at) {
      if (!text(agreement.signer_name) || !text(agreement.evidence_reference)) {
        throw new PartnerApiError('Signed agreement requires signer_name and evidence_reference.', 'agreement_evidence_required', 422)
      }
      const accepted = new Date(String(agreement.accepted_at))
      if (Number.isNaN(accepted.getTime())) throw new PartnerApiError('agreement.accepted_at is invalid.', 'agreement_accepted_at_invalid', 422)
      if (agreement.distance_agreement !== undefined && bool(agreement.distance_agreement) === null) {
        throw new PartnerApiError('agreement.distance_agreement must be boolean.', 'agreement_distance_invalid', 422)
      }
    }
    // Owner decision 2026-12-20: a contract created already signed needs the
    // customer's consent to quarter-hour pricing when its offer is priced or
    // settled per quarter-hour (or hour). The database decides whether it is
    // needed and records it for the new contract in the same transaction.
    const priceConsent = agreement.accepted_at ? partnerPriceConsent(agreement.dynamic_price_consent, agreement.accepted_at) : null
    let poaFile: PreparedPoaPdf | null = null
    let poaValidity: PoaApiValidity | null = null
    let poaFacilityLookup = false
    let poaTransaction: PartnerPoaTransactionType | null = null
    let poaEnded: ApiInputError | undefined
    const poa = record(body.power_of_attorney)
    if (Object.keys(poa).length) {
      if (bool(poa.accepted) !== true) throw new PartnerApiError('power_of_attorney.accepted must be true.', 'power_of_attorney_not_accepted', 422)
      // The registration stores SWITCH as supplier_switch and MOVE_OUT as move_out; facility lookup adds metering data to either.
      poaTransaction = partnerPoaTransactionType(poa.transaction_type, 'power_of_attorney.transaction_type')
      poaFacilityLookup = partnerPoaScopes(poaTransaction, poa.facility_information_lookup, 'power_of_attorney.facility_information_lookup').facilityLookup
      if (!text(poa.signer_name) || !text(poa.evidence_reference)) {
        throw new PartnerApiError('Power of attorney requires signer_name and evidence_reference.', 'power_of_attorney_evidence_required', 422)
      }
      const file = preparePoaPdf(context.client.company_id, poa.file_base64, poa.file_extension)
      poaFile = file
      const poaAcceptedAt = text(poa.accepted_at) ? acceptedAtValue(poa.accepted_at) : null
      if (poa.validity !== undefined && poa.validity !== null) {
        poaValidity = partnerPoaValidity(poa.validity, poaAcceptedAt, 'power_of_attorney.validity')
      }
      poaEnded = partnerPoaPeriodEnded(poaValidity, poaAcceptedAt, 'power_of_attorney.')
      body.power_of_attorney = {
        ...poa,
        document_path: file?.path ?? null,
        document_sha256: file?.sha256 ?? null,
      }
    }
    const idempotencyPayload = {
      ...body,
      power_of_attorney: Object.keys(record(body.power_of_attorney)).length
        ? {
            ...record(body.power_of_attorney),
            file_base64: undefined,
            document_path: undefined,
            document_sha256: text(record(body.power_of_attorney).document_sha256),
          }
        : undefined,
    }
    const write = await executeIdempotentPortalWrite<Json>({
      request,
      companyId: context.client.company_id,
      clientId: context.client.id,
      customerId: null,
      operation: '/api/partner/v1/contracts',
      payload: idempotencyPayload,
      invalidRequest: saleInvalid ?? poaEnded,
      execute: async () => {
        await requirePartnerOfferDirection({
          companyId: context.client.company_id,
          offerReference,
          customerType: customer.customerType === 'association' ? null : customer.customerType,
          siteType,
          field: 'site.electricity_type',
        })
        // Bind the native mutation to exactly the direction validated above.
        // Keep the historical request hash unchanged for completed retries.
        const payload: Json = { ...body, site: { ...record(body.site), electricity_type: siteType } }
        delete payload.sales_channel
        // Signed only when the partner states that the customer saw the quote's pre-contract
        // information and the sale has the evidence the law asks for (a written offer after a call,
        // paper or consent to a digital form at the customer's home); otherwise the contract is
        // created unsigned and the customer gets a link.
        const information = agreement.accepted_at
          ? await checkPartnerPreContractInformation({
            companyId: context.client.company_id, offerReference, statement: agreement.pre_contract_information,
            acceptedAt: new Date(String(agreement.accepted_at)).toISOString(),
          })
          : null
        const refusedReason = !information || !sale ? null
          : information.shown ? apiSalesEvidenceGap(sale, customerKind, String(agreement.accepted_at)) : information.reason
        if (refusedReason) {
          payload.agreement = agreement.distance_agreement === undefined ? {} : { distance_agreement: agreement.distance_agreement }
        } else if (information?.shown) {
          // The proof is stored in the same transaction as the signed contract; the quote holds the full text.
          payload.metadata = { ...record(body.metadata), pre_contract_information: {
            ...information.receipt, quote_reference: text(record(agreement.pre_contract_information).quote_reference) } }
        }
        const signed = Boolean(information && !refusedReason)
        const consent = signed ? priceConsent : null
        const result = await withStoredPoaPdf(poaFile, () => sale
          // The contract and how it was sold are stored in one transaction (20261222991000).
          ? supabaseService.rpc('gridex_create_partner_contract_with_sales_channel_v1', {
            p_company_id: context.client.company_id, p_api_client_id: context.client.id, p_payload: payload,
            p_poa_validity: poaValidity?.choice ?? null, p_poa_facility_lookup: poaFacilityLookup, p_price_consent: consent,
            ...(signed
              ? { p_sales_method: 'api_agreement', p_sales_registration: acceptedSale(sale, String(agreement.accepted_at)).registration }
              : { p_sales_method: 'signing_link', p_sales_registration: signingLinkSale(sale).registration }),
          })
          : poaFacilityLookup
          // The declared facility lookup is frozen with the fullmakt and read back (20261222570000).
          ? supabaseService.rpc('gridex_create_partner_contract_with_poa_scope_v1', {
            p_company_id: context.client.company_id, p_api_client_id: context.client.id, p_payload: payload,
            p_poa_validity: poaValidity?.choice ?? null,
          })
          : poaValidity
          // The chosen fullmakt validity is applied and read back in the same transaction (20261222420000).
          ? supabaseService.rpc('gridex_create_partner_contract_with_poa_validity_v1', {
            p_company_id: context.client.company_id, p_api_client_id: context.client.id, p_payload: payload,
            p_poa_validity: poaValidity.choice,
          })
          : supabaseService.rpc('gridex_create_partner_contract_v1', {
            p_company_id: context.client.company_id, p_api_client_id: context.client.id, p_payload: payload,
          }))
        if (result.error) throw result.error
        const created = record(result.data)
        // What the created fullmakt covers: the frozen list the database stores for it (20261222570000).
        if (Object.keys(record(created.power_of_attorney)).length && poaTransaction) {
          created.power_of_attorney = { ...record(created.power_of_attorney),
            purposes: partnerPoaPurposes(partnerPoaSignedScopes(poaTransaction, poaFacilityLookup)) }
        }
        if (refusedReason && sale) {
          created.contract_signature = {
            status: 'customer_signature_required', reason: refusedReason,
            signing_link: await sendPartnerSigningLink({
              companyId: context.client.company_id, apiClientId: context.client.id, contractReference: created.contract_reference, sale }),
          }
        }
        return { statusCode: 201, body: { data: created as unknown } }
      },
    })
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: write.statusCode, operation: 'contract.create', id: context.id })
    return partnerJson(write.body, write.statusCode, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

async function createWebhook(request: NextRequest) {
  const context = await auth(request, ['partner_webhooks.manage'])
  if (!context.ok) return context.response
  try {
    const body = await readJsonObject(request)
    ensureKeys(body, ['name', 'endpoint_url', 'event_types', 'signing_secret', 'description'])
    const name = text(body.name)
    const endpointUrl = text(body.endpoint_url)
    const secret = text(body.signing_secret)
    const eventTypes = Array.isArray(body.event_types)
      ? body.event_types.map((item) => text(item)).filter((item): item is string => Boolean(item))
      : []
    if (!name) throw new PartnerApiError('name is required.', 'webhook_name_required', 422)
    if (!endpointUrl || !endpointUrl.startsWith('https://')) throw new PartnerApiError('endpoint_url must use HTTPS.', 'webhook_https_required', 422)
    if (!secret || secret.length < 32) throw new PartnerApiError('signing_secret must contain at least 32 characters.', 'webhook_secret_too_short', 422)
    if (!eventTypes.length) throw new PartnerApiError('event_types is required.', 'webhook_event_types_required', 422)
    const secretHash = createHash('sha256').update(secret).digest('hex')
    const payloadForIdempotency = { ...body, signing_secret: `sha256:${secretHash}` }
    const write = await executeIdempotentPortalWrite<Json>({
      request,
      companyId: context.client.company_id,
      clientId: context.client.id,
      customerId: null,
      operation: '/api/partner/v1/webhooks/subscriptions',
      payload: payloadForIdempotency,
      execute: async () => {
        const result = await supabaseService.rpc('gridex_create_partner_webhook_subscription_v1', {
          p_company_id: context.client.company_id,
          p_api_client_id: context.client.id,
          p_name: name,
          p_endpoint_url: endpointUrl,
          p_event_types: eventTypes,
          p_secret: secret,
          p_description: text(body.description),
        })
        if (result.error) throw result.error
        return { statusCode: 201, body: { data: result.data as unknown } }
      },
    })
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: write.statusCode, operation: 'webhook.create', id: context.id })
    return partnerJson(write.body, write.statusCode, context.id)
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
    return partnerJson({ data: publicCustomer(customer) }, 200, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

async function getSite(request: NextRequest, siteReference: string) {
  const context = await auth(request, ['customer_sites.read'])
  if (!context.ok) return context.response
  try {
    const site = await resolveSite(context.client.company_id, siteReference)
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: 200, operation: 'site.get', id: context.id })
    return partnerJson({ data: publicSite(site) }, 200, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

async function getContract(request: NextRequest, contractReference: string, statusOnly: boolean) {
  const context = await auth(request, ['customer_contracts.read'])
  if (!context.ok) return context.response
  try {
    const contract = await resolveContract(context.client.company_id, contractReference)
    const data = statusOnly
      ? {
          contract_reference: contract.customer_contract_reference,
          status: contract.status,
          status_reason: contract.status_reason_code ?? null,
          requested_start_date: contract.requested_start_date ?? null,
          confirmed_start_date: contract.confirmed_start_date ?? null,
          actual_start_date: contract.actual_start_date ?? null,
          updated_at: contract.updated_at ?? null,
        }
      : publicContract(contract)
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: 200, operation: statusOnly ? 'contract.status' : 'contract.get', id: context.id })
    return partnerJson({ data }, 200, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

async function getPoa(request: NextRequest, reference: string) {
  const context = await auth(request, ['customer_power_of_attorney.read'])
  if (!context.ok) return context.response
  try {
    const result = await supabaseService
      .from('powers_of_attorney')
      .select('power_of_attorney_reference,status,scope,signed_at,valid_from,valid_to,valid_until,expires_at,method,revoked_at,document_path,evidence_payload,signed_scope_snapshot,scope_summary')
      .eq('company_id', context.client.company_id)
      .eq('power_of_attorney_reference', reference)
      .maybeSingle()
    if (result.error) throw result.error
    if (!result.data) throw new PartnerApiError('Power of attorney not found.', 'power_of_attorney_not_found', 404)
    const row = result.data
    const data = {
      power_of_attorney_reference: row.power_of_attorney_reference,
      // API01.03: expired from the validity boundary, not from when the sweep runs.
      status: effectivePowerOfAttorneyStatus(row, new Date()),
      scope: row.scope,
      signed_at: row.signed_at,
      valid_from: row.valid_from,
      valid_to: row.valid_to,
      method: row.method,
      revoked_at: row.revoked_at,
      document_available: Boolean(row.document_path),
      evidence_reference: text(record(row.evidence_payload).evidence_reference),
      transaction_type: text(record(row.evidence_payload).transaction_type),
      purposes: partnerPoaPurposes(storedPoaScopes(row as Record<string, unknown>)),
    }
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: 200, operation: 'power_of_attorney.get', id: context.id })
    return partnerJson({ data }, 200, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

// API-49: the compatibility list keeps its 100-row page and continues with the same
// opaque X-Gridex-Next-Cursor/cursor convention as the documented site invoice list.
const COMPAT_INVOICE_PAGE_SIZE = 100
const COMPAT_NULL_ISSUED_AT_CURSOR = 'issued_at:null'
const COMPAT_ISSUED_AT_CURSOR = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/

function compatInvoiceAfterFilter(cursor: PortalCursorTuple): string {
  if (cursor.orderValue === COMPAT_NULL_ISSUED_AT_CURSOR) return `and(issued_at.is.null,id.lt.${cursor.id})`
  if (!COMPAT_ISSUED_AT_CURSOR.test(cursor.orderValue)) throw new PortalCursorError()
  const at = `"${cursor.orderValue}"`
  // issued_at DESC NULLS LAST, id DESC: strictly after the last returned row.
  return `issued_at.lt.${at},and(issued_at.eq.${at},id.lt.${cursor.id}),issued_at.is.null`
}

async function invoicesForCustomer(request: NextRequest, customerReference: string) {
  const context = await auth(request, ['customer_invoices.read'])
  if (!context.ok) return context.response
  try {
    const customer = await resolveCustomer(context.client.company_id, customerReference)
    const fromDate = request.nextUrl.searchParams.get('from_date')
    const toDate = request.nextUrl.searchParams.get('to_date')
    const from = fromDate ? requireIsoDate(fromDate, 'from_date') : null
    const to = toDate ? requireIsoDate(toDate, 'to_date') : null
    if (from && to && from > to) {
      throw new PartnerApiError('from_date must be on or before to_date.', 'invoice_date_range_invalid', 422, 'from_date')
    }
    // The cursor is encrypted and bound to tenant, customer and the date filter.
    const cursorScope = {
      companyId: context.client.company_id,
      customerId: customer.id,
      resource: `partner_customer_invoices:${from ?? ''}:${to ?? ''}`,
    }
    const cursor = decodePortalCursor({ ...cursorScope, cursor: request.nextUrl.searchParams.get('cursor') })
    let query = supabaseService
      .from('customer_invoices')
      .select('id,invoice_reference,invoice_number,period_start,period_end,amount_inc_vat,currency,due_date,issued_at,paid_at,status')
      .eq('company_id', context.client.company_id)
      .eq('customer_id', customer.id)
      .in('status', [...PARTNER_VISIBLE_INVOICE_STATUSES])
    // Calendar dates are Europe/Stockholm days; the upper bound is half-open.
    if (from) query = query.gte('issued_at', stockholmDayStartUtc(from).toISOString())
    if (to) query = query.lt('issued_at', stockholmNextDayStartUtc(to).toISOString())
    if (cursor) query = query.or(compatInvoiceAfterFilter(cursor))
    const result = await query
      .order('issued_at', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false })
      .limit(COMPAT_INVOICE_PAGE_SIZE + 1)
    if (result.error) throw result.error
    const page = buildPortalDatabasePage((result.data ?? []).map((row) => ({
      ...row,
      cursor_order_value: row.issued_at ?? COMPAT_NULL_ISSUED_AT_CURSOR,
    })), { ...cursorScope, limit: COMPAT_INVOICE_PAGE_SIZE, orderColumn: 'cursor_order_value' })
    const invoices = page.items.map((row) => ({
      invoice_reference: row.invoice_reference,
      invoice_number: row.invoice_number,
      period_start: row.period_start,
      period_end: row.period_end,
      amount: row.amount_inc_vat,
      currency: row.currency,
      due_date: row.due_date,
      invoice_date: row.issued_at,
      paid_at: row.paid_at,
      status: row.status,
    }))
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: 200, operation: 'invoice.list', id: context.id })
    return partnerJson(
      { data: { invoices } },
      200,
      context.id,
      page.page.next_cursor ? { 'X-Gridex-Next-Cursor': page.page.next_cursor } : {},
    )
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

async function resolveInvoice(companyId: string, reference: string) {
  const result = await supabaseService
    .from('customer_invoices')
    .select('id,customer_id,invoice_reference,invoice_number,period_start,period_end,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,currency,due_date,issued_at,paid_at,status')
    .eq('company_id', companyId)
    .eq('invoice_reference', reference)
    .in('status', [...PARTNER_VISIBLE_INVOICE_STATUSES])
    .maybeSingle()
  if (result.error) throw result.error
  if (!result.data) throw new PartnerApiError('Invoice not found.', 'invoice_not_found', 404)
  return result.data
}

async function getInvoice(request: NextRequest, reference: string, pdf: boolean) {
  const context = await auth(request, ['customer_invoices.read'])
  if (!context.ok) return context.response
  try {
    const invoice = await resolveInvoice(context.client.company_id, reference)
    if (pdf) {
      const document = await supabaseService
        .from('customer_invoice_documents')
        .select('id,public_url')
        .eq('company_id', context.client.company_id)
        .eq('invoice_id', invoice.id)
        .eq('document_type', 'invoice_pdf')
        // Only the invoice customer's rows, or legacy customer-less rows of this verified invoice.
        .or(invoice.customer_id ? `customer_id.eq.${invoice.customer_id},customer_id.is.null` : 'customer_id.is.null')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (document.error) throw document.error
      let downloadUrl: string | null = null
      if (document.data) {
        const { readInvoiceFileAvailability } = await import('@/lib/customer-portal/invoiceFileAvailability')
        const availability = await readInvoiceFileAvailability({
          companyId: context.client.company_id,
          retentionClass: 'customer_invoice_document_pdf_bytes',
          targetId: document.data.id,
        })
        if (availability === 'not_retired') downloadUrl = text(document.data.public_url)
      }
      if (!downloadUrl || !downloadUrl.startsWith('https://')) {
        throw new PartnerApiError('Invoice PDF is not available.', 'invoice_pdf_not_available', 404)
      }
      await successLog({ request, client: context.client, startedAt: context.startedAt, status: 200, operation: 'invoice.pdf', id: context.id })
      return partnerJson({
        data: {
          invoice_reference: invoice.invoice_reference,
          download_url: downloadUrl,
          content_type: 'application/pdf',
        },
      }, 200, context.id)
    }
    const data = {
      invoice_reference: invoice.invoice_reference,
      invoice_number: invoice.invoice_number,
      period_start: invoice.period_start,
      period_end: invoice.period_end,
      total_kwh: invoice.total_kwh,
      amount_ex_vat: invoice.amount_ex_vat,
      vat_amount: invoice.vat_amount,
      amount: invoice.amount_inc_vat,
      currency: invoice.currency,
      due_date: invoice.due_date,
      invoice_date: invoice.issued_at,
      paid_at: invoice.paid_at,
      status: invoice.status,
    }
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: 200, operation: 'invoice.get', id: context.id })
    return partnerJson({ data }, 200, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

async function measurements(request: NextRequest, siteReference: string) {
  const context = await auth(request, ['customer_metering.read'])
  if (!context.ok) return context.response
  try {
    const from = requireIsoDate(request.nextUrl.searchParams.get('from_date'), 'from_date')
    const to = requireIsoDate(request.nextUrl.searchParams.get('to_date'), 'to_date')
    const resolution = lower(request.nextUrl.searchParams.get('resolution')) ?? '1h'
    if (!['15m', '1h'].includes(resolution)) {
      throw new PartnerApiError('resolution must be 15m or 1h.', 'resolution_invalid', 422, 'resolution')
    }
    // Europe/Stockholm calendar days, half-open on period_start; the last interval (ending at the
    // next local midnight) is included and DST days have 23/25 hours.
    const days = calendarDaysInclusive(from, to)
    if (days < 1 || days > MAX_MEASUREMENT_DAYS) {
      throw new PartnerApiError(`Date range must be 1-${MAX_MEASUREMENT_DAYS} days.`, 'measurement_range_invalid', 422)
    }
    const resolutionValues = resolution === '15m'
      ? ['15m', 'PT15M', 'quarterly']
      : ['1h', 'PT1H', 'hourly']
    // Validate the query before any customer/site lookup (API-107).
    const site = await resolveSite(context.client.company_id, siteReference)
    const owner = { companyId: context.client.company_id, customerId: typeof site.customer_id === 'string' ? site.customer_id : null }
    // The site customer's supply windows bound the read to its own candidates.
    const windows = await readPartnerSupplyWindows(owner)
    const bounds = supplyWindowBounds(windows)
    const scanned = !bounds ? [] : await readCompletePartnerMeasurements((after, size) => {
      let query = supabaseService
        .from('normalized_metering_values')
        .select('id,company_id,customer_id,metering_point_id,period_start,period_end,resolution,quantity_kwh,unit,direction,quality_status')
        .eq('company_id', context.client.company_id)
        .eq('customer_site_id', site.id)
        .eq('revision_status', 'current')
        .gte('period_start', stockholmDayStartUtc(from).toISOString())
        .lt('period_start', stockholmNextDayStartUtc(to).toISOString())
        .in('resolution', resolutionValues)
        .gte('period_start', bounds.from)
      if (bounds.to) query = query.lt('period_start', bounds.to)
      if (after) query = query.or(partnerMeasurementAfterFilter(after))
      return query
        .order('period_start', { ascending: true })
        .order('id', { ascending: true })
        .limit(size)
    })
    // Only the site customer's own deliveries are returned.
    const rows = partnerMeasurementsWithinSupply(owner, scanned, windows)
    const values = rows.map((row) => ({
      timestamp: row.period_start,
      period_end: row.period_end,
      resolution,
      // quantity_kwh is already normalized to kWh at ingest; the source unit is not re-applied.
      value: row.quantity_kwh,
      unit: 'kWh',
      type: String(row.direction ?? site.site_type ?? 'consumption').toUpperCase(),
      quality: row.quality_status ?? null,
    }))
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: 200, operation: 'measurement.list', id: context.id })
    return partnerJson({
      data: {
        site_reference: site.facility_reference,
        resolution,
        measurements: values,
      },
    }, 200, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

async function listWebhooks(request: NextRequest) {
  const context = await auth(request, ['partner_webhooks.manage'])
  if (!context.ok) return context.response
  try {
    const result = await supabaseService
      .from('webhook_subscriptions')
      .select('webhook_subscription_reference,name,endpoint_url,event_types,status,created_at,last_success_at,last_failure_at,failure_count')
      .eq('company_id', context.client.company_id)
      .eq('api_client_id', context.client.id)
      .order('created_at', { ascending: false })
    if (result.error) throw result.error
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: 200, operation: 'webhook.list', id: context.id })
    return partnerJson({ data: { subscriptions: result.data ?? [] } }, 200, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

async function deleteWebhook(request: NextRequest, reference: string) {
  const context = await auth(request, ['partner_webhooks.manage'])
  if (!context.ok) return context.response
  try {
    const result = await supabaseService.rpc('gridex_delete_partner_webhook_subscription_v1', {
      p_company_id: context.client.company_id,
      p_api_client_id: context.client.id,
      p_subscription_reference: reference,
    })
    if (result.error) throw result.error
    if (result.data !== true) throw new PartnerApiError('Webhook subscription not found.', 'webhook_not_found', 404)
    await successLog({ request, client: context.client, startedAt: context.startedAt, status: 200, operation: 'webhook.delete', id: context.id })
    return partnerJson({ data: { deleted: true, webhook_subscription_reference: reference } }, 200, context.id)
  } catch (error) {
    return failureResponse({ request, client: context.client, startedAt: context.startedAt, id: context.id, error })
  }
}

function parts(path: string[] | undefined) {
  return (path ?? []).filter(Boolean)
}

export async function handlePartnerApi(
  request: NextRequest,
  method: 'GET' | 'POST' | 'DELETE',
  path: string[] | undefined,
) {
  const segments = parts(path)

  if (method === 'GET' && segments.length === 1 && segments[0] === 'openapi.json') {
    return NextResponse.json(partnerOpenApi, {
      headers: {
        'Cache-Control': 'public, max-age=300, s-maxage=300',
        'X-Gridex-API-Version': PARTNER_API_VERSION,
      },
    })
  }

  if (method === 'POST' && segments.length === 1 && segments[0] === 'contracts') return createContract(request)
  if (method === 'GET' && segments.length === 2 && segments[0] === 'contracts') return getContract(request, segments[1], false)
  if (method === 'GET' && segments.length === 3 && segments[0] === 'contracts' && segments[2] === 'status') return getContract(request, segments[1], true)

  if (method === 'POST' && segments.length === 1 && segments[0] === 'customers') return createCustomer(request)
  if (method === 'GET' && segments.length === 2 && segments[0] === 'customers') return getCustomer(request, segments[1])
  if (method === 'GET' && segments.length === 3 && segments[0] === 'customers' && segments[2] === 'invoices') return invoicesForCustomer(request, segments[1])

  if (method === 'POST' && segments.length === 1 && segments[0] === 'sites') return createSite(request)
  if (method === 'GET' && segments.length === 2 && segments[0] === 'sites') return getSite(request, segments[1])
  if (method === 'GET' && segments.length === 3 && segments[0] === 'sites' && segments[2] === 'measurements') return measurements(request, segments[1])

  if (method === 'POST' && segments.length === 1 && segments[0] === 'powers-of-attorney') return createPowerOfAttorney(request)
  if (method === 'GET' && segments.length === 2 && segments[0] === 'powers-of-attorney') return getPoa(request, segments[1])

  if (method === 'GET' && segments.length === 2 && segments[0] === 'invoices') return getInvoice(request, segments[1], false)
  if (method === 'GET' && segments.length === 3 && segments[0] === 'invoices' && segments[2] === 'pdf') return getInvoice(request, segments[1], true)

  if (segments[0] === 'webhooks' && segments[1] === 'subscriptions') {
    if (method === 'GET' && segments.length === 2) return listWebhooks(request)
    if (method === 'POST' && segments.length === 2) return createWebhook(request)
    if (method === 'DELETE' && segments.length === 3) return deleteWebhook(request, segments[2])
  }

  return partnerJson({
    error: {
      code: 'route_not_found',
      message: 'Partner API route not found.',
    },
  }, 404, requestId(request))
}
