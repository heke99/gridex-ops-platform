// lib/customer-operations/manualGridOwnerSendGuards.ts
//
// Guards shared by the manual grid-owner request orchestrator (queue time), the
// manual e-mail outbox worker (send time) and the follow-up watchdog. Keeping
// them in one place guarantees that a power of attorney or recipient that was
// valid when the mail was queued is re-checked with the SAME rules right before
// the provider is called.

import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { derivePowerOfAttorneyLifecycleStatus, poaCaptureSource, poaSignedAt } from '@/lib/customers/poaReadiness'
import { canonicalUuidOrText } from '@/lib/ediel/matching/postgrestFilter'
import { resolveCurrentInfoRequestScopeAuthorization } from '@/lib/onboarding/infoRequestAuthorization'
import { powerOfAttorneyCoverageFromScopes } from '@/lib/operations/powerOfAttorneyWorkflow'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'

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
  'signed_scope_snapshot',
].join(',')

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function missingSchema(error: unknown): boolean {
  const code = String((error as { code?: unknown } | null)?.code ?? '')
  const message = String((error as { message?: unknown } | null)?.message ?? '')
  return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(code) || /schema cache|does not exist|column .* does not exist/i.test(message)
}

function sameId(left: unknown, right: unknown): boolean {
  const a = clean(left), b = clean(right)
  return Boolean(a && b && canonicalUuidOrText(a) === canonicalUuidOrText(b))
}

// A POA may authorise an external grid-owner mail only while its canonical
// lifecycle is 'valid' (accepted with evidence, inside valid_from/valid_to,
// not revoked/replaced/expired) and any expires_at has not passed.
export function manualPoaIsCurrentlyValid(poa: JsonRecord | null | undefined, now: Date = new Date()): boolean {
  if (!poa) return false
  if (derivePowerOfAttorneyLifecycleStatus(poa, { now }) !== 'valid') return false
  for (const value of [poa.accepted_at, poa.signed_at]) {
    if (value == null) continue
    const raw = clean(value)
    if (!raw || !(Date.parse(poaSignedAt(raw, now)) <= now.getTime())) return false
  }
  if (poa.site_id != null && poa.customer_site_id != null && !sameId(poa.site_id, poa.customer_site_id)) return false
  // An editable source cannot remove the proof requirements of electronic consent.
  const evidenceSource = poaCaptureSource({ evidence_payload: poa.evidence_payload })
  if (['website_api', 'customer_portal_api', 'ops_online_signature'].includes(evidenceSource)
    && poaCaptureSource(poa) !== evidenceSource) return false
  const expiresAt = clean(poa.expires_at)
  if (expiresAt) {
    const parsed = Date.parse(expiresAt)
    if (Number.isNaN(parsed) || parsed < now.getTime()) return false
  }
  return true
}

// The scope column defaults to supplier_switch. It cannot broaden a
// documented grant, even when the newer snapshot columns are empty.
export function poaScopeAllows(poa: JsonRecord, requiredScope: string): boolean {
  const summary = poa.scope_summary
  const fields = record(summary)
  const listed = Array.isArray(summary) ? summary : fields.scopes
  const scope = clean(poa.scope)?.toLowerCase()
  const flagGrant = fields[requiredScope] === true || fields.supplier_switch === true
  // Keep the existing manual grant requirement as well as the signed limit.
  const listGrant = Array.isArray(listed) && listed.some(value => typeof value === 'string'
    && [requiredScope, 'supplier_switch'].includes(value.toLowerCase()))
  if (!flagGrant && !listGrant && scope !== requiredScope && scope !== 'supplier_switch' && scope !== 'all') return false

  const signed = poa.signed_scope_snapshot
  if (signed !== undefined && !Array.isArray(signed)) return false
  const covers = (values: string[]) => requiredScope === 'facility_information_lookup'
    ? powerOfAttorneyCoverageFromScopes(values).coversGridOwnerData
    : values.includes(requiredScope)
  for (const scopes of [signed, record(poa.fullmakt_snapshot).scopes, record(poa.evidence_payload).scopes, listed]) {
    if (scopes == null) continue
    if (!Array.isArray(scopes) || scopes.some(value => typeof value !== 'string')) return false
    if (scopes.length) return covers(scopes)
  }
  // Explicit flags (including false) are scope information. Metadata like
  // source or contract_id alone is not. Preserve older column-only grants.
  if (summary != null && typeof summary !== 'object') return false
  const flagNames = [requiredScope, 'supplier_switch', 'facility_information_lookup', 'grid_owner_data',
    'meter_data', 'metering_data', 'current_supplier_contract', 'billing_handoff', 'move_out']
  const flags = flagNames.filter(name => Object.hasOwn(fields, name))
  return !flags.length || covers(flags.filter(name => fields[name] === true))
}

