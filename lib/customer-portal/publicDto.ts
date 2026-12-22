import { publicReference } from '@/lib/integrations/publicReferences'
import { effectivePowerOfAttorneyStatus } from '@/lib/customers/poaReadiness'
import { poaValidityStatus } from '@/lib/customers/poaValidityStatus'
import { isPoaSignedScope, poaAssignmentForScopes, POA_ASSIGNMENT_HEADINGS, type PoaAssignment } from '@/lib/customers/poaPurposes'
import { poaCoversFacility } from '@/lib/customer-operations/poaFacilityCoverage'

type JsonRecord = Record<string, unknown>

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : {}
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || (typeof value === 'string' && !value.trim())) return null
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function scalar(
  source: JsonRecord,
  keys: string[],
): Record<string, unknown> {
  return Object.fromEntries(
    keys
      .filter((key) => Object.prototype.hasOwnProperty.call(source, key))
      .map((key) => [key, source[key] ?? null]),
  )
}

export function publicPortalCustomer(
  customer: unknown,
  identity: {
    external_customer_id?: string | null
    customer_number?: string | null
    email?: string | null
  },
  companyId: string,
): JsonRecord {
  const row = record(customer)
  return {
    customer_reference: publicReference('customer', companyId, row.id),
    customer_number:
      text(identity.customer_number) ?? text(row.customer_number),
    external_customer_id: text(identity.external_customer_id),
    customer_type: text(row.customer_type),
    status: text(row.status),
    display_name:
      text(row.full_name) ??
      text(row.company_name) ??
      text(row.name),
    first_name: text(row.first_name),
    last_name: text(row.last_name),
    company_name: text(row.company_name),
    email: text(identity.email) ?? text(row.email),
    phone: text(row.phone),
    language_code: text(row.preferred_language),
    created_at: text(row.created_at),
  }
}

export function publicPortalIdentity(
  companyId: string,
  identity: {
    id?: string | null
    external_customer_id?: string | null
    customer_number?: string | null
    match_strength?: string | null
    match_method?: string | null
    provider?: string | null
  },
): JsonRecord {
  return {
    portal_identity_reference: publicReference('portal_identity', companyId, identity.id),
    external_customer_id: text(identity.external_customer_id),
    customer_number: text(identity.customer_number),
    match_strength: text(identity.match_strength),
    match_method: text(identity.match_method),
    provider: text(identity.provider),
  }
}

export const CONTRACT_START_DATES_PREFERENCE = "contract-start-dates"
const CONTRACT_PRICING_HEADER = "X-Gridex-Contract-Pricing"
const SEPARATE_VARIABLE_FEE = "separate-variable-fee"

export function contractResponseOptions(request: Request) {
  const includeStartDates = request.headers.get("Prefer") === CONTRACT_START_DATES_PREFERENCE
  const separateVariableFee = request.headers.get(CONTRACT_PRICING_HEADER) === SEPARATE_VARIABLE_FEE
  const headers = new Headers()
  if (includeStartDates) headers.set("Preference-Applied", CONTRACT_START_DATES_PREFERENCE)
  if (separateVariableFee) headers.set(CONTRACT_PRICING_HEADER, SEPARATE_VARIABLE_FEE)
  return { includeStartDates, separateVariableFee, headers }
}

/**
 * AVT-087 / AVT-090: the stored references of the customer's contracts and
 * facilities (customer_contracts.customer_contract_reference,
 * customer_sites.facility_reference), the ones GET /contracts and GET /sites
 * return and move-out accepts. Read in the caller's company and customer only.
 */
export type PortalReferenceLinks = {
  companyId: string
  customerId: string
  contracts: Array<{ id: string; reference: string | null; siteId: string | null }>
  sites: Array<{ id: string; reference: string | null }>
}

/** Builds the links from rows already read for the customer (the portal bundle). */
export function portalReferenceLinksFromRows(
  companyId: string,
  customerId: string,
  contracts: unknown[],
  sites: unknown[],
): PortalReferenceLinks {
  return {
    companyId,
    customerId,
    contracts: contracts.map(record).filter((row) => text(row.id)).map((row) => ({
      id: String(row.id),
      reference: text(row.customer_contract_reference) ?? publicReference('contract', companyId, row.id),
      siteId: text(row.customer_site_id) ?? text(row.site_id),
    })),
    sites: sites.map(record).filter((row) => text(row.id)).map((row) => ({
      id: String(row.id),
      reference: text(row.facility_reference) ?? publicReference('facility', companyId, row.id),
    })),
  }
}

