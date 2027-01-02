import { rejectionNotice, refusalTitle } from '@/lib/operations/gridOwnerRejection'
import { rulesForStage } from '@/lib/ediel/rules/registry'
import { stockholmDatum } from '@/lib/ediel/rules/tid'
import { prodatInboundVersionDecision } from '@/lib/ediel/rulebook/versionSelector'
import { inboundEnvironmentGateReport, TEST_ENVIRONMENT_MATCH_STATUS, type InboundEnvironmentGate } from '@/lib/ediel/inbound/environmentGate'
import { classifyCanonicalInboundAck } from '@/lib/ediel/ack/inboundAckOutcome'
import { validateEdifactEnvelope } from '@/lib/ediel/core/edifactValidation'
import type { ParsedEdifactEnvelope } from '@/lib/inbound-mail/edielEmailParser'
import type { InboundEntityMatch } from '@/lib/inbound-mail/inboundMatcher'
import { uniqueMatchedRow } from '@/lib/inbound-mail/uniqueMatchedRow'
import { createInboundMailTask } from '@/lib/inbound-mail/inboundTaskFactory'
import type { InboundTenantResolution } from '@/lib/ediel/tenant/resolveInboundTenant'
import { tenantResolutionForStorage } from '@/lib/ediel/tenant/resolveInboundTenant'
import { supabaseService } from '@/lib/supabase/service'
import type { OutboundRequestStatus } from '@/lib/cis/types'
import { SWITCH_AWAITING_CONFIRMATION, switchAckRejectionReason } from '@/lib/operations/types'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { hasContrlAfterResend, holdContrlAfterResend } from '@/lib/ediel/outbox/holdContrlAfterResend'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
import { commitRetainedSmimeAck, type RetainedSmimeAck } from './retainedSmimeRecovery'

function nowIso(): string {
  return new Date().toISOString()
}

function candidate(match: InboundEntityMatch): Record<string, unknown> {
  return uniqueMatchedRow(match)
}

function ackLabel(parsed: ParsedEdifactEnvelope): 'CONTRL' | 'APERAK' {
  return parsed.messageFamily === 'CONTRL' ? 'CONTRL' : 'APERAK'
}

function classifyAckForPersistence(parsed: ParsedEdifactEnvelope) {
  const classification = classifyCanonicalInboundAck(parsed)
  if (classification.outcome !== 'positive' && classification.outcome !== 'negative') return classification
  if (validateEdifactEnvelope(parsed.rawPayload).issues.some((issue) => issue.code === 'unt_count_mismatch')) {
    return { ...classification, outcome: 'invalid' as const, reason: 'unt_count_mismatch' }
  }
  return classification
}

function ackColumns(parsed: ParsedEdifactEnvelope, receivedAt: string): Record<string, unknown> {
  const classification = classifyAckForPersistence(parsed)
  if (classification.outcome !== 'positive' && classification.outcome !== 'negative') return {}
  const negative = classification.outcome === 'negative'

  if (classification.family === 'CONTRL') {
    return {
      contrl_status: negative ? 'rejected' : 'accepted',
      syntax_check_status: negative ? 'failed' : 'ok',
      ack_outcome: negative ? 'negative' : 'positive',
      failed_at: negative ? receivedAt : null,
      acknowledged_at: negative ? null : receivedAt,
      failure_reason: negative ? 'Negativ CONTRL (UCI/0083=4) mottagen via canonical inbound engine.' : null,
    }
  }

  return {
    aperak_status: negative ? 'rejected' : 'accepted',
    functional_check_status: negative ? 'failed' : 'ok',
    ack_outcome: negative ? 'negative' : 'positive',
    failed_at: negative ? receivedAt : null,
    acknowledged_at: negative ? null : receivedAt,
    failure_reason: negative ? classification.profile === 'PRODAT_16_B'
      ? `Negativ PRODAT-APERAK (BGM ${parsed.messageFunctionCode}) mottagen via canonical inbound engine.`
      : 'Negativ UTILTS-APERAK (BGM 313) mottagen via canonical inbound engine.' : null,
  }
}

type ExistingInboundAck = {
  id: string
  environment: string | null
  message_family: string
  message_code: string | null
  inbound_email_message_id: string | null
  raw_payload: string | null
  customer_id: string | null
  outbound_request_id: string | null
  related_message_id: string | null
  validation_report?: { negativeReviewTarget?: unknown; positiveAckTarget?: unknown } | null
  message_received_at?: string | null
}

type ExistingAckDisposition =
  | { status: 'exact_replay'; id: string; receivedAt: string | null }
  | { status: 'identity_conflict'; id: null }
  | { status: 'target_conflict'; id: null }

type InboundAckPersistence = { status: 'persisted'; id: string; receivedAt: string; replay: boolean }
  | { status: 'held_after_resend'; id: string } | ExistingAckDisposition

// The transport guard may report the latest party even when a reference
// matches multiple sends. Bind a request-only ACK to the sole original,
// or preserve the ambiguity so a retry can never adopt a different send.
async function requestSend(companyId: string, match: InboundEntityMatch, transportId?: string | null) {
  if (match.status !== 'matched' || match.entityType !== 'outbound_request' || !match.entityId
      || match.correlatedOutboundMessageId) return
  const originals = await supabaseService.from('ediel_messages').select('id,ack_outcome', { count: 'exact' })
    .eq('company_id', companyId).eq('direction', 'outbound').eq('outbound_request_id', match.entityId)
    .not('message_family', 'in', '("CONTRL","APERAK","UTILTS_ERR")').limit(2)
  if (originals.error) throw new Error('canonical_inbound_ack_outbound_state_required', { cause: originals.error })
  const rows = originals.data ?? []
  if (rows.length > 1 || (originals.count != null && originals.count !== rows.length)
      || (transportId && transportId !== rows[0]?.id)) return { id: null, ambiguous: true } as const
  return { id: rows[0]?.id ?? null, ambiguous: false, outcome: rows[0]?.ack_outcome ?? null } as const
}
type RequestSend = Awaited<ReturnType<typeof requestSend>>

// Never move a saved ACK to a different business target, even on a new
// envelope or when another worker won the first INSERT.
function sameAckTarget(prior: ExistingInboundAck, match: InboundEntityMatch, family: 'APERAK' | 'CONTRL',
  negative: boolean, send: RequestSend) {
  const saved = negative ? prior.validation_report?.negativeReviewTarget : prior.validation_report?.positiveAckTarget
  const outbound = candidate(match)
  if (prior.customer_id !== (outbound.customer_id ?? null)) return false
  if (saved !== undefined) {
    if (!saved || typeof saved !== 'object' || match.status !== 'matched' || match.entityType !== 'outbound_request'
        || !match.entityId || prior.outbound_request_id !== match.entityId) return false
    const target = negative ? reviewTarget(match, family, send) : ackTarget(match, send)
    return Object.entries(target).every(([key, value]) => (saved as Record<string, unknown>)[key] === value)
  }
  // An old request row without the original send binding cannot authorize
  // a new business update. Direct matches carry the original message id.
  if (match.status !== 'matched') return !prior.outbound_request_id && !prior.related_message_id
  return match.entityType === 'ediel_message' && Boolean(match.entityId) && match.entityId === prior.related_message_id
    && prior.outbound_request_id === (outbound.outbound_request_id ?? null)
}

