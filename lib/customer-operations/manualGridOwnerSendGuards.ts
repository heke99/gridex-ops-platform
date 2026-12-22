// lib/customer-operations/manualGridOwnerSendGuards.ts
//
// Guards shared by the manual grid-owner request orchestrator (queue time), the
// manual e-mail outbox worker (send time) and the follow-up watchdog. Keeping
// them in one place guarantees that a power of attorney or recipient that was
// valid when the mail was queued is re-checked with the SAME rules right before
// the provider is called.

import { createHash } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { derivePowerOfAttorneyLifecycleStatus } from '@/lib/customers/poaReadiness'
import { resolveCurrentInfoRequestScopeAuthorization } from '@/lib/onboarding/infoRequestAuthorization'
import { powerOfAttorneyCoverageFromScopes } from '@/lib/operations/powerOfAttorneyWorkflow'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { poaCoversFacility, type PoaFacilityCoverageIssueCode } from '@/lib/customer-operations/poaFacilityCoverage'

type JsonRecord = Record<string, unknown>

export type ManualContactChannelType =
  | 'facility_information_request'
  | 'supplier_switch_manual'
  | 'power_of_attorney'
  | 'ai_list'
  | 'escalation'

export const MANUAL_CONTACT_CHANNEL_TYPES: ReadonlySet<string> = new Set([
  'facility_information_request',
  'supplier_switch_manual',
  'power_of_attorney',
  'ai_list',
  'escalation',
])

// Every column the lifecycle derivation and external-sendability checks read.
export const MANUAL_POA_SELECT = [
  'id', 'company_id', 'customer_id', 'status', 'scope', 'scope_summary', 'site_id', 'customer_site_id',
  'valid_from', 'valid_to', 'valid_until', 'expires_at', 'revoked_at',
  'fullmakt_snapshot', 'evidence_payload', 'metadata', 'document_id', 'document_path', 'reference',
  'signer_name', 'signer_identity_number', 'method', 'accepted_at', 'signed_at', 'legal_text_version_id', 'source',
  'signed_scope_snapshot', 'metering_point_id', 'customer_contract_id', 'contract_id',
  // Owner decision 2026-12-20: the signing evidence sent with the fullmakt reads these as stored.
  'power_of_attorney_reference', 'accepted_ip_hash',
  // Part of the archived fullmakt's fingerprint: without it no fullmakt signed online passes the check at sending.
  'legal_bundle_version_document_id',
].join(',')

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function missingSchema(error: unknown): boolean {
  const code = String((error as { code?: unknown } | null)?.code ?? '')
  const message = String((error as { message?: unknown } | null)?.message ?? '')
  return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(code) || /schema cache|does not exist|column .* does not exist/i.test(message)
}

// A POA may authorise an external grid-owner mail only while its canonical
// lifecycle is 'valid' (accepted with evidence, inside valid_from/valid_to,
// not revoked/replaced/expired) and any expires_at has not passed.
export function manualPoaIsCurrentlyValid(poa: JsonRecord | null | undefined, now: Date = new Date()): boolean {
  if (!poa) return false
  if (derivePowerOfAttorneyLifecycleStatus(poa, { now }) !== 'valid') return false
  const expiresAt = clean(poa.expires_at)
  if (expiresAt) {
    const parsed = Date.parse(expiresAt)
    if (Number.isNaN(parsed) || parsed < now.getTime()) return false
  }
  return true
}

// AVT-079: ONE purpose decision rule, used by selection (queue), display
// (site readiness) and the final send check.
//
// The purpose is read only from the signed scope list, in this order:
//   1. signed_scope_snapshot (immutable, written at signing),
//   2. fullmakt_snapshot.scopes (the signed attachment text),
//   3. scope_summary.scopes (legacy list written by the same intake).
// The first non-empty list is THE signed list. A later non-empty list that
// grants a different coverage for the purpose is a contradiction.
// The free scope text column is never a signed list: its database default is
// 'supplier_switch'. It is only accepted as a single-scope list for a legacy
// row with no list at all and an explicit, non-default purpose value. 'all' is
// never a grant. Object flags such as { facility_information_lookup: false }
// contradicting the list send the row to manual review.
export type ManualPoaPurposeDecision = {
  decision: 'allowed' | 'denied' | 'review'
  reason: string
  signedScopes: string[]
  source: 'signed_scope_snapshot' | 'fullmakt_snapshot' | 'scope_summary' | 'legacy_scope_text' | 'none'
}