function portalReferences(links: PortalReferenceLinks, contractId: unknown, siteId: unknown): JsonRecord {
  const contract = text(contractId) ? links.contracts.find((item) => item.id === text(contractId)) : undefined
  const site = text(siteId) ? links.sites.find((item) => item.id === text(siteId)) : undefined
  return {
    contract_reference: contract?.reference ?? null,
    facility_reference: site?.reference ?? null,
  }
}

/** AVT-100: which date start_date is, so that a requested date is never shown as the start. */
export type ContractStartDateBasis = 'actual' | 'confirmed' | 'planned' | 'requested'

export function publicPortalContract(
  companyId: string,
  value: unknown,
  includeStartDates = false,
  separateVariableFee = false,
  links: PortalReferenceLinks | null = null,
): JsonRecord {
  const row = record(value)
  const startDateBasis: ContractStartDateBasis | null = text(row.actual_start_date) ? 'actual'
    : text(row.confirmed_start_date) ? 'confirmed'
      : text(row.starts_at) ? 'planned'
        : text(row.requested_start_date) ? 'requested' : null
  const markup = numberOrNull(row.markup_ore_per_kwh) ?? numberOrNull(row.spot_markup_ore_per_kwh)
  const variableFee = numberOrNull(row.variable_fee_ore_per_kwh)
  return {
    contract_reference:
      text(row.customer_contract_reference) ??
      publicReference('contract', companyId, row.id),
    contract_number: text(row.contract_number),
    offer_reference: text(row.offer_reference),
    contract_name: text(row.contract_name),
    contract_type: text(row.contract_type),
    ...(row.energy_direction === 'production' || row.energy_direction === 'consumption'
      ? { energy_direction: row.energy_direction } : {}),
    status: text(row.status),
    start_date:
      text(row.actual_start_date) ??
      text(row.confirmed_start_date) ??
      text(row.starts_at) ??
      text(row.requested_start_date),
    // AVT-100 (2026-12-19.1): optional, present when start_date is.
    ...(startDateBasis ? { start_date_basis: startDateBasis } : {}),
    // AVT-090 (2026-12-19.1): the stored facility reference of GET /sites, when the contract names a facility.
    ...(links ? { facility_reference: portalReferences(links, null, text(row.customer_site_id) ?? text(row.site_id)).facility_reference } : {}),
    ...(includeStartDates ? {
      requested_start_date: text(row.requested_start_date),
      confirmed_start_date: text(row.confirmed_start_date),
      actual_start_date: text(row.actual_start_date),
    } : {}),
    end_date: text(row.ends_at),
    signed_at: text(row.signed_at),
    withdrawal_deadline_at: text(row.withdrawal_deadline_at),
    signature_snapshot_sha256: text(row.signature_snapshot_sha256),
    price_area: text(row.price_area_used),
    monthly_fee_sek: numberOrNull(row.monthly_fee_sek),
    // Owner decision 2026-12-19: an electricity contract has no invoice fee
    // (9 kap. 27 § ellagen). The field stays for API compatibility but never
    // carries the hidden 0 kr marker or an older stored amount.
    invoice_fee_sek: null,
    fixed_price_ore_per_kwh: numberOrNull(row.fixed_price_ore_per_kwh),
    markup_ore_per_kwh: separateVariableFee ? markup : markup ?? variableFee,
    ...(separateVariableFee ? { variable_fee_ore_per_kwh: variableFee } : {}),
    binding_months: numberOrNull(row.binding_months),
    notice_months: numberOrNull(row.notice_months),
    // 2026-12-22.1: a notice period in days; left out when an older schema answered without the column.
    ...('notice_days' in row ? { notice_days: numberOrNull(row.notice_days) } : {}),
    ...(typeof row.auto_renew_enabled === 'boolean'
      ? { auto_renew_enabled: row.auto_renew_enabled } : {}),
    created_at: text(row.created_at),
  }
}

