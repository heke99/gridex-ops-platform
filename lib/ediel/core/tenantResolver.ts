// lib/ediel/core/tenantResolver.ts

import { supabaseService } from '@/lib/supabase/service'
import {
  createEdielMessageEvent,
  getEdielMessageById,
} from '@/lib/ediel/db'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { parseCanonicalEdielPayload } from '@/lib/ediel/core/canonicalMessage'
import {
  readInboundAckSourceCorrelation,
  qualifyInboundAckSourceCandidates,
  type AckCorrelationMessage,
  type AckSourceQualification,
  type InboundAckSourceCorrelation,
} from '@/lib/ediel/ack/sourceCorrelation'
import { requireEdielInboundLegalContext } from '@/lib/ediel/tenant/sourceLegalContext'
import { tokenizeEdifact, segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import {
  inboundLegalReceiverEdielId,
  utiltsSubordinateRole,
  resolveInboundTenantFromIdentifiers,
  tenantResolutionForStorage,
  type InboundTenantEvidence,
  type InboundTenantResolution,
} from '@/lib/ediel/tenant/resolveInboundTenant'

export type EdielTenantResolutionResult =
  | {
      status: 'tenant_resolved'
      companyId: string
      message: EdielMessageRow
      evidence: TenantEvidence[]
    }
  | {
      status: 'tenant_not_found' | 'tenant_ambiguous'
      companyId: null
      message: EdielMessageRow
      evidence: TenantEvidence[]
      issueId: string | null
    }

export type TenantEvidence = {
  companyId: string
  source: string
  score: number
  details: Record<string, unknown>
}

type CanonicalPartySnapshot = {
  sender: string | null
  senderSubAddress: string | null
  receiver: string | null
  receiverSubAddress: string | null
  applicationReference: string | null
  interchangeReference: string | null
  messageFamily: string | null
  messageCode: string | null
  bgmReference: string | null
  messageReference: string | null
  transactionReference: string | null
  businessReference: string | null
  relatedReference: string | null
}

function trimOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function compactEvidence(evidence: TenantEvidence[]): TenantEvidence[] {
  const byKey = new Map<string, TenantEvidence>()

  for (const item of evidence) {
    const key = `${item.companyId}:${item.source}:${JSON.stringify(item.details)}`
    const current = byKey.get(key)
    if (!current || item.score > current.score) byKey.set(key, item)
  }

  return [...byKey.values()].sort((a, b) => b.score - a.score)
}

function snapshotFromMessage(message: EdielMessageRow): CanonicalPartySnapshot {
  const canonical = parseCanonicalEdielPayload({
    rawPayload: message.raw_payload,
    direction: message.direction,
    standardHint: message.message_standard,
  })

  return {
    sender: canonical.sender ?? trimOrNull(message.unb_sender_id) ?? trimOrNull(message.sender_ediel_id),
    // A parsed UNB with no subaddress is authoritative on replay too.
    senderSubAddress: canonical.sender ? canonical.senderSubAddress
      : trimOrNull(message.unb_sender_subaddress) ?? trimOrNull(message.sender_sub_address),
    receiver:
      canonical.receiver ?? trimOrNull(message.unb_receiver_id) ?? trimOrNull(message.receiver_ediel_id),
    receiverSubAddress: canonical.receiver ? canonical.receiverSubAddress
      : trimOrNull(message.unb_receiver_subaddress) ?? trimOrNull(message.receiver_sub_address),
    applicationReference:
      canonical.applicationReference ?? trimOrNull(message.application_reference),
    interchangeReference: canonical.interchangeReference ?? trimOrNull(message.interchange_reference),
    messageFamily: canonical.messageFamilyForStorage ?? trimOrNull(message.message_family),
    messageCode: canonical.messageCode ?? trimOrNull(String(message.message_code ?? '')),
    bgmReference: canonical.documentReference ?? trimOrNull(message.bgm_reference),
    messageReference: canonical.messageReference ?? trimOrNull(message.message_reference),
    transactionReference: canonical.transactionReference ?? trimOrNull(message.transaction_reference),
    businessReference:
      canonical.businessReference ?? canonical.transactionReference ?? trimOrNull(message.external_reference),
    relatedReference: canonical.relatedReference ?? trimOrNull(message.correlation_reference),
  }
}

/** The physical ACK as either resolver holds it: a stored inbound row (core)
 * or the parsed mail before any row exists (lib/inbound-mail). */
export type AckTenantMessage = {
  id: string
  company_id?: string | null
  environment?: string | null
  direction: string
  raw_payload?: string | null
  message_family?: string | null
}

type WireReferenceOwnerKey = {
  senderNamespace: string
  applicationNamespace: string
  referenceKind: 'UNB' | 'BGM' | 'IDE'
  wireReference: string
}

export type AckOriginalReferenceResolution = {
  status: 'tenant_resolved' | 'tenant_not_found' | 'tenant_ambiguous'
  companyId: string | null
  evidence: TenantEvidence[]
  /** Physical qualification outcome; 'unverified' = a unique original whose
   * current legal/transport identity did not confirm it. */
  qualification: AckSourceQualification<AckCorrelationMessage>['status'] | 'unverified'
  /** Why no original qualified (stable code), null when one did. */
  reason: string | null
}

function ackCorrelationMessage(message: AckTenantMessage): AckCorrelationMessage {
  return { ...message, company_id: message.company_id ?? null,
    environment: message.environment ?? null, raw_payload: message.raw_payload ?? null }
}

/** gridex_ediel_wire_namespace.keys() reserves UNB under the original's
 * technical UNB sender and BGM/IDE under its legal sender (NAD+FR for PRODAT,
 * NAD+MS for UTILTS, else the UNB sender) and UNB application reference. An
 * ACK names those as UCI sender, resp. its mirrored legal receiver NAD+DO/MR. */
function wireReferenceOwnerKeys(rawPayload: string, correlation: InboundAckSourceCorrelation): WireReferenceOwnerKey[] {
  const wire = tokenizeEdifact(rawPayload)
  const first = (tag: string) => wire.segments.find(segment => segment.tag === tag)
  const unb = first('UNB')
  const application = segmentComposite(unb, 7, wire.una)[0] ?? ''
  const legalQualifier = correlation.classification.family === 'UTILTS_ERR'
    || correlation.classification.profile === 'UTILTS_25_A' ? 'MR' : 'DO'
  const legalReceivers = [...new Set(wire.segments
    .filter(segment => segment.tag === 'NAD' && segmentComposite(segment, 1, wire.una)[0] === legalQualifier)
    .map(segment => segmentComposite(segment, 2, wire.una)[0]).filter(Boolean))]
  // Without the party the original reserved under its UNB sender; two parties name no namespace.
  const legalNamespace = legalReceivers.length === 1 ? legalReceivers[0]
    : legalReceivers.length === 0 ? segmentComposite(unb, 3, wire.una)[0] ?? null : null
  const originalSender = segmentComposite(first('UCI'), 2, wire.una)[0] ?? null
  return correlation.lookupReferences.flatMap((reference): WireReferenceOwnerKey[] => {
    if (reference.type === 'UNB_REF') return originalSender
      ? [{ senderNamespace: originalSender, applicationNamespace: '', referenceKind: 'UNB', wireReference: reference.value }] : []
    const referenceKind = reference.type === 'BGM_REF' ? 'BGM' : reference.type === 'IDE' ? 'IDE' : null
    return referenceKind && legalNamespace
      ? [{ senderNamespace: legalNamespace, applicationNamespace: application, referenceKind, wireReference: reference.value }] : []
  })
}

function isTimeout(error: { message?: string | null }): boolean {
  return /^(AbortError|TimeoutError):/.test(error.message ?? '')
}

/** The wire namespace reservation is unique per environment, sender,
 * application, kind and reference across all companies. reserve() refuses a new
 * key that collides with a retained legacy send (20260930171116:91-97), but the
 * legacy sends themselves are not reserved. The owner is a deterministic source
 * candidate; the qualification below stays the only authority. Returns null
 * only while the read RPC is not deployed. */
async function sourceIdsFromWireReferenceReservations(environment: string, keys: WireReferenceOwnerKey[]): Promise<string[] | null> {
  const sourceIds: string[] = []
  for (const key of keys) {
    const { data, error } = await supabaseService.rpc('ediel_lookup_wire_reference_owner_v1', {
      p_environment: environment,
      p_sender_namespace: key.senderNamespace,
      p_application_namespace: key.applicationNamespace,
      p_reference_kind: key.referenceKind,
      p_wire_reference: key.wireReference,
    }).abortSignal(AbortSignal.timeout(2000))
    if (error) {
      // TODO(G2-D-TENANT-ACK-OMBUD): remove this fallback once the schema
      // capture with ediel_lookup_wire_reference_owner_v1 is adopted on main.
      if (error.code === 'PGRST202') {
        console.warn('[ediel] ediel_lookup_wire_reference_owner_v1 saknas; kvittensens original söks i ediel_business_references.', { code: error.code })
        return null
      }
      // A timeout or any other failure holds the ACK with its reason and lets
      // the job run again; it is never read as "no original".
      throw new Error(isTimeout(error) ? 'ediel_ack_original_owner_lookup_timeout' : 'ediel_ack_original_owner_lookup_failed', { cause: error })
    }
    for (const row of (Array.isArray(data) ? data : []) as Array<{ source_message_id?: string | null }>) {
      if (row.source_message_id) sourceIds.push(row.source_message_id)
    }
  }
  return sourceIds
}

/** Pre-deployment fallback only (see sourceIdsFromWireReferenceReservations).
 * Searches globally before company filtering: a supplied company must not
 * conceal a collision in a shared legal sender/application namespace. */
async function sourceIdsFromBusinessReferences(correlation: InboundAckSourceCorrelation): Promise<string[] | null> {
  const sourceIds: string[] = []
  for (const reference of correlation.lookupReferences) {
    const { data, error, count } = await supabaseService
      .from('ediel_business_references')
      .select('source_message_id', { count: 'exact' })
      .eq('reference_type', reference.type)
      .eq('reference_value', reference.value)
      .limit(8193)
      .abortSignal(AbortSignal.timeout(2000))
    if (error) throw error
    if (count == null || count > 8192 || count !== (data ?? []).length) return null
    for (const row of (data ?? []) as Array<{ source_message_id?: string | null }>) {
      if (row.source_message_id) sourceIds.push(row.source_message_id)
    }
  }
  return sourceIds
}

const LEGAL_CONTEXT_REFUSALS = ['ediel_inbound_legal_context_required', 'ediel_historical_identity_basis_unavailable']

/** requireEdielInboundLegalContext keeps the database error as `cause`. Only
 * the context function's own RAISE codes, or its refusal of an incomplete
 * context (no cause), refuse the original; a transient failure is rethrown. */
function legalContextRefusal(error: unknown): string | null {
  if (!(error instanceof Error)) return null
  const cause = (error as { cause?: unknown }).cause as { message?: unknown } | undefined
  if (cause === undefined) return LEGAL_CONTEXT_REFUSALS.includes(error.message) ? error.message : null
  return typeof cause?.message === 'string' ? LEGAL_CONTEXT_REFUSALS.find(code => (cause.message as string).includes(code)) ?? null : null
}

async function evidenceFromOriginalReferences(
  message: AckTenantMessage,
): Promise<Pick<AckOriginalReferenceResolution, 'evidence' | 'qualification' | 'reason'>> {
  const ackMessage = ackCorrelationMessage(message)
  const none = (qualification: AckOriginalReferenceResolution['qualification'], reason: string) => ({ evidence: [], qualification, reason })
  let correlation: ReturnType<typeof readInboundAckSourceCorrelation>
  try { correlation = readInboundAckSourceCorrelation(ackMessage) } catch (error) {
    return none('invalid', error instanceof Error ? error.message : 'ack_correlation_invalid')
  }
  if (ackMessage.environment !== 'production' && ackMessage.environment !== 'test') return none('invalid', 'ack_environment_invalid')
  const owners = await sourceIdsFromWireReferenceReservations(ackMessage.environment,
    wireReferenceOwnerKeys(ackMessage.raw_payload ?? '', correlation))
  const sourceIdList = owners ?? await sourceIdsFromBusinessReferences(correlation)
  if (!sourceIdList) return none('unresolved', 'ack_original_reference_set_incomplete')
  const sourceIds = new Set(sourceIdList)
  if (!sourceIds.size) return none('unresolved', 'ack_original_not_found')
  if (sourceIds.size > 8192) return none('unresolved', 'ack_original_reference_set_incomplete')
  const { data, error, count } = await supabaseService.from('ediel_messages')
    .select('*', { count: 'exact' }).in('id', [...sourceIds]).limit(8193)
    .abortSignal(AbortSignal.timeout(2000))
  if (error) throw error
  if (count == null || count !== sourceIds.size || count !== (data ?? []).length) return none('unresolved', 'ack_original_rows_incomplete')
  const candidates = ((data ?? []) as EdielMessageRow[]).map(source => ({ ...source,
    company_id: source.company_id ?? null, environment: source.environment ?? null,
    raw_payload: source.raw_payload ?? null }))
  const qualified = qualifyInboundAckSourceCandidates({ ackMessage,
    candidates, expectedCompanyId: ackMessage.company_id })
  if (qualified.status !== 'unique') return none(qualified.status, qualified.reason)
  if (!qualified.sourceMessage.company_id) return none('unverified', 'ack_original_company_missing')
  const source = qualified.sourceMessage
  const companyId = source.company_id as string
  let identity: Awaited<ReturnType<typeof requireEdielInboundLegalContext>>
  try { identity = await requireEdielInboundLegalContext(companyId, source.id) } catch (error) {
    const refusal = legalContextRefusal(error)
    if (!refusal) throw error
    return none('unverified', refusal)
  }
  const wire = tokenizeEdifact(source.raw_payload ?? '')
  const family = segmentComposite(wire.segments.find(segment => segment.tag === 'UNH'), 2, wire.una)[0]
  const senderQualifier = family === 'PRODAT' ? 'FR' : family === 'UTILTS' ? 'MS' : null
  const legalSenders = senderQualifier ? [...new Set(wire.segments
    .filter(segment => segment.tag === 'NAD' && segmentComposite(segment, 1, wire.una)[0] === senderQualifier)
    .map(segment => segmentComposite(segment, 2, wire.una)[0]).filter(Boolean))] : []
  const sourceSnapshot = snapshotFromMessage(source)
  if (identity.transportEdielId !== sourceSnapshot.sender
    || (senderQualifier && (legalSenders.length !== 1 || legalSenders[0] !== identity.legalEdielId))) {
    return none('unverified', 'ack_original_identity_mismatch')
  }
  return { qualification: 'unique', reason: null, evidence: [{ companyId, source: 'ediel_business_references', score: 300,
    details: { sourceMessageId: source.id, qualifiedPhysicalScope: qualified.correlation.scope,
      acknowledgedReferences: qualified.correlation.acknowledgedReferences,
      legalActorId: identity.legalActorId, legalEdielId: identity.legalEdielId,
      transportEdielId: identity.transportEdielId } }] }
}

/** TEN-06 for CONTRL, APERAK and UTILTS-ERR: only the qualified sent original
 * names the company. The UNB receiver (an ombud transport id) never does. Both
 * the mail path and resolveInboundTenantForMessage delegate here. */
export async function resolveAckTenantFromOriginalReferences(message: AckTenantMessage): Promise<AckOriginalReferenceResolution> {
  const reference = await evidenceFromOriginalReferences(message)
  return { ...chooseCompany(reference.evidence), ...reference }
}

function chooseCompany(evidence: TenantEvidence[]): {
  status: 'tenant_resolved' | 'tenant_not_found' | 'tenant_ambiguous'
  companyId: string | null
} {
  if (evidence.length === 0) return { status: 'tenant_not_found', companyId: null }

  const highest = evidence[0]?.score ?? 0
  const best = evidence.filter((item) => item.score === highest)
  const companyIds = [...new Set(best.map((item) => item.companyId))]

  if (companyIds.length === 1) return { status: 'tenant_resolved', companyId: companyIds[0] }
  return { status: 'tenant_ambiguous', companyId: null }
}


export function isReferenceRoutableAckFamily(messageFamily: string | null | undefined, messageCode: string | null | undefined): boolean {
  const family = String(messageFamily ?? '').trim().toUpperCase()
  const code = String(messageCode ?? '').trim().toUpperCase()
  return family === 'CONTRL' || family === 'APERAK' || family === 'UTILTS_ERR' || code === 'ERR'
}

function evidenceFromSharedResolution(resolution: InboundTenantResolution): TenantEvidence[] {
  return resolution.evidence.map((item) => ({
    companyId: item.companyId,
    source: item.source,
    score: item.score,
    details: item.details,
  }))
}

/** Reference evidence in the stored tenant-resolution shape. */
export function inboundTenantEvidenceFromReference(evidence: TenantEvidence[]): InboundTenantEvidence[] {
  return evidence.map((item) => ({
    companyId: item.companyId,
    source: item.source === 'ediel_business_references' ? 'ediel_business_references' : 'manual',
    score: item.score,
    details: item.details,
  }))
}

export function tenantResolutionFromReferenceChoice(params: {
  rawPayload: string | null | undefined
  receiver: string | null
  receiverSubAddress: string | null
  companyId: string
  evidence: TenantEvidence[]
}): InboundTenantResolution {
  // The legal party of an ACK is the qualified original's legal sender, not
  // the UNB receiver (which is an ombud transport id for represented tenants).
  const originalLegalSender = params.evidence.find(item => item.companyId === params.companyId
    && item.source === 'ediel_business_references' && typeof item.details.legalEdielId === 'string')?.details.legalEdielId as string | undefined
  return {
    status: 'resolved',
    companyId: params.companyId,
    transportEdielId: params.receiver,
    marketActorEdielId: originalLegalSender ?? inboundLegalReceiverEdielId(params.rawPayload, params.receiver),
    receiverEdielId: params.receiver,
    receiverSubaddress: params.receiverSubAddress,
    source: 'ediel_business_references',
    confidence: params.evidence[0]?.score ?? 160,
    evidence: inboundTenantEvidenceFromReference(params.evidence),
    reasons: ['Inbound tenant löstes via sparade Ediel business references.'],
    candidateCompanyIds: [...new Set(params.evidence.map((item) => item.companyId))],
    warnings: [],
  }
}

// Only a row read from storage may establish diagnostic custody. A candidate
// never authorizes processing and does not bring directory evidence with it.
function heldForOwner(resolution: InboundTenantResolution, owner: string | null) {
  return {
    ...tenantResolutionForStorage(resolution),
    candidateCompanyIds: owner && resolution.candidateCompanyIds.includes(owner) ? [owner] : [],
    evidence: [],
  }
}

async function createUnresolvedTenantItem(params: {
  message: EdielMessageRow
  issueType: 'tenant_not_found' | 'tenant_ambiguous'
  snapshot: CanonicalPartySnapshot
  evidence: TenantEvidence[]
  tenantResolution?: InboundTenantResolution | null
}): Promise<string | null> {
  const existing = await supabaseService
    .from('ediel_unresolved_items')
    .select('id')
    .eq('source_message_id', params.message.id)
    .eq('issue_type', params.issueType)
    .eq('status', 'open')
    .limit(1)
    .maybeSingle()

  if (existing.error) throw existing.error
  if (existing.data?.id) return String(existing.data.id)

  const { data, error } = await supabaseService
    .from('ediel_unresolved_items')
    .insert({
      // Routing refusal does not erase the sealed parent's custody. This
      // fresh persisted row supplies diagnostic ownership only; business
      // resolution remains unresolved and grants no legal authority.
      company_id: params.message.company_id ?? null,
      environment: params.message.environment,
      source_message_id: params.message.id,
      issue_type: params.issueType,
      severity: params.issueType === 'tenant_ambiguous' ? 'critical' : 'warning',
      extracted_identifiers: {
        sender: params.snapshot.sender,
        senderSubAddress: params.snapshot.senderSubAddress,
        receiver: params.snapshot.receiver,
        receiverSubAddress: params.snapshot.receiverSubAddress,
        applicationReference: params.snapshot.applicationReference,
        interchangeReference: params.snapshot.interchangeReference,
        messageFamily: params.snapshot.messageFamily,
        messageCode: params.snapshot.messageCode,
        bgmReference: params.snapshot.bgmReference,
        transactionReference: params.snapshot.transactionReference,
        businessReference: params.snapshot.businessReference,
        tenantResolution: params.tenantResolution ? heldForOwner(params.tenantResolution, params.message.company_id ?? null) : null,
      },
      suggested_matches: params.evidence,
      status: 'open',
    })
    .select('id')
    .single()

  if (error) throw error
  return String((data as { id: string }).id)
}

async function patchMessageTenant(params: {
  message: EdielMessageRow
  snapshot: CanonicalPartySnapshot
  companyId: string | null
  status: 'tenant_resolved' | 'tenant_not_found' | 'tenant_ambiguous'
  tenantResolution?: InboundTenantResolution | null
  ackIdentity?: InboundTenantResolution
}): Promise<EdielMessageRow> {
  let storedTenantResolution = params.tenantResolution ? tenantResolutionForStorage(params.tenantResolution) : null
  // A held receipt may retain its own sealed company as a diagnostic hint.
  // Re-read ownership, then bind the write to it. Never copy raw candidates.
  let diagnosticOwner: string | null = null
  if (params.status !== 'tenant_resolved' && params.message.company_id && storedTenantResolution
    && params.tenantResolution?.candidateCompanyIds.includes(params.message.company_id)) {
    const { data: owner, error: readError } = await supabaseService.from('ediel_messages')
      .select('company_id').eq('id', params.message.id).eq('company_id', params.message.company_id).maybeSingle()
    if (readError) throw readError
    if (owner?.company_id === params.message.company_id) {
      diagnosticOwner = params.message.company_id
      // H08: legal identity and ACK correlation are independent. A bad
      // reference leaves the receipt blocked but preserves the sealed
      // owner's verified identity on the message, never on the incident.
      const identity = params.ackIdentity
      storedTenantResolution = identity?.status === 'resolved'
        && identity.companyId === diagnosticOwner && identity.source === 'verified_legal_identity'
        && identity.evidence.some(item => item.source === 'verified_legal_identity' && item.companyId === diagnosticOwner)
        ? tenantResolutionForStorage(identity)
        : heldForOwner(params.tenantResolution, diagnosticOwner)
    }
  }
  const parsedPayload = storedTenantResolution
    ? { ...(params.message.parsed_payload ?? {}), tenantResolution: storedTenantResolution }
    : params.message.parsed_payload
  const validationReport = storedTenantResolution
    ? { ...(params.message.validation_report ?? {}), tenantResolution: storedTenantResolution }
    : params.message.validation_report

  let update = supabaseService
    .from('ediel_messages')
    .update({
      // Existing sealed provenance is immutable. An attribution mismatch holds
      // it before processing; clearing/reassigning an old receipt is not repair.
      ...(params.status === 'tenant_resolved' ? { company_id: params.companyId,
      unb_sender_id: params.snapshot.sender,
      unb_sender_subaddress: params.snapshot.senderSubAddress,
      unb_receiver_id: params.snapshot.receiver,
      unb_receiver_subaddress: params.snapshot.receiverSubAddress,
      application_reference: params.snapshot.applicationReference,
      interchange_reference: params.snapshot.interchangeReference,
      message_reference: params.snapshot.messageReference,
      bgm_code: params.snapshot.messageCode,
      bgm_reference: params.snapshot.bgmReference } : {}),
      tenant_resolution_status: params.status,
      business_match_status: params.status === 'tenant_resolved' ? 'not_checked' : 'business_blocked',
      processing_status: params.status === 'tenant_resolved' ? params.message.status : 'routing_unresolved',
      parsed_payload: parsedPayload,
      validation_report: validationReport,
      failure_reason: params.status === 'tenant_resolved'
        ? params.message.failure_reason
        : 'Routing unresolved: meddelandet är tekniskt läsbart men kunde inte kopplas säkert till tenant.',
      updated_at: new Date().toISOString(),
    })
    .eq('id', params.message.id)
  if (diagnosticOwner) update = update.eq('company_id', diagnosticOwner)
  const { data, error } = await update
    .select('*')
    .single()

  if (error) throw error
  return data as EdielMessageRow
}

export async function resolveInboundTenantForMessage(params: {
  actorUserId: string
  message: EdielMessageRow
}): Promise<EdielTenantResolutionResult> {
  const snapshot = snapshotFromMessage(params.message)
  const marketActorEdielId = inboundLegalReceiverEdielId(params.message.raw_payload, snapshot.receiver)

  const sharedResolution = await resolveInboundTenantFromIdentifiers({
    existingCompanyId: params.message.company_id ?? null,
    mailbox: params.message.mailbox,
    communicationRouteId: params.message.communication_route_id,
    environment: params.message.environment,
    senderEdielId: snapshot.sender,
    senderSubaddress: snapshot.senderSubAddress,
    receiverEdielId: snapshot.receiver,
    receiverSubaddress: snapshot.receiverSubAddress,
    marketActorEdielId,
    applicationReference: snapshot.applicationReference,
    messageFamily: snapshot.messageFamily,
    messageCode: snapshot.messageCode,
    receivedAt: params.message.message_received_at,
    subordinateRole: utiltsSubordinateRole(params.message.raw_payload),
  })

  const referenceFallbackAllowed = isReferenceRoutableAckFamily(snapshot.messageFamily, snapshot.messageCode)
  if (!referenceFallbackAllowed && sharedResolution.status === 'resolved' && sharedResolution.companyId) {
    const message = await patchMessageTenant({
      message: params.message,
      snapshot,
      companyId: sharedResolution.companyId,
      status: 'tenant_resolved',
      tenantResolution: sharedResolution,
    })

    await createEdielMessageEvent({
      actorUserId: params.actorUserId,
      edielMessageId: params.message.id,
      eventType: 'linked',
      eventStatus: 'success',
      message: 'Inbound Ediel tenant resolved before runtime/business matching.',
      payload: {
        companyId: sharedResolution.companyId,
        tenantResolution: tenantResolutionForStorage(sharedResolution),
      },
    })

    return {
      status: 'tenant_resolved',
      companyId: sharedResolution.companyId,
      message,
      evidence: evidenceFromSharedResolution(sharedResolution),
    }
  }

  const reference = referenceFallbackAllowed ? await resolveAckTenantFromOriginalReferences(params.message) : null
  // Only the qualified original can supply company-specific ACK evidence.
  // A transport hint may describe another company using the same mailbox.
  const choice = reference ?? chooseCompany([])

  if (choice.status === 'tenant_resolved' && choice.companyId) {
    const evidence = compactEvidence((reference?.evidence ?? []).filter(item => item.companyId === choice.companyId))
    const referenceResolution = tenantResolutionFromReferenceChoice({
      rawPayload: params.message.raw_payload,
      receiver: snapshot.receiver,
      receiverSubAddress: snapshot.receiverSubAddress,
      companyId: choice.companyId,
      evidence,
    })
    const message = await patchMessageTenant({
      message: params.message,
      snapshot,
      companyId: choice.companyId,
      status: 'tenant_resolved',
      tenantResolution: referenceResolution,
    })

    await createEdielMessageEvent({
      actorUserId: params.actorUserId,
      edielMessageId: params.message.id,
      eventType: 'linked',
      eventStatus: 'success',
      message: 'Inbound Ediel ACK tenant resolved through saved business references.',
      payload: {
        companyId: choice.companyId,
        tenantResolution: tenantResolutionForStorage(referenceResolution),
        evidence,
        referenceFallbackAllowed,
      },
    })

    return { status: 'tenant_resolved', companyId: choice.companyId, message, evidence }
  }

  const issueType = sharedResolution.status === 'ambiguous' || choice.status === 'tenant_ambiguous'
    ? 'tenant_ambiguous'
    : 'tenant_not_found'
  // A held message may still belong to a different persisted company.
  // Keep the hold reasons, never the directory candidates or their proofs.
  const evidence: TenantEvidence[] = []
  const heldResolution: InboundTenantResolution = {
    ...sharedResolution,
    status: issueType === 'tenant_ambiguous' ? 'ambiguous' : 'unresolved',
    companyId: null,
    source: null,
    confidence: 0,
    candidateCompanyIds: [],
    evidence: [],
  }
  const diagnosticResolution = {
    ...heldResolution,
    candidateCompanyIds: params.message.company_id && sharedResolution.candidateCompanyIds.includes(params.message.company_id)
      ? [params.message.company_id] : [],
  }
  const message = await patchMessageTenant({
    message: params.message,
    snapshot,
    companyId: null,
    status: issueType,
    tenantResolution: diagnosticResolution,
    ackIdentity: referenceFallbackAllowed ? sharedResolution : undefined,
  })
  const issueId = await createUnresolvedTenantItem({
    message,
    issueType,
    snapshot,
    evidence,
    tenantResolution: diagnosticResolution,
  })

  await createEdielMessageEvent({
    actorUserId: params.actorUserId,
    edielMessageId: params.message.id,
    eventType: 'manual_note',
    eventStatus: 'warning',
    message: issueType === 'tenant_ambiguous'
      ? 'Inbound Ediel tenant resolution is ambiguous; no negative CONTRL is created for this routing issue.'
      : 'Inbound Ediel tenant could not be resolved; no negative CONTRL is created for this routing issue.',
    payload: {
      issueId,
      issueType,
      evidence,
      snapshot,
      referenceFallbackAllowed,
      referenceFallbackRule: 'Business-reference fallback is only allowed for ACK/response messages (CONTRL, APERAK, UTILTS_ERR). New inbound PRODAT/UTILTS must resolve through EDIFACT route/actor evidence first.',
      tenantResolution: tenantResolutionForStorage(heldResolution),
    },
  })

  return { status: issueType, companyId: null, message, evidence, issueId }
}

export async function resolveInboundTenantByMessageId(params: {
  actorUserId: string
  edielMessageId: string
}): Promise<EdielTenantResolutionResult> {
  const message = await getEdielMessageById(params.edielMessageId)
  if (!message) throw new Error('Ediel message not found for tenant resolution.')
  return resolveInboundTenantForMessage({ actorUserId: params.actorUserId, message })
}
