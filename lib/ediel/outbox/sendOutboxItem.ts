import { isSharedOutboundPause } from '@/lib/platform/sharedOutboundPause'
import { releasePausedEdielClaim } from './sharedPause'
import { isRequeueAnswered, isRequeuedRow, REQUEUE_ANSWERED, settleEdielRequeue } from '@/lib/ediel/outbox/requeueSettlement'
import { reviewDenial } from './reviewDenial'
import { cancelledOutboundProdat, isCancelledProdatTransport, CANCELLED_PRODAT_TRANSPORT } from '@/lib/ediel/transport/cancelledProdat'
import type { Database } from '@/supabase/database.types'
import { getEdielMessageById } from '@/lib/ediel/db'
import { sendEdielMessageViaSmtp } from '@/lib/ediel/transport'
import { takeEdielSmtpToken } from '@/lib/ediel/transport/smtpThrottle'
import { isPrescribedEdielResponse } from '@/lib/ediel/prescribedResponse'
import { supabaseService } from '@/lib/supabase/service'
import { getEdielOutboundReadinessBlocker } from '@/lib/ediel/outbox/readinessGuard'
import { DIRECTORY_UNAVAILABLE, waitForCertificateDirectory } from '@/lib/ediel/outbox/directoryWait'
import { evaluateEdielRouteContract } from '@/lib/ediel/outbox/routeContract'
import { claimEdielOutboxItem } from '@/lib/ediel/outbox/claimOutboxItems'
import { projectSentEdielSourceState } from '@/lib/ediel/outbox/projectSentSources'
import { getTenantOperationDecision } from '@/lib/tenant/operationPolicy'
import { edielNewBusinessRefusal } from '@/lib/tenant/newBusinessGate'
import { ownSendStop } from '@/lib/ediel/outbox/ownSendStop'
import { expiredQueuedProdat } from '@/lib/ediel/rulebook/expiredQueuedProdat'
import { prodatEditionExpired } from '@/lib/ediel/rulebook/prodatRulePackEdition'
import { createInboundMailTask } from '@/lib/inbound-mail/inboundTaskFactory'
import { isSmtpDeliveryUncertain, SmtpCertificateRejectedBeforeSmtpError, SmtpConfigurationError, SmtpDeliveryUncertainError, SmtpUnsentError } from '@/lib/ediel/transport/smtpOutcome'
import { isTemporaryFault } from '@/lib/ediel/transport/temporaryFault'
import { retryUnsentOutboxItem } from '@/lib/ediel/outbox/unsentRetry'
import { readAcceptedEdielTransportProjection } from '@/lib/ediel/transport/acceptedProjection'
import { repairAcceptedEdielMessageProjection } from '@/lib/ediel/transport/acceptedProjectionRepair'
import { CANCELLED_APERAK_TRANSPORT, EDIEL_WORKER_FENCE_LOST, isCancelledAperakTransport, isEdielWorkerFenceLost, LocalTestTransportWaitError, LocalTestTransportWaitUnconfirmedError, SmtpMailboxRefusedError, SmtpPermanentRejectionError, SmtpTransientRefusalWaitError } from '@/lib/ediel/transport/outboundAttempt'

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

const OUTBOX_ERROR_MESSAGE_MAX = 500

// Fynd 023: ediel_outbox.last_error is text. Non-Error throwables (PostgREST
// {code,message,details,hint}) previously became "[object Object]". Keep only
// code and a bounded message; details/hint may echo row/payload data and are
// deliberately omitted.
function errorCode(value: unknown): string | null {
  const code = (value as { code?: unknown }).code
  return typeof code === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(code) ? code : null
}

export function describeOutboxError(error: unknown): string {
  if (typeof error === 'string') return error
  if (error instanceof Error) {
    // SmtpDeliveryUncertainError carries its own sanitized, code-bearing message.
    if (error instanceof SmtpDeliveryUncertainError) return error.message
    const code = errorCode(error)
    return code && !error.message.startsWith(code) ? `${code}: ${error.message}` : error.message
  }
  if (error && typeof error === 'object') {
    const message = (error as { message?: unknown }).message
    const code = errorCode(error)
    const text = typeof message === 'string' && message.trim() ? message.trim().slice(0, OUTBOX_ERROR_MESSAGE_MAX) : null
    if (code && text) return `${code}: ${text}`
    if (text) return text
    if (code) return code
  }
  return 'unknown_error'
}