const PURPOSE_KEYS: Record<string, readonly string[]> = {
  // move_out gives the information a switch gives, never the switch (owner decision 2026-12-19).
  facility_information_lookup: ['facility_information_lookup', 'grid_owner_data', 'supplier_switch', 'move_out'],
  grid_owner_data: ['facility_information_lookup', 'grid_owner_data', 'supplier_switch', 'move_out'],
  metering_data: ['metering_data', 'facility_information_lookup'],
  current_supplier_contract: ['current_supplier_contract', 'supplier_switch', 'move_out'],
  supplier_switch: ['supplier_switch'],
}

function scopeList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  const list = value.filter((entry): entry is string => typeof entry === 'string').map((entry) => entry.trim().toLowerCase()).filter(Boolean)
  return list.length ? list : null
}

function listCovers(list: readonly string[], requiredScope: string): boolean {
  const coverage = powerOfAttorneyCoverageFromScopes(list)
  const set = new Set(list)
  switch (requiredScope) {
    case 'facility_information_lookup':
    case 'grid_owner_data':
      return coverage.coversGridOwnerData
    case 'metering_data':
      return coverage.coversMeteringData
    case 'current_supplier_contract':
      return coverage.coversCurrentSupplierContract
    default:
      return set.has(requiredScope)
  }
}

export function manualPoaPurposeDecision(poa: JsonRecord | null | undefined, requiredScopeInput: string): ManualPoaPurposeDecision {
  const requiredScope = requiredScopeInput.trim().toLowerCase()
  if (!poa) return { decision: 'denied', reason: 'poa_missing', signedScopes: [], source: 'none' }
  const snapshot = record(poa.fullmakt_snapshot)
  const summary = poa.scope_summary
  const summaryRecord = record(summary)
  const candidates: Array<[ManualPoaPurposeDecision['source'], string[] | null]> = [
    ['signed_scope_snapshot', scopeList(poa.signed_scope_snapshot)],
    ['fullmakt_snapshot', scopeList(snapshot.scopes)],
    ['scope_summary', scopeList(Array.isArray(summary) ? summary : summaryRecord.scopes)],
  ]
  const lists = candidates.filter((entry): entry is [ManualPoaPurposeDecision['source'], string[]] => Boolean(entry[1]))
  let source: ManualPoaPurposeDecision['source'] = 'none'
  let signedScopes: string[] = []
  if (lists.length) {
    [source, signedScopes] = lists[0]
  } else {
    const text = clean(poa.scope)?.toLowerCase()
    // The column default and a wildcard are never a signed purpose.
    if (text && text !== 'supplier_switch' && text !== 'all' && Object.hasOwn(PURPOSE_KEYS, text)) {
      source = 'legacy_scope_text'
      signedScopes = [text]
    }
  }
  if (!signedScopes.length) {
    return { decision: 'review', reason: 'poa_signed_scope_list_missing', signedScopes, source }
  }
  const covered = listCovers(signedScopes, requiredScope)
  const contradictingList = lists.slice(1).some(([, list]) => listCovers(list, requiredScope) !== covered)
  const purposeKeys = PURPOSE_KEYS[requiredScope] ?? [requiredScope]
  const grantedFlag = !Array.isArray(summary) && purposeKeys.some((key) => summaryRecord[key] === true)
  // The purpose itself is denied, or nothing that gives it is granted. A fullmakt for
  // facility information only says supplier_switch: false; that does not deny the information.
  const deniedFlag = !Array.isArray(summary) && (summaryRecord[requiredScope] === false
    || (!grantedFlag && purposeKeys.some((key) => summaryRecord[key] === false)))
  if (contradictingList || (covered && deniedFlag) || (!covered && grantedFlag)) {
    return { decision: 'review', reason: 'poa_scope_fields_contradict', signedScopes, source }
  }
  return covered
    ? { decision: 'allowed', reason: 'signed_scope_covers_purpose', signedScopes, source }
    : { decision: 'denied', reason: 'signed_scope_does_not_cover_purpose', signedScopes, source }
}

// Boolean view kept for selection and display callers. A review decision is
// never usable: the caller shows/blocks it, the send path routes to review.
export function poaScopeAllows(poa: JsonRecord, requiredScope: string): boolean {
  return manualPoaPurposeDecision(poa, requiredScope).decision === 'allowed'
}

// The purpose a manual request is allowed to use the fullmakt for.
export function requiredScopeForManualRequest(request: JsonRecord): string {
  if (isManualSupplierInformationRequest(request)) return 'current_supplier_contract'
  const type = clean(request.request_type)
  if (type === 'supplier_switch_manual') return 'supplier_switch'
  return 'facility_information_lookup'
}

