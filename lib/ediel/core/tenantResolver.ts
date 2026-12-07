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
  resolveInboundTenantFromIdentifiers,
  tenantResolutionForStorage,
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
    senderSubAddress:
      canonical.senderSubAddress ?? trimOrNull(message.unb_sender_subaddress) ??
      trimOrNull(message.sender_sub_address) ??
      null,
    receiver:
      canonical.receiver ?? trimOrNull(message.unb_receiver_id) ?? trimOrNull(message.receiver_ediel_id),
    receiverSubAddress:
      canonical.receiverSubAddress ?? trimOrNull(message.unb_receiver_subaddress) ??
      trimOrNull(message.receiver_sub_address) ??
      null,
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

export type WireReferenceOwnerKey = {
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

/** Reservation keys under which the original this ACK acknowledges reserved
 * its references. Empty for a message that is not a readable inbound ACK. */
export function ackOriginalWireReferenceKeys(message: AckTenantMessage): WireReferenceOwnerKey[] {
  const ackMessage = ackCorrelationMessage(message)
  try { return wireReferenceOwnerKeys(ackMessage.raw_payload ?? '', readInboundAckSourceCorrelation(ackMessage)) } catch { return [] }
}

function ownerLookupNotDeployed(error: { code?: string | null }): boolean {
  return error.code === 'PGRST202' || error.code === '42883'
}

/** The wire namespace reservation is unique per environment, sender,
 * application, kind and reference across all companies, and covers retained
 * legacy sends. Its owner is therefore a deterministic source candidate. The
 * qualification below stays the only authority. */
async function sourceIdsFromWireReferenceReservations(environment: string, keys: WireReferenceOwnerKey[]): Promise<string[]> {
  const sourceIds: string[] = []
  for (const key of keys) {
    const { data, error } = await supabaseService.rpc('ediel_lookup_wire_reference_owner_v1', {
      p_environment: environment,
      p_sender_namespace: key.senderNamespace,
      p_application_namespace: key.applicationNamespace,
      p_reference_kind: key.referenceKind,
      p_wire_reference: key.wireReference,
    })
    if (error) {
      // Until the read RPC is deployed the business-reference index alone
      // supplies candidates, exactly as before. Any other failure holds.
      if (ownerLookupNotDeployed(error)) return []
      throw error
    }
    for (const row of (Array.isArray(data) ? data : []) as Array<{ source_message_id?: string | null }>) {
      if (row.source_message_id) sourceIds.push(row.source_message_id)
    }
  }
  return sourceIds
}

async function evidenceFromOriginalReferences(
  message: AckTenantMessage,
): Promise<Pick<AckOriginalReferenceResolution, 'evidence' | 'qualification'>> {
  const ackMessage = ackCorrelationMessage(message)
  const none = (qualification: AckOriginalReferenceResolution['qualification']) => ({ evidence: [], qualification })
  let correlation: ReturnType<typeof readInboundAckSourceCorrelation>
  try { correlation = readInboundAckSourceCorrelation(ackMessage) } catch { return none('invalid') }
  if (ackMessage.environment !== 'production' && ackMessage.environment !== 'test') return none('invalid')
  const sourceIds = new Set<string>(await sourceIdsFromWireReferenceReservations(ackMessage.environment,
    wireReferenceOwnerKeys(ackMessage.raw_payload ?? '', correlation)))
  // Search globally before company filtering: a supplied company must not
  // conceal a collision in a shared legal sender/application namespace.
  for (const reference of correlation.lookupReferences) {
    const { data, error, count } = await supabaseService
      .from('ediel_business_references')
      .select('source_message_id', { count: 'exact' })
      .eq('reference_type', reference.type)
      .eq('reference_value', reference.value)
      .limit(8193)
      .abortSignal(AbortSignal.timeout(2000))
    if (error) throw error
    if (count == null || count > 8192 || count !== (data ?? []).length) return none('unresolved')
    for (const row of (data ?? []) as Array<{ source_message_id?: string | null }>) {
      if (row.source_message_id) sourceIds.add(row.source_message_id)
    }
  }
  if (!sourceIds.size || sourceIds.size > 8192) return none('unresolved')
  const { data, error, count } = await supabaseService.from('ediel_messages')
    .select('*', { count: 'exact' }).in('id', [...sourceIds]).limit(8193)
    .abortSignal(AbortSignal.timeout(2000))
  if (error) throw error
  if (count == null || count !== sourceIds.size || count !== (data ?? []).length) return none('unresolved')
  const candidates = ((data ?? []) as EdielMessageRow[]).map(source => ({ ...source,
    company_id: source.company_id ?? null, environment: source.environment ?? null,
    raw_payload: source.raw_payload ?? null }))
  const qualified = qualifyInboundAckSourceCandidates({ ackMessage,
    candidates, expectedCompanyId: ackMessage.company_id })
  if (qualified.status !== 'unique') return none(qualified.status)
  if (!qualified.sourceMessage.company_id) return none('unverified')
  const source = qualified.sourceMessage
  const companyId = source.company_id as string
  try {
    const identity = await requireEdielInboundLegalContext(companyId, source.id)
    const wire = tokenizeEdifact(source.raw_payload ?? '')
    const family = segmentComposite(wire.segments.find(segment => segment.tag === 'UNH'), 2, wire.una)[0]
    const senderQualifier = family === 'PRODAT' ? 'FR' : family === 'UTILTS' ? 'MS' : null
    const legalSenders = senderQualifier ? [...new Set(wire.segments
      .filter(segment => segment.tag === 'NAD' && segmentComposite(segment, 1, wire.una)[0] === senderQualifier)
      .map(segment => segmentComposite(segment, 2, wire.una)[0]).filter(Boolean))] : []
    const sourceSnapshot = snapshotFromMessage(source)
    if (identity.transportEdielId !== sourceSnapshot.sender
      || (senderQualifier && (legalSenders.length !== 1 || legalSenders[0] !== identity.legalEdielId))) return none('unverified')
    return { qualification: 'unique', evidence: [{ companyId, source: 'ediel_business_references', score: 300,
      details: { sourceMessageId: source.id, qualifiedPhysicalScope: qualified.correlation.scope,
        acknowledgedReferences: qualified.correlation.acknowledgedReferences,
        legalActorId: identity.legalActorId, legalEdielId: identity.legalEdielId,
        transportEdielId: identity.transportEdielId } }] }
  } catch { return none('unverified') }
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
    evidence: params.evidence.map((item) => ({
      companyId: item.companyId,
      source: item.source === 'ediel_business_references' ? 'ediel_business_references' : 'manual',
      score: item.score,
      details: item.details,
    })),
    reasons: ['Inbound tenant löstes via sparade Ediel business references.'],
    candidateCompanyIds: [...new Set(params.evidence.map((item) => item.companyId))],
    warnings: [],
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
        tenantResolution: params.tenantResolution ? tenantResolutionForStorage(params.tenantResolution) : null,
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
}): Promise<EdielMessageRow> {
  const storedTenantResolution = params.tenantResolution ? tenantResolutionForStorage(params.tenantResolution) : null
  const parsedPayload = storedTenantResolution
    ? { ...(params.message.parsed_payload ?? {}), tenantResolution: storedTenantResolution }
    : params.message.parsed_payload
  const validationReport = storedTenantResolution
    ? { ...(params.message.validation_report ?? {}), tenantResolution: storedTenantResolution }
    : params.message.validation_report

  const { data, error } = await supabaseService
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
  const referenceEvidence = reference?.evidence ?? []
  const evidence = compactEvidence([
    ...evidenceFromSharedResolution(sharedResolution),
    ...referenceEvidence,
  ])
  // Routing hints are diagnostics, never an ACK original-context authority.
  const choice = reference ?? chooseCompany([])

  if (choice.status === 'tenant_resolved' && choice.companyId) {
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
  const message = await patchMessageTenant({
    message: params.message,
    snapshot,
    companyId: null,
    status: issueType,
    tenantResolution: sharedResolution,
  })
  const issueId = await createUnresolvedTenantItem({
    message,
    issueType,
    snapshot,
    evidence,
    tenantResolution: sharedResolution,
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
      tenantResolution: tenantResolutionForStorage(sharedResolution),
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