export function publicPortalSite(
  companyId: string,
  value: unknown,
): JsonRecord & { facility_reference: string | null } {
  const row = record(value)
  return {
    facility_reference:
      text(row.facility_reference) ??
      publicReference('facility', companyId, row.id),
    facility_id: text(row.facility_id) ?? text(row.former_facility_id),
    status: text(row.status),
    name: text(row.site_name),
    facility_type: text(row.site_type),
    address: {
      street: text(row.street),
      care_of: text(row.care_of),
      postal_code: text(row.postal_code),
      city: text(row.city),
      country: text(row.country) ?? 'SE',
    },
    price_area: text(row.price_area_code),
    grid_area_code: text(row.grid_area_code),
    move_in_date: text(row.move_in_date),
    move_out_date: text(row.move_out_date),
    annual_consumption_kwh: numberOrNull(row.annual_consumption_kwh),
    created_at: text(row.created_at),
  }
}

export function publicPortalMeteringPoint(
  companyId: string,
  value: unknown,
  facilityReference?: string | null,
): JsonRecord {
  const row = record(value)
  return {
    metering_point_reference: publicReference(
      'metering_point',
      companyId,
      row.id,
    ),
    facility_reference:
      facilityReference === undefined
        ? publicReference('facility', companyId, row.customer_site_id ?? row.site_id)
        : facilityReference,
    metering_point_id:
      text(row.metering_point_id) ??
      text(row.meter_point_id) ??
      text(row.ediel_metering_point_id),
    facility_id: text(row.site_facility_id),
    status: text(row.status),
    metering_type:
      text(row.metering_type) ?? text(row.measurement_type),
    resolution: text(row.reading_frequency),
    price_area: text(row.price_area_code),
    grid_area_code: text(row.grid_area_code),
    start_date: text(row.start_date),
    end_date: text(row.end_date),
    verification_status: text(row.verification_status),
    created_at: text(row.created_at),
  }
}

export function publicPortalSiteRows(companyId: string, sites: unknown[], meteringPoints: unknown[]) {
  const facilityReferences = new Map<string, string>()
  const publicSites = sites.map((value) => {
    const row = record(value)
    const dto = publicPortalSite(companyId, row)
    const siteId = text(row.id)
    if (siteId && dto.facility_reference) facilityReferences.set(siteId, dto.facility_reference)
    return dto
  })

  return {
    sites: publicSites,
    meteringPoints: meteringPoints.map((value) => {
      const row = record(value)
      const siteId = text(row.customer_site_id ?? row.site_id)
      const matchedReference = siteId ? facilityReferences.get(siteId) : undefined
      // The customer-scoped Bundle fallback has no visible site to establish the canonical reference.
      const reference = matchedReference ?? publicReference('facility', companyId, row.site_id)
      return publicPortalMeteringPoint(companyId, row, reference)
    }),
  }
}

/**
 * QB6-4 (owner decision 2026-12-19, documentation 2026-12-19.1): additive fields, present only on an
 * invoice where credit notes were deducted: the deducted amount, the amount to pay and the deducted notes.
 */
function publicInvoiceCreditDeduction(row: JsonRecord): JsonRecord {
  const deducted = numberOrNull(row.credit_deducted_amount)
  const toPay = numberOrNull(row.amount_to_pay)
  if (deducted === null || toPay === null) return {}
  const notes = Array.isArray(row.deducted_credit_notes) ? row.deducted_credit_notes : []
  return {
    credit_deducted_amount: deducted,
    amount_to_pay: toPay,
    deducted_credit_notes: notes.map((value) => {
      const note = record(value)
      return {
        credit_number: text(note.creditNumber),
        original_invoice_number: text(note.originalInvoiceNumber),
        amount_inc_vat: numberOrNull(note.amountIncVat),
        released: note.released === true,
      }
    }),
  }
}