export type ManualGridOwnerContact = {
  email: string
  source: string
  contactChannelId: string | null
  isVerified: boolean
}

// Recipient address per grid owner and channel. Tenant override (company_id
// set) takes precedence over the platform default; ambiguity is an error.
export async function findGridOwnerManualContact(input: {
  companyId: string
  gridOwnerId: string
  channelType: ManualContactChannelType | string
}): Promise<ManualGridOwnerContact | null> {
  const { data, error } = await supabaseService
    .from('grid_owner_contact_channels')
    .select('id,email,company_id,source,is_enabled,is_verified,verified_at')
    .eq('grid_owner_id', input.gridOwnerId)
    .eq('channel_type', input.channelType)
    .eq('is_enabled', true)
    .eq('is_verified', true)
    .or(`company_id.is.null,company_id.eq.${input.companyId}`)
    .order('verified_at', { ascending: false, nullsFirst: false })
    .order('id', { ascending: true })
  if (error) {
    if (missingSchema(error)) return null
    throw error
  }
  const rows = ((data ?? []) as JsonRecord[]).filter(
    (row) => !row.company_id || String(row.company_id) === input.companyId,
  )
  const sorted = rows
    .filter((row) => clean(row.email) && row.is_verified === true)
    .sort((a, b) => {
      const tenantPriority = (a.company_id ? 0 : 1) - (b.company_id ? 0 : 1)
      if (tenantPriority) return tenantPriority
      const verifiedPriority = String(b.verified_at ?? '').localeCompare(String(a.verified_at ?? ''))
      return verifiedPriority || String(a.id).localeCompare(String(b.id))
    })
  const chosen = sorted[0]
  if (!chosen) return null
  const samePriority = sorted.filter((row) => Boolean(row.company_id) === Boolean(chosen.company_id) && String(row.verified_at ?? '') === String(chosen.verified_at ?? ''))
  if (samePriority.length > 1) throw new Error('Flera verifierade nätägarkontakter har samma prioritet. Markera en entydig kontaktväg.')
  return {
    email: String(chosen.email).trim(),
    source: String(chosen.source ?? 'manual_admin'),
    contactChannelId: clean(chosen.id),
    isVerified: chosen.is_verified === true,
  }
}

export async function readPowerOfAttorneyForSend(input: { companyId: string; poaId: string }): Promise<JsonRecord | null> {
  const { data, error } = await supabaseService
    .from('powers_of_attorney')
    .select(MANUAL_POA_SELECT)
    .eq('company_id', input.companyId)
    .eq('id', input.poaId)
    .maybeSingle()
  if (error) throw error
  return (data as JsonRecord | null) ?? null
}

export const MANUAL_SUPPLIER_INFORMATION_REQUEST_TYPE = 'current_supplier_contract_information_request'

const record = (value: unknown): JsonRecord => value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}

export function isManualSupplierInformationRequest(request: JsonRecord): boolean {
  return request.request_type === MANUAL_SUPPLIER_INFORMATION_REQUEST_TYPE || record(request.metadata).target_party === 'current_supplier'
}

export function isPartialManualSupplierReply(request: JsonRecord): boolean {
  const parsed = record(request.parsed_payload)
  return isManualSupplierInformationRequest(request) && request.status === 'manual_response_received'
    && parsed.complete === false && Boolean(clean(parsed.sourceHash))
}

export type ManualSupplierContact = ManualGridOwnerContact & { supplierId: string; actorId: string; contactType: string }

// AVT-080: contact categories that count as a fullmakt address for the
// current supplier, in priority order. 'poa' is the dedicated fullmakt
// address; 'customer_service' and 'switching' are the supplier's published
// handling addresses for customer/switch matters. A 'general' address alone is
// NOT a fullmakt address: it is only reported so the case can be sent to
// manual verification. Identity checks (verified actor, active supplier role,
// verified e-mail, validity dates, exactly one per category) are unchanged.
export const MANUAL_SUPPLIER_POA_CONTACT_TYPES = ['poa', 'customer_service', 'switching'] as const
export const MANUAL_SUPPLIER_MANUAL_VERIFICATION_CONTACT_TYPES = ['general'] as const

/** No name/email guessing: only the site's tenant-visible supplier actor and
 * one currently verified contact for the power-of-attorney purpose. */