function lockMatchesEnvironment(row: Record<string, unknown>, environment: string | null): boolean {
  const lockEnvironment = clean(row.environment)
  if (!lockEnvironment || !environment) return true
  return lockEnvironment === environment
}

function lockIsActive(row: Record<string, unknown>): boolean {
  const locked = row.locked === true
  const expiresAt = clean(row.expires_at)
  const expired = expiresAt ? Date.parse(expiresAt) <= Date.now() : false
  return locked && !expired
}

async function assertNoActiveSendLock(params: {
  companyId: string | null
  environment: string | null
  outboxItemId: string
}): Promise<string | null> {
  if (!params.companyId) return 'missing_company_scope_for_outbox_send'

  const { data, error } = await supabaseService
    .from('ediel_send_locks')
    .select('*')
    .eq('company_id', params.companyId)
    .limit(50)

  if (error) throw error

  const lockRows = Array.isArray(data) ? (data as unknown as Array<Record<string, unknown>>) : []
  const activeLock = lockRows.find((row) => lockIsActive(row) && lockMatchesEnvironment(row, params.environment))
  if (!activeLock) return null

  return clean(activeLock.locked_reason) ?? clean(activeLock.lock_key) ?? 'active_ediel_send_lock'
}

async function updateOutboxStatus(params: {
  outboxItemId: string
  sendAttemptId: string
  workerId: string
  payload: Database['public']['Tables']['ediel_outbox']['Update']
}): Promise<void> {
  // A stale claim can retain its attempt id after the sweeper marked delivery uncertain.
  const { data, error } = await supabaseService
    .from('ediel_outbox')
    .update(params.payload)
    .eq('id', params.outboxItemId)
    .eq('status', 'sending')
    .eq('locked_by', params.workerId)
    .eq('current_send_attempt_id', params.sendAttemptId)
    .select('id').maybeSingle()
  if (error) throw error
  if (!data) throw new Error('ediel_outbox_claim_lost_before_status_update')
}

export class EdielOutboxPreTransportProjectionError extends Error {
  constructor() { super('ediel_outbox_local_projection_held') }
}

export async function sendOutboxItem(params: {
  actorUserId: string
  outboxItemId: string
  smtpMimeMode?: string | null
  workerId?: string | null
  sendAttemptId?: string | null
  alreadyClaimed?: boolean
}): Promise<
  | { status: 'sent'; messageId: string | null; delivery: 'new_acceptance' | 'repaired_projection' }
  | { status: 'failed' | 'blocked' | 'delivery_uncertain'; messageId: string | null; error?: string | null; persistenceFailed?: boolean;
      /** OPS-1711-54: the transport accepted the message (verified) and only a local follow-up step failed. */
      transportVerified?: true
      releasedForPause?: true
      /** The mail server could not be reached. The row waits, and the run must not try the rest of the queue. */
      serverUnavailable?: true }