export function publicPortalInvoice(
  companyId: string,
  value: unknown,
): JsonRecord {
  const row = record(value)
  return {
    invoice_reference:
      text(row.invoice_reference) ??
      text(row.partner_invoice_reference) ??
      text(row.invoice_number) ??
      publicReference('invoice', companyId, row.id),
    invoice_number: text(row.invoice_number),
    period_start: text(row.period_start),
    period_end: text(row.period_end),
    total_kwh: numberOrNull(row.total_kwh),
    amount_ex_vat: numberOrNull(row.amount_ex_vat),
    vat_amount: numberOrNull(row.vat_amount),
    amount_inc_vat: numberOrNull(row.amount_inc_vat),
    // Inc. VAT, from issued credit notes; null only while the credit read model is unavailable.
    credited_amount: numberOrNull(row.credited_amount),
    // QB8-1 (owner decision 2026-12-19): the invoice's own amount to pay; a credit note issued against
    // this invoice never reduces it (the credit is deducted on a later invoice).
    remaining_amount: numberOrNull(row.remaining_amount),
    ...publicInvoiceCreditDeduction(row),
    // Additive: only present when a new invoice replaces a fully credited one.
    ...(text(row.replaces_invoice_number) ? { replaces_invoice_number: text(row.replaces_invoice_number) } : {}),
    ...(Array.isArray(row.replaced_by_invoice_numbers) ? { replaced_by_invoice_numbers: row.replaced_by_invoice_numbers.flatMap(number => text(number) ?? []) } : {}),
    currency: text(row.currency) ?? 'SEK',
    issued_at: text(row.issued_at),
    due_date: text(row.due_date),
    paid_at: text(row.paid_at),
    status: text(row.status),
    created_at: text(row.created_at),
  }
}

export function publicPortalDocument(
  companyId: string,
  value: unknown,
): JsonRecord {
  const row = record(value)
  return {
    document_reference: publicReference('document', companyId, row.id),
    document_type: text(row.document_type),
    title: text(row.title),
    file_name: text(row.file_name),
    mime_type: text(row.mime_type),
    file_size_bytes: numberOrNull(row.file_size_bytes),
    status: text(row.status),
    secure_url: text(row.public_url),
    version: text(row.document_version),
    created_at: text(row.created_at) ?? text(row.uploaded_at),
  }
}

export function publicPortalLegalAcceptance(
  companyId: string,
  value: unknown,
): JsonRecord {
  const row = record(value)
  return {
    acceptance_reference: publicReference('acceptance', companyId, row.id),
    acceptance_type: text(row.acceptance_type),
    document_reference: publicReference(
      'legal_document',
      companyId,
      row.legal_bundle_version_document_id ?? row.legal_text_version_id,
    ),
    document_code: text(row.legal_module_key),
    document_version: text(row.legal_document_version),
    document_hash: text(row.legal_document_sha256),
    accepted_at: text(row.accepted_at),
    source: text(row.source),
    created_at: text(row.created_at),
  }
}

/** AVT-089: one heading per assignment, in the customer's language (shared rule in poaPurposes). */
export const POWER_OF_ATTORNEY_ASSIGNMENT_HEADINGS = POA_ASSIGNMENT_HEADINGS
export type PowerOfAttorneyAssignment = PoaAssignment

/**
 * The assignment the fullmakt gives: the signed scopes when signed, otherwise
 * the scope. A switch scope makes it a switch, a move-out scope a move-out;
 * information purposes alone an information assignment (AVT-093). Null when
 * the scopes name no purpose.
 */
export function powerOfAttorneyAssignment(value: unknown): PowerOfAttorneyAssignment | null {
  const row = record(value)
  const scopes = text(row.signed_at) && Array.isArray(row.signed_scope_snapshot) ? row.signed_scope_snapshot
    : text(row.scope) ? [text(row.scope)] : []
  return poaAssignmentForScopes(scopes)
}

/**
 * AVT-090: the customer's facilities the fullmakt applies to, by their stored
 * references. A fullmakt bound to a facility covers that facility; one without
 * a facility or metering point covers all of the customer's facilities in the
 * company (owner decision 2026-12-19, poaCoversFacility). Null when the read
 * did not include the facility fields.
 */
function coveredFacilityReferences(row: JsonRecord, links: PortalReferenceLinks): string[] | null {
  if (!('metering_point_id' in row) || !('site_id' in row)) return null
  const poa = { ...row, company_id: links.companyId, customer_id: links.customerId }
  return links.sites
    .filter((site) => poaCoversFacility(poa, { companyId: links.companyId, customerId: links.customerId, siteId: site.id }).ok)
    .map((site) => site.reference)
    .filter((reference): reference is string => Boolean(reference))
}