// Always bind the grant to the same company, customer and site. The current
// supplier has its own document and scope checks in readManualSupplierSendContext.
export function manualPoaAllowsRequest(poa: JsonRecord, request: JsonRecord, now?: Date, requiredScope?: string): boolean {
  if (!sameId(poa.company_id, request.company_id) || !sameId(poa.customer_id, request.customer_id)
    || !sameId(poa.site_id ?? poa.customer_site_id, request.customer_site_id)
    || !manualPoaIsCurrentlyValid(poa, now)) return false
  if (requiredScope == null && isManualSupplierInformationRequest(request)) return true
  return poaScopeAllows(poa, 'facility_information_lookup')
    && (!requiredScope || requiredScope === 'facility_information_lookup' || poaScopeAllows(poa, requiredScope))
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
    .from('grid_owner_manual_contact_candidates_v1')
    .select('id,email,company_id,source,is_enabled,is_verified,verified_at,is_technical_address')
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
    .filter((row) => row.is_enabled === true && row.is_verified === true)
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
  // Pröva först den valda kontakten. En teknisk adress i en bolagsegen
  // rad får aldrig leda till ett utskick till plattformens standardkontakt.
  const email = clean(chosen.email)
  if (chosen.is_technical_address !== false || !email || email !== chosen.email) return null
  return {
    email,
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

const NEGATIVE_DELIVERIES = new Set(['failed', 'bounced', 'suppressed', 'complained'])

export function isManualFacilityFollowUp(row: JsonRecord): boolean {
  return Boolean(clean(record(row.recipient_resolution).follow_up_kind) ||
    clean(row.idempotency_key)?.startsWith('manual-facility-follow-up:'))
}

type RequestOutboxCheck = {
  companyId: string
  requestId: string
  request: JsonRecord
  recipient: string
  poaId: string | null
  atSend: boolean
}

// The contact can change between queueing and transport. Check the same
// request, original dispatches and final recipient at both points.
export async function inspectManualRequestOutbox(input: RequestOutboxCheck) {
  const existingOutbox = await readRequestOutboxRows(input)
  const originals = existingOutbox.filter(row => !isManualFacilityFollowUp(row))
  const reply = record(record(input.request.metadata).counterparty_reply)
  for (const receipt of originals) {
    if (receipt.status !== 'sent') continue
    const address = clean(receipt.actual_recipient_email) ?? clean(receipt.to_email)
    if (address && address.toLowerCase() !== input.recipient.toLowerCase()) continue
    const failed = NEGATIVE_DELIVERIES.has(String(receipt.delivery_status))
    // A negative delivery notice requires contact review. Resolving a
    // separate reply or replacing a POA cannot undo that notice.
    if (!failed && reply.requires_review === false) {
      // Only a replacement for the rejected POA or an operator's resolution
      // of a later reply may authorize another send to this same contact.
      const reviewedAt = Date.parse(String(reply.reviewed_at))
      if (clean(reply.reviewed_by) && (clean(reply.resolution_note)?.length ?? 0) >= 8 &&
          reviewedAt <= Date.now() && Date.parse(String(receipt.sent_at)) < reviewedAt) continue
      if (input.poaId && reply.resolved_with_poa_id === input.poaId && clean(reply.poa_id) && reply.poa_id !== input.poaId) {
        // Fullmakten nås via länken i nya mejl och fanns som bilaga i äldre.
        if (record(record(receipt.recipient_resolution).secure_link).poa_id === reply.poa_id) continue
        const evidence = await tenantSelect(input.companyId, 'manual_email_outbox', 'id')
          .eq('request_id', input.requestId).eq('id', receipt.id).eq('status', 'sent')
          .eq('attachments->0->>poa_id', reply.poa_id).maybeSingle()
        if (evidence.error) throw evidence.error
        if (evidence.data) continue
      }
    }
    const issue = failed
      ? { code: 'delivery_failed', message: 'E-post till nätägaren kunde inte levereras. Kontrollera kontaktväg.' }
      : { code: 'manual_email_not_queued', message: 'Ett tidigare utskick finns registrerat. Granska ärendet innan nytt utskick.' }
    return { existingOutbox, originals, receipt, issue }
  }
  return { existingOutbox, originals, receipt: null, issue: null }
}

async function readRequestOutboxRows(input: RequestOutboxCheck): Promise<JsonRecord[]> {
  const rows: JsonRecord[] = []
  const pageSize = 50
  const columns = 'id,status,delivery_status,provider_message_id,idempotency_key,to_email,actual_recipient_email,recipient_resolution,sent_at,created_at'
  // An old original still counts even after later reminders. Read in a
  // stable order across pages, including rows created at the same instant.
  for (;;) {
    let query = tenantSelect(input.companyId, 'manual_email_outbox', input.atSend ? columns : columns + ',attachments')
      .eq('request_id', input.requestId)
    if (input.atSend) query = query.eq('status', 'sent')
    const { data, error } = await query.order('created_at', { ascending: true })
      .order('id', { ascending: true }).range(rows.length, rows.length + pageSize - 1)
    if (error) throw error
    const page = (data ?? []) as unknown as JsonRecord[]
    rows.push(...page)
    if (page.length < pageSize) return rows.reverse()
  }
}

export function isManualSupplierInformationRequest(request: JsonRecord): boolean {
  return request.request_type === MANUAL_SUPPLIER_INFORMATION_REQUEST_TYPE || record(request.metadata).target_party === 'current_supplier'
}

export function isPartialManualSupplierReply(request: JsonRecord): boolean {
  const parsed = record(request.parsed_payload)
  return isManualSupplierInformationRequest(request) && request.status === 'manual_response_received'
    && parsed.complete === false && Boolean(clean(parsed.sourceHash))
}

export type ManualSupplierContact = ManualGridOwnerContact & { supplierId: string; actorId: string }

/** No name/email guessing: only the site's tenant-visible supplier actor and
 * one currently verified contact for the power-of-attorney purpose. */
export async function findCurrentSupplierManualContact(input: {
  companyId: string; customerId: string; siteId: string
  expectedSupplierId?: string; expectedActorId?: string; expectedContactId?: string; now?: Date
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
  return { email: String(contact.email).trim(), source: clean(contact.source) ?? 'platform_actor_contacts', contactChannelId: String(contact.id), isVerified: true, supplierId, actorId }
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
  const contact = await findCurrentSupplierManualContact({ companyId: input.companyId, customerId, siteId, expectedSupplierId: supplierId, expectedActorId: actorId, expectedContactId: contactId, now: input.now })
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
