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
  message_received_at?: string | null
}

type ExistingAckDisposition =
  | { status: 'exact_replay'; id: string; receivedAt: string | null }
  | { status: 'identity_conflict'; id: null }

type InboundAckPersistence = { status: 'persisted'; id: string; receivedAt: string; replay: boolean }
  | { status: 'held_after_resend'; id: string } | ExistingAckDisposition

function priorAckDisposition(
  prior: ExistingInboundAck,
  parsed: ParsedEdifactEnvelope,
  environment: string | null,
  inboundEmailMessageId: string,
): ExistingAckDisposition | null {
  if (prior.environment !== environment || prior.message_family !== parsed.messageFamily
    || prior.message_code !== parsed.messageCode || prior.raw_payload !== parsed.rawPayload) {
    return { status: 'identity_conflict', id: null }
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
  const fields = 'id,environment,message_family,message_code,inbound_email_message_id,raw_payload,message_received_at'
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
    const disposition = priorAckDisposition(existing, input.parsed, environment, input.inboundEmailMessageId)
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
      return priorAckDisposition(winner, input.parsed, insertPayload.environment, input.inboundEmailMessageId)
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

type OutboundAckUpdate = 'applied' | 'outcome_conflict' | 'superseded_send' | 'stale_replay' | 'switch_unchanged'

// Generated types are captured by GEN after the forward migration; until then the
// RPC is called through a narrow, explicitly typed port.
const latestSendGuardDb = supabaseService as unknown as {
  rpc(name: 'gridex_apply_negative_ack_to_latest_send_v1', params: {
    p_company_id: string
    p_outbound_request_id: string
    p_outbound_message_id: string
    p_status: 'syntax_rejected' | 'application_rejected'
    p_allowed_statuses: string[] | null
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

// An exact replay may only finish an interrupted original. A negative replay is applied
// only while the target is still before (or exactly at) that ACK outcome; any later
// state means the replay is a pure duplicate and a no-op.
const negativeReplayRequestStatuses = {
  CONTRL: ['queued', 'prepared', 'sent', 'syntax_rejected'],
  APERAK: ['queued', 'prepared', 'sent', 'syntax_accepted', 'application_rejected'],
} as const satisfies Record<'CONTRL' | 'APERAK', readonly OutboundRequestStatus[]>
const negativeReplaySwitchStatuses = [...SWITCH_AWAITING_CONFIRMATION, 'rejected']
const negativeReplayDataRequestStatuses = ['pending', 'sent', 'failed']

async function updateOutboundAck(input: {
  companyId: string
  inboundEdielMessageId: string
  receivedAt: string
  outboundMessageId?: string | null
  parsed: ParsedEdifactEnvelope
  outboundMatch: InboundEntityMatch
  recoveredSmime?: boolean
  replay?: boolean
  decidedContrl?: boolean
}): Promise<OutboundAckUpdate> {
  const classification = classifyAckForPersistence(input.parsed)
  if (classification.outcome !== 'positive' && classification.outcome !== 'negative') return 'applied'
  if (input.outboundMatch.status !== 'matched' || !input.outboundMatch.entityId) return 'applied'

  const negative = classification.outcome === 'negative'
  const negativeReplay = negative && input.replay === true
  const columns = ackColumns(input.parsed, input.receivedAt)
  let outboundRequestId: string | null = null
  const outbound = candidate(input.outboundMatch)

  const correlatedSendId = input.outboundMatch.correlatedOutboundMessageId ?? null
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
      if (rejected.data) return 'outcome_conflict'
    }
    if (negative && correlatedSendId) {
      // Atomic: the request row is locked and rejected only while the correlated send is
      // still its latest original (and, for replays, still before this outcome).
      const { data, error } = await latestSendGuardDb.rpc('gridex_apply_negative_ack_to_latest_send_v1', {
        p_company_id: input.companyId,
        // Vid ett manuellt beslut är detta det sparade målets id. En direktträff har filen själv som mål.
        p_outbound_request_id: input.outboundMatch.entityId,
        p_outbound_message_id: correlatedSendId,
        p_status: classification.family === 'CONTRL' ? 'syntax_rejected' : 'application_rejected',
        p_allowed_statuses: negativeReplay
          ? [...negativeReplayRequestStatuses[classification.family === 'CONTRL' ? 'CONTRL' : 'APERAK']]
          : null,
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
      if (data === 'status_mismatch' && negativeReplay) return 'stale_replay'
      if (data !== 'applied') throw new Error('canonical_inbound_ack_request_update_required', { cause: { result: data } })
      if (decidedMessage) return 'applied'
    } else if (correlatedSendId) {
      // Atomic counterpart for a positive ACK: a superseded send never moves the request;
      // business responses and rejections keep their existing late-ACK/conflict handling.
      const { data, error } = await latestSendGuardDb.rpc('gridex_apply_positive_ack_to_latest_send_v1', {
        p_company_id: input.companyId,
        p_outbound_request_id: input.outboundMatch.entityId,
        p_outbound_message_id: correlatedSendId,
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
      const request = supabaseService.from('outbound_requests').update({
        status: classification.family === 'CONTRL'
          ? negative ? 'syntax_rejected' : 'syntax_accepted'
          : negative ? 'application_rejected' : 'application_accepted',
        response_payload: {
          canonicalAck: classification,
          ...(input.recoveredSmime ? { inboundEdielMessageId: input.inboundEdielMessageId } : { rawPayload: input.parsed.rawPayload }),
          ...(classification.family === 'CONTRL' && !negative && input.outboundMessageId
              && outbound.message_family === 'PRODAT' && outbound.message_code === 'Z03'
            ? { ackSource: { inboundMessageId: input.inboundEdielMessageId, outboundMessageId: input.outboundMessageId } }
            : {}),
        },
        failure_reason: negative ? `${ackLabel(input.parsed)} avvisade meddelandet.` : null,
        acknowledged_at: negative ? null : input.receivedAt,
        failed_at: negative ? input.receivedAt : null,
        updated_at: nowIso(),
      }).eq('company_id', input.companyId).eq('id', outboundRequestId)
      // A positive ACK arriving after the business response (e.g. Z04 before
      // APERAK) completes only the ACK columns; it never rolls back the request.
      // A positive ACK after a rejection is an outcome conflict, never a rollback.
      const written = await (negativeReplay
        ? request.in('status', [...negativeReplayRequestStatuses[classification.family === 'CONTRL' ? 'CONTRL' : 'APERAK']])
        : negative ? request : request.not('status', 'in', OUTBOUND_POSITIVE_ACK_PROTECTED_STATUSES))
        .select('id').maybeSingle()
      if (written.error) {
        throw new Error('canonical_inbound_ack_request_update_required', { cause: written.error })
      }
      // Request already moved past this ACK: the replay is a pure duplicate.
      if (negativeReplay && written.data?.id !== outboundRequestId) return 'stale_replay'
      if (written.data?.id !== outboundRequestId) {
        const current = await supabaseService.from('outbound_requests').select('status')
          .eq('company_id', input.companyId).eq('id', outboundRequestId).maybeSingle()
        if (!negative && !written.data && !current.error && current.data?.status
            && outboundRejectedStatuses.includes(current.data.status)) {
          return 'outcome_conflict'
        }
        if (negative || written.data || current.error || !current.data?.status ||
            !outboundBusinessResponseStatuses.includes(current.data.status)) {
          throw new Error('canonical_inbound_ack_request_update_required', { cause: current.error })
        }
      }
    }
  } else if (input.outboundMatch.entityType === 'ediel_message') {
    outboundRequestId = typeof outbound.outbound_request_id === 'string' ? outbound.outbound_request_id : null
  }

  if (!negative && input.outboundMatch.entityType === 'ediel_message') {
    // Direct outbound-message match: the UPDATE itself is null-safely conditioned so a
    // concurrent negative outcome is never overwritten (atomic guard). The pre-read is
    // kept only for the request scope so sibling rows are not partially accepted when a
    // negative outcome is already recorded.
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
    const written = await supabaseService.from('ediel_messages').update({
      ...columns,
      related_message_id: input.inboundEdielMessageId,
      updated_at: nowIso(),
    }).eq('company_id', input.companyId).eq('direction', 'outbound').eq(scopeColumn, scopeValue)
      .or('ack_outcome.is.null,ack_outcome.neq.negative').select('id')
    if (written.error) throw written.error
    const rows = Array.isArray(written.data) ? written.data : written.data ? [written.data] : []
    if (rows.length === 0 || outboundRequestId) {
      if (await negativeInScope()) return 'outcome_conflict'
    }
    return 'applied'
  }

  // Ett manuellt beslut skrev redan filen under samma lås som försöket och eventuell begäran.
  if (!input.decidedContrl && (outboundRequestId || input.outboundMatch.entityType === 'ediel_message')) {
    const outboundMessages = supabaseService.from('ediel_messages').update({
      ...columns,
      related_message_id: input.inboundEdielMessageId,
      updated_at: nowIso(),
    }).eq('company_id', input.companyId).eq('direction', 'outbound')
      .eq(...(negativeReplay && correlatedSendId && outboundRequestId
        ? ['id', correlatedSendId] as const
        : [outboundRequestId ? 'outbound_request_id' : 'id', outboundRequestId ?? input.outboundMatch.entityId] as const))
    // A negative replay never overwrites an outbound message that has since moved on.
    const { error } = await (negativeReplay ? outboundMessages.or('ack_outcome.is.null,ack_outcome.eq.negative') : outboundMessages)
    if (error) throw error
  }

  if (!negative || input.outboundMatch.entityType !== 'outbound_request') return 'applied'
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
    const { error } = await (negativeReplay ? source.in('status', negativeReplayDataRequestStatuses) : source)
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
  parsed: ParsedEdifactEnvelope
  outboundMatch: InboundEntityMatch
  inboundEmailMessageId: string
  inboundEdielMessageId: string
  parseResultId?: string | null
  actorUserId?: string | null
}) {
  await createInboundMailTask({
    companyId: input.companyId,
    title: `Positiv ${ackLabel(input.parsed)} efter avvisning kräver manuell granskning`,
    description: 'Utgående meddelande är redan avvisat; en senare positiv kvittens ändrar inte utfallet.',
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
  const persistence = countMismatch ? null : await persistInboundAck({ ...input, receivedAt })
  const inboundEdielMessageId = persistence?.id ?? null
  const safelyCorrelated = input.outboundMatch.status === 'matched' && Boolean(input.outboundMatch.entityId)

  // Miljöspärren: en kvittens i testmiljön lagras men tillämpas aldrig på
  // utgående begäran, leverantörsbyte eller nätägarbegäran.
  if (input.inboundEnvironmentGate && persistence?.status !== 'identity_conflict') {
    return { status: 'processed', matchStatus: TEST_ENVIRONMENT_MATCH_STATUS, inboundEdielMessageId }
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
      })
      if (replayed === 'outcome_conflict') {
        await createAckOutcomeConflictTask({ ...input, inboundEdielMessageId })
        return { status: 'manual_review', matchStatus: 'ack_outcome_conflict', inboundEdielMessageId }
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
    outboundMessageId: input.outboundMessageId,
    parsed: input.parsed,
    outboundMatch: input.outboundMatch,
    recoveredSmime: Boolean(input.recovery),
  })
  if (applied === 'stale_replay') {
    return { status: 'manual_review', matchStatus: 'ack_exact_replay', inboundEdielMessageId }
  }
  if (applied === 'superseded_send') {
    await recordSupersededSendAck({ companyId: input.companyId, inboundEdielMessageId, parsed: input.parsed, outboundMatch: input.outboundMatch })
    return { status: 'manual_review', matchStatus: 'ack_superseded_send', inboundEdielMessageId }
  }
  if (applied === 'outcome_conflict') {
    await createAckOutcomeConflictTask({ ...input, inboundEdielMessageId })
    return { status: 'manual_review', matchStatus: 'ack_outcome_conflict', inboundEdielMessageId }
  }

  if (classification.outcome === 'negative') {
    await createInboundMailTask({
      companyId: input.companyId,
      title: `Negativ ${ackLabel(input.parsed)} mottagen`,
      description: applied === 'switch_unchanged'
        ? 'Leverantörsbytet väntar inte längre på svar och ändras inte. Kontrollera med nätägaren vad som gäller innan något skickas om.'
        : classification.family === 'CONTRL'
        ? 'UCI/0083=4. Stoppa flödet och korrigera syntax/tekniskt fel innan omsändning.'
        : classification.profile === 'PRODAT_16_B'
          ? `BGM ${input.parsed.messageFunctionCode}. Korrigera PRODAT-felet innan eventuell omsändning.`
          : 'BGM 313. Korrigera applikationsfelet innan eventuell omsändning.',
      priority: 'urgent',
      taskType: classification.family === 'CONTRL' ? 'ediel_negative_contrl' : 'ediel_negative_aperak',
      customerId: candidate(input.outboundMatch).customer_id as string | undefined,
      metadata: { sourceId: `ediel-ack:${inboundEdielMessageId}`, inboundEdielMessageId, inboundEmailMessageId: input.inboundEmailMessageId, parseResultId: input.parseResultId ?? null, canonicalAck: classification },
      actorUserId: input.actorUserId ?? null,
    })
    return { status: 'manual_review', matchStatus: classification.family === 'CONTRL' ? 'negative_contrl' : 'negative_aperak', inboundEdielMessageId }
  }

  return { status: 'processed', matchStatus: 'matched', inboundEdielMessageId }
}