function priorAckDisposition(
  prior: ExistingInboundAck,
  parsed: ParsedEdifactEnvelope,
  environment: string | null,
  inboundEmailMessageId: string,
  match: InboundEntityMatch,
  send: RequestSend,
): ExistingAckDisposition | null {
  if (prior.environment !== environment || prior.message_family !== parsed.messageFamily
    || prior.message_code !== parsed.messageCode || prior.raw_payload !== parsed.rawPayload) {
    return { status: 'identity_conflict', id: null }
  }
  const { outcome } = classifyAckForPersistence(parsed)
  if ((outcome === 'positive' || outcome === 'negative') && !sameAckTarget(prior, match, ackLabel(parsed), outcome === 'negative', send)) {
    return { status: 'target_conflict', id: null }
  }
  return prior.inbound_email_message_id === inboundEmailMessageId
    ? null
    : { status: 'exact_replay', id: prior.id, receivedAt: prior.message_received_at ?? null }
}

async function findExistingInboundAck(input: {
  companyId: string
  inboundEmailMessageId: string
  parsed: ParsedEdifactEnvelope
}): Promise<ExistingInboundAck | null> {
  const fields = 'id,environment,message_family,message_code,inbound_email_message_id,raw_payload,message_received_at,validation_report,customer_id,outbound_request_id,related_message_id'
  const byEmail = await supabaseService
    .from('ediel_messages')
    .select(fields)
    .eq('company_id', input.companyId)
    .eq('direction', 'inbound')
    .eq('inbound_email_message_id', input.inboundEmailMessageId)
    .eq('message_family', input.parsed.messageFamily)
    .limit(2)
    .maybeSingle()
  if (byEmail.error) throw byEmail.error
  if (byEmail.data) return byEmail.data as ExistingInboundAck

  if (!input.parsed.interchangeReference || !input.parsed.senderEdielId || !input.parsed.receiverEdielId) return null
  const byInterchange = await supabaseService
    .from('ediel_messages')
    .select(fields)
    .eq('company_id', input.companyId)
    .eq('direction', 'inbound')
    .eq('sender_ediel_id', input.parsed.senderEdielId)
    .eq('receiver_ediel_id', input.parsed.receiverEdielId)
    .eq('interchange_reference', input.parsed.interchangeReference)
    .maybeSingle()
  if (byInterchange.error) throw byInterchange.error
  return byInterchange.data as ExistingInboundAck | null
}

// Record the strict result in log mode without changing the ACK outcome.
// Historical receipts can predate the first applicable rule period.
function prodatVersionReport(parsed: ParsedEdifactEnvelope, receivedAt: string) {
  const at = new Date(receivedAt).toISOString()
  const rules = rulesForStage('validering', { ursprung: 'handskriven', kategori: 'version', familj: 'APERAK' }, at)
  if (!rules.some((rule) => rule.id === 'PRODAT-VERSION-MOTTAG')) return {}

  const referenceDate = stockholmDatum(at)
  const version = parsed.messageTypeVersion?.associationAssignedCode ?? null
  const { ruleId, utfall } = prodatInboundVersionDecision({ version, referenceDate })
  return { prodatInboundVersion: { ruleId, referenceDate, version, status: utfall.status } }
}

async function persistInboundAck(input: {
  companyId: string
  environment?: string | null
  inboundEmailMessageId: string
  parseResultId?: string | null
  receivedAt: string
  send: RequestSend
  parsed: ParsedEdifactEnvelope
  outboundMatch: InboundEntityMatch
  meteringPointMatch: InboundEntityMatch
  tenantResolution?: InboundTenantResolution | null
  recovery?: RetainedSmimeAck | null
  inboundEnvironmentGate?: InboundEnvironmentGate | null
}): Promise<InboundAckPersistence> {
  const classification = classifyAckForPersistence(input.parsed)
  const matched = input.outboundMatch.status === 'matched'
  const identity = {
    companyId: input.companyId,
    inboundEmailMessageId: input.inboundEmailMessageId,
    parsed: input.parsed,
  }
  const existing = await findExistingInboundAck(identity)
  const environment = input.environment === 'test' || input.environment === 'production' ? input.environment : null
  if (existing) {
    const disposition = priorAckDisposition(existing, input.parsed, environment, input.inboundEmailMessageId, input.outboundMatch, input.send)
    // En ny matchning av samma mejl får inte flytta kvittensens länk från det bedömda originalet.
    if (disposition?.status !== 'identity_conflict' && classification.family === 'CONTRL' && classification.outcome === 'negative'
        && await hasContrlAfterResend(input.companyId, existing.id)) return { status: 'held_after_resend', id: existing.id }
    if (disposition) return disposition
  }

  // Retries of the same stored mail keep the original reception instant.
  const priorTime = existing?.message_received_at
  const receivedAt = priorTime && Number.isFinite(Date.parse(priorTime)) ? priorTime : input.receivedAt
  const invalid = classification.outcome === 'invalid'
  const negative = classification.outcome === 'negative'
  const outbound = candidate(input.outboundMatch)
  const tenantResolution = input.tenantResolution ? tenantResolutionForStorage(input.tenantResolution) : null
  const payload = {
    inboundFamily: input.parsed.messageFamily,
    inboundCode: input.parsed.messageCode,
    canonicalAck: classification,
    references: input.parsed.references,
    applicationReference: input.parsed.applicationReference,
    errorCodes: input.parsed.errorCodes,
    freeText: input.parsed.freeText,
    outboundMatch: input.outboundMatch,
    meteringPointMatch: input.meteringPointMatch,
    tenantResolution,
  }

  // The target and original are inserted together. A replay may never
  // supply a missing proof for a previous receipt.
  const key = negative ? 'negativeReviewTarget' : 'positiveAckTarget'
  const target = existing
    ? existing.validation_report?.[key]
    : !invalid && matched && !input.inboundEnvironmentGate && input.outboundMatch.entityType === 'outbound_request'
      ? negative ? reviewTarget(input.outboundMatch, ackLabel(input.parsed), input.send) : ackTarget(input.outboundMatch, input.send)
      : undefined
  const insertPayload = {
    company_id: input.companyId,
    environment,
    direction: 'inbound',
    message_standard: 'edifact',
    message_family: input.parsed.messageFamily,
    message_code: input.parsed.messageCode,
    status: negative ? 'failed' : 'received',
    processing_status: invalid || !matched || negative ? 'manual_review' : 'received',
    sender_ediel_id: input.parsed.senderEdielId,
    sender_sub_address: input.parsed.senderSubAddress,
    receiver_ediel_id: input.parsed.receiverEdielId,
    receiver_sub_address: input.parsed.receiverSubAddress,
    parsed_unb_sender_ediel_id: input.parsed.senderEdielId,
    parsed_unb_receiver_ediel_id: input.parsed.receiverEdielId,
    resolved_company_id: input.companyId,
    interchange_reference: input.parsed.interchangeReference,
    transaction_reference: input.parsed.transactionReference,
    application_reference: input.parsed.applicationReference,
    external_reference: input.parsed.bgmReference,
    original_message_id: input.parsed.bgmReference,
    raw_payload: input.parsed.rawPayload,
    parsed_payload: { ...input.parsed, canonicalAck: classification, tenantResolution },
    validation_report: {
      ...(classification.profile === 'PRODAT_16_B' ? prodatVersionReport(input.parsed, receivedAt) : {}),
      ...(target ? { [key]: target } : {}),
      status: invalid ? 'invalid_ack_manual_review' : 'canonical_ack_classified',
      canonicalAck: classification,
      tenantResolution,
      ...inboundEnvironmentGateReport(input.inboundEnvironmentGate),
    },
    tenant_resolution_status: 'tenant_resolved',
    business_match_status: matched ? 'matched' : 'business_unresolved',
    inbound_email_message_id: input.inboundEmailMessageId,
    related_message_id: input.outboundMatch.entityType === 'ediel_message' ? input.outboundMatch.entityId : null,
    outbound_request_id: input.outboundMatch.entityType === 'outbound_request' ? input.outboundMatch.entityId : typeof outbound.outbound_request_id === 'string' ? outbound.outbound_request_id : null,
    metering_point_id: input.meteringPointMatch.status === 'matched' ? input.meteringPointMatch.entityId : null,
    customer_id: typeof outbound.customer_id === 'string' ? outbound.customer_id : null,
    site_id: typeof outbound.site_id === 'string' ? outbound.site_id : null,
    grid_owner_id: typeof outbound.grid_owner_id === 'string' ? outbound.grid_owner_id : null,
    message_received_at: receivedAt,
    parsed_at: nowIso(),
    failure_reason: invalid ? classification.reason : undefined,
    ...ackColumns(input.parsed, receivedAt),
  }

  const result = input.recovery
    ? await commitRetainedSmimeAck(input.recovery, existing?.id ?? null, insertPayload)
    : existing
      ? await supabaseService.from('ediel_messages').update({ ...insertPayload, updated_at: nowIso() }).eq('company_id', input.companyId).eq('direction', 'inbound').eq('id', existing.id).select('id').maybeSingle()
      : await supabaseService.from('ediel_messages').insert(insertPayload).select('id').maybeSingle()

  if (!existing && result.error?.code === '23505') {
    // The native unique index may choose an owner after our initial lookup.
    // Re-read only the same physical or interchange identity and never rewrite it.
    const winner = await findExistingInboundAck(identity)
    if (winner) {
      return priorAckDisposition(winner, input.parsed, insertPayload.environment, input.inboundEmailMessageId, input.outboundMatch, input.send)
        ?? { status: 'exact_replay', id: winner.id, receivedAt: winner.message_received_at ?? null }
    }
  }

  const id = (result.data as { id?: string } | null)?.id
  if (result.error || !id || (existing && id !== existing.id)) {
    throw new Error('canonical_inbound_ack_original_persistence_required', { cause: result.error })
  }

  const eventType = invalid ? 'manual_note' : 'inbound_mail_processed'
  // Reprocessing the same e-mail rewrites the same identity; the audit event is
  // written at most once per persisted ACK and outcome, never silently skipped.
  if (existing) {
    const prior = await supabaseService.from('ediel_message_events').select('id')
      .eq('company_id', input.companyId).eq('ediel_message_id', id).eq('event_type', eventType)
      .limit(1).maybeSingle()
    if (prior.error) throw new Error('canonical_inbound_ack_event_required', { cause: prior.error })
    if (prior.data) return { status: 'persisted', id, receivedAt, replay: true }
  }
  const event = await supabaseService.from('ediel_message_events').insert({
    company_id: input.companyId,
    ediel_message_id: id,
    event_type: eventType,
    event_status: invalid || negative ? 'warning' : 'info',
    message: invalid
      ? `Ogiltig ${ackLabel(input.parsed)} mottagen: ${classification.reason ?? 'okänd orsak'}.`
      : `${negative ? 'Negativ' : 'Positiv'} ${ackLabel(input.parsed)} mottagen.`,
    payload: input.recovery ? { retainedSmimeRecovery: true, outcome: classification.outcome } : payload,
  })
  if (event.error) throw new Error('canonical_inbound_ack_event_required', { cause: event.error })
  return { status: 'persisted', id, receivedAt, replay: Boolean(existing) }
}

