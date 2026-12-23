import 'server-only'

import { createHash } from 'node:crypto'
import { customerWithdrawalRight } from '@/lib/customer-legal/portalWithdrawal'
import { hasLegalPoaAcceptance, powerOfAttorneyIsWithinValidity } from '@/lib/customers/poaReadiness'
import { storedPoaScopes } from '@/lib/customers/poaPurposes'
import { poaCoversFacility } from '@/lib/customer-operations/poaFacilityCoverage'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import {
  SALES_CHANNEL_NOTICE_VERSION, SalesChannelError, isSalesChannel, parseSalesChannelForm, salesChannelErrorFrom,
  type SalesChannelCustomerKind, type SalesChannelForm, type SalesChannelMethod, type SalesChannelRegistration, type SigningSalesChannel, type StoredSalesChannel,
} from './salesChannel'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null }>
const rpc: Rpc = (name, args) => (supabaseService.rpc.bind(supabaseService) as unknown as Rpc)(name, args)

type Scope = { companyId: string; customerId: string; contractId: string }

/** The same rule as the database: an unknown customer type is protected as a consumer. */
export function salesChannelCustomerKind(customer: { customer_type?: string | null; org_number?: string | null }): SalesChannelCustomerKind {
  return customerWithdrawalRight({ customer_type: customer.customer_type ?? null, org_number: customer.org_number ?? null })
    ?? (customer.customer_type === 'business' || customer.customer_type === 'association' ? 'business' : 'consumer')
}

export async function readSalesChannelCustomerKind(companyId: string, customerId: string): Promise<SalesChannelCustomerKind> {
  const { data, error } = await tenantSelect(companyId, 'customers', 'customer_type,org_number').eq('id', customerId).maybeSingle()
  if (error) throw error
  if (!data) throw new SalesChannelError('contract_not_found')
  return salesChannelCustomerKind(data as { customer_type: string | null; org_number: string | null })
}

/** Stores the registration (append-only, audited in the same transaction). Throws SalesChannelError. */
export async function registerContractSalesChannel(input: Scope & {
  actorUserId: string; method: SalesChannelMethod; registration: SalesChannelRegistration
}): Promise<{ id: string; customerKind: SalesChannelCustomerKind }> {
  const { data, error } = await rpc('gridex_register_contract_sales_channel_v1', {
    p_company_id: input.companyId, p_customer_id: input.customerId, p_contract_id: input.contractId,
    p_actor_user_id: input.actorUserId, p_method: input.method, p_registration: input.registration,
  })
  if (error) {
    const known = salesChannelErrorFrom(error)
    if (known) throw known
    console.error('[contracts] sales channel registration failed', { contractId: input.contractId, code: error.code ?? null })
    throw new SalesChannelError('failed')
  }
  const row = data as { id?: unknown; customer_kind?: unknown } | null
  if (typeof row?.id !== 'string') throw new SalesChannelError('failed')
  return { id: row.id, customerKind: row.customer_kind as SalesChannelCustomerKind }
}

/** Reads the form for this customer, checks it and stores it. Returns what the customer has to be told. */
export async function registerSalesChannelFromForm(form: SalesChannelForm, input: Scope & {
  actorUserId: string; method: SalesChannelMethod; signedOn?: string | null
}): Promise<SigningSalesChannel> {
  const customerKind = await readSalesChannelCustomerKind(input.companyId, input.customerId)
  const registration = parseSalesChannelForm(form, { method: input.method, customerKind, signedOn: input.signedOn })
  const stored = await registerContractSalesChannel({ ...input, registration })
  return { sales_channel: registration.sales_channel, call_at: registration.call_at, customer_kind: stored.customerKind }
}

/**
 * The statement for an uploaded signed agreement, checked but not stored: it follows the document
 * into the import, which registers it in the same transaction (20261231993000). A refused import
 * then leaves the earlier registration, and the customer's signing link, as they were.
 */
