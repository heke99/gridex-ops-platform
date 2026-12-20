import { createHash, randomUUID } from 'node:crypto'
import { getEmailProvider } from '@/lib/email/providers'
import type { EmailAttachment } from '@/lib/email/providers/types'
import { MANUAL_SENDER_AGENT_ROLE, isEdielReservedSender, resolveManualMailboxEnvironment, resolveManualOperationsMailbox, type ManualMailboxChannelType } from '@/lib/email/manualOperationsMailbox'
import {
  MANUAL_CONTACT_CHANNEL_TYPES,
  findGridOwnerManualContact,
  manualPoaIsCurrentlyValid,
  readPowerOfAttorneyForSend,
  isManualSupplierInformationRequest,
  readManualSupplierSendContext,
  isPartialManualSupplierReply,
  manualRequestStateIssue,
  readManualPoaBindingIssue,
  manualPoaPurposeIssue,
  verifyManualAttachments,
  type ManualSendIssue,
} from '@/lib/customer-operations/manualGridOwnerSendGuards'
import { getTenantOperationDecision } from '@/lib/tenant/operationPolicy'
import { assertPlatformSchemaReady } from '@/lib/platform/schemaReadiness'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'
import { readTenantCompanyIdentity } from '@/lib/customer-operations/requestMissingFacilityInformationCore'
import { CUSTOMER_PROCESSING_RESTRICTED, isOutboundItemProcessingRestricted } from '@/lib/gdpr/restriction'
import { poaMailEvidenceIssues, poaMailEvidenceFingerprint } from '@/lib/email/poaMailEvidence'
import { poaCoversFacility, poaFacilityUseEvidence } from '@/lib/customer-operations/poaFacilityCoverage'
import { buildPoaRecipientExtract, PoaRecipientExtractError, type PoaExtractRecipient } from '@/lib/customers/poaRecipientExtract'
import { buildPoaSigningEvidence, poaSigningEvidenceText, PoaSigningEvidenceError } from '@/lib/customers/poaSigningEvidence'
import { readPoaOriginal } from '@/lib/customers/poaDocuments'
import { manualEmailHtmlFromText } from '@/lib/email/manualGridOwnerTemplates'

type JsonRecord = Record<string, unknown>
const MAX_ATTEMPTS = 5
const STALE_SENDING_MINUTES = 15

export type ProcessManualEmailOutboxResult = {
  scanned: number
  claimed: number
  sent: number
  failed: number
  deliveryUncertain: number
  skipped: number
  errors: string[]
}

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function fairRows(rows: JsonRecord[], limit: number): JsonRecord[] {
  const byCompany = new Map<string, JsonRecord[]>()
  for (const row of rows) {
    const companyId = clean(row.company_id) ?? 'missing-company'
    byCompany.set(companyId, [...(byCompany.get(companyId) ?? []), row])
  }
  const result: JsonRecord[] = []
  while (result.length < limit && Array.from(byCompany.values()).some((queue) => queue.length > 0)) {
    for (const queue of byCompany.values()) {
      const next = queue.shift()
      if (next) result.push(next)
      if (result.length >= limit) break
    }
  }
  return result
}

function retryAt(attempts: number): string {
  const minutes = Math.min(12 * 60, 2 ** Math.max(0, attempts - 1) * 5)
  return new Date(Date.now() + minutes * 60_000).toISOString()
}

async function readRequest(companyId: string, requestId: string) {
  const { data, error } = await supabaseService
    .from('grid_owner_information_requests')
    .select('id,company_id,customer_id,customer_site_id,request_type,status,dispatch_status,metadata,parsed_payload')
    .eq('company_id', companyId)
    .eq('id', requestId)
    .maybeSingle()
  if (error) throw error
  return data as JsonRecord | null
}

async function advanceLinkedRequest(input: {
  companyId: string
  requestId: string | null
  outboxId: string
  providerMessageId: string | null
  followUpKind?: string | null
}) {
  if (!input.requestId) return
  const current = await readRequest(input.companyId, input.requestId)
  if (!current) throw new Error('Länkat nätägarärende saknas i samma tenant.')
  const now = new Date().toISOString()
  const baseMetadata = current.metadata && typeof current.metadata === 'object' ? current.metadata as JsonRecord : {}
  const requestUpdate = await supabaseService
    .from('grid_owner_information_requests')
    .update(input.followUpKind
      ? {
          // A reminder/escalation keeps the original sent_at so the follow-up
          // SLA keeps counting from the first request.
          status: isPartialManualSupplierReply(current) ? 'manual_response_received' : 'waiting_manual_response',
          dispatch_status: isPartialManualSupplierReply(current) ? 'response_received' : 'waiting_response',
          metadata: {
            ...baseMetadata,
            last_follow_up_kind: input.followUpKind,
            last_follow_up_outbox_id: input.outboxId,
            last_follow_up_provider_message_id: input.providerMessageId,
            last_follow_up_sent_at: now,
          },
          updated_at: now,
        }
      : {
          status: 'waiting_manual_response',
          dispatch_status: 'waiting_response',
          sent_at: now,
          metadata: {
            ...baseMetadata,
            manual_email_outbox_id: input.outboxId,
            manual_email_provider_message_id: input.providerMessageId,
            manual_email_sent_at: now,
          },
          updated_at: now,
        })
    .eq('company_id', input.companyId)
    .eq('id', input.requestId)
    .in('status', ['manual_email_queued', 'ready_to_send_manual_email', 'manual_email_sent', 'waiting_manual_response', ...(input.followUpKind && isPartialManualSupplierReply(current) ? ['manual_response_received'] : [])])
    .select('id')
  if (requestUpdate.error) throw requestUpdate.error
  if (!requestUpdate.data?.length) throw new Error('Nätägarärendet kunde inte flyttas till vänteläge.')

  const customerId = clean(current.customer_id)
  const siteId = clean(current.customer_site_id)
  const supplierInformation = isManualSupplierInformationRequest(current)
  const waitingMessage = supplierInformation ? 'Väntar på avtalsuppgifter från nuvarande elhandlare.' : 'Väntar på svar från nätägaren.'
  if (siteId) {
    const siteUpdate = await supabaseService
      .from('customer_sites')
      .update({ ...(supplierInformation ? {} : { facility_data_status: 'waiting_manual_response' }), next_action: waitingMessage, updated_at: now })
      .eq('company_id', input.companyId)
      .eq('id', siteId)
      .select('id')
    if (siteUpdate.error) throw siteUpdate.error
    if (!siteUpdate.data?.length) throw new Error('Anläggningen för nätägarärendet saknas i samma tenant.')
  }
  if (customerId) {
    const customerUpdate = await supabaseService
      .from('customers')
      .update({ next_action: waitingMessage, updated_at: now })
      .eq('company_id', input.companyId)
      .eq('id', customerId)
      .select('id')
    if (customerUpdate.error) throw customerUpdate.error
    if (!customerUpdate.data?.length) throw new Error('Kunden för nätägarärendet saknas i samma tenant.')
  }
  if (supplierInformation && clean(baseMetadata.customer_info_request_id)) {
    const cir = await supabaseService.from('customer_info_requests').update({ status: 'waiting_response', sent_at: now, updated_at: now })
      .eq('company_id', input.companyId).eq('customer_id', String(current.customer_id)).eq('id', String(baseMetadata.customer_info_request_id))
      .eq('verified_payload->>manual_supplier_request_id', String(current.id)).in('status', ['ready_to_send', 'sent', 'waiting_response']).select('id')
    if (cir.error) throw cir.error
  }
}