const outboundBusinessResponseStatuses: readonly string[] = ['confirmed', 'business_response_received'] satisfies OutboundRequestStatus[]
export const OUTBOUND_BUSINESS_RESPONSE_STATUSES = `(${outboundBusinessResponseStatuses.map((status) => JSON.stringify(status)).join(',')})`
// A rejected outcome is final for ACK processing: a later positive ACK never degrades it.
export const OUTBOUND_REJECTED_ACK_STATUSES: readonly string[] = ['syntax_rejected', 'application_rejected'] satisfies OutboundRequestStatus[]
const outboundRejectedStatuses = OUTBOUND_REJECTED_ACK_STATUSES
export const OUTBOUND_POSITIVE_ACK_PROTECTED_STATUSES =
  `(${[...outboundBusinessResponseStatuses, ...outboundRejectedStatuses].map((status) => JSON.stringify(status)).join(',')})`

type OutboundAckUpdate = 'applied' | 'ambiguous_send' | 'outcome_conflict' | 'superseded_send' | 'stale_replay' | 'switch_unchanged' | 'business_unchanged'

// Generated types are captured by GEN after the forward migration; until then the
// RPC is called through a narrow, explicitly typed port.
const latestSendGuardDb = supabaseService as unknown as {
  rpc(name: 'gridex_apply_negative_ack_to_latest_send_v1', params: {
    p_company_id: string
    p_outbound_request_id: string
    p_outbound_message_id: string
    p_status: 'syntax_rejected' | 'application_rejected'
    p_allowed_statuses: string[]
    p_response_payload: Record<string, unknown>
    p_failure_reason: string
    p_failed_at: string
  }): PromiseLike<{ data: string | null; error: { message?: string } | null }>
  rpc(name: 'gridex_apply_positive_ack_to_latest_send_v1', params: {
    p_company_id: string
    p_outbound_request_id: string
    p_outbound_message_id: string
    p_status: 'syntax_accepted' | 'application_accepted'
    p_response_payload: Record<string, unknown>
    p_acknowledged_at: string
  }): PromiseLike<{ data: string | null; error: { message?: string } | null }>
}

// P-11. The database checks this list while it holds the request lock. A first
// negative ACK may contradict an earlier ACK, never a business response.
const firstNegativeRequestStatuses = [
  'queued', 'prepared', 'sent', 'acknowledged', 'failed', 'cancelled', 'waiting_attention',
  'syntax_accepted', 'syntax_rejected', 'application_accepted', 'application_rejected', 'functional_rejected',
] as const satisfies readonly OutboundRequestStatus[]

// An exact replay may only finish an interrupted original. A negative replay is applied
// only while the target is still before (or exactly at) that ACK outcome; any later
// state means the replay is a pure duplicate and a no-op.
const negativeReplayRequestStatuses = {
  CONTRL: ['queued', 'prepared', 'sent', 'syntax_rejected'],
  APERAK: ['queued', 'prepared', 'sent', 'syntax_accepted', 'application_rejected'],
} as const satisfies Record<'CONTRL' | 'APERAK', readonly OutboundRequestStatus[]>
const negativeReplaySwitchStatuses = [...SWITCH_AWAITING_CONFIRMATION, 'rejected']
const negativeDataRequestStatuses = ['pending', 'sent', 'failed']