export async function readUploadedAgreementSalesChannel(form: SalesChannelForm, input: {
  companyId: string; customerId: string; signedOn: string | null
}): Promise<SalesChannelRegistration> {
  return parseSalesChannelForm(form, {
    method: 'uploaded_agreement', customerKind: await readSalesChannelCustomerKind(input.companyId, input.customerId), signedOn: input.signedOn,
  })
}

/**
 * What stops the sale from being registered, checked before a contract is created; null when
 * nothing does. A draft needs no channel yet.
 */
export async function salesChannelFormProblem(form: SalesChannelForm, input: {
  companyId: string; customerId: string; siteId: string | null
  choice: { importSignedAgreement: boolean; sendSigningLink: boolean; signedDate: string | null }
  /** The agreement itself holds a fullmakt to fetch the facility id. */
  agreementPoaCoversInformation?: boolean
}): Promise<{ status: 'invalid'; message: string; field: string } | null> {
  const { importSignedAgreement, sendSigningLink, signedDate } = input.choice
  if (!importSignedAgreement && !sendSigningLink) return null
  try {
    parseSalesChannelForm(form, {
      method: importSignedAgreement ? 'uploaded_agreement' : 'signing_link',
      customerKind: await readSalesChannelCustomerKind(input.companyId, input.customerId), signedOn: signedDate,
    })
    if (importSignedAgreement && !input.agreementPoaCoversInformation && !await facilityIdKnownOrPoaCovers(input)) {
      return { status: 'invalid', message: FACILITY_ID_OR_POA_REQUIRED_MESSAGE, field: 'site_id' }
    }
    return null
  } catch (error) {
    if (error instanceof SalesChannelError) return { status: 'invalid', message: error.message, field: error.field }
    throw error
  }
}

const STORED_COLUMNS = 'customer_contract_id,seq,method,sales_channel,customer_kind,call_at,offer_sent_at,offer_sent_method,information_form,withdrawal_information_confirmed,created_at'

/** The governing registration per contract; a contract without one is absent (the information is missing). */
export async function loadContractSalesChannels(companyId: string, contractIds: readonly string[]): Promise<Map<string, StoredSalesChannel>> {
  const result = new Map<string, StoredSalesChannel>()
  if (contractIds.length === 0) return result
  const { data, error } = await tenantSelect(companyId, 'customer_contract_sales_channels', STORED_COLUMNS)
    .in('customer_contract_id', [...contractIds]).order('seq', { ascending: true })
  if (error) throw error
  for (const row of (data ?? []) as unknown as Array<StoredSalesChannel & { customer_contract_id: string }>) result.set(row.customer_contract_id, row)
  return result
}

/** What an automatic signing link needs: the registration made for a link, or null. */
export async function loadSigningLinkSalesChannel(input: Scope): Promise<SigningSalesChannel | null> {
  const row = (await loadContractSalesChannels(input.companyId, [input.contractId])).get(input.contractId)
  return row?.method === 'signing_link' ? { sales_channel: row.sales_channel, customer_kind: row.customer_kind, call_at: row.call_at } : null
}

/**
 * Signed or active contracts without a known sales channel (signed before 20261231930000). A
 * contract the customer signed on the website, in the portal or through a partner has its channel
 * on the signing request and is not listed. Nothing is changed.
 */
export async function contractsMissingSalesChannel<T extends { id: string; status: string | null; signed_at: string | null }>(companyId: string, contracts: readonly T[]): Promise<T[]> {
  const signed = contracts.filter((contract) => contract.signed_at && ['signed', 'active'].includes(String(contract.status)))
  if (signed.length === 0) return []
  const ids = signed.map((contract) => contract.id)
  const [stored, requests] = await Promise.all([
    loadContractSalesChannels(companyId, ids),
    tenantSelect(companyId, 'customer_contract_signature_requests', 'customer_contract_id,channel,used_at')
      .in('customer_contract_id', ids).neq('channel', 'internal').not('used_at', 'is', null),
  ])
  if (requests.error) throw requests.error
  const own = new Set(((requests.data ?? []) as unknown as Array<{ customer_contract_id: string }>).map((row) => row.customer_contract_id))
  return signed.filter((contract) => !stored.has(contract.id) && !own.has(contract.id))
}

// ---------------------------------------------------------------------------
// Signing page.