async function markLinkedRequestFailed(input: {
  companyId: string
  requestId: string | null
  errorCode: string
  message: string
  outboxId?: string | null
}) {
  if (!input.requestId) return
  const current = await readRequest(input.companyId, input.requestId)
  if (!current) return
  const now = new Date().toISOString()
  const baseMetadata = current.metadata && typeof current.metadata === 'object' ? current.metadata as JsonRecord : {}
  const previousStatus = String(current.status ?? '')
  const result = await supabaseService
    .from('grid_owner_information_requests')
    .update({
      status: 'needs_review',
      dispatch_status: 'failed',
      dispatch_error_code: input.errorCode,
      dispatch_error_message: input.message.slice(0, 500),
      // AVT-084: the documented re-queue restores exactly this state.
      metadata: { ...baseMetadata, manual_email_failed_at: now, manual_email_error_code: input.errorCode,
        manual_email_failed_previous_status: previousStatus, manual_email_failed_outbox_id: input.outboxId ?? null },
      updated_at: now,
    })
    .eq('company_id', input.companyId)
    .eq('id', input.requestId)
    .eq('status', previousStatus)
    .in('status', ['manual_email_queued', 'ready_to_send_manual_email', 'manual_email_sent', 'waiting_manual_response'])
    .select('id')
  if (result.error) throw result.error
}

async function recoverStaleManualSendingRows(companyId: string | null): Promise<void> {
  const now = new Date().toISOString()
  const cutoff = new Date(Date.now() - STALE_SENDING_MINUTES * 60_000).toISOString()
  let query = supabaseService
    .from('manual_email_outbox')
    .update({
      status: 'delivery_uncertain',
      delivery_status: 'delivery_uncertain',
      last_error: 'Providerleveransen måste kontrolleras innan nytt försök.',
      last_error_code: 'delivery_uncertain',
      delivery_uncertain_at: now,
      locked_at: null,
      locked_by: null,
      updated_at: now,
    })
    .eq('status', 'sending')
    .lt('locked_at', cutoff)
  if (companyId) query = query.eq('company_id', companyId)
  const { data, error } = await query.select('id,company_id,request_id')
  if (error) throw error
  for (const row of (data ?? []) as JsonRecord[]) {
    await markLinkedRequestFailed({
      companyId: String(row.company_id),
      requestId: clean(row.request_id),
      outboxId: clean(row.id),
      errorCode: 'delivery_uncertain',
      message: 'Det är oklart om e-postmeddelandet skickades. Kontrollera providerstatus före återköning.',
    })
  }
}

// AVT-084: a delivery_uncertain row is only re-queued on a documented
// operator decision. The provider check result, decision, actor and reason
// are written atomically onto the row together with a copy of the uncertain
// attempt, and the linked case returns to exactly the state it had before
// the uncertain attempt (or the re-queue is refused).
export const MANUAL_REQUEUE_CHECK_RESULTS = ['provider_has_no_record', 'provider_reports_not_delivered'] as const
export type ManualRequeueCheckResult = typeof MANUAL_REQUEUE_CHECK_RESULTS[number]

export async function requeueUncertainManualEmail(input: {
  outboxId: string
  companyId: string
  actorUserId: string
  checkResult?: string | null
  decision?: string | null
  reason?: string | null
}) {
  const actorUserId = clean(input.actorUserId)
  const checkResult = clean(input.checkResult)
  const reason = clean(input.reason)
  if (!actorUserId) return { ok: false as const, error: 'Granskande administratör saknas.' }
  if (!checkResult || !(MANUAL_REQUEUE_CHECK_RESULTS as readonly string[]).includes(checkResult)) {
    return { ok: false as const, error: 'Dokumenterat resultat av providerkontrollen saknas.' }
  }
  if (clean(input.decision) !== 'requeue') return { ok: false as const, error: 'Beslut om återköning saknas.' }
  if (!reason || reason.length < 10) return { ok: false as const, error: 'Ange en motivering (minst 10 tecken) för återköningen.' }

  const current = await tenantSelect(input.companyId, 'manual_email_outbox', '*')
    .eq('id', input.outboxId)
    .eq('status', 'delivery_uncertain')
    .maybeSingle()
  if (current.error) throw current.error
  const row = current.data as JsonRecord | null
  if (!row) return { ok: false as const, error: 'Utskicket är inte längre i osäkert leveransläge.' }
  if (clean(row.provider_message_id) && checkResult !== 'provider_reports_not_delivered') {
    return { ok: false as const, error: 'Providern har ett meddelande-ID för försöket. Återköning kräver att providern visar att det inte levererades.' }
  }
  const requestId = clean(row.request_id)
  const request = requestId ? await readRequest(input.companyId, requestId) : null
  const requestMetadata = jsonObject(request?.metadata) ?? {}
  const restoreStatus = clean(requestMetadata.manual_email_failed_previous_status)
  const followUp = Boolean(clean(jsonObject(row.recipient_resolution)?.follow_up_kind))
  const allowedRestore = followUp ? ['waiting_manual_response'] : ['manual_email_queued', 'ready_to_send_manual_email']
  if (!request || request.status !== 'needs_review' || clean(request.dispatch_error_code) !== 'delivery_uncertain'
    || clean(requestMetadata.manual_email_failed_outbox_id) !== input.outboxId || !restoreStatus || !allowedRestore.includes(restoreStatus)
    || jsonObject(requestMetadata.counterparty_reply)?.requires_review === true) {
    return { ok: false as const, error: 'Ärendet har ändrats sedan det osäkra försöket (svar, avbrott eller annan granskning). Hantera ärendet innan återköning.' }
  }

  const now = new Date().toISOString()
  const resolution = jsonObject(row.recipient_resolution) ?? {}
  const history = Array.isArray(resolution.requeue_history) ? resolution.requeue_history : []
  const decisionRecord = {
    actor_user_id: actorUserId, check_result: checkResult, decision: 'requeue', reason: reason.slice(0, 1000), decided_at: now,
    previous_attempt: {
      attempts: row.attempts ?? null, provider_message_id: row.provider_message_id ?? null, last_error: row.last_error ?? null,
      last_error_code: row.last_error_code ?? null, delivery_uncertain_at: row.delivery_uncertain_at ?? null,
      rfc_message_id: resolution.rfc_message_id ?? null, updated_at: row.updated_at ?? null,
    },
  }
  let requeue = supabaseService
    .from('manual_email_outbox')
    .update({
      status: 'queued',
      delivery_status: 'queued',
      last_error: null,
      last_error_code: null,
      delivery_uncertain_at: null,
      next_attempt_at: now,
      locked_at: null,
      locked_by: null,
      recipient_resolution: { ...resolution, requeue_history: [...history, decisionRecord] },
      updated_at: now,
    })
    .eq('company_id', input.companyId)
    .eq('id', input.outboxId)
    .eq('status', 'delivery_uncertain')
  requeue = clean(row.updated_at) ? requeue.eq('updated_at', String(row.updated_at)) : requeue.is('updated_at', null)
  const { data, error } = await requeue.select('id').maybeSingle()
  if (error) throw error
  if (!data) return { ok: false as const, error: 'Utskicket ändrades samtidigt. Läs om posten och granska igen.' }

  const restored = await tenantUpdate(input.companyId, 'grid_owner_information_requests', {
    status: restoreStatus,
    dispatch_status: restoreStatus === 'waiting_manual_response' ? 'waiting_response' : 'queued',
    dispatch_error_code: null,
    dispatch_error_message: null,
    metadata: { ...requestMetadata, manual_email_requeue: { outbox_id: input.outboxId, actor_user_id: actorUserId, check_result: checkResult, decided_at: now } },
    updated_at: now,
  })
    .eq('id', String(request.id))
    .eq('status', 'needs_review')
    .eq('metadata', JSON.stringify(requestMetadata))
    .select('id')
  if (restored.error || !restored.data?.length) {
    // Put the row back: without the restored case the worker would stop it.
    // AVT-083: the decision stays in the history, marked as undone, so the
    // log never shows a re-queue that did not take effect.
    const undoneAt = new Date().toISOString()
    const undoneDecision = { ...decisionRecord, undone: { at: undoneAt, reason: 'case_changed' } }
    const reverted = await tenantUpdate(input.companyId, 'manual_email_outbox', {
      status: 'delivery_uncertain', delivery_status: 'delivery_uncertain', delivery_uncertain_at: row.delivery_uncertain_at ?? now,
      last_error: row.last_error ?? null, last_error_code: row.last_error_code ?? 'delivery_uncertain', next_attempt_at: null,
      recipient_resolution: { ...resolution, requeue_history: [...history, undoneDecision] }, updated_at: undoneAt })
      .eq('id', input.outboxId).eq('status', 'queued').is('locked_by', null).select('id').maybeSingle()
    if (restored.error) throw restored.error
    if (reverted.error || !reverted.data) {
      // The row could not be put back (already claimed or a write error). The
      // case is not queued for sending, so the worker's final check stops it.
      return { ok: false as const, error: 'Ärendet ändrades samtidigt och utskicket kunde inte återställas till osäker leverans. Det skickas inte eftersom ärendet inte är köat; granska ärendet och utskicket igen.' }
    }
    return { ok: false as const, error: 'Ärendet ändrades samtidigt. Återköningen har ångrats; granska ärendet igen.' }
  }
  return { ok: true as const, outboxId: String(data.id), decision: decisionRecord }
}