export async function findCurrentSupplierManualContact(input: {
  companyId: string; customerId: string; siteId: string
  expectedSupplierId?: string; expectedActorId?: string; expectedContactId?: string; now?: Date
  /** Selecting or re-checking the address a fullmakt is SENT to (AVT-080).
   * Reply-sender verification of an existing conversation leaves this unset. */
  forFullmaktSend?: boolean
}): Promise<ManualSupplierContact | null> {
  const siteResult = await supabaseService.from('customer_sites').select('id,company_id,customer_id,current_supplier_id,protected_identity')
    .eq('company_id', input.companyId).eq('customer_id', input.customerId).eq('id', input.siteId).maybeSingle()
  if (siteResult.error) throw siteResult.error
  const site = siteResult.data as JsonRecord | null
  const supplierId = clean(site?.current_supplier_id)
  if (!site || site.protected_identity === true || !supplierId || (input.expectedSupplierId && input.expectedSupplierId !== supplierId)) return null
  const supplierResult = await supabaseService.from('electricity_suppliers').select('id,company_id,platform_market_actor_id,is_active')
    .eq('id', supplierId).or(`company_id.is.null,company_id.eq.${input.companyId}`).maybeSingle()
  if (supplierResult.error) throw supplierResult.error
  const supplier = supplierResult.data as JsonRecord | null
  const actorId = clean(supplier?.platform_market_actor_id)
  if (!supplier || supplier.is_active !== true || (supplier.company_id != null && supplier.company_id !== input.companyId)
    || !actorId || (input.expectedActorId && input.expectedActorId !== actorId)) return null
  const [actorResult, roleResult, contactResult] = await Promise.all([
    supabaseService.from('platform_market_actors').select('id,status,match_status').eq('id', actorId).maybeSingle(),
    supabaseService.from('platform_actor_roles').select('actor_id,actor_role,is_active').eq('actor_id', actorId).eq('is_active', true).in('actor_role', ['electricity_supplier', 'supplier']),
    supabaseService.from('platform_actor_contacts').select('id,actor_id,contact_type,channel,email,is_verified,verified_at,valid_from,valid_to,source')
      .eq('actor_id', actorId).eq('channel', 'email').eq('is_verified', true).in('contact_type', ['poa', 'customer_service', 'switching', 'general']),
  ])
  if (actorResult.error) throw actorResult.error
  if (roleResult.error) throw roleResult.error
  if (contactResult.error) throw contactResult.error
  if (actorResult.data?.status !== 'active' || actorResult.data?.match_status !== 'verified' || !roleResult.data?.length) return null
  const now = input.now ?? new Date()
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  const dateValid = (value: unknown, lower: boolean): boolean => {
    if (value == null) return true
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
    const instant = new Date(`${value}T00:00:00Z`)
    return Number.isFinite(instant.getTime()) && instant.toISOString().slice(0, 10) === value && (lower ? value <= today : value >= today)
  }
  const priorities = ['poa', 'customer_service', 'switching', 'general']
  const contacts = ((contactResult.data ?? []) as JsonRecord[]).filter((row) => row.actor_id === actorId && row.is_verified === true && Boolean(clean(row.verified_at))
    && row.channel === 'email' && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(clean(row.email) ?? '')
    && dateValid(row.valid_from, true) && dateValid(row.valid_to, false))
    .sort((a, b) => priorities.indexOf(String(a.contact_type)) - priorities.indexOf(String(b.contact_type)))
  const contact = contacts[0]
  if (!contact || contacts.filter((row) => row.contact_type === contact.contact_type).length !== 1
    || (input.expectedContactId && input.expectedContactId !== contact.id)) return null
  if (input.forFullmaktSend && !(MANUAL_SUPPLIER_POA_CONTACT_TYPES as readonly string[]).includes(String(contact.contact_type))) return null
  return { email: String(contact.email).trim(), source: clean(contact.source) ?? 'platform_actor_contacts', contactChannelId: String(contact.id), isVerified: true, supplierId, actorId, contactType: String(contact.contact_type) }
}

/** Re-evaluates the complete supplier-specific authority and frozen routing
 * identity at queue time, every provider attempt and every reminder. */