/** Same digest as hashOnlineSignatureToken; an invalid token matches no link. */
const signingTokenHash = (token: string) => createHash('sha256').update(token.trim().toLowerCase(), 'utf8').digest('hex')

export type SigningSalesChannelView = { status: 'none' } | { status: 'read_failed' } | { status: 'ready'; channel: SigningSalesChannel }

/** Never throws: an unread channel shows a retry text, and the database refuses the signature. */
export async function loadSigningSalesChannel(token: string): Promise<SigningSalesChannelView> {
  try {
    const { data, error } = await rpc('gridex_signing_sales_channel_v1', { p_token_hash: signingTokenHash(token) })
    if (error) return { status: 'read_failed' }
    if (data === null || data === undefined) return { status: 'none' }
    const row = data as Record<string, unknown>
    if (!isSalesChannel(row.sales_channel)) return { status: 'read_failed' }
    return { status: 'ready', channel: { sales_channel: row.sales_channel, customer_kind: row.customer_kind as SalesChannelCustomerKind, call_at: typeof row.call_at === 'string' ? row.call_at : null } }
  } catch {
    return { status: 'read_failed' }
  }
}

/** Records the notice the page showed and the consent the customer ticked, before the signature. */
export async function acknowledgeSigningSalesChannel(token: string, form: FormData): Promise<{ ok: true } | { ok: false; reason: 'consent' | 'failed' }> {
  const version = form.get('sales_channel_notice_version')
  // The page renders the version only when a rule applies; without it the database decides at signing.
  if (typeof version !== 'string' || !version.trim()) return { ok: true }
  if (version !== SALES_CHANNEL_NOTICE_VERSION) return { ok: false, reason: 'failed' }
  const { error } = await rpc('gridex_acknowledge_signing_sales_channel_v1', {
    p_token_hash: signingTokenHash(token), p_notice_version: version,
    p_digital_form_consent: form.get('digital_form_consent') === 'yes',
  })
  if (!error) return { ok: true }
  return { ok: false, reason: error.message?.includes('sales_channel_digital_consent_required') ? 'consent' : 'failed' }
}

// ---------------------------------------------------------------------------
// Fullmakt when the facility id is missing.

export const FACILITY_ID_OR_POA_REQUIRED_MESSAGE =
  'Anläggnings-ID saknas. Fyll i anläggnings-ID på anläggningen, eller ladda först upp kundens signerade fullmakt under Dokument så att uppgiften kan hämtas från nätägaren. Registrera sedan det signerade avtalet.'

/** True when the facility id is known, or a valid fullmakt lets the company fetch it from the grid owner. */
export async function facilityIdKnownOrPoaCovers(input: { companyId: string; customerId: string; siteId: string | null; now?: Date }): Promise<boolean> {
  if (input.siteId) {
    const site = await tenantSelect(input.companyId, 'customer_sites', 'facility_id').eq('customer_id', input.customerId).eq('id', input.siteId).maybeSingle()
    if (site.error) throw site.error
    if (String((site.data as { facility_id?: string | null } | null)?.facility_id ?? '').trim()) return true
    const points = await tenantSelect(input.companyId, 'metering_points', 'meter_point_id,metering_point_id')
      .eq('customer_id', input.customerId).eq('site_id', input.siteId)
    if (points.error) throw points.error
    if (((points.data ?? []) as unknown as Array<Record<string, unknown>>).some((point) => String(point.meter_point_id ?? point.metering_point_id ?? '').trim())) return true
  }
  const poas = await tenantSelect(input.companyId, 'powers_of_attorney', '*').eq('customer_id', input.customerId)
  if (poas.error) throw poas.error
  return ((poas.data ?? []) as unknown as Array<Record<string, unknown>>).some((row) =>
    hasLegalPoaAcceptance(row) && !row.revoked_at && powerOfAttorneyIsWithinValidity(row, input.now)
    && storedPoaScopes(row).includes('facility_information_lookup')
    && (!input.siteId || poaCoversFacility(row, { companyId: input.companyId, customerId: input.customerId, siteId: input.siteId }).ok))
}