// An interrupted negative APERAK may follow a successful CONTRL. Only
// replace that exact, earlier technical acceptance, never a later answer.
async function technicalAcceptance(companyId: string, match: InboundEntityMatch, sendId: string, receivedAt: string) {
  const requestId = match.entityId
  if (!requestId) return false
  const { data: send, error } = await supabaseService.from('ediel_messages')
    .select('related_message_id,acknowledged_at,contrl_status,aperak_status,environment')
    .eq('company_id', companyId).eq('direction', 'outbound').eq('id', sendId)
    .eq('outbound_request_id', requestId).eq('ack_outcome', 'positive').maybeSingle()
  if (error) throw new Error('canonical_inbound_ack_outbound_state_required', { cause: error })
  if (!send) return null
  const { related_message_id: id, acknowledged_at: at, aperak_status: status } = send
  if (!id || !at || !(Date.parse(at) < Date.parse(receivedAt)) || send.contrl_status !== 'accepted'
      || (status != null && status !== 'pending' && status !== 'not_required')) return false
  const proof = await supabaseService.from('ediel_messages')
    .select('validation_report,environment,customer_id')
    .eq('company_id', companyId).eq('id', id).eq('direction', 'inbound').eq('outbound_request_id', requestId)
    .eq('message_family', 'CONTRL').eq('ack_outcome', 'positive').eq('contrl_status', 'accepted')
    .eq('message_received_at', at).maybeSingle()
  if (proof.error) throw new Error('canonical_inbound_ack_outbound_state_required', { cause: proof.error })
  const receipt = proof.data as Pick<ExistingInboundAck, 'validation_report' | 'environment' | 'customer_id'> | null
  const target = receipt?.validation_report?.positiveAckTarget as Record<string, unknown> | undefined
  if (!receipt || receipt.environment !== send.environment || receipt.customer_id !== (candidate(match).customer_id ?? null)
      || target?.requestId !== requestId || target.customerId !== receipt.customer_id
      || !(target.outboundMessageId === sendId ||
        (target.outboundMessageId === null && target.requestSendId === sendId && target.ambiguous === false))) return false
  return { id, at, status }
}