export async function readManualSupplierSendContext(input: {
  companyId: string; request: JsonRecord; now?: Date
}): Promise<{ contact: ManualSupplierContact; poa: JsonRecord } | null> {
  const request = input.request, metadata = record(request.metadata)
  if (request.company_id !== input.companyId || request.request_type !== MANUAL_SUPPLIER_INFORMATION_REQUEST_TYPE
    || metadata.target_party !== 'current_supplier' || record(metadata.counterparty_reply).requires_review === true) return null
  if (!['draft', 'ready_to_send', 'ready_to_send_manual_email', 'manual_email_queued', 'manual_email_sent', 'waiting_manual_response'].includes(String(request.status))
    && !isPartialManualSupplierReply(request)) return null
  const customerId = clean(request.customer_id), siteId = clean(request.customer_site_id), cirId = clean(metadata.customer_info_request_id)
  const supplierId = clean(metadata.supplier_id), actorId = clean(metadata.supplier_actor_id), contactId = clean(metadata.supplier_contact_id)
  const documentId = clean(metadata.authorization_document_id)
  if (!customerId || !siteId || !cirId || !supplierId || !actorId || !contactId || !documentId || !clean(request.poa_id)) return null
  const cirResult = await supabaseService.from('customer_info_requests').select('*')
    .eq('company_id', input.companyId).eq('customer_id', customerId).eq('site_id', siteId).eq('id', cirId).maybeSingle()
  if (cirResult.error) throw cirResult.error
  const cir = cirResult.data
  if (!cir || cir.target_party_type !== 'current_supplier' || cir.authorization_document_id !== documentId
    || ['cancelled', 'rejected', 'received', 'completed', 'ready_for_switch'].includes(String(cir.status))) return null
  const authority = await resolveCurrentInfoRequestScopeAuthorization(cir)
  if (!authority.scopes.some((scope) => scope.authorization_document_id === documentId && scope.covers_current_supplier_contract)) return null
  const documentResult = await supabaseService.from('customer_authorization_documents').select('id,company_id,customer_id,site_id,power_of_attorney_id,status')
    .eq('company_id', input.companyId).eq('customer_id', customerId).eq('site_id', siteId).eq('id', documentId).maybeSingle()
  if (documentResult.error) throw documentResult.error
  if (!documentResult.data || documentResult.data.power_of_attorney_id !== request.poa_id || !['active', 'signed'].includes(String(documentResult.data.status))) return null
  const contact = await findCurrentSupplierManualContact({ companyId: input.companyId, customerId, siteId, expectedSupplierId: supplierId, expectedActorId: actorId, expectedContactId: contactId, now: input.now, forFullmaktSend: true })
  if (!contact) return null
  // Contact lookup awaits several registry reads. Never reuse the authority or
  // POA snapshot from before that IO: either can have been revoked meanwhile.
  const currentAuthority = await resolveCurrentInfoRequestScopeAuthorization(cir)
  const currentScopeIds = currentAuthority.scopes.filter((scope) => scope.authorization_document_id === documentId && scope.covers_current_supplier_contract).map((scope) => scope.id)
  if (!currentScopeIds.length) return null
  const poa = await readPowerOfAttorneyForSend({ companyId: input.companyId, poaId: String(request.poa_id) })
  if (!contact || !poa || poa.customer_id !== customerId || poa.document_id !== documentId
    || (poa.customer_site_id ?? poa.site_id) !== siteId || !manualPoaIsCurrentlyValid(poa, input.now)) return null
  const hasImmutableScopes = Array.isArray(poa.signed_scope_snapshot) && poa.signed_scope_snapshot.length > 0
  const signedScopes = hasImmutableScopes ? poa.signed_scope_snapshot : record(poa.scope_summary).scopes
  if (!Array.isArray(signedScopes) || !powerOfAttorneyCoverageFromScopes(signedScopes.filter((scope): scope is string => typeof scope === 'string')).coversCurrentSupplierContract) return null
  // Check the exact already-validated grants again after the final POA read.
  // This is still a read guard; the outbox DB guard remains the atomic preflight.
  const finalScopeResult = await supabaseService.from('authorization_scopes').select('id,status,revoked_at,valid_from,valid_to,covers_current_supplier_contract')
    .eq('company_id', input.companyId).eq('customer_id', customerId).eq('authorization_document_id', documentId)
    .in('id', currentScopeIds).eq('status', 'active').eq('covers_current_supplier_contract', true).is('revoked_at', null)
  if (finalScopeResult.error) throw finalScopeResult.error
  // Grant dates are Stockholm civil dates (JOBS-04); the UTC date lagged after midnight.
  const today = currentStockholmCalendarDate(input.now ?? new Date())
  const currentGrant = ((finalScopeResult.data ?? []) as JsonRecord[]).some((scope) => ['valid_from', 'valid_to'].every((key) => {
    if (scope[key] == null) return true
    if (typeof scope[key] !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(scope[key])) return false
    const date = new Date(`${scope[key]}T00:00:00Z`)
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === scope[key] && (key === 'valid_from' ? scope[key] <= today : scope[key] >= today)
  }))
  if (!currentGrant) return null
  return { contact, poa }
}