// A send that must never be retried automatically (stale POA, removed
// contact, DB guard rejection). The row becomes terminal 'failed' and the
// linked request goes to needs_review with the reason code.
export class PermanentManualSendError extends Error {
  readonly code: string
  readonly detail: JsonRecord | null
  constructor(code: string, message: string, detail: JsonRecord | null = null) {
    super(message)
    this.name = 'PermanentManualSendError'
    this.code = code
    this.detail = detail
  }
}

function permanentFromIssue(issue: ManualSendIssue): PermanentManualSendError {
  return new PermanentManualSendError(issue.code, issue.message, issue.detail ?? null)
}

function isCheckViolation(error: unknown): boolean {
  const code = String((error as { code?: unknown } | null)?.code ?? '')
  const message = String((error as { message?: unknown } | null)?.message ?? '')
  return code === '23514' || /violates check constraint|manual_(?:facility|grid_owner)_outbox_requires/i.test(message)
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  const message = (error as { message?: unknown } | null)?.message
  return typeof message === 'string' ? message : String(error)
}

// After a terminal outcome the base64 POA PDF is no longer needed: a new send
// always builds a fresh outbox row and regenerates/downloads the PDF. Keep
// filename/type/kind plus sha256 and size as evidence of what was attached.
export function purgeAttachmentContent(value: unknown, purgedAt: string): JsonRecord[] {
  if (!Array.isArray(value)) return []
  return value.map((entry) => {
    const row = (entry && typeof entry === 'object' ? entry : {}) as JsonRecord
    const content = clean(row.content)
    if (!content) return row
    const bytes = Buffer.from(content, 'base64')
    const { content: _content, ...rest } = row
    void _content
    return {
      ...rest,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      size_bytes: bytes.length,
      content_purged_at: purgedAt,
    }
  })
}

// Stable per outbox row, so a retry of the same row reuses the same RFC
// Message-ID. Inbound replies carry it in In-Reply-To/References.
export function manualOutboxRfcMessageId(input: { outboxId: string; requestId: string | null; fromEmail: string }): string {
  const domain = input.fromEmail.split('@').pop()?.trim().toLowerCase() || 'gridex.invalid'
  const outboxHex = input.outboxId.replace(/-/g, '').toUpperCase()
  const requestHex = input.requestId ? input.requestId.replace(/-/g, '').toUpperCase() : null
  return requestHex ? `<GX-FIR-${requestHex}-${outboxHex}@${domain}>` : `<GX-MAIL-${outboxHex}@${domain}>`
}

// AVT-082: content fingerprint of one attempt. Recorded with the provider
// acceptance so the audit says exactly which version left the platform.
export function manualOutboxAttemptFingerprint(row: JsonRecord): string {
  const attachments = (Array.isArray(row.attachments) ? row.attachments : []).map((entry) => {
    const attachment = jsonObject(entry) ?? {}
    const content = clean(attachment.content)
    return {
      filename: attachment.filename ?? null, kind: attachment.kind ?? null, poa_id: attachment.poa_id ?? null,
      sha256: content ? createHash('sha256').update(Buffer.from(content, 'base64')).digest('hex') : attachment.sha256 ?? null,
    }
  })
  return createHash('sha256').update(JSON.stringify({
    from: row.from_email ?? null, reply_to: row.reply_to ?? null, to: row.to_email ?? null, subject: row.subject ?? null,
    html: row.body_html ?? null, text: row.body_text ?? null, attachments,
  })).digest('hex')
}

/**
 * Owner decision 2026-12-20, checked right before handover of a first send to
 * the grid owner: exactly one attachment, byte-identical to the archived
 * original read back now and matching its stored checksum; and the signing
 * evidence in the body, rebuilt now from the stored records, unchanged since
 * queueing. Any difference stops the send with a staff-visible reason.
 */