> {
  const workerId = clean(params.workerId) ?? `ediel-outbox-direct-${params.actorUserId}`
  let sendAttemptId = clean(params.sendAttemptId)
  let item: Record<string, unknown> | null = null

  if (params.alreadyClaimed) {
    const { data, error } = await supabaseService
      .from('ediel_outbox')
      .select('*')
      .eq('id', params.outboxItemId)
      .maybeSingle()
    if (error) throw error
    item = (data as Record<string, unknown> | null) ?? null
    if (!item) return { status: 'blocked', messageId: null, error: 'outbox_item_not_found' }
    const status = clean(item.status)
    const lockedBy = clean(item.locked_by)
    const lockedAt = Date.parse(clean(item.locked_at) ?? '')
    const currentAttempt = clean(item.current_send_attempt_id)
    sendAttemptId = sendAttemptId ?? currentAttempt
    if (status !== 'sending' || lockedBy !== workerId || sendAttemptId !== currentAttempt) {
      return { status: 'blocked', messageId: null, error: 'outbox_item_not_claimed_by_worker' }
    }
    // Internal lease bound matches claim_ediel_outbox_items' ten-minute
    // default. The SQL owner rechecks its own clock at prepare and entry.
    const observedAt = Date.now()
    if (!Number.isFinite(lockedAt) || lockedAt > observedAt || observedAt - lockedAt >= 10 * 60 * 1000) {
      return {status:'blocked',messageId:null,error:'ediel_outbox_worker_lease_expired'}
    }
  } else {
    const claimed = await claimEdielOutboxItem({
      outboxItemId: params.outboxItemId,
      workerId,
      actorUserId: params.actorUserId,
    })
    item = claimed as Record<string, unknown> | null
    sendAttemptId = clean(claimed?.current_send_attempt_id)
    if (!item) return { status: 'blocked', messageId: null, error: 'outbox_item_not_found_or_already_processing' }
  }

  if (!sendAttemptId) return { status: 'blocked', messageId: null, error: 'outbound_dispatch_worker_attempt_missing' }
  const edielMessageId = clean(item.ediel_message_id)
  if (!edielMessageId) {
    await updateOutboxStatus({
      outboxItemId: params.outboxItemId,
      sendAttemptId,
      workerId,
      payload: {
        status: 'blocked',
        last_error: 'outbox_item_missing_message',
        locked_at: null,
        locked_by: null,
        updated_by: params.actorUserId,
        updated_at: new Date().toISOString(),
      },
    })
    return { status: 'blocked', messageId: null, error: 'outbox_item_missing_message' }
  }

  const companyId = clean(item.company_id)
  const environment = clean(item.environment)
  if (!companyId) {
    await updateOutboxStatus({
      outboxItemId: params.outboxItemId, sendAttemptId, workerId,
      payload: { status: 'blocked_tenant_state', blocked_reason: 'missing_company_scope', blocked_at: new Date().toISOString(), locked_at: null, locked_by: null, updated_at: new Date().toISOString() },
    })
    return { status: 'blocked', messageId: null, error: 'missing_company_scope' }
  }
  const holdForReview = async (reason: string, denial?: ReturnType<typeof reviewDenial>['metadata']) => {
    await updateOutboxStatus({ outboxItemId: params.outboxItemId, sendAttemptId, workerId,
      payload: { status: 'blocked', last_error: reason, locked_at: null, locked_by: null,
        updated_by: params.actorUserId, updated_at: new Date().toISOString() } })
    await createInboundMailTask({
      companyId, taskType: 'ediel_outbox_reconciliation', priority: 'urgent',
      title: 'Kontrollera det stoppade Ediel-meddelandet',
      description: denial ? reason : 'Kontrollera sändningslåset, behörigheten och transportjournalen innan ett nytt försök görs.',
      metadata: { ...denial, sourceId: `ediel-outbox:${params.outboxItemId}`, edielMessageId, outboxId: params.outboxItemId, sendAttemptId },
      actorUserId: params.actorUserId,
    })
    return { status: 'blocked' as const, messageId: null, error: reason }
  }
  const releasePaused = () => releasePausedEdielClaim({
    companyId, outboxId: params.outboxItemId, workerId, attemptId: sendAttemptId,
    attempts: item.attempts, sendAttemptCount: item.send_attempt_count,
  })
  let productionTransport = false
  let missingCanonicalMessage = false
  let providerAccepted = false
  let cancelledBeforeEntry = false
  let attemptedMessage: Awaited<ReturnType<typeof getEdielMessageById>> | null = null
  let providerMessageId: string | null = null
  let reconciliationCustomerId: string | null = null

  try {
    const message = await getEdielMessageById(edielMessageId, { companyId })
    attemptedMessage = message
    reconciliationCustomerId = clean((message as { customer_id?: unknown } | null)?.customer_id)
    if (!message) {
      missingCanonicalMessage = true
      throw new Error('ediel_message_not_found')
    }
    if (message.company_id !== companyId || message.environment !== environment || !['test','production'].includes(String(environment))) {
      throw new Error('ediel_outbox_message_scope_mismatch')
    }
    // NY.03: en omköad rad sänds inte om motparten har svarat under tiden. Andra rader prövas som förut.
    const requeue = isRequeuedRow(item.payload)
      ? await settleEdielRequeue({ companyId, outboxId: params.outboxItemId, sendAttemptId, workerId }) : 'none'
    if (requeue === 'not_owned') throw new Error('ediel_outbox_claim_lost_before_status_update')
    if (requeue === 'stopped') return { status: 'blocked', messageId: null, error: REQUEUE_ANSWERED }
    const confirmedMissing = requeue === 'pending'
    const established = await readAcceptedEdielTransportProjection({ companyId, environment: message.environment,
      actorUserId: params.actorUserId, messageId: message.id })

    if (established) {
      providerAccepted = true
      providerMessageId = established.providerReceipt.messageId
      const repaired = await repairAcceptedEdielMessageProjection({ message, actorUserId: params.actorUserId, projection: established })
      const technicalSentAt = repaired.observedAt
      await projectSentEdielSourceState({
        message,
        sentAt: technicalSentAt,
        actorUserId: params.actorUserId,
      })
      await updateOutboxStatus({
        outboxItemId: params.outboxItemId,
        sendAttemptId,
        workerId,
        payload: {
          status: 'superseded',
          sent_at: technicalSentAt,
          last_error: 'Superseded: Ediel-meddelandet har redan tekniskt skickats.',
          locked_at: null,
          locked_by: null,
          updated_by: params.actorUserId,
          updated_at: new Date().toISOString(),
        },
      })
      return { status: 'sent', messageId: providerMessageId, delivery: 'repaired_projection' }
    }
    const cancelledProdat = cancelledOutboundProdat(message)
    // Motparten har bekräftat att filen saknas. Då är den tidigare sändningen inget hinder.
    if ((!confirmedMissing && ['provider_accepted','sent','delivered','acknowledged'].includes(String(message.status)))
      || (cancelledProdat && message.message_sent_at)) {
      await updateOutboxStatus({ outboxItemId: params.outboxItemId, sendAttemptId, workerId,
        payload: { status: 'blocked', last_error: 'ediel_historical_transport_receipt_unavailable', locked_at: null,
          locked_by: null, updated_by: params.actorUserId, updated_at: new Date().toISOString() } })
      return { status: 'blocked', messageId: null, error: 'ediel_historical_transport_receipt_unavailable' }
    }

    if (cancelledProdat) {
      cancelledBeforeEntry = true
      throw new Error(CANCELLED_PRODAT_TRANSPORT)
    }

    // NY.53, NY.58, NY.68: ett svar till motparten stoppas varken av bolagets status eller av sändningslåset.
    const isResponse = isPrescribedEdielResponse(message)
    const operation = isResponse ? 'ediel.response.send' : environment === 'production' ? 'ediel.production.send' : 'ediel.test.process'
    let tenantDecision = await getTenantOperationDecision(companyId, operation)
    const sendLockReason = tenantDecision.allowed && !isResponse
      ? await assertNoActiveSendLock({ companyId, environment, outboxItemId: params.outboxItemId }) : null
    if (sendLockReason && operation === 'ediel.production.send') {
      // Only a new, explicit pause decision qualifies for the confirmed restart list.
      const current = await getTenantOperationDecision(companyId, operation).catch(() => null)
      if (current?.allowed === false && isSharedOutboundPause(current.reason_code)) return releasePaused()
      if (current?.allowed === false && current.company_status === 'active'
        && current.production_status === 'paused' && current.reason_code === 'ediel_production_not_live') {
        tenantDecision = current
      }
    }
    if (!tenantDecision.allowed) {
      if (isSharedOutboundPause(tenantDecision.reason_code)) return releasePaused()
      await updateOutboxStatus({ outboxItemId: params.outboxItemId, sendAttemptId, workerId,
        payload: { status: 'blocked_tenant_state', blocked_reason: tenantDecision.reason_code, blocked_at: new Date().toISOString(),
          company_status_snapshot: tenantDecision.company_status, operation_decision_snapshot: tenantDecision,
          locked_at: null, locked_by: null, updated_at: new Date().toISOString() } })
      return { status: 'blocked', messageId: null, error: tenantDecision.reason_code }
    }
    if (sendLockReason) {
      // The lock reason is free text. Never persist it as the legacy auto-requeue marker.
      if (operation === 'ediel.production.send') return holdForReview('Sändningslåset kräver manuell granskning.')
      await updateOutboxStatus({ outboxItemId: params.outboxItemId, sendAttemptId, workerId,
        payload: { status: 'blocked', last_error: sendLockReason, locked_at: null, locked_by: null,
          updated_by: params.actorUserId, updated_at: new Date().toISOString() } })
      return { status: 'blocked', messageId: null, error: sendLockReason }
    }
    // The message may have waited while the mailbox was down. A closed send window is never passed by sending late.
    const stop = isResponse ? null : await ownSendStop(message)
    if (stop?.kind === 'deadline') throw new Error(stop.reason)
    // Whether the deadline applies could not be read. The row waits in the queue and is asked again; it is never failed for that.
    if (stop) {
      await updateOutboxStatus({ outboxItemId: params.outboxItemId, sendAttemptId, workerId,
        payload: { status: 'queued', last_error: stop.reason, locked_at: null, locked_by: null,
          updated_by: params.actorUserId, updated_at: new Date().toISOString() } })
      return { status: 'blocked', messageId: null, error: stop.reason }
    }
    // Steg 4: per-counterparty SMTP throttle. Receipts are exempt (30-minute
    // deadline). A throttled row is only delayed: it goes back to queued, the
    // database holds it for a short wait (5–120 s) and the ordinary queue takes
    // it up again. It is never dropped and never marked failed. An unreadable
    // bucket requeues the row the same way, without a recorded wait.
    let throttleReason: string | null = null
    // A prescribed response never reaches the bucket, so a missing receiver or
    // an RPC failure can never requeue a receipt past its 30-minute deadline.
    if (!isResponse) try {
      const throttle = await takeEdielSmtpToken(message, { outboxId: params.outboxItemId })
      if (!throttle.allowed) throttleReason = throttle.reason
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'ediel_smtp_throttle_unavailable'
      // A message without a throttle scope (no receiver) cannot be sent at all;
      // it continues to the route checks below, which block it with its real cause.
      if (reason !== 'ediel_smtp_throttle_scope_missing') throttleReason = reason
    }
    if (throttleReason) {
      await updateOutboxStatus({ outboxItemId: params.outboxItemId, sendAttemptId, workerId,
        payload: { status: 'queued', last_error: throttleReason, locked_at: null, locked_by: null,
          updated_by: params.actorUserId, updated_at: new Date().toISOString() } })
      return { status: 'blocked', messageId: null, error: throttleReason }
    }

    const routeContract = await evaluateEdielRouteContract(message)
    const readinessBlocker = routeContract.blocker ?? await getEdielOutboundReadinessBlocker(message)
    if (readinessBlocker) {
      const retry = readinessBlocker === DIRECTORY_UNAVAILABLE && await waitForCertificateDirectory(message, params.outboxItemId)
      await updateOutboxStatus({
        outboxItemId: params.outboxItemId,
        sendAttemptId,
        workerId,
        payload: {
          status: retry ? 'queued' : 'blocked',
          last_error: readinessBlocker,
          locked_at: null,
          locked_by: null,
          updated_by: params.actorUserId,
          updated_at: new Date().toISOString(),
        },
      })
      return { status: 'blocked', messageId: null, error: readinessBlocker }
    }
    await updateOutboxStatus({
      outboxItemId: params.outboxItemId,
      sendAttemptId,
      workerId,
      payload: {
        route_contract_fingerprint: routeContract.fingerprint,
        route_contract_snapshot: {
          route_id: routeContract.routeId,
          receiver_ediel_id: routeContract.receiverEdielId,
          receiver_subaddress: routeContract.receiverSubaddress,
          receiver_email: routeContract.receiverEmail,
          receiver_certificate_id: routeContract.certificateId,
          receiver_certificate_fingerprint: routeContract.certificateFingerprint,
          checks: routeContract.checks,
          evaluated_at: new Date().toISOString(),
        },
        updated_at: new Date().toISOString(),
      },
    })

    const transportDecision = await getTenantOperationDecision(companyId, operation)
    if (!transportDecision.allowed) {
      if (isSharedOutboundPause(transportDecision.reason_code)) return releasePaused()
      await updateOutboxStatus({
        outboxItemId: params.outboxItemId,
        sendAttemptId,
        workerId,
        payload: {
          status: 'blocked_tenant_state',
          blocked_reason: transportDecision.reason_code,
          blocked_at: new Date().toISOString(),
          company_status_snapshot: transportDecision.company_status,
          operation_decision_snapshot: transportDecision,
          locked_at: null,
          locked_by: null,
          updated_at: new Date().toISOString(),
        },
      })
      return { status: 'blocked', messageId: null, error: transportDecision.reason_code }
    }

    productionTransport = operation === 'ediel.production.send'
    const result = await sendEdielMessageViaSmtp(message, {
      actorUserId: params.actorUserId,
      smtpMimeMode: params.smtpMimeMode ?? null,
      ...(confirmedMissing ? { confirmedMissing } : {}),
      dispatchOwner: { kind: 'worker', outboxId: params.outboxItemId, sendAttemptId, workerId },
    })
    providerAccepted = true
    providerMessageId = result.messageId ?? null

    const persistedMessage = await getEdielMessageById(edielMessageId, { companyId })
    if (!persistedMessage || !['provider_accepted', 'sent', 'delivered', 'acknowledged'].includes(String(persistedMessage.status))) {
      throw new Error('ediel_post_send_canonical_message_not_persisted')
    }
    const technicalSentAt = result.dispatchObservedAt
    if (!technicalSentAt || !Number.isFinite(Date.parse(technicalSentAt))
      || !persistedMessage.message_sent_at || Date.parse(persistedMessage.message_sent_at) !== Date.parse(technicalSentAt)) {
      throw new Error('ediel_post_send_frozen_observation_clock_required')
    }
    await projectSentEdielSourceState({
      message: persistedMessage,
      sentAt: technicalSentAt,
      actorUserId: params.actorUserId,
    })

    await updateOutboxStatus({
      outboxItemId: params.outboxItemId,
      sendAttemptId,
      workerId,
      payload: {
        status: 'sent',
        sent_at: technicalSentAt,
        receiver_ediel_id: persistedMessage.receiver_ediel_id ?? null,
        receiver_subaddress: persistedMessage.receiver_sub_address ?? null,
        last_error: null,
        locked_at: null,
        locked_by: null,
        updated_by: params.actorUserId,
        updated_at: new Date().toISOString(),
      },
    })
    return { status: 'sent', messageId: providerMessageId, delivery: result.delivery }
  } catch (error) {
    if (!providerAccepted && error instanceof Error && isSharedOutboundPause(error) && !isSmtpDeliveryUncertain(error)) return releasePaused()
    if (!providerAccepted && isEdielWorkerFenceLost(error)) {
      // The journal rejected this claimant before SMTP. Leave the newer queue state intact.
      return { status: 'blocked', messageId: null, error: EDIEL_WORKER_FENCE_LOST }
    }
    if (!providerAccepted && error instanceof LocalTestTransportWaitError) {
      return { status: 'blocked', messageId: null, error: error.code }
    }
    // SQL observed the explicit 4xx and requeued the row with backoff in the same
    // transaction; the server did not take the message, so a later attempt is safe.
    if (!providerAccepted && error instanceof SmtpTransientRefusalWaitError) {
      return { status: 'blocked', messageId: null, error: error.code }
    }
    // Svaret kom efter den första kontrollen. Försöket är inte påbörjat, och raden avslutas utan fel eller ärende.
    if (!providerAccepted && isRequeueAnswered(error)
      && await settleEdielRequeue({ companyId, outboxId: params.outboxItemId, sendAttemptId, workerId }) === 'stopped') {
      return { status: 'blocked', messageId: null, error: REQUEUE_ANSWERED }
    }
    // NY.68: spärren för nya affärer sa nej före SMTP. Raden stannar med läsbar orsak och sänds inte om av sig själv.
    const newBusinessRefusal = providerAccepted ? null : edielNewBusinessRefusal(error)
    if (newBusinessRefusal) {
      await updateOutboxStatus({ outboxItemId: params.outboxItemId, sendAttemptId, workerId,
        payload: { status: 'blocked', last_error: newBusinessRefusal, locked_at: null, locked_by: null,
          updated_by: params.actorUserId, updated_at: new Date().toISOString() } })
      return { status: 'blocked', messageId: null, error: newBusinessRefusal }
    }
    // J10, J11: originalet skrivs inte om. Handläggaren får ett ärende och gör ett nytt underlag.
    const editionExpired = providerAccepted ? null : prodatEditionExpired(error)
    const errorMessage = editionExpired ?? describeOutboxError(error)
    // The directory failed in the transport's own check, before anything was sent: wait and try again as above.
    const directoryWait = !providerAccepted && !isSmtpDeliveryUncertain(error) && errorMessage === DIRECTORY_UNAVAILABLE && attemptedMessage
      ? await waitForCertificateDirectory(attemptedMessage, params.outboxItemId) : false

    const prodatCancelled = cancelledBeforeEntry || (attemptedMessage && isCancelledProdatTransport(error, attemptedMessage))
    const cancelled = prodatCancelled || isCancelledAperakTransport(error)
    const permanentRejection = error instanceof SmtpPermanentRejectionError && !(error instanceof SmtpMailboxRefusedError)
    if (!providerAccepted && sendAttemptId && environment && (cancelled || permanentRejection)) {
      const finalStatus = cancelled ? 'superseded' : 'failed'
      const lastError = prodatCancelled ? CANCELLED_PRODAT_TRANSPORT : cancelled ? CANCELLED_APERAK_TRANSPORT : errorMessage
      const updatedAt = new Date().toISOString()
      const { data: updated, error: updateError, status } = await supabaseService.from('ediel_outbox').update({
        status: finalStatus, last_error: lastError,
        locked_at: null, locked_by: null, updated_by: params.actorUserId, updated_at: updatedAt,
      }).eq('id', params.outboxItemId)
        .eq('company_id', companyId).eq('environment', environment).eq('ediel_message_id', edielMessageId)
        .eq('status', 'sending').eq('current_send_attempt_id', sendAttemptId).eq('locked_by', workerId)
        .is('sent_at', null).select('id').maybeSingle()
      const commitUncertain = status === 0 || (!updateError?.code && [502, 503, 504].includes(status))
      if (updateError && !commitUncertain) throw updateError

      if (updateError || !updated) {
        // A lost response can leave the exact disposition committed.
        // Match the old attempt and full outcome before acknowledging it.
        const { data: saved, error: readError } = await supabaseService
          .from('ediel_outbox').select('id')
          .eq('id', params.outboxItemId)
          .eq('company_id', companyId).eq('environment', environment).eq('ediel_message_id', edielMessageId)
          .eq('status', finalStatus).eq('current_send_attempt_id', sendAttemptId)
          .eq('last_error', lastError).is('sent_at', null)
          .is('locked_at', null).is('locked_by', null).maybeSingle()
        if (readError || !saved) throw updateError ?? readError ?? new Error('ediel_outbox_claim_lost_before_status_update')
      }
      return { status: cancelled ? 'blocked' : 'failed', messageId: null, error: lastError }
    }

    // The file has certainly not left us: a mailbox that does not work, or a fault that can pass by itself.
    let journalUncertain = false
    const neverCalled = error instanceof SmtpDeliveryUncertainError && error.smtpNeverCalled
    if (!providerAccepted && !directoryWait && (neverCalled || !isSmtpDeliveryUncertain(error))
      && (neverCalled || error instanceof SmtpMailboxRefusedError || error instanceof SmtpConfigurationError || error instanceof SmtpUnsentError || error instanceof SmtpCertificateRejectedBeforeSmtpError || isTemporaryFault(error))) {
      const retry = await retryUnsentOutboxItem({ companyId, outboxId: params.outboxItemId, sendAttemptId, workerId, error: errorMessage })
      if (retry.state === 'not_owned') throw new Error('ediel_outbox_claim_lost_before_status_update')
      if (retry.state === 'queued' || retry.state === 'blocked') {
        return { status: 'blocked', messageId: null, error: errorMessage, ...(retry.connection ? { serverUnavailable: true as const } : {}) }
      }
      if (retry.state === 'failed') return { status: 'failed', messageId: null, error: errorMessage }
      journalUncertain = retry.state === 'may_have_left'
    }

    if (providerAccepted || journalUncertain || isSmtpDeliveryUncertain(error)) {
      if (error instanceof SmtpDeliveryUncertainError) providerMessageId = error.smtpMessageId ?? providerMessageId
      try {
        await updateOutboxStatus({
          outboxItemId: params.outboxItemId,
          sendAttemptId,
          workerId,
          payload: {
            status: 'delivery_uncertain',
            last_error: `delivery_uncertain_after_smtp_send: ${errorMessage}`,
            locked_at: null,
            locked_by: null,
            updated_by: params.actorUserId,
            updated_at: new Date().toISOString(),
          },
        })
      } catch (uncertainError) {
        // The native wait can commit while its response is lost. Recover its
        // exact settled row without writing over the released or newer lease.
        if (error instanceof LocalTestTransportWaitUnconfirmedError && sendAttemptId && environment === 'test') {
          const waitCode = 'ediel_local_test_retry_wait'
          try {
            const { data, error: readError } = await supabaseService.from('ediel_outbox').select('id')
              .eq('id', params.outboxItemId).eq('company_id', companyId).eq('environment', 'test')
              .eq('ediel_message_id', edielMessageId).eq('current_send_attempt_id', sendAttemptId)
              .eq('status', 'queued').eq('last_error', waitCode).is('sent_at', null)
              .is('locked_at', null).is('locked_by', null).maybeSingle()
            if (!readError && data) return { status: 'blocked', messageId: null, error: waitCode }
          } catch { /* Preserve uncertainty when the read also fails. */ }
        }
        const uncertainMessage = describeOutboxError(uncertainError)
        return {
          status: 'delivery_uncertain',
          messageId: providerMessageId,
          persistenceFailed: true,
          error: `${errorMessage}; delivery_uncertain_persistence_failed: ${uncertainMessage}`,
        }
      }
      // OPS-1711-54: verified transport + local follow-up failure is its own, reconciled outcome (never retried).
      const transportVerified = providerAccepted && !(error instanceof SmtpDeliveryUncertainError)
      if (transportVerified) {
        await createInboundMailTask({
          companyId, customerId: reconciliationCustomerId, taskType: 'ediel_outbox_reconciliation', priority: 'urgent',
          title: 'Sändningen är verifierad men lokal uppföljning misslyckades: avstämning krävs',
          description: `Transporten tog emot meddelandet. Skicka inte om. Lokalt följdfel: ${errorMessage}`,
          metadata: { sourceId: `ediel-outbox:${params.outboxItemId}`, edielMessageId, outboxId: params.outboxItemId, sendAttemptId },
          actorUserId: params.actorUserId,
        }).catch(() => undefined)
      }
      return { status: 'delivery_uncertain', messageId: providerMessageId, error: errorMessage, ...(transportVerified ? { transportVerified: true as const } : {}) }
    }

    // Prepare may refuse either the actor or the production state with the same
    // 42501. A later pause cannot establish which one caused the refusal.
    if (productionTransport && error && errorCode(error) === '42501') {
      const denial = reviewDenial(Object.getOwnPropertyDescriptor(error, 'message')?.value)
      return holdForReview(denial.reason, denial.metadata)
    }
    try {
      await updateOutboxStatus({
        outboxItemId: params.outboxItemId,
        sendAttemptId,
        workerId,
        payload: {
          status: directoryWait ? 'queued' : 'failed',
          last_error: errorMessage,
          locked_at: null,
          locked_by: null,
          updated_by: params.actorUserId,
          updated_at: new Date().toISOString(),
        },
      })
    } catch (projectionError) {
      const rowConstraint = typeof projectionError === 'object' && projectionError !== null
        && 'code' in projectionError && projectionError.code === '23514'
      // Only a positive row-local defect before entry qualifies continuation.
      // The existing lease and any prior send evidence remain untouched.
      if (missingCanonicalMessage && rowConstraint) throw new EdielOutboxPreTransportProjectionError()
      throw projectionError
    }
    const editionReview = editionExpired ?? expiredQueuedProdat(attemptedMessage, error)
    if (editionReview) {
      await createInboundMailTask({
        companyId, customerId: reconciliationCustomerId, taskType: 'ediel_prodat_edition_expired', priority: 'urgent',
        title: 'Meddelandet sändes inte: PRODAT-utgåvan gäller inte längre',
        description: editionReview,
        metadata: {
          sourceId: attemptedMessage?.id ? `ediel-prodat:${edielMessageId}` : `ediel-outbox:${params.outboxItemId}`,
          edielMessageId, outboxId: params.outboxItemId, sendAttemptId,
        },
        actorUserId: params.actorUserId,
      }).catch((taskError) => console.error('[ediel] Ärendet om utgången PRODAT-utgåva kunde inte skapas.', { outboxItemId: params.outboxItemId, message: describeOutboxError(taskError) }))
    }
    return { status: directoryWait ? 'blocked' : 'failed', messageId: null, error: errorMessage }
  }
}