async function updateOutboundAck(input: {
  companyId: string
  inboundEdielMessageId: string
  receivedAt: string
  outboundMessageId?: string | null
  parsed: ParsedEdifactEnvelope
  outboundMatch: InboundEntityMatch
  recoveredSmime?: boolean
  replay?: boolean
  send?: RequestSend
  decidedContrl?: boolean
}): Promise<OutboundAckUpdate> {
  const classification = classifyAckForPersistence(input.parsed)
  if (classification.outcome !== 'positive' && classification.outcome !== 'negative') return 'applied'
  if (input.outboundMatch.status !== 'matched' || !input.outboundMatch.entityId) return 'applied'

  const negative = classification.outcome === 'negative'
  const negativeReplay = negative && input.replay === true
  const allowedNegativeStatuses = negativeReplay
    ? negativeReplayRequestStatuses[classification.family === 'CONTRL' ? 'CONTRL' : 'APERAK']
    : firstNegativeRequestStatuses
  const columns = ackColumns(input.parsed, input.receivedAt)
  let businessUnchanged = false
  let technical: Awaited<ReturnType<typeof technicalAcceptance>> = null
  let outboundRequestId: string | null = null
  const outbound = candidate(input.outboundMatch)

  const correlatedSendId = input.outboundMatch.correlatedOutboundMessageId ?? null
  const sendId = input.outboundMatch.entityType === 'ediel_message' ? input.outboundMatch.entityId : correlatedSendId ?? input.send?.id
  const singleOutcome = input.send?.outcome
  if (input.decidedContrl && (!negativeReplay || !correlatedSendId || classification.family !== 'CONTRL')) return 'stale_replay'
  const decidedMessage = input.decidedContrl && input.outboundMatch.entityType === 'ediel_message'
  if (input.outboundMatch.entityType === 'outbound_request' || decidedMessage) {
    if (!decidedMessage) outboundRequestId = input.outboundMatch.entityId
    if (!negative) {
      // A negative technical/application outcome recorded on the request's outbound originals is final for ACK processing even when
      // the request row itself was not moved: a later positive receipt is an outcome conflict, never a flip to positive.
      const rejected = await supabaseService.from('ediel_messages').select('id')
        .eq('company_id', input.companyId).eq('direction', 'outbound').eq('outbound_request_id', outboundRequestId)
        .eq('ack_outcome', 'negative').limit(1).maybeSingle()
      if (rejected.error) throw new Error('canonical_inbound_ack_outbound_state_required', { cause: rejected.error })
      if (rejected.data || singleOutcome === 'negative') return 'outcome_conflict'
    }
    if (input.send?.ambiguous || (input.outboundMessageId && input.outboundMessageId !== sendId) || (negative && !sendId)) {
      if (negative) {
        // Preserve the existing urgent review of a late rejection, even
        // without an exact send. No request, message or source is changed.
        const current = await supabaseService.from('outbound_requests').select('status')
          .eq('company_id', input.companyId).eq('id', outboundRequestId).maybeSingle()
        if (current.error || !current.data?.status) throw new Error('canonical_inbound_ack_request_update_required', { cause: current.error })
        if (outboundBusinessResponseStatuses.includes(current.data.status)) return negativeReplay ? 'stale_replay' : 'business_unchanged'
      }
      return 'ambiguous_send'
    }
    if (negative && sendId) {
      if (negativeReplay && classification.family === 'APERAK') {
        technical = await technicalAcceptance(input.companyId, input.outboundMatch, sendId, input.receivedAt)
        if (technical === false) return 'stale_replay'
      }
      // Atomic: the request row is locked and rejected only while the correlated send is
      // still its latest original (and, for replays, still before this outcome).
      const { data, error } = await latestSendGuardDb.rpc('gridex_apply_negative_ack_to_latest_send_v1', {
        p_company_id: input.companyId,
        // Vid ett manuellt beslut är detta det sparade målets id. En direktträff har filen själv som mål.
        p_outbound_request_id: input.outboundMatch.entityId,
        p_outbound_message_id: sendId,
        p_status: classification.family === 'CONTRL' ? 'syntax_rejected' : 'application_rejected',
        p_allowed_statuses: [...allowedNegativeStatuses],
        p_response_payload: {
          canonicalAck: classification,
          ...(input.decidedContrl ? { decidedContrlId: input.inboundEdielMessageId } : {}),
          ...(input.recoveredSmime ? { inboundEdielMessageId: input.inboundEdielMessageId } : { rawPayload: input.parsed.rawPayload }),
        },
        p_failure_reason: `${ackLabel(input.parsed)} avvisade meddelandet.`,
        p_failed_at: input.receivedAt,
      })
      if (error) throw new Error('canonical_inbound_ack_request_update_required', { cause: error })
      // Same-mail recovery must still record a missing warning for a superseded send.
      if (data === 'superseded_send') return 'superseded_send'
      if (data === 'status_mismatch') {
        if (negativeReplay) return 'stale_replay'
        // A later read only classifies the refusal. Never retry with a wider filter.
        const current = await supabaseService.from('outbound_requests').select('status')
          .eq('company_id', input.companyId).eq('id', outboundRequestId).maybeSingle()
        if (current.error || !current.data?.status || !outboundBusinessResponseStatuses.includes(current.data.status)) {
          throw new Error('canonical_inbound_ack_request_update_required', { cause: current.error })
        }
        businessUnchanged = true
      } else if (data !== 'applied') {
        throw new Error('canonical_inbound_ack_request_update_required', { cause: { result: data } })
      }
      // Fil, eventuell begäran och dess väntande källa avgörs tillsammans i databasen.
      if (input.decidedContrl) return 'applied'
    } else if (sendId && (correlatedSendId || input.outboundMessageId)) {
      // Atomic counterpart for a positive ACK: a superseded send never moves the request;
      // business responses and rejections keep their existing late-ACK/conflict handling.
      const { data, error } = await latestSendGuardDb.rpc('gridex_apply_positive_ack_to_latest_send_v1', {
        p_company_id: input.companyId,
        p_outbound_request_id: input.outboundMatch.entityId,
        p_outbound_message_id: sendId,
        p_status: classification.family === 'CONTRL' ? 'syntax_accepted' : 'application_accepted',
        p_response_payload: {
          canonicalAck: classification,
          ...(input.recoveredSmime ? { inboundEdielMessageId: input.inboundEdielMessageId } : { rawPayload: input.parsed.rawPayload }),
          ...(classification.family === 'CONTRL' && input.outboundMessageId
              && outbound.message_family === 'PRODAT' && outbound.message_code === 'Z03'
            ? { ackSource: { inboundMessageId: input.inboundEdielMessageId, outboundMessageId: input.outboundMessageId } }
            : {}),
        },
        p_acknowledged_at: input.receivedAt,
      })
      if (error) throw new Error('canonical_inbound_ack_request_update_required', { cause: error })
      if (data === 'superseded_send') return 'superseded_send'
      if (data === 'rejected') return 'outcome_conflict'
      if (data !== 'applied' && data !== 'business_response') {
        throw new Error('canonical_inbound_ack_request_update_required', { cause: { result: data } })
      }
    } else {
      // Request-level compatibility for a positive ACK without a transport id.
      // No negative outcome is allowed to bypass the latest-send guard.
      if (negative) throw new Error('canonical_inbound_ack_outbound_state_required')
      const written = await supabaseService.from('outbound_requests').update({
        status: classification.family === 'CONTRL' ? 'syntax_accepted' : 'application_accepted',
        response_payload: {
          canonicalAck: classification,
          ...(input.recoveredSmime ? { inboundEdielMessageId: input.inboundEdielMessageId } : { rawPayload: input.parsed.rawPayload }),
        },
        failure_reason: null,
        acknowledged_at: input.receivedAt,
        failed_at: null,
        updated_at: nowIso(),
      }).eq('company_id', input.companyId).eq('id', outboundRequestId)
        .not('status', 'in', OUTBOUND_POSITIVE_ACK_PROTECTED_STATUSES).select('id').maybeSingle()
      if (written.error) throw new Error('canonical_inbound_ack_request_update_required', { cause: written.error })
      // A late positive ACK can only complete the ACK columns after a business response.
      if (written.data?.id !== outboundRequestId) {
        const current = await supabaseService.from('outbound_requests').select('status')
          .eq('company_id', input.companyId).eq('id', outboundRequestId).maybeSingle()
        if (!written.data && !current.error && current.data?.status
            && outboundRejectedStatuses.includes(current.data.status)) return 'outcome_conflict'
        if (written.data || current.error || !current.data?.status ||
            !outboundBusinessResponseStatuses.includes(current.data.status)) {
          throw new Error('canonical_inbound_ack_request_update_required', { cause: current.error })
        }
      }
    }
  } else if (input.outboundMatch.entityType === 'ediel_message') {
    if (input.outboundMessageId && input.outboundMessageId !== sendId) return 'ambiguous_send'
    outboundRequestId = typeof outbound.outbound_request_id === 'string' ? outbound.outbound_request_id : null
  }

  if (!negative) {
    if (!sendId) return 'applied'
    // The request RPC lock has already been released. Guard the message
    // independently and never write a sibling added before or after the RPC.
    const scopeColumn = outboundRequestId ? 'outbound_request_id' : 'id'
    const scopeValue = outboundRequestId ?? input.outboundMatch.entityId
    const negativeInScope = async () => {
      const rejected = await supabaseService.from('ediel_messages').select('id')
        .eq('company_id', input.companyId).eq('direction', 'outbound').eq(scopeColumn, scopeValue)
        .eq('ack_outcome', 'negative').limit(1).maybeSingle()
      if (rejected.error) throw new Error('canonical_inbound_ack_outbound_state_required', { cause: rejected.error })
      return Boolean(rejected.data)
    }
    if (outboundRequestId) {
      const request = await supabaseService.from('outbound_requests').select('status')
        .eq('company_id', input.companyId).eq('id', outboundRequestId).maybeSingle()
      if (request.error) throw new Error('canonical_inbound_ack_request_update_required', { cause: request.error })
      const status = (request.data as { status?: string } | null)?.status
      if (status && outboundRejectedStatuses.includes(status)) return 'outcome_conflict'
      if (await negativeInScope()) return 'outcome_conflict'
    }
    const message = supabaseService.from('ediel_messages').update({
      ...columns,
      related_message_id: input.inboundEdielMessageId,
      updated_at: nowIso(),
    }).eq('company_id', input.companyId).eq('direction', 'outbound').eq('id', sendId)
    if (outboundRequestId) message.eq('outbound_request_id', outboundRequestId)
    const written = await (singleOutcome === undefined
      ? message.or('ack_outcome.is.null,ack_outcome.neq.negative')
      : singleOutcome === null ? message.is('ack_outcome', null) : message.eq('ack_outcome', singleOutcome))
      .select('id').maybeSingle()
    if (written.error) throw written.error
    if ((!written.data || outboundRequestId) && await negativeInScope()) return 'outcome_conflict'
    if (written.data?.id !== sendId) throw new Error('canonical_inbound_ack_outbound_state_required')
    return 'applied'
  }

  // Beyond a business response, only the exactly correlated send can take
  // a rejection. With no send id the inbound original is the only evidence.
  if (businessUnchanged && !correlatedSendId) return 'business_unchanged'
  if (!sendId) throw new Error('canonical_inbound_ack_outbound_state_required')
  const message = supabaseService.from('ediel_messages').update({
    ...columns,
    related_message_id: input.inboundEdielMessageId,
    updated_at: nowIso(),
  }).eq('company_id', input.companyId).eq('direction', 'outbound').eq('id', sendId)
  if (outboundRequestId) message.eq('outbound_request_id', outboundRequestId)
  // A replay cannot overwrite a later acceptance. Missing or suppressed
  // writes must stop the source update and remain visible to the worker.
  if (technical) {
    message.eq('ack_outcome', 'positive').eq('related_message_id', technical.id)
      .eq('acknowledged_at', technical.at).eq('contrl_status', 'accepted')
    if (technical.status === null) message.is('aperak_status', null)
    else message.eq('aperak_status', technical.status)
  } else if (negativeReplay) {
    message.or('ack_outcome.is.null,ack_outcome.eq.negative')
  }
  const written = await message.select('id').maybeSingle()
  if (written.error || written.data?.id !== sendId) {
    throw new Error('canonical_inbound_ack_outbound_state_required', { cause: written.error })
  }
  if (businessUnchanged) return 'business_unchanged'

  if (input.outboundMatch.entityType !== 'outbound_request') return 'applied'
  const sourceType = typeof outbound.source_type === 'string' ? outbound.source_type : null
  const sourceId = typeof outbound.source_id === 'string' ? outbound.source_id : null
  if (!sourceId) return 'applied'

  if (sourceType === 'supplier_switch_request') {
    const source = supabaseService.from('supplier_switch_requests').update({
      status: 'rejected', failed_at: input.receivedAt, failure_reason: switchAckRejectionReason(ackLabel(input.parsed)), updated_at: nowIso(),
    }).eq('company_id', input.companyId).eq('id', sourceId)
    // Bara ett byte som väntar på svar kan avvisas. Har nätägaren bekräftat det gäller bekräftelsen, också när
    // den nekande kvittensen kommer efteråt. Kvittensen sparas och ärendet säger att bytet är oförändrat.
    const { data, error } = await source.in('status', negativeReplay ? negativeReplaySwitchStatuses : [...SWITCH_AWAITING_CONFIRMATION])
      .is('confirmed_start_date', null).select('id')
    if (error) throw error
    if (Array.isArray(data) && data.length === 0) {
      // Vid en omkörning kan bytet redan vara misslyckat av just den här kvittensen. Då gäller kvittensens vanliga text.
      if (negativeReplay) {
        const { data: own, error: eventError } = await tenantSelect(input.companyId, 'supplier_switch_events', 'payload')
          .eq('switch_request_id', sourceId).eq('event_status', 'failed').contains('payload', { ackEdielMessageId: input.inboundEdielMessageId }).limit(1).maybeSingle()
        if (eventError) throw eventError
        if (own) return 'applied'
      }
      return 'switch_unchanged'
    }
  }
  if (sourceType === 'grid_owner_data_request') {
    const source = supabaseService.from('grid_owner_data_requests').update({
      status: 'failed', failed_at: input.receivedAt, failure_reason: `${ackLabel(input.parsed)} avvisade Ediel-meddelandet.`, updated_at: nowIso(),
    }).eq('company_id', input.companyId).eq('id', sourceId)
    // The grid owner's answer may have committed between the request and source updates.
    const { error } = await source.in('status', negativeDataRequestStatuses)
    if (error) throw error
  }
  return 'applied'
}