export function publicPortalPowerOfAttorney(
  companyId: string,
  value: unknown,
  links: PortalReferenceLinks | null = null,
): JsonRecord {
  const row = record(value)
  const assignment = powerOfAttorneyAssignment(row)
  const covered = links ? coveredFacilityReferences(row, links) : null
  // Plan row 21v (additive): move_out is shown too; other values never are.
  const scopes = text(row.signed_at) && Array.isArray(row.signed_scope_snapshot)
    ? [...new Set(row.signed_scope_snapshot.filter(isPoaSignedScope))]
    : []
  return {
    power_of_attorney_reference:
      text(row.reference) ??
      publicReference('power_of_attorney', companyId, row.id),
    contract_reference: publicReference(
      'contract',
      companyId,
      row.contract_id,
    ),
    facility_reference: publicReference(
      'facility',
      companyId,
      row.customer_site_id ?? row.site_id,
    ),
    scope: text(row.scope),
    ...(scopes.length ? { scopes } : {}),
    // API01.03: expired from the validity boundary, not from when the sweep runs.
    status: effectivePowerOfAttorneyStatus(row, new Date()),
    signed_at: text(row.signed_at),
    accepted_at: text(row.accepted_at),
    valid_from: text(row.valid_from),
    valid_to: text(row.valid_to) ?? text(row.valid_until),
    // One display rule with the staff views (owner decision 2026-12-19):
    // valid / upcoming / expired / revoked / replaced / not_yet_valid / awaiting_signature.
    // Null when the read fell back to columns that cannot prove the acceptance.
    validity_status: 'accepted_at' in row || 'signed_at' in row ? poaValidityStatus(row, new Date()).state : null,
    // AVT-099: each actual date with its own meaning; a missing date stays null (unknown).
    expires_at: text(row.expires_at),
    revoked_at: text(row.revoked_at),
    created_at: text(row.created_at),
    // 2026-12-19.1, optional: AVT-089 assignment and heading, AVT-087 stored
    // references, AVT-090 the facilities it applies to.
    ...(assignment ? { assignment, heading: POWER_OF_ATTORNEY_ASSIGNMENT_HEADINGS[assignment] } : {}),
    ...(links ? { portal_references: portalReferences(links, row.contract_id, row.customer_site_id ?? row.site_id) } : {}),
    ...(covered ? { covered_facility_references: covered } : {}),
  }
}

export function publicPortalEvent(
  companyId: string,
  value: unknown,
): JsonRecord {
  const row = record(value)
  return {
    event_reference: publicReference('event', companyId, row.id),
    event_type: text(row.event_type),
    event_version: numberOrNull(row.event_version) ?? 1,
    occurred_at: text(row.occurred_at) ?? text(row.created_at),
    source: text(row.source),
  }
}

export function publicPortalNotification(
  companyId: string,
  value: unknown,
): JsonRecord {
  const row = record(value)
  return {
    notification_reference: publicReference('notification', companyId, row.id),
    ...scalar(row, [
      'type',
      'title',
      'message',
      'severity',
      'status',
      'read_at',
      'created_at',
    ]),
  }
}

export function publicPortalMeteringValue(
  companyId: string,
  value: unknown,
): JsonRecord {
  const row = record(value)
  return {
    metering_value_reference: publicReference(
      'metering_value',
      companyId,
      row.id,
    ),
    metering_point_reference: publicReference(
      'metering_point',
      companyId,
      row.metering_point_id,
    ),
    period_start: text(row.period_start),
    period_end: text(row.period_end),
    resolution: text(row.resolution),
    quantity_kwh: numberOrNull(row.quantity_kwh),
    quality_status: text(row.quality_status),
    status: text(row.status),
    // API-172: the series direction (consumption, production, net_consumption, net_production).
    direction: text(row.direction),
    created_at: text(row.created_at),
  }
}