export type ManualSendIssue = { code: string; message: string; detail?: JsonRecord }

// Samlad åtgärdsplan 2026-12-19, avsnitt 13 punkt 5: an archive failure with a
// known cause keeps its own status on the case instead of the generic
// poa_document_archive_required, so staff see what has to be resolved.
// Matched on the error class's stable code (PoaAcceptanceIdentityUncertainError
// in lib/customers/poaDocuments.ts, FullmaktPdfUnsupportedCharactersError in
// lib/email/fullmaktPdf.ts) together with its list field. Any other failure
// returns null and the caller keeps its generic status.
export function poaArchiveFailureIssue(error: unknown): ManualSendIssue | null {
  if (!(error instanceof Error)) return null
  const failure = error as Error & { code?: unknown; uncertain?: unknown; codePoints?: unknown }
  const strings = (value: unknown) => Array.isArray(value) && value.every((entry) => typeof entry === 'string') ? value as string[] : null
  if (failure.code === 'poa_acceptance_identity_uncertain') {
    const uncertain = strings(failure.uncertain)
    if (!uncertain) return null
    return { code: 'poa_acceptance_identity_uncertain', message: failure.message.slice(0, 500), detail: { uncertain } }
  }
  if (failure.code === 'poa_pdf_unsupported_characters') {
    const codePoints = strings(failure.codePoints)
    if (!codePoints) return null
    return { code: 'poa_pdf_unsupported_characters', message: failure.message.slice(0, 500), detail: { code_points: codePoints } }
  }
  return null
}

// AVT-076: positive state check per letter type, right before handover. A
// first request may only leave while its case is still queued for exactly
// this send; a reminder/escalation only while the case still waits for the
// answer (or the same partial supplier reply). Cancelled, answered, missing
// or held cases never reach the provider.
export const MANUAL_FIRST_SEND_REQUEST_STATUSES: ReadonlySet<string> = new Set(['manual_email_queued', 'ready_to_send_manual_email'])

export function manualRequestStateIssue(input: {
  request: JsonRecord | null
  followUpKind: string | null
  followUpReplySourceHash?: string | null
}): ManualSendIssue | null {
  const request = input.request
  if (!request) return { code: 'manual_request_missing', message: 'Det kopplade ärendet saknas i samma tenant. Utskicket stoppades.' }
  if (record(record(request.metadata).counterparty_reply).requires_review === true) {
    return { code: 'counterparty_reply_requires_review', message: 'Motparten har begärt komplettering eller nekat fullmakten. Granska ärendet innan nytt utskick.' }
  }
  const status = String(request.status ?? '')
  if (input.followUpKind) {
    const samePartialReply = isPartialManualSupplierReply(request)
      && clean(input.followUpReplySourceHash) === clean(record(request.parsed_payload).sourceHash)
    if (status !== 'waiting_manual_response' && !samePartialReply) {
      return { code: 'manual_follow_up_no_longer_waiting', message: 'Ett nytt svar eller en åtgärd har registrerats. Den köade uppföljningen skickas inte.', detail: { status } }
    }
    return null
  }
  if (!MANUAL_FIRST_SEND_REQUEST_STATUSES.has(status)) {
    return { code: 'manual_request_not_queued_for_send', message: 'Ärendet är inte längre köat för utskick (avbrutet, besvarat eller under granskning). Utskicket stoppades.', detail: { status } }
  }
  return null
}

// AVT-075 + owner decision 2026-12-19: the fullmakt must cover the facility of
// exactly this case. Pure part: tenant, customer and the facility link (see
// poaFacilityCoverage.ts). A fullmakt bound to a facility covers only that
// facility; a fullmakt of the same company and customer without any facility
// link covers every facility of that customer and is NOT sent to review for
// that reason. The async part proves that the case facility still belongs to
// the same company and customer at the time of use.
const FACILITY_COVERAGE_MESSAGES: Record<PoaFacilityCoverageIssueCode, string> = {
  poa_company_mismatch: 'Fullmakten eller ärendet tillhör inte samma bolag. Utskicket stoppades.',
  poa_customer_mismatch: 'Fullmakten gäller en annan kund än ärendet. Utskicket stoppades och ärendet ska granskas.',
  poa_facility_unbound: 'Fullmakten kan inte kontrolleras mot ärendets anläggning (ärendet saknar anläggning, eller fullmakten är bunden till en mätpunkt utan anläggning). Ärendet ska granskas.',
  poa_facility_fields_contradict: 'Fullmaktens anläggningsuppgifter pekar på olika anläggningar. Ärendet ska granskas.',
  poa_facility_mismatch: 'Fullmakten gäller en annan anläggning än ärendet. Utskicket stoppades och ärendet ska granskas.',
}