export async function manualGridOwnerFullPoaIssue(input: {
  companyId: string; poa: JsonRecord; row: JsonRecord; resolution: JsonRecord
  attachment: { content: string; sha256: string } | null
}): Promise<ManualSendIssue | null> {
  if (!input.attachment) {
    return { code: 'poa_attachment_count_invalid', message: 'Nätägaren ska alltid få hela fullmakten som bilaga. Utskicket stoppades.' }
  }
  const bytes = Buffer.from(input.attachment.content, 'base64')
  const original = await readPoaOriginal({ companyId: input.companyId, customerId: String(input.poa.customer_id ?? ''), powerOfAttorneyId: String(input.poa.id ?? '') })
  if (original.status !== 'verified' || !original.pdf.equals(bytes) || original.sha256 !== input.attachment.sha256
    || createHash('sha256').update(original.pdf).digest('hex') !== original.sha256) {
    return { code: 'poa_archive_bytes_mismatch', message: 'Bilagan är inte byte för byte samma fil som fullmaktens arkiverade original, eller arkivets kontrollsumma stämmer inte. Utskicket stoppades; kontrollera fullmaktens arkiv.',
      detail: { archive_status: original.status, archive_reason: 'reason' in original ? original.reason : null, attachment_sha256: input.attachment.sha256 } }
  }
  const queued = jsonObject(input.resolution.poa_signing_evidence)
  if (!queued) {
    return { code: 'poa_signing_evidence_missing', message: 'Utskicket saknar fullmaktens signeringsbevis (köat före ägarbeslutet 2026-12-20). Skapa om utskicket.' }
  }
  let current: ReturnType<typeof buildPoaSigningEvidence>
  try { current = buildPoaSigningEvidence(input.poa) } catch (error) {
    if (!(error instanceof PoaSigningEvidenceError)) throw error
    return { code: error.code, message: 'Fullmaktens signeringsbevis kunde inte läsas ur arkivet. Utskicket stoppades.' }
  }
  const text = poaSigningEvidenceText(current)
  const bodyText = String(input.row.body_text ?? '')
  if (current.evidence_sha256 !== queued.evidence_sha256 || current.document_sha256 !== input.attachment.sha256
    || !bodyText.includes(text) || String(input.row.body_html ?? '') !== manualEmailHtmlFromText(bodyText)) {
    return { code: 'poa_signing_evidence_mismatch', message: 'Signeringsbeviset i mejlet stämmer inte med fullmaktens lagrade bevis eller den bifogade filen. Utskicket stoppades; skapa om utskicket.',
      detail: { queued_evidence_sha256: clean(queued.evidence_sha256), current_evidence_sha256: current.evidence_sha256 } }
  }
  return null
}

/** The recipient a queued send goes to, for the per-recipient extract. */
export function manualPoaExtractRecipient(resolutionMode: string | null): PoaExtractRecipient | null {
  if (resolutionMode === 'real_grid_owner_contact') return 'grid_owner'
  if (resolutionMode === 'real_current_supplier_contact') return 'current_supplier'
  return null
}

/**
 * AVT-070/074: the evidence of the extract a recipient is entitled to, bound
 * to the archived original's checksum and the fullmakt's references. Returns
 * nothing for a send that is not to a grid owner or current supplier, and the
 * reason when no extract can be made (for example a capture without frozen
 * parties).
 */
export function manualPoaRecipientExtractEvidence(poa: JsonRecord, resolutionMode: string | null): JsonRecord {
  const recipient = manualPoaExtractRecipient(resolutionMode)
  if (!recipient) return {}
  const archive = jsonObject(jsonObject(poa.metadata)?.document_archive) ?? {}
  try {
    const extract = buildPoaRecipientExtract({ poa, recipient, originalSha256: String(archive.sha256 ?? '') })
    return { poa_recipient_extract: { recipient, schema: extract.schema, extract_sha256: extract.extract_sha256,
      original_sha256: extract.original_sha256, power_of_attorney_reference: extract.power_of_attorney_reference,
      verification_reference: extract.verification_reference, purposes: extract.purposes } }
  } catch (error) {
    const code = error instanceof PoaRecipientExtractError ? error.code : 'poa_extract_failed'
    return { poa_recipient_extract: { recipient, issue: code } }
  }
}

export function normalizeRfcMessageId(value: string): string {
  return value.replace(/^<|>$/g, '').trim().toLowerCase()
}

// AVT-081: the sender profile, from/reply-to, agent and environment are bound
// to the attempt at queueing and re-checked at handover. A changed or
// deactivated mailbox, another environment or another acting company stops
// the row instead of sending under a different identity.
const MAILBOX_CHANNEL_TYPES = new Set(['facility_information_request', 'supplier_switch_manual', 'power_of_attorney', 'ai_list', 'escalation'])

async function manualSenderBindingIssue(input: { companyId: string; row: JsonRecord; resolution: JsonRecord; environment: 'test' | 'production' }): Promise<ManualSendIssue | null> {
  const binding = jsonObject(input.resolution.sender_binding)
  const stop = (code: string, message: string, detail?: JsonRecord): ManualSendIssue => ({ code, message, ...(detail ? { detail } : {}) })
  if (!binding) return stop('sender_binding_missing', 'Utskicket saknar bunden avsändarprofil. Skapa om utskicket.')
  const from = clean(input.row.from_email)?.toLowerCase() ?? null
  const replyTo = clean(input.row.reply_to)?.toLowerCase() ?? null
  const channelType = clean(binding.channel_type)
  if (clean(binding.environment) !== input.environment) {
    return stop('sender_environment_changed', 'Utskicket köades i en annan miljö. Det skickas inte härifrån.', { bound: binding.environment ?? null, current: input.environment })
  }
  if (clean(binding.agent_company_id) !== input.companyId || (binding.agent_role != null && binding.agent_role !== MANUAL_SENDER_AGENT_ROLE)) {
    return stop('sender_agent_mismatch', 'Utskickets ombud är inte detta bolag. Utskicket stoppades.')
  }
  if (!from || clean(binding.from_email)?.toLowerCase() !== from || clean(binding.reply_to)?.toLowerCase() !== replyTo) {
    return stop('sender_binding_mismatch', 'Avsändare eller svarsadress ändrades efter köläggning. Utskicket stoppades.')
  }
  if (!channelType || !MAILBOX_CHANNEL_TYPES.has(channelType)) return stop('sender_binding_missing', 'Utskickets avsändarprofil saknar kanal. Skapa om utskicket.')
  const mailbox = await resolveManualOperationsMailbox({ companyId: input.companyId, channelType: channelType as ManualMailboxChannelType, environment: input.environment })
  if (!mailbox || mailbox.id !== clean(binding.mailbox_id) || mailbox.fromEmail.toLowerCase() !== from
    || (mailbox.replyToEmail ?? mailbox.fromEmail).toLowerCase() !== replyTo) {
    return stop('sender_profile_changed', 'Den verifierade avsändarbrevlådan har ändrats eller inaktiverats. Skapa om utskicket.')
  }
  // Same company reader and aliases as the queue producers.
  const { organizationNumber } = await readTenantCompanyIdentity(input.companyId)
  if (!organizationNumber || organizationNumber !== clean(binding.agent_organization_number)) {
    return stop('sender_agent_changed', 'Ombudets organisationsnummer har ändrats sedan utskicket köades. Skapa om utskicket.')
  }
  return null
}

async function readRequestForSend(companyId: string, requestId: string) {
  const { data, error } = await supabaseService
    .from('grid_owner_information_requests')
    .select('id,company_id,customer_id,customer_site_id,request_type,status,grid_owner_id,poa_id,requires_poa,recipient_email,recipient_contact_channel_id,metadata,parsed_payload')
    .eq('company_id', companyId)
    .eq('id', requestId)
    .maybeSingle()
  if (error) throw error
  return data as JsonRecord | null
}