export function publicPortalApplication(
  companyId: string,
  value: unknown,
  links: PortalReferenceLinks | null = null,
): JsonRecord {
  const row = record(value)
  return {
    // AVT-087 (2026-12-19.1, optional): the stored references of GET /contracts and GET /sites.
    ...(links ? { portal_references: portalReferences(links, row.contract_id, row.customer_site_id) } : {}),
    application_reference: publicReference('application', companyId, row.id),
    contract_reference: publicReference('contract', companyId, row.contract_id),
    facility_reference: publicReference(
      'facility',
      companyId,
      row.customer_site_id,
    ),
    status: text(row.status),
    grid_area_code: text(row.grid_area_code),
    price_area: text(row.price_area_code),
    resolution_status: text(row.resolution_status),
    created_at: text(row.created_at),
    updated_at: text(row.updated_at),
  }
}

export type PublicPortalBundleRows = {
  contracts: JsonRecord[]
  sites: JsonRecord[]
  meteringPoints: JsonRecord[]
  invoices: JsonRecord[]
  meteringValues: JsonRecord[]
  documents: JsonRecord[]
  legalAcceptances: JsonRecord[]
  powersOfAttorney: JsonRecord[]
  notifications: JsonRecord[]
  events: JsonRecord[]
  applications: JsonRecord[]
}

export function publicPortalBundleRows(
  companyId: string,
  input: {
    contracts: unknown[]
    sites: unknown[]
    meteringPoints: unknown[]
    invoices: unknown[]
    meteringValues: unknown[]
    documents: unknown[]
    legalAcceptances: unknown[]
    powersOfAttorney: unknown[]
    notifications: unknown[]
    events: unknown[]
    applications: unknown[]
    /** The customer the rows were read for; links the stored references (AVT-087, AVT-090). */
    customerId?: string | null
  },
  includeStartDates = false,
  separateVariableFee = false,
): PublicPortalBundleRows {
  const customerId = input.customerId ?? null
  const links = customerId ? portalReferenceLinksFromRows(companyId, customerId, input.contracts, input.sites) : null
  return {
    contracts: input.contracts.map((row) => publicPortalContract(companyId, row, includeStartDates, separateVariableFee, links)),
    ...publicPortalSiteRows(companyId, input.sites, input.meteringPoints),
    invoices: input.invoices.map((row) => publicPortalInvoice(companyId, row)),
    meteringValues: input.meteringValues.map((row) =>
      publicPortalMeteringValue(companyId, row),
    ),
    documents: input.documents.map((row) => publicPortalDocument(companyId, row)),
    legalAcceptances: input.legalAcceptances.map((row) =>
      publicPortalLegalAcceptance(companyId, row),
    ),
    powersOfAttorney: input.powersOfAttorney.map((row) =>
      publicPortalPowerOfAttorney(companyId, row, links),
    ),
    notifications: input.notifications.map((row) =>
      publicPortalNotification(companyId, row),
    ),
    events: input.events.map((row) => publicPortalEvent(companyId, row)),
    applications: input.applications.map((row) =>
      publicPortalApplication(companyId, row, links),
    ),
  }
}

export type PublicPage<T> = {
  items: T[]
  page: {
    limit: number
    offset: number
    returned: number
    has_more: boolean
    next_cursor: string | null
  }
}

export function publicPageInput(searchParams: URLSearchParams): {
  limit: number | null
  cursor: string | null
} {
  const rawLimit = searchParams.get('limit')
  const parsed = rawLimit === null ? null : Number(rawLimit)
  return {
    limit:
      parsed !== null && Number.isInteger(parsed) && parsed > 0
        ? parsed
        : null,
    cursor: text(searchParams.get('cursor')),
  }
}

export function pagePublicItems<T>(
  items: T[],
  input: { limit?: number | null; cursor?: string | null },
): PublicPage<T> {
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 50), 1), 100)
  let offset = 0
  if (input.cursor) {
    try {
      const decoded = Buffer.from(input.cursor, 'base64url').toString('utf8')
      const parsed = Number(decoded)
      if (Number.isInteger(parsed) && parsed >= 0) offset = parsed
    } catch {
      offset = 0
    }
  }
  const pageItems = items.slice(offset, offset + limit)
  const nextOffset = offset + pageItems.length
  const hasMore = nextOffset < items.length
  return {
    items: pageItems,
    page: {
      limit,
      offset,
      returned: pageItems.length,
      has_more: hasMore,
      next_cursor: hasMore
        ? Buffer.from(String(nextOffset), 'utf8').toString('base64url')
        : null,
    },
  }
}