// An ACK for an earlier send of a since-resent request changes no state; it is
// recorded once on the inbound ACK so the audit trail shows why nothing was rejected.
async function recordSupersededSendAck(input: {
  companyId: string
  inboundEdielMessageId: string
  parsed: ParsedEdifactEnvelope
  outboundMatch: InboundEntityMatch
}) {
  const message = `${ackLabel(input.parsed)} avser en tidigare sändning; begäran har skickats om och ändras inte.`
  const prior = await supabaseService.from('ediel_message_events').select('id')
    .eq('company_id', input.companyId).eq('ediel_message_id', input.inboundEdielMessageId)
    .eq('event_type', 'manual_note').eq('message', message).limit(1).maybeSingle()
  if (prior.error) throw new Error('canonical_inbound_ack_event_required', { cause: prior.error })
  if (prior.data) return
  const event = await supabaseService.from('ediel_message_events').insert({
    company_id: input.companyId,
    ediel_message_id: input.inboundEdielMessageId,
    event_type: 'manual_note',
    event_status: 'warning',
    message,
    payload: {
      supersededOutboundSend: true,
      correlatedOutboundMessageId: input.outboundMatch.correlatedOutboundMessageId ?? null,
      outboundRequestId: input.outboundMatch.entityId,
    },
  })
  if (event.error) throw new Error('canonical_inbound_ack_event_required', { cause: event.error })
}

async function createAckOutcomeConflictTask(input: {
  companyId: string
  ambiguousSend: boolean
  parsed: ParsedEdifactEnvelope
  outboundMatch: InboundEntityMatch
  inboundEmailMessageId: string
  inboundEdielMessageId: string
  parseResultId?: string | null
  actorUserId?: string | null
}) {
  await createInboundMailTask({
    companyId: input.companyId,
    title: input.ambiguousSend
      ? `${classifyAckForPersistence(input.parsed).outcome === 'negative' ? 'Negativ' : 'Positiv'} ${ackLabel(input.parsed)} saknar entydig sändning`
      : `Positiv ${ackLabel(input.parsed)} efter avvisning kräver manuell granskning`,
    description: input.ambiguousSend
      ? 'Kontrollera vilken sändning kvittensen gäller innan ärendet avslutas.'
      : 'Utgående meddelande är redan avvisat; en senare positiv kvittens ändrar inte utfallet.',
    priority: 'urgent',
    taskType: 'ediel_inbound_ack_conflict',
    customerId: candidate(input.outboundMatch).customer_id as string | undefined,
    metadata: {
      // Keyed on the persisted inbound ACK so replays via new e-mails share one task.
      sourceId: `ediel-ack:${input.inboundEdielMessageId}`,
      inboundEdielMessageId: input.inboundEdielMessageId,
      inboundEmailMessageId: input.inboundEmailMessageId,
      parseResultId: input.parseResultId ?? null,
      outboundMatch: input.outboundMatch,
    },
    actorUserId: input.actorUserId ?? null,
  })
}

const lateNegativeReason = 'Affärssvaret är redan mottaget och ändras inte. Kontrollera med nätägaren vad som gäller innan något skickas om.'

function ackTarget(match: InboundEntityMatch, send?: RequestSend) {
  return {
    requestId: match.entityId, outboundMessageId: match.correlatedOutboundMessageId ?? null,
    customerId: candidate(match).customer_id ?? null,
    ...(send ? { requestSendId: send.id, ambiguous: send.ambiguous } : {}),
  }
}

function reviewTarget(match: InboundEntityMatch, family: 'APERAK' | 'CONTRL', send?: RequestSend) {
  return {
    ...ackTarget(match, send),
    taskType: family === 'CONTRL' ? 'ediel_negative_contrl' : 'ediel_negative_aperak',
  }
}

// The worker can stop immediately after storing the original, before any
// warning or task exists. Restore only the review, never a business transition.
async function previouslyAnswered(companyId: string, ackId: string, target: ReturnType<typeof reviewTarget>) {
  if (!target.requestId) return false
  const ack = await supabaseService.from('ediel_messages').select('message_received_at')
    .eq('company_id', companyId).eq('id', ackId).eq('direction', 'inbound')
    .eq('outbound_request_id', target.requestId).eq('ack_outcome', 'negative')
    .eq('processing_status', 'manual_review').contains('validation_report', { negativeReviewTarget: target }).maybeSingle()
  if (ack.error) throw new Error('canonical_inbound_ack_original_persistence_required', { cause: ack.error })
  if (!ack.data?.message_received_at) return false
  const request = await supabaseService.from('outbound_requests').select('status,acknowledged_at,customer_id')
    .eq('company_id', companyId).eq('id', target.requestId).maybeSingle()
  if (request.error) throw new Error('canonical_inbound_ack_request_update_required', { cause: request.error })
  return Boolean(request.data?.acknowledged_at && outboundBusinessResponseStatuses.includes(request.data.status)
    && (target.customerId === null || request.data.customer_id === target.customerId)
    && Date.parse(request.data.acknowledged_at) < Date.parse(ack.data.message_received_at))
}

async function hasCustomerTask(companyId: string, id: string, taskType: string, sourceId: string) {
  const prior = await supabaseService.from('customer_operation_tasks').select('id')
    .eq('company_id', companyId).eq('customer_id', id).eq('task_type', taskType)
    .contains('metadata', { sourceId }).limit(1).maybeSingle()
  if (prior.error) throw new Error('canonical_inbound_ack_task_lookup_required', { cause: prior.error })
  return Boolean(prior.data)
}

async function reviewNegative(
  input: Parameters<typeof applyCanonicalInboundAckStatusUpdate>[0],
  inboundEdielMessageId: string,
  applied: OutboundAckUpdate,
  replay: boolean,
) {
  const classification = classifyAckForPersistence(input.parsed)
  const { taskType } = reviewTarget(input.outboundMatch, ackLabel(input.parsed))
  const customerId = candidate(input.outboundMatch).customer_id as string | undefined
  const sourceId = `ediel-ack:${inboundEdielMessageId}`
  if (replay && customerId && await hasCustomerTask(input.companyId, customerId, taskType, sourceId)) return
  const unchanged = applied === 'switch_unchanged'
    ? 'Leverantörsbytet väntar inte längre på svar och ändras inte. Kontrollera med nätägaren vad som gäller innan något skickas om.'
    : undefined
  const notice = classification.profile === 'PRODAT_16_B' ? rejectionNotice(input.parsed.rawPayload, unchanged) : null
  await createInboundMailTask({
    companyId: input.companyId,
    title: notice ? refusalTitle : `Negativ ${ackLabel(input.parsed)} mottagen`,
    description: notice?.description ?? unchanged ?? (classification.family === 'CONTRL'
      ? 'UCI/0083=4. Stoppa flödet och korrigera syntax/tekniskt fel innan omsändning.'
      : 'BGM 313. Korrigera applikationsfelet innan eventuell omsändning.'),
    priority: 'urgent',
    taskType,
    customerId,
    metadata: { sourceId, inboundEdielMessageId, inboundEmailMessageId: input.inboundEmailMessageId, parseResultId: input.parseResultId ?? null, canonicalAck: classification,
      ...(notice ? { rejectionCodes: notice.rejectionCodes } : {}) },
    actorUserId: input.actorUserId ?? null,
  })
}