function contactChannelTypeFor(row: JsonRecord, request: JsonRecord | null): string {
  const resolution = jsonObject(row.recipient_resolution)
  const metadata = jsonObject(request?.metadata)
  const candidate = clean(resolution?.contact_channel_type) ?? clean(metadata?.channel_type)
  return candidate && MANUAL_CONTACT_CHANNEL_TYPES.has(candidate) ? candidate : 'facility_information_request'
}

function jsonObject(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : null
}

async function markClaimedRowFailed(input: {
  companyId: string
  id: string
  workerId: string | null
  row: JsonRecord
  attempts: number
  errorCode: string
  message: string
  finalCheck?: JsonRecord | null
}) {
  const now = new Date().toISOString()
  let query = supabaseService
    .from('manual_email_outbox')
    .update({
      ...(input.finalCheck ? { recipient_resolution: { ...(jsonObject(input.row.recipient_resolution) ?? {}), final_check_failure: { ...input.finalCheck, at: now } } } : {}),
      status: 'failed',
      delivery_status: 'failed',
      attempts: input.attempts,
      last_error: input.message.slice(0, 500),
      last_error_code: input.errorCode,
      next_attempt_at: null,
      failed_at: now,
      attachments: purgeAttachmentContent(input.row.attachments, now),
      locked_at: null,
      locked_by: null,
      updated_at: now,
    })
    .eq('company_id', input.companyId)
    .eq('id', input.id)
  query = input.workerId ? query.eq('status', 'sending').eq('locked_by', input.workerId) : query.eq('status', 'queued')
  return query.select('id').maybeSingle()
}