export function manualPoaFacilityBindingIssue(input: { companyId: string; request: JsonRecord; poa: JsonRecord }): ManualSendIssue | null {
  const { companyId, request, poa } = input
  if (clean(request.company_id) !== companyId) {
    return { code: 'poa_company_mismatch', message: FACILITY_COVERAGE_MESSAGES.poa_company_mismatch }
  }
  const coverage = poaCoversFacility(poa, { companyId, customerId: clean(request.customer_id), siteId: clean(request.customer_site_id) })
  return coverage.ok ? null : { code: coverage.code, message: FACILITY_COVERAGE_MESSAGES[coverage.code], detail: coverage.detail }
}

// AVT-075 async part: re-read site, metering point and contract link right
// before handover and compare them with the case.
export async function readManualPoaBindingIssue(input: { companyId: string; request: JsonRecord; poa: JsonRecord }): Promise<ManualSendIssue | null> {
  const pure = manualPoaFacilityBindingIssue(input)
  if (pure) return pure
  const { companyId, request, poa } = input
  const customerId = String(request.customer_id)
  const siteId = String(request.customer_site_id)
  const site = await tenantSelect(companyId, 'customer_sites', 'id,company_id,customer_id')
    .eq('customer_id', customerId).eq('id', siteId).maybeSingle()
  if (site.error) throw site.error
  if (!site.data) return { code: 'poa_facility_mismatch', message: 'Anläggningen hör inte längre till kunden i samma bolag. Utskicket stoppades.' }
  const meteringPointId = clean(poa.metering_point_id)
  if (meteringPointId) {
    const point = await tenantSelect(companyId, 'metering_points', 'id,company_id,customer_id,site_id')
      .eq('id', meteringPointId).maybeSingle()
    if (point.error) throw point.error
    const row = point.data as JsonRecord | null
    if (!row || clean(row.customer_id) !== customerId || clean(row.site_id) !== siteId) {
      return { code: 'poa_metering_point_mismatch', message: 'Fullmaktens mätpunkt hör inte till ärendets anläggning. Ärendet ska granskas.' }
    }
  }
  const contractIds = [...new Set([clean(poa.customer_contract_id), clean(poa.contract_id)].filter((id): id is string => Boolean(id)))]
  if (contractIds.length > 1) return { code: 'poa_contract_link_contradicts', message: 'Fullmakten pekar på två olika avtal. Ärendet ska granskas.' }
  if (contractIds.length) {
    const contract = await tenantSelect(companyId, 'customer_contracts', 'id,company_id,customer_id,site_id,customer_site_id,metering_point_id')
      .eq('id', contractIds[0]).maybeSingle()
    if (contract.error) throw contract.error
    const row = contract.data as JsonRecord | null
    const contractSites = [clean(row?.site_id), clean(row?.customer_site_id)].filter((id): id is string => Boolean(id))
    if (!row || clean(row.customer_id) !== customerId || contractSites.some((id) => id !== siteId)
      || (meteringPointId && clean(row.metering_point_id) && clean(row.metering_point_id) !== meteringPointId)) {
      return { code: 'poa_contract_link_mismatch', message: 'Fullmaktens avtalskoppling gäller en annan kund, anläggning eller mätpunkt. Ärendet ska granskas.' }
    }
  }
  return null
}

export function manualPoaPurposeIssue(input: { request: JsonRecord; poa: JsonRecord }): ManualSendIssue | null {
  const requiredScope = requiredScopeForManualRequest(input.request)
  const decision = manualPoaPurposeDecision(input.poa, requiredScope)
  if (decision.decision === 'allowed') return null
  return decision.decision === 'review'
    ? { code: 'poa_purpose_requires_review', message: 'Fullmaktens signerade ändamål är motstridigt eller saknas. Ärendet ska granskas manuellt.', detail: { required_scope: requiredScope, reason: decision.reason, source: decision.source } }
    : { code: 'poa_purpose_not_covered', message: 'Den signerade fullmakten omfattar inte ärendets ändamål. Utskicket stoppades.', detail: { required_scope: requiredScope, signed_scopes: decision.signedScopes } }
}