async function reviewLateNegative(
  input: Parameters<typeof applyCanonicalInboundAckStatusUpdate>[0],
  ackId: string,
  replay: boolean,
) {
  const match = input.outboundMatch
  const customerId = candidate(match).customer_id as string | undefined
  const target = reviewTarget(match, ackLabel(input.parsed))
  const { taskType } = target
  const sourceId = `ediel-ack:${ackId}`
  const proof = { lateNegative: true, ...target }
  let noteError: unknown
  if (replay) {
    const warning = await supabaseService.from('ediel_message_events').select('id')
      .eq('company_id', input.companyId).eq('ediel_message_id', ackId).eq('event_type', 'manual_note')
      .contains('payload', proof).limit(1).maybeSingle()
    if (warning.error) throw new Error('canonical_inbound_ack_event_required', { cause: warning.error })
    if (!warning.data && !await previouslyAnswered(input.companyId, ackId, target)) return
    // A manually completed task is final. A replay may only repair an interrupted write.
    if (customerId && await hasCustomerTask(input.companyId, customerId, taskType, sourceId)) return
  } else {
    const note = await supabaseService.from('ediel_message_events').insert({
      company_id: input.companyId, ediel_message_id: ackId, event_type: 'manual_note',
      event_status: 'warning', message: lateNegativeReason, payload: proof,
    })
    noteError = note.error
  }
  await createInboundMailTask({
    companyId: input.companyId, customerId, taskType, priority: 'urgent',
    title: `Negativ ${ackLabel(input.parsed)} mottagen`, description: lateNegativeReason,
    metadata: { sourceId, inboundEdielMessageId: ackId, inboundEmailMessageId: input.inboundEmailMessageId,
      parseResultId: input.parseResultId ?? null, canonicalAck: classifyAckForPersistence(input.parsed) },
    actorUserId: input.actorUserId ?? null,
  })
  // Some task writers only log insert failures. Never report a missing rejection task as handled.
  if (customerId && !await hasCustomerTask(input.companyId, customerId, taskType, sourceId)) throw new Error('canonical_inbound_ack_task_required')
  if (noteError) throw new Error('canonical_inbound_ack_event_required', { cause: noteError })
}

type AckHoldInput = Pick<Parameters<typeof applyCanonicalInboundAckStatusUpdate>[0], 'companyId' | 'outboundMatch' | 'outboundMessageId' | 'recovery'>
/** Samma fil kan ha sänts två gånger. Då väntar en nekande CONTRL på en persons beslut. */
function heldAfterResend(input: AckHoldInput, classification: ReturnType<typeof classifyAckForPersistence>, ackMessageId: string, receivedAt: string): Promise<boolean> {
  if (classification.outcome !== 'negative' || classification.family !== 'CONTRL') return Promise.resolve(false)
  const match = input.outboundMatch
  return holdContrlAfterResend({
    companyId: input.companyId, ackMessageId,
    messageId: match.correlatedOutboundMessageId ?? (match.entityType === 'ediel_message' ? match.entityId : input.outboundMessageId) ?? null,
    outboundRequestId: match.entityType === 'outbound_request' ? match.entityId : null,
    context: { outboundMatch: match, outboundMessageId: input.outboundMessageId ?? null, receivedAt, recoveredSmime: Boolean(input.recovery) },
  })
}

/** En person har avgjort att motparten avvisar meddelandet. Avvisningen får då samma verkan som en vanlig nekande CONTRL. */
export async function applyDecidedContrlRejection(input: { companyId: string; ackMessageId: string; originalMessageId: string; context: Record<string, unknown> }): Promise<boolean> {
  const { data, error } = await tenantSelect(input.companyId, 'ediel_messages', 'id,raw_payload,message_received_at')
    .eq('id', input.ackMessageId).eq('direction', 'inbound').eq('message_family', 'CONTRL').maybeSingle()
  if (error) throw error
  const ack = data as { raw_payload?: string | null; message_received_at?: string | null } | null
  if (!ack?.raw_payload) throw new Error('canonical_inbound_ack_original_persistence_required')
  const parsed = parseEdifactPayload(ack.raw_payload)
  const classification = classifyAckForPersistence(parsed)
  const match = input.context.outboundMatch as InboundEntityMatch
  if (classification.family !== 'CONTRL' || classification.outcome !== 'negative' || match.status !== 'matched' || !match.entityId
    || (match.entityType !== 'outbound_request' && match.entityType !== 'ediel_message')
    || (match.entityType === 'ediel_message' && match.entityId !== input.originalMessageId)
    || (match.correlatedOutboundMessageId && match.correlatedOutboundMessageId !== input.originalMessageId)) return false
  const result = await updateOutboundAck({
    companyId: input.companyId, inboundEdielMessageId: input.ackMessageId, receivedAt: ack.message_received_at ?? String(input.context.receivedAt),
    parsed, outboundMatch: { ...match, correlatedOutboundMessageId: input.originalMessageId },
    recoveredSmime: input.context.recoveredSmime === true, replay: true, decidedContrl: true,
  })
  return result === 'applied' || result === 'switch_unchanged'
}