export async function processManualEmailOutbox(input?: {
  companyId?: string | null
  limit?: number
}): Promise<ProcessManualEmailOutboxResult> {
  await assertPlatformSchemaReady()
  const companyFilter = clean(input?.companyId)
  const limit = Math.min(Math.max(Number(input?.limit ?? 25) || 25, 1), 100)
  const result: ProcessManualEmailOutboxResult = { scanned: 0, claimed: 0, sent: 0, failed: 0, deliveryUncertain: 0, skipped: 0, errors: [] }
  const workerId = `manual-email:${randomUUID()}`
  await recoverStaleManualSendingRows(companyFilter)

  let query = supabaseService
    .from('manual_email_outbox')
    .select('*')
    .eq('status', 'queued')
    .eq('external_delivery', true)
    .lte('next_attempt_at', new Date().toISOString())
    .order('queued_at', { ascending: true })
    .limit(companyFilter ? limit : Math.min(limit * 10, 1000))
  if (companyFilter) query = query.eq('company_id', companyFilter)
  const { data, error } = await query
  if (error) throw error
  const rows = companyFilter ? (data ?? []) as JsonRecord[] : fairRows((data ?? []) as JsonRecord[], limit)
  result.scanned = rows.length
  if (!rows.length) return result
  const provider = getEmailProvider()
  const environment = resolveManualMailboxEnvironment()

  for (const scanned of rows) {
    // AVT-082: the scan is only a candidate list. Everything sent below comes
    // from the row returned by the atomic reservation.
    let row: JsonRecord = scanned
    const id = String(row.id)
    const companyId = clean(row.company_id)
    if (!companyId) {
      result.skipped += 1
      result.errors.push(`claim ${id}: company_id saknas`)
      continue
    }
    const requestId = clean(row.request_id)
    let recipientResolution = jsonObject(row.recipient_resolution) ?? {}
    // A preview/test deployment may share the production database. It must
    // never send (or fail) a real grid-owner row: leave it queued untouched.
    if (['real_grid_owner_contact', 'real_current_supplier_contact'].includes(clean(recipientResolution.resolution_mode) ?? '') && environment !== 'production') {
      result.skipped += 1
      result.errors.push(`environment ${id}: manual_ops_environment_not_production`)
      continue
    }
    let providerAccepted = false
    let deliveryPersisted = false
    let providerMessageId: string | null = null
    let rfcMessageId: string | null = null
    try {
      const claimDecision = await getTenantOperationDecision(companyId, 'email.send')
      if (!claimDecision.allowed) {
        result.skipped += 1
        result.errors.push(`claim ${id}: ${claimDecision.reason_code}`)
        continue
      }
    } catch (decisionError) {
      result.skipped += 1
      result.errors.push(`claim ${id}: ${errorMessage(decisionError)}`)
      continue
    }

    const claim = await supabaseService
      .from('manual_email_outbox')
      .update({ status: 'sending', locked_at: new Date().toISOString(), locked_by: workerId, updated_at: new Date().toISOString() })
      .eq('company_id', companyId)
      .eq('id', id)
      .eq('status', 'queued')
      .eq('external_delivery', true)
      .select('*')
      .maybeSingle()
    if (claim.error) {
      const attempts = Number(row.attempts ?? 0) + 1
      const message = errorMessage(claim.error)
      if (isCheckViolation(claim.error) || attempts >= MAX_ATTEMPTS) {
        // The DB guard (e.g. site grid owner changed, owner unverified) rejects
        // 'sending'; writing 'queued' again would re-fire it forever. 'failed'
        // is terminal and allowed by the guard.
        const errorCode = isCheckViolation(claim.error) ? 'outbox_guard_rejected' : 'send_failed'
        const failed = await markClaimedRowFailed({ companyId, id, workerId: null, row, attempts, errorCode, message })
        if (failed.error) result.errors.push(`failure-update ${id}: ${failed.error.message}`)
        else if (!failed.data) result.errors.push(`failure-update ${id}: row_no_longer_queued`)
        await markLinkedRequestFailed({ companyId, requestId, errorCode, message, outboxId: id }).catch((linkedError) => {
          result.errors.push(`linked-request ${id}: ${errorMessage(linkedError)}`)
        })
        result.failed += 1
      } else {
        // Transient claim failure: persist the attempt without changing status.
        const retry = await supabaseService
          .from('manual_email_outbox')
          .update({ attempts, last_error: message.slice(0, 500), last_error_code: 'claim_retry', next_attempt_at: retryAt(attempts), updated_at: new Date().toISOString() })
          .eq('company_id', companyId)
          .eq('id', id)
          .eq('status', 'queued')
          .select('id')
          .maybeSingle()
        if (retry.error) result.errors.push(`failure-update ${id}: ${retry.error.message}`)
        result.skipped += 1
      }
      result.errors.push(`claim ${id}: ${message}`)
      continue
    }
    if (!claim.data) {
      result.skipped += 1
      continue
    }
    result.claimed += 1
    // Re-read: the reserved row is the version this attempt may send.
    row = claim.data as JsonRecord
    recipientResolution = jsonObject(row.recipient_resolution) ?? {}
    const reservedVersion = { reserved_updated_at: clean(row.updated_at), attempt_fingerprint: manualOutboxAttemptFingerprint(row) }

    try {
      let toEmail = clean(row.to_email)
      const actualRecipient = clean(row.actual_recipient_email)
      const fromEmail = clean(row.from_email)
      if (!toEmail || !actualRecipient || toEmail.toLowerCase() !== actualRecipient.toLowerCase() || !fromEmail) {
        throw new Error('Mottagare/avsändare är inte verifierad för extern leverans.')
      }
      if (await isEdielReservedSender(fromEmail)) throw new Error('Manuell e-post får inte skickas från Ediel-brevlådan.')

      const transportDecision = await getTenantOperationDecision(companyId, 'email.send')
      if (!transportDecision.allowed) {
        const blocked = await supabaseService
          .from('manual_email_outbox')
          .update({
            status: 'blocked_tenant_state',
            delivery_status: 'blocked_tenant_state',
            last_error: transportDecision.reason_code,
            last_error_code: 'blocked_tenant_state',
            blocked_reason: transportDecision.reason_code,
            blocked_at: new Date().toISOString(),
            company_status_snapshot: transportDecision.company_status,
            operation_decision_snapshot: transportDecision,
            locked_at: null,
            locked_by: null,
            updated_at: new Date().toISOString(),
          })
          .eq('company_id', companyId)
          .eq('id', id)
          .eq('status', 'sending')
          .eq('locked_by', workerId)
          .select('id')
          .maybeSingle()
        if (blocked.error) throw blocked.error
        if (!blocked.data) throw new Error('manual_email_claim_lost_before_tenant_block')
        result.skipped += 1
        result.errors.push(`transport ${id}: ${transportDecision.reason_code}`)
        continue
      }

      // GDPR art. 18: an e-mail to the grid owner about a restricted customer is
      // held right before the provider; lifting the restriction re-queues it
      // (20261203020080). A failed check throws and the row is retried.
      if (await isOutboundItemProcessingRestricted({ companyId, channel: 'manual_email_outbox', itemId: id })) {
        const held = await supabaseService
          .from('manual_email_outbox')
          .update({
            status: 'blocked_tenant_state',
            last_error: CUSTOMER_PROCESSING_RESTRICTED,
            last_error_code: CUSTOMER_PROCESSING_RESTRICTED,
            blocked_reason: CUSTOMER_PROCESSING_RESTRICTED,
            blocked_at: new Date().toISOString(),
            locked_at: null,
            locked_by: null,
            updated_at: new Date().toISOString(),
          })
          .eq('company_id', companyId)
          .eq('id', id)
          .eq('status', 'sending')
          .eq('locked_by', workerId)
          .select('id')
          .maybeSingle()
        if (held.error) throw held.error
        if (!held.data) throw new Error('manual_email_claim_lost_before_restriction_hold')
        result.skipped += 1
        result.errors.push(`restriction ${id}: ${CUSTOMER_PROCESSING_RESTRICTED}`)
        continue
      }

      // Final check right before handover (AVT-075..079). Every queued row is
      // bound to a case in this tenant; the case, its fullmakt, the fullmakt's
      // facility/customer/contract binding, its signed purpose and the exact
      // attachment bytes are re-read and compared now, never trusted from the
      // queue row. A contradiction stops the row and puts the case on review.
      const followUpKind = clean(recipientResolution.follow_up_kind)
      if (!requestId) throw new PermanentManualSendError('manual_request_missing', 'Utskicket saknar kopplat ärende. Utskicket stoppades.')
      const request = await readRequestForSend(companyId, requestId)
      if (request && clean(recipientResolution.resolution_mode) === 'real_current_supplier_contact' && !isManualSupplierInformationRequest(request)) {
        throw new PermanentManualSendError('supplier_request_missing', 'Handelsutskicket saknar ett korrekt bundet kundärende.')
      }
      const stateIssue = manualRequestStateIssue({ request, followUpKind, followUpReplySourceHash: clean(recipientResolution.follow_up_reply_source_hash) })
      if (stateIssue || !request) throw permanentFromIssue(stateIssue ?? { code: 'manual_request_missing', message: 'Det kopplade ärendet saknas.' })
      const senderIssue = await manualSenderBindingIssue({ companyId, row, resolution: recipientResolution, environment })
      if (senderIssue) throw permanentFromIssue(senderIssue)
      let validatedPoa: JsonRecord | null = null
      if (isManualSupplierInformationRequest(request)) {
        const supplierContext = await readManualSupplierSendContext({ companyId, request })
        if (!supplierContext) throw new PermanentManualSendError('supplier_authority_or_route_changed', 'Fullmakt, nuvarande elhandlare eller verifierad handelskontakt har ändrats. Utskicket stoppades.')
        validatedPoa = supplierContext.poa
        const contact = supplierContext.contact
        if (contact.email.toLowerCase() !== toEmail.toLowerCase()) {
          recipientResolution = { ...recipientResolution, selected_to_email: contact.email, actual_supplier_contact_email: contact.email,
            supplier_contact_id: contact.contactChannelId, recipient_changed_at_send: { previous_to_email: toEmail, current_to_email: contact.email, at: new Date().toISOString() } }
          const changed = await supabaseService.from('manual_email_outbox').update({ to_email: contact.email, actual_recipient_email: contact.email, recipient_resolution: recipientResolution, updated_at: new Date().toISOString() })
            .eq('company_id', companyId).eq('id', id).eq('status', 'sending').eq('locked_by', workerId).select('id').maybeSingle()
          if (changed.error) throw changed.error
          if (!changed.data) throw new Error('manual_email_claim_lost_before_supplier_recipient_update')
          const requestChanged = await supabaseService.from('grid_owner_information_requests').update({ recipient_email: contact.email, updated_at: new Date().toISOString() })
            .eq('company_id', companyId).eq('id', String(request.id)).select('id')
          if (requestChanged.error) throw requestChanged.error
          toEmail = contact.email
        }
      }
      const poaId = clean(request.poa_id)
      if (!poaId) throw new PermanentManualSendError('poa_missing', 'Fullmakt saknas på ärendet. Utskicket stoppades.')
      const poa = await readPowerOfAttorneyForSend({ companyId, poaId })
      if (!poa || !manualPoaIsCurrentlyValid(poa) || (validatedPoa && clean(validatedPoa.id) !== poaId)) {
        throw new PermanentManualSendError(
          'poa_not_valid',
          'Fullmakten är inte längre giltig (återkallad, ersatt, utgången eller ännu inte giltig). Utskicket stoppades.',
        )
      }
      validatedPoa = poa
      const bindingIssue = await readManualPoaBindingIssue({ companyId, request, poa })
      if (bindingIssue) throw permanentFromIssue(bindingIssue)
      // Owner decision 2026-12-19: a customer-wide fullmakt may serve several
      // facilities, but each send is for the one facility of its case. The
      // queued evidence must name this case's facility and fullmakt, and the
      // send records the coverage verified now.
      const coverage = poaCoversFacility(poa, { companyId, customerId: clean(request.customer_id), siteId: clean(request.customer_site_id) })
      const queuedUse = recipientResolution.poa_facility_use && typeof recipientResolution.poa_facility_use === 'object'
        ? recipientResolution.poa_facility_use as JsonRecord : null
      if (!coverage.ok || (queuedUse && (clean(queuedUse.customer_site_id)?.toLowerCase() !== clean(request.customer_site_id)?.toLowerCase()
        || clean(queuedUse.poa_id)?.toLowerCase() !== poaId.toLowerCase()))) {
        throw new PermanentManualSendError('poa_facility_use_mismatch', 'Utskickets fullmaktsunderlag gäller en annan anläggning eller fullmakt än ärendet. Utskicket stoppades.')
      }
      recipientResolution = { ...recipientResolution, poa_facility_use: poaFacilityUseEvidence({ poa, coverage: coverage.coverage,
        customerSiteId: String(request.customer_site_id), meteringPointId: clean(request.metering_point_id) }) }
      const purposeIssue = manualPoaPurposeIssue({ request, poa })
      if (purposeIssue) throw permanentFromIssue(purposeIssue)

      // Re-resolve the real grid-owner recipient: a contact change after
      // queueing must not send to the old address.
      const gridOwnerId = clean(request?.grid_owner_id)
      if (request && gridOwnerId && clean(recipientResolution.resolution_mode) === 'real_grid_owner_contact') {
        const channelType = contactChannelTypeFor(row, request)
        const contact = await findGridOwnerManualContact({ companyId, gridOwnerId, channelType })
        if (!contact) {
          throw new PermanentManualSendError('grid_owner_contact_missing', 'Nätägarens verifierade kontaktväg saknas vid utskick. Utskicket stoppades.')
        }
        if (contact.email.toLowerCase() !== toEmail.toLowerCase()) {
          const previous = toEmail
          recipientResolution = {
            ...recipientResolution,
            selected_to_email: contact.email,
            actual_grid_owner_contact_email: contact.email,
            contact_source_id: contact.contactChannelId,
            contact_source: contact.source,
            recipient_contact_channel_id: contact.contactChannelId,
            recipient_changed_at_send: { previous_to_email: previous, current_to_email: contact.email, at: new Date().toISOString() },
          }
          const changed = await supabaseService
            .from('manual_email_outbox')
            .update({ to_email: contact.email, actual_recipient_email: contact.email, recipient_resolution: recipientResolution, updated_at: new Date().toISOString() })
            .eq('company_id', companyId)
            .eq('id', id)
            .eq('status', 'sending')
            .eq('locked_by', workerId)
            .select('id')
            .maybeSingle()
          if (changed.error) throw changed.error
          if (!changed.data) throw new Error('manual_email_claim_lost_before_recipient_update')
          const requestChanged = await supabaseService
            .from('grid_owner_information_requests')
            .update({ recipient_email: contact.email, recipient_contact_channel_id: contact.contactChannelId, updated_at: new Date().toISOString() })
            .eq('company_id', companyId)
            .eq('id', String(request.id))
            .select('id')
          if (requestChanged.error) throw requestChanged.error
          console.info('[manual-email-outbox] recipient re-resolved at send time', { outboxId: id, requestId, contactChannelId: contact.contactChannelId })
          toEmail = contact.email
        } else if (contact.contactChannelId && clean(request.recipient_contact_channel_id) !== contact.contactChannelId) {
          const requestChanged = await supabaseService
            .from('grid_owner_information_requests')
            .update({ recipient_contact_channel_id: contact.contactChannelId, updated_at: new Date().toISOString() })
            .eq('company_id', companyId)
            .eq('id', String(request.id))
            .select('id')
          if (requestChanged.error) throw requestChanged.error
        }
      }

      const evidenceIssues = poaMailEvidenceIssues(validatedPoa)
      if (evidenceIssues.length) throw new PermanentManualSendError(evidenceIssues[0].code, evidenceIssues[0].message)
      const toGridOwner = !isManualSupplierInformationRequest(request)
      const verifiedAttachments = verifyManualAttachments({
        attachments: row.attachments,
        followUpKind,
        poa: validatedPoa,
        expectedEvidenceFingerprint: poaMailEvidenceFingerprint(validatedPoa),
        followUpCarriesFullPoa: toGridOwner,
      })
      if (!verifiedAttachments.ok) throw permanentFromIssue(verifiedAttachments.issue)
      // Owner decision 2026-12-20: every send to the grid owner (first send,
      // reminder and escalation) carries the whole archived fullmakt, byte for
      // byte, and its signing evidence.
      if (toGridOwner) {
        const gridOwnerIssue = await manualGridOwnerFullPoaIssue({ companyId, poa: validatedPoa, row, resolution: recipientResolution,
          attachment: verifiedAttachments.attachments[0] ?? null })
        if (gridOwnerIssue) throw permanentFromIssue(gridOwnerIssue)
        // Audit of the disclosure: what of the signing evidence went to whom.
        recipientResolution = { ...recipientResolution, poa_signing_evidence_disclosure: {
          recipient: 'grid_owner', to_email: toEmail, grid_owner_id: clean(request.grid_owner_id), poa_id: clean(validatedPoa.id),
          evidence_sha256: clean(jsonObject(recipientResolution.poa_signing_evidence)?.evidence_sha256),
          document_sha256: verifiedAttachments.attachments[0]?.sha256 ?? null,
          raw_ip_disclosed: Boolean(clean(jsonObject(jsonObject(recipientResolution.poa_signing_evidence)?.ip_evidence)?.address)),
          masked_identity_disclosed: Boolean(clean(jsonObject(recipientResolution.poa_signing_evidence)?.signer_identity_masked)),
          follow_up_kind: followUpKind, checked_at: new Date().toISOString() } }
      }
      // AVT-070/074: which extract of the signed original this recipient is
      // entitled to, bound to the original's checksum. Recorded with the send;
      // it never stops a send that passed every check above.
      recipientResolution = { ...recipientResolution, ...manualPoaRecipientExtractEvidence(validatedPoa, clean(recipientResolution.resolution_mode)) }
      if (verifiedAttachments.attachments.length) {
        // Evidence without content: which exact file was handed over.
        console.info('[manual-email-outbox] attachment verified before handover', {
          outboxId: id, requestId, sha256: verifiedAttachments.attachments.map((attachment) => attachment.sha256),
        })
      }
      rfcMessageId = manualOutboxRfcMessageId({ outboxId: id, requestId, fromEmail })
      const sent = await provider.sendEmail({
        from: fromEmail,
        to: toEmail,
        replyTo: clean(row.reply_to) ?? undefined,
        subject: String(row.subject ?? ''),
        html: String(row.body_html ?? ''),
        text: clean(row.body_text) ?? undefined,
        attachments: verifiedAttachments.attachments.map(({ filename, content, contentType }) => ({ filename, content, contentType }) as EmailAttachment),
        // The provider key is bound to the actual recipient: after a contact
        // change at send time Resend must not return the earlier send.
        idempotencyKey: (() => {
          const base = clean(row.provider_idempotency_key) ?? clean(row.idempotency_key)
          if (!base) return undefined
          return recipientResolution.recipient_changed_at_send
            ? `${base}:to:${createHash('sha256').update(toEmail.toLowerCase()).digest('hex').slice(0, 16)}`
            : base
        })(),
        headers: { 'Message-ID': rfcMessageId },
      })
      providerMessageId = clean(sent.providerMessageId)
      if (!providerMessageId) throw new Error('E-postprovidern returnerade inget meddelande-ID.')
      providerAccepted = true

      const sentAt = new Date().toISOString()
      const sentUpdate = await supabaseService
        .from('manual_email_outbox')
        .update({
          status: 'sent', delivery_status: 'sent', provider_message_id: providerMessageId,
          sent_at: sentAt, attempts: Number(row.attempts ?? 0) + 1,
          last_error: null, last_error_code: null, delivery_uncertain_at: null,
          attachments: purgeAttachmentContent(row.attachments, sentAt),
          recipient_resolution: { ...recipientResolution, rfc_message_id: normalizeRfcMessageId(rfcMessageId), rfc_message_id_header: rfcMessageId, sent_version: reservedVersion },
          locked_at: null, locked_by: null, updated_at: sentAt,
        })
        .eq('company_id', companyId)
        .eq('id', id)
        .eq('status', 'sending')
        .eq('locked_by', workerId)
        .select('id')
      if (sentUpdate.error) throw sentUpdate.error
      if (!sentUpdate.data?.length) throw new Error('Skickad e-post kunde inte slutmarkeras atomiskt.')
      deliveryPersisted = true

      // Resend events that arrived before the message id was stored are kept
      // unprocessed; apply them now. Never fails the already persisted send.
      try {
        const { replayPendingResendEventsForMessage } = await import('@/lib/email/resendWebhookEvents')
        await replayPendingResendEventsForMessage(providerMessageId)
      } catch (replayError) {
        result.errors.push(`pending-provider-events ${id}: ${errorMessage(replayError)}`)
      }

      try {
        await advanceLinkedRequest({
          companyId,
          requestId,
          outboxId: id,
          providerMessageId,
          followUpKind: clean(recipientResolution.follow_up_kind),
        })
      } catch (linkedError) {
        const linkedMessage = errorMessage(linkedError)
        result.errors.push(`linked-request-after-send ${id}: ${linkedMessage}`)
        await markLinkedRequestFailed({
          companyId,
          requestId,
          outboxId: id,
          errorCode: 'post_send_projection_failed',
          message: `E-postmeddelandet skickades men det länkade ärendet kunde inte uppdateras: ${linkedMessage}`,
        }).catch((error) => {
          result.errors.push(`linked-request-recovery ${id}: ${errorMessage(error)}`)
        })
      }
      result.sent += 1
    } catch (sendError) {
      const attempts = Number(row.attempts ?? 0) + 1
      const message = errorMessage(sendError)

      if (providerAccepted && !deliveryPersisted) {
        const uncertainUpdate = await supabaseService
          .from('manual_email_outbox')
          .update({
            status: 'delivery_uncertain',
            delivery_status: 'delivery_uncertain',
            provider_message_id: providerMessageId,
            attempts,
            last_error: `delivery_uncertain_after_provider_acceptance: ${message}`.slice(0, 500),
            last_error_code: 'delivery_uncertain',
            delivery_uncertain_at: new Date().toISOString(),
            next_attempt_at: null,
            recipient_resolution: rfcMessageId
              ? { ...recipientResolution, rfc_message_id: normalizeRfcMessageId(rfcMessageId), rfc_message_id_header: rfcMessageId }
              : recipientResolution,
            locked_at: null,
            locked_by: null,
            updated_at: new Date().toISOString(),
          })
          .eq('company_id', companyId)
          .eq('id', id)
          .eq('status', 'sending')
          .eq('locked_by', workerId)
          .select('id')
          .maybeSingle()
        if (uncertainUpdate.error) {
          result.errors.push(`delivery-uncertain-update ${id}: ${uncertainUpdate.error.message}`)
        } else if (!uncertainUpdate.data) {
          result.errors.push(`delivery-uncertain-update ${id}: claim_lost_before_uncertain_persistence`)
        }
        await markLinkedRequestFailed({
          companyId,
          requestId,
          outboxId: id,
          errorCode: 'delivery_uncertain',
          message: 'E-postprovidern accepterade utskicket men lokal slutstatus kunde inte bekräftas. Kontrollera providerstatus före återköning.',
        }).catch((error) => {
          result.errors.push(`linked-request ${id}: ${errorMessage(error)}`)
        })
        result.deliveryUncertain += 1
        result.errors.push(`send ${id}: delivery_uncertain: ${message}`)
        continue
      }

      const permanentCode = sendError instanceof PermanentManualSendError
        ? sendError.code
        : isCheckViolation(sendError) ? 'outbox_guard_rejected' : null
      const permanentlyFailed = Boolean(permanentCode) || attempts >= MAX_ATTEMPTS || /inte verifierad|Ediel-brevlådan|fryst/i.test(message)
      const errorCode = permanentCode ?? (permanentlyFailed ? 'send_failed' : 'send_retry')
      const finalCheck = sendError instanceof PermanentManualSendError
        ? { code: sendError.code, ...(sendError.detail ? { detail: sendError.detail } : {}) }
        : null
      if (finalCheck?.detail) console.warn('[manual-email-outbox] final check stopped send', { outboxId: id, requestId, ...finalCheck })
      let failureUpdate = permanentlyFailed
        ? await markClaimedRowFailed({ companyId, id, workerId, row: { ...row, recipient_resolution: recipientResolution }, attempts, errorCode, message, finalCheck })
        : await supabaseService
          .from('manual_email_outbox')
          .update({
            status: 'queued',
            delivery_status: 'queued',
            attempts,
            last_error: message.slice(0, 500),
            last_error_code: errorCode,
            next_attempt_at: retryAt(attempts),
            locked_at: null,
            locked_by: null,
            updated_at: new Date().toISOString(),
          })
          .eq('company_id', companyId)
          .eq('id', id)
          .eq('status', 'sending')
          .eq('locked_by', workerId)
          .select('id')
          .maybeSingle()
      let terminal = permanentlyFailed
      let terminalCode = errorCode
      if (!permanentlyFailed && failureUpdate.error && isCheckViolation(failureUpdate.error)) {
        // Re-queueing re-fires the site/owner guard: this row can never be
        // sent, so dead-letter it instead of looping forever.
        terminal = true
        terminalCode = 'outbox_guard_rejected'
        failureUpdate = await markClaimedRowFailed({ companyId, id, workerId, row, attempts, errorCode: terminalCode, message: errorMessage(failureUpdate.error) })
      }
      if (failureUpdate.error) result.errors.push(`failure-update ${id}: ${failureUpdate.error.message}`)
      else if (!failureUpdate.data) result.errors.push(`failure-update ${id}: claim_lost_before_failure_persistence`)
      if (terminal) {
        await markLinkedRequestFailed({ companyId, requestId, errorCode: terminalCode, message, outboxId: id }).catch((error) => {
          result.errors.push(`linked-request ${id}: ${errorMessage(error)}`)
        })
      }
      result.failed += 1
      result.errors.push(`send ${id}: ${message}`)
    }
  }
  return result
}