export const MANUAL_POA_ATTACHMENT_KIND = 'power_of_attorney_archived_pdf'
export const MANUAL_POA_ATTACHMENT_CONTENT_TYPE = 'application/pdf'

export type VerifiedManualAttachment = { filename: string; content: string; contentType: string; sha256: string; sizeBytes: number }

// AVT-077 + AVT-078 (owner decision 2026-12-20): a first request to the grid
// owner and every reminder/escalation to the grid owner each carry exactly one
// attachment: the archived fullmakt of the case. Its bytes must hash to the
// value locked at queueing AND to the fullmakt's current archive record. A
// reminder to the current supplier (followUpCarriesFullPoa false) refers to
// the earlier send and carries no attachment.
export function verifyManualAttachments(input: {
  attachments: unknown
  followUpKind: string | null
  poa: JsonRecord | null
  expectedEvidenceFingerprint?: string | null
  /** A follow-up to the grid owner carries the fullmakt like the first send. */
  followUpCarriesFullPoa?: boolean
}): { ok: true; attachments: VerifiedManualAttachment[] } | { ok: false; issue: ManualSendIssue } {
  const list = Array.isArray(input.attachments) ? input.attachments : []
  if (!Array.isArray(input.attachments) && input.attachments != null) {
    return { ok: false, issue: { code: 'attachment_list_invalid', message: 'Utskickets bilagelista är ogiltig. Utskicket stoppades.' } }
  }
  if (input.followUpKind && !input.followUpCarriesFullPoa) {
    return list.length === 0 ? { ok: true, attachments: [] }
      : { ok: false, issue: { code: 'follow_up_attachment_not_allowed', message: 'En påminnelse till elhandlaren hänvisar till det tidigare utskicket och får inte ha bilagor. Utskicket stoppades.', detail: { attachment_count: list.length } } }
  }
  if (list.length !== 1) {
    return { ok: false, issue: { code: 'poa_attachment_count_invalid', message: input.followUpKind
      ? 'En påminnelse till nätägaren ska ha exakt en bilaga: hela fullmakten, som i första utskicket. Utskicket stoppades.'
      : 'En första begäran ska ha exakt en bilaga: fullmaktens arkiverade utdrag. Utskicket stoppades.', detail: { attachment_count: list.length } } }
  }
  const poa = input.poa
  const attachment = record(list[0])
  const filename = clean(attachment.filename)
  const content = clean(attachment.content)
  const expected = clean(attachment.expected_sha256)
  const archive = record(record(poa?.metadata).document_archive)
  const archiveSha = clean(archive.sha256)
  const archivePath = clean(archive.path)
  if (!poa || attachment.kind !== MANUAL_POA_ATTACHMENT_KIND || clean(attachment.poa_id) !== clean(poa.id)
    || (clean(attachment.contentType) ?? clean(attachment.content_type)) !== MANUAL_POA_ATTACHMENT_CONTENT_TYPE || !filename || !content) {
    return { ok: false, issue: { code: 'poa_attachment_mismatch', message: 'Bilagan är inte det auktoriserade utdraget av ärendets fullmakt. Skapa om utskicket med den aktuella fullmakten.' } }
  }
  if (!input.expectedEvidenceFingerprint || clean(attachment.poa_evidence_fingerprint) !== input.expectedEvidenceFingerprint) {
    return { ok: false, issue: { code: 'poa_attachment_mismatch', message: 'Bilagan hör till ett annat eller äldre fullmaktsunderlag. Skapa om utskicket med den aktuella fullmakten.' } }
  }
  const bytes = Buffer.from(content, 'base64')
  const actual = createHash('sha256').update(bytes).digest('hex')
  const hashDetail = { expected_sha256: expected, actual_sha256: actual, archive_sha256: archiveSha, archive_path: archivePath, attachment_path: clean(attachment.poa_document_path) }
  if (!expected || !/^[a-f0-9]{64}$/.test(expected) || actual !== expected || archiveSha !== expected
    || !archivePath || clean(attachment.poa_document_path) !== archivePath || clean(poa.document_path) !== archivePath
    || (typeof attachment.size_bytes === 'number' && attachment.size_bytes !== bytes.length)) {
    return { ok: false, issue: { code: 'poa_attachment_hash_mismatch', message: 'Bilagans innehåll matchar inte fullmaktens arkiverade fil. Utskicket stoppades.', detail: hashDetail } }
  }
  return { ok: true, attachments: [{ filename, content, contentType: MANUAL_POA_ATTACHMENT_CONTENT_TYPE, sha256: actual, sizeBytes: bytes.length }] }
}