export async function applyCanonicalInboundAckStatusUpdate(input: {
  companyId: string
  environment?: string | null
  parsed: ParsedEdifactEnvelope
  outboundMatch: InboundEntityMatch
  meteringPointMatch: InboundEntityMatch
  inboundEmailMessageId: string
  parseResultId?: string | null
  receivedAt?: string | null
  outboundMessageId?: string | null
  actorUserId?: string | null
  tenantResolution?: InboundTenantResolution | null
  recovery?: RetainedSmimeAck | null
  /** S1 environment gate: the ACK is stored, never applied to an outbound flow. */
  inboundEnvironmentGate?: InboundEnvironmentGate | null
}): Promise<{ status: 'processed' | 'manual_review'; matchStatus: string; inboundEdielMessageId: string | null }> {
  const classification = classifyAckForPersistence(input.parsed)
  if (classification.outcome === 'not_ack') throw new Error('canonical_inbound_ack_handler_received_non_ack')

  const receivedAt = input.receivedAt && Number.isFinite(Date.parse(input.receivedAt)) ? input.receivedAt : nowIso()
  const countMismatch = classification.reason === 'unt_count_mismatch'
  const send = !input.inboundEnvironmentGate && (classification.outcome === 'positive' || classification.outcome === 'negative')
    ? await requestSend(input.companyId, input.outboundMatch, input.outboundMessageId)
    : undefined
  const persistence = countMismatch ? null : await persistInboundAck({ ...input, receivedAt, send })
  const inboundEdielMessageId = persistence?.id ?? null
  const safelyCorrelated = input.outboundMatch.status === 'matched' && Boolean(input.outboundMatch.entityId)

  // Miljöspärren: en kvittens i testmiljön lagras men tillämpas aldrig på
  // utgående begäran, leverantörsbyte eller nätägarbegäran.
  if (input.inboundEnvironmentGate && persistence?.status !== 'identity_conflict') {
    return { status: 'processed', matchStatus: TEST_ENVIRONMENT_MATCH_STATUS, inboundEdielMessageId }
  }

  if (persistence?.status === 'target_conflict') {
    // Surface the mismatch on this mail, never hand the old ACK to a new business flow.
    return { status: 'manual_review', matchStatus: 'ack_target_conflict', inboundEdielMessageId: null }
  }

  if (persistence?.status === 'identity_conflict') {
    await createInboundMailTask({
      companyId: input.companyId,
      title: `Motstridigt ${ackLabel(input.parsed)} kräver manuell granskning`,
      description: 'Samma Ediel-identitet har ett tidigare original med annat innehåll eller annan mottagningsmiljö.',
      priority: 'urgent',
      taskType: 'ediel_inbound_ack_conflict',
      customerId: safelyCorrelated ? (candidate(input.outboundMatch).customer_id as string | undefined) : undefined,
      metadata: {
        sourceId: input.inboundEmailMessageId,
        inboundEmailMessageId: input.inboundEmailMessageId,
        parseResultId: input.parseResultId ?? null,
      },
      actorUserId: input.actorUserId ?? null,
    })
    return { status: 'manual_review', matchStatus: 'ack_identity_conflict', inboundEdielMessageId: null }
  }

  if (persistence?.status === 'held_after_resend') {
    return { status: 'manual_review', matchStatus: 'negative_contrl_after_resend', inboundEdielMessageId }
  }
  if (persistence?.status === 'exact_replay') {
    // The original e-mail may have persisted the inbound ACK and failed before the
    // outbound update; a replay re-applies the same idempotent outbound transition.
    if (safelyCorrelated && inboundEdielMessageId && await heldAfterResend(input, classification, inboundEdielMessageId, persistence.receivedAt ?? receivedAt)) {
      return { status: 'manual_review', matchStatus: 'negative_contrl_after_resend', inboundEdielMessageId }
    }
    if (safelyCorrelated && inboundEdielMessageId
        && (classification.outcome === 'positive' || classification.outcome === 'negative')) {
      const replayed = await updateOutboundAck({
        companyId: input.companyId,
        inboundEdielMessageId,
        receivedAt: persistence.receivedAt ?? receivedAt,
        outboundMessageId: input.outboundMessageId,
        parsed: input.parsed,
        outboundMatch: input.outboundMatch,
        recoveredSmime: Boolean(input.recovery),
        replay: true,
        send,
      })
      if (replayed === 'stale_replay') await reviewLateNegative(input, inboundEdielMessageId, true)
      if (replayed === 'superseded_send') await recordSupersededSendAck({ ...input, inboundEdielMessageId })
      if (classification.outcome === 'negative' && (replayed === 'applied' || replayed === 'switch_unchanged')) {
        await reviewNegative(input, inboundEdielMessageId, replayed, true)
      }
      if (replayed === 'outcome_conflict' || replayed === 'ambiguous_send') {
        const ambiguousSend = replayed === 'ambiguous_send'
        await createAckOutcomeConflictTask({ ...input, inboundEdielMessageId, ambiguousSend })
        return { status: 'manual_review', matchStatus: ambiguousSend ? 'ack_ambiguous_send' : 'ack_outcome_conflict', inboundEdielMessageId }
      }
    }
    return {
      status: classification.outcome === 'positive' && safelyCorrelated ? 'processed' : 'manual_review',
      matchStatus: 'ack_exact_replay',
      inboundEdielMessageId,
    }
  }

  if (classification.outcome === 'invalid') {
    await createInboundMailTask({
      companyId: input.companyId,
      title: `Ogiltig ${ackLabel(input.parsed)} kräver manuell granskning`,
      description: classification.reason ?? 'ACK saknar verifierbar canonical outcome.',
      priority: 'urgent',
      taskType: 'ediel_invalid_ack',
      customerId: countMismatch && safelyCorrelated ? (candidate(input.outboundMatch).customer_id as string | undefined) : undefined,
      metadata: { inboundEmailMessageId: input.inboundEmailMessageId, parseResultId: input.parseResultId ?? null, canonicalAck: classification, ...(countMismatch ? { sourceId: input.inboundEmailMessageId } : {}) },
      actorUserId: input.actorUserId ?? null,
    })
    return { status: 'manual_review', matchStatus: 'invalid_ack', inboundEdielMessageId }
  }

  if (!safelyCorrelated) {
    await createInboundMailTask({
      companyId: input.companyId,
      title: `${ackLabel(input.parsed)} saknar säker korrelation`,
      description: 'ACK är syntaktiskt klassificerad men får inte påverka ett affärsflöde utan exakt tenant- och outbound-match.',
      priority: 'high',
      taskType: 'ediel_unmatched_ack',
      metadata: { inboundEmailMessageId: input.inboundEmailMessageId, parseResultId: input.parseResultId ?? null, canonicalAck: classification, outboundMatch: input.outboundMatch },
      actorUserId: input.actorUserId ?? null,
    })
    return { status: 'manual_review', matchStatus: 'ack_unmatched', inboundEdielMessageId }
  }

  if (!inboundEdielMessageId || !persistence) throw new Error('canonical_inbound_ack_original_persistence_required')
  if (await heldAfterResend(input, classification, inboundEdielMessageId, persistence.receivedAt)) {
    return { status: 'manual_review', matchStatus: 'negative_contrl_after_resend', inboundEdielMessageId }
  }
  const applied = await updateOutboundAck({
    companyId: input.companyId,
    inboundEdielMessageId,
    receivedAt: persistence.receivedAt,
    // Same-mail retries can repair missing events, but must respect later outbound outcomes.
    replay: persistence.replay,
    send,
    outboundMessageId: input.outboundMessageId,
    parsed: input.parsed,
    outboundMatch: input.outboundMatch,
    recoveredSmime: Boolean(input.recovery),
  })
  if (applied === 'business_unchanged') {
    await reviewLateNegative(input, inboundEdielMessageId, false)
    return { status: 'manual_review', matchStatus: classification.family === 'CONTRL' ? 'negative_contrl' : 'negative_aperak', inboundEdielMessageId }
  }
  if (applied === 'stale_replay') {
    await reviewLateNegative(input, inboundEdielMessageId, true)
    return { status: 'manual_review', matchStatus: 'ack_exact_replay', inboundEdielMessageId }
  }
  if (applied === 'superseded_send') {
    await recordSupersededSendAck({ companyId: input.companyId, inboundEdielMessageId, parsed: input.parsed, outboundMatch: input.outboundMatch })
    return { status: 'manual_review', matchStatus: 'ack_superseded_send', inboundEdielMessageId }
  }
  if (applied === 'outcome_conflict' || applied === 'ambiguous_send') {
    const ambiguousSend = applied === 'ambiguous_send'
    await createAckOutcomeConflictTask({ ...input, inboundEdielMessageId, ambiguousSend })
    return { status: 'manual_review', matchStatus: ambiguousSend ? 'ack_ambiguous_send' : 'ack_outcome_conflict', inboundEdielMessageId }
  }

  if (classification.outcome === 'negative') {
    await reviewNegative(input, inboundEdielMessageId, applied, persistence.replay)
    return { status: 'manual_review', matchStatus: classification.family === 'CONTRL' ? 'negative_contrl' : 'negative_aperak', inboundEdielMessageId }
  }

  return { status: 'processed', matchStatus: 'matched', inboundEdielMessageId }
}
