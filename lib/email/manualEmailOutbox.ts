import { isSharedOutboundPause } from '@/lib/platform/sharedOutboundPause'
import { mailReplyThread } from '@/lib/email/mailReplyThread'
import { createHash, randomUUID } from 'node:crypto'
import { getEmailProvider } from '@/lib/email/providers'
import { EmailProviderRefusedError } from './providers/refusal'
import { EmailProviderBeforeRequestError } from '@/lib/email/providers/resendProvider'
import { guardFacilityAddress, manualFacilityIssue, manualFacilityRequest, SITE_ADDRESS_REVIEW } from '@/lib/customer-operations/manualFacilityAddress'
import type { EmailAttachment } from '@/lib/email/providers/types'
import { isEdielReservedSender, resolveManualMailboxEnvironment } from '@/lib/email/manualOperationsMailbox'
import {
  MANUAL_CONTACT_CHANNEL_TYPES,
  inspectManualRequestOutbox,
  isManualFacilityFollowUp,
  findGridOwnerManualContact,
  manualPoaAllowsRequest,
  readPowerOfAttorneyForSend,
  isManualSupplierInformationRequest,
  readManualSupplierSendContext,
  isPartialManualSupplierReply,
} from '@/lib/customer-operations/manualGridOwnerSendGuards'
import { getTenantOperationDecision } from '@/lib/tenant/operationPolicy'
import { assertPlatformSchemaReady } from '@/lib/platform/schemaReadiness'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect, tenantUpdate, type TenantUpdateQuery } from '@/lib/supabase/tenantQuery'
import { CUSTOMER_PROCESSING_RESTRICTED, isOutboundItemProcessingRestricted } from '@/lib/gdpr/restriction'
import { poaMailEvidenceIssues, poaMailEvidenceFingerprint } from '@/lib/email/poaMailEvidence'
import { poaCaptureSource } from '@/lib/customers/poaReadiness'
import { ACCESS_CODE_KIND, NEW_LINK_KIND, gridOwnerMailIssue, withMailSecret } from '@/lib/grid-owners/secureLink'

type JsonRecord = Record<string, unknown>
const MAX_ATTEMPTS = 5
const STALE_SENDING_MINUTES = 15
const PROVIDER_SEND_TIMEOUT_MS = 60_000 // resendProvider.ts, SEND_TIMEOUT_MS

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

function toAttachments(value: unknown): EmailAttachment[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    const row = entry as JsonRecord
    const filename = clean(row.filename)
    const content = clean(row.content)
    if (!filename || !content) return []
    return [{ filename, content, contentType: clean(row.contentType) ?? clean(row.content_type) ?? null } as EmailAttachment]
  })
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
    .select('id,company_id,customer_id,customer_site_id,request_type,channel,grid_owner_id,site_address_hash,created_at,status,dispatch_status,dispatch_error_code,last_error_code,metadata,parsed_payload,updated_at')
    .eq('company_id', companyId)
    .eq('id', requestId)
    .maybeSingle()
  if (error) throw error
  return data as JsonRecord | null
}

// A requeue saves the reviewed attempt in the outbox before replacing the
// provider receipt. Only the most recent approval on this row can release
// the corresponding delivery hold. Unrelated or unbound reviews stay open.
function latestApproval(row: JsonRecord | null): string | null {
  const history = row?.reviewed_delivery_attempts
  return Array.isArray(history) ? clean(jsonObject(history.at(-1))?.delivery_review_id) : null
}

function isReviewedDelivery(current: JsonRecord, outboxId: string, reviewId: string | null): boolean {
  const meta = jsonObject(current.metadata)
  // The facility lookup can restate this hold while the row is uncertain,
  // or find it queued after approval. It cannot approve a different hold.
  const reasonMatches = current.last_error_code == null ||
    (current.last_error_code === 'manual_email_delivery_uncertain' && meta?.blocked_reason === current.last_error_code)
  return Boolean(reviewId && ['needs_review', 'manual_email_queued'].includes(String(current.status)) &&
    current.dispatch_status === 'failed' && current.dispatch_error_code === 'delivery_uncertain' && reasonMatches &&
    meta?.manual_email_error_code === 'delivery_uncertain' && meta.manual_email_review_id === reviewId &&
    meta.manual_email_review_outbox_id === outboxId && meta.delivery_failed !== true &&
    jsonObject(meta.counterparty_reply)?.requires_review !== true)
}

const DISPATCH_LINKS = [
  'manual_email_outbox_id', 'manual_email_provider_message_id', 'manual_email_sent_at',
  'last_follow_up_outbox_id', 'last_follow_up_provider_message_id', 'last_follow_up_sent_at',
]
const REVIEW_LINKS = ['manual_email_review_id', 'manual_email_review_outbox_id']

function guardRequestVersion(update: TenantUpdateQuery, request: JsonRecord, reviewed: boolean) {
  let guarded = guardFacilityAddress(update.eq('status', request.status), request)
  if (request.updated_at) guarded = guarded.eq('updated_at', request.updated_at)
  const meta = jsonObject(request.metadata) ?? {}
  for (const key of [...DISPATCH_LINKS, ...REVIEW_LINKS]) {
    const column = `metadata->>${key}`
    guarded = meta[key] == null ? guarded.is(column, null) : guarded.eq(column, meta[key])
  }
  const reminder = jsonObject(meta.last_follow_up)?.outbox_id
  guarded = reminder == null ? guarded.is('metadata->last_follow_up->>outbox_id', null)
    : guarded.eq('metadata->last_follow_up->>outbox_id', reminder)
  if (reviewed) {
    guarded = guarded.eq('dispatch_status', 'failed').eq('dispatch_error_code', 'delivery_uncertain')
      .eq('metadata->>manual_email_error_code', 'delivery_uncertain')
    guarded = request.last_error_code == null ? guarded.is('last_error_code', null)
      : guarded.eq('last_error_code', request.last_error_code).eq('metadata->>blocked_reason', request.last_error_code)
    const reply = jsonObject(meta.counterparty_reply)?.requires_review
    guarded = reply == null ? guarded.is('metadata->counterparty_reply->>requires_review', null)
      : guarded.eq('metadata->counterparty_reply->>requires_review', String(reply))
    guarded = meta.delivery_failed == null ? guarded.is('metadata->>delivery_failed', null)
      : guarded.eq('metadata->>delivery_failed', String(meta.delivery_failed))
  }
  return guarded
}

// Read the projection versions before transport. A decision entered while
// the provider is responding must not be overwritten when the receipt lands.
async function readProjectionVersion(companyId: string, table: 'customer_sites' | 'customers', id: unknown) {
  if (!id) return null
  const columns = table === 'customer_sites' ? 'id,customer_id,facility_data_status,updated_at' : 'id,updated_at'
  const result = await tenantSelect(companyId, table, columns).eq('id', id).maybeSingle()
  if (result.error) throw result.error
  return result.data as unknown as JsonRecord | null
}

async function advanceLinkedRequest(input: {
  companyId: string
  requestId: string | null
  outboxId: string
  providerMessageId: string | null
  followUpKind?: string | null
  approvedReviewId: string | null
  requestAtSend: JsonRecord | null
  siteAtSend: JsonRecord | null
  customerAtSend: JsonRecord | null
}, retries = 2): Promise<void> {
  if (!input.requestId) return
  const current = await readRequest(input.companyId, input.requestId)
  if (!current) throw new Error('Länkat nätägarärende saknas i samma tenant.')
  const now = new Date().toISOString()
  const baseMetadata = { ...jsonObject(current.metadata) }
  const previous = jsonObject(input.requestAtSend?.metadata)
  // A concurrent reply or another dispatch owns its own decision. A simple
  // schedule or note change can be merged on a fresh version of this request.
  if (DISPATCH_LINKS.some(key => previous?.[key] !== baseMetadata[key])) return
  if (current.customer_site_id !== input.requestAtSend?.customer_site_id || current.customer_id !== input.requestAtSend?.customer_id) return
  const reviewed = isReviewedDelivery(current, input.outboxId, input.approvedReviewId)
  // The original hold may have been projected while the approved attempt
  // was already in transport. Its exact ID still identifies the review.
  if (!reviewed && (current.status === 'needs_review' || REVIEW_LINKS.some(key => previous?.[key] !== baseMetadata[key]))) return
  if (reviewed) {
    const others = await tenantSelect(input.companyId, 'manual_email_outbox', 'id')
      .eq('request_id', input.requestId).eq('status', 'delivery_uncertain').limit(1)
    if (others.error) throw others.error
    if (others.data?.length) return
    if (baseMetadata.blocked_reason === 'manual_email_delivery_uncertain') delete baseMetadata.blocked_reason
    delete baseMetadata.manual_email_error_code
    delete baseMetadata.manual_email_review_id
    delete baseMetadata.manual_email_review_outbox_id
  }
  const dispatch = supabaseService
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
          ...(reviewed ? { dispatch_error_code: null, dispatch_error_message: null } : {}),
          ...(reviewed && current.last_error_code === 'manual_email_delivery_uncertain'
            ? { last_error_code: null, last_error_message: null } : {}),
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
    .in('status', ['manual_email_queued', 'ready_to_send_manual_email', 'manual_email_sent', 'waiting_manual_response',
      ...(reviewed ? ['needs_review'] : []), ...(input.followUpKind && isPartialManualSupplierReply(current) ? ['manual_response_received'] : [])])
  const requestUpdate = await guardRequestVersion(dispatch, current, reviewed).select('id')
  if (requestUpdate.error) throw requestUpdate.error
  if (!requestUpdate.data?.length && retries) return advanceLinkedRequest(input, retries - 1)
  if (!requestUpdate.data?.length) throw new Error('Nätägarärendet kunde inte flyttas till vänteläge.')

  // Mätvärden för en period säger inget om anläggningens uppgifter. Kund och anläggning lämnas orörda.
  if (current.request_type === 'metering_values_request') return

  const customerId = clean(current.customer_id)
  const siteId = clean(current.customer_site_id)
  const supplierInformation = isManualSupplierInformationRequest(current)
  const waitingMessage = supplierInformation ? 'Väntar på avtalsuppgifter från nuvarande elhandlare.' : 'Väntar på svar från nätägaren.'
  if (siteId || customerId) {
    const linked = await readRequest(input.companyId, input.requestId)
    const meta = jsonObject(linked?.metadata)
    const key = input.followUpKind ? 'last_follow_up' : 'manual_email'
    if (!linked || linked.customer_site_id !== current.customer_site_id || linked.customer_id !== current.customer_id ||
        !(linked.status === 'waiting_manual_response' || (input.followUpKind && isPartialManualSupplierReply(linked))) ||
        meta?.[`${key}_outbox_id`] !== input.outboxId || meta?.[`${key}_provider_message_id`] !== input.providerMessageId ||
        meta?.[`${key}_sent_at`] !== now) return
  }
  let siteChanged = false
  if (siteId) {
    const site = input.siteAtSend
    if (!site || (site.customer_id && customerId && site.customer_id !== customerId)) throw new Error('Anläggningen för nätägarärendet saknas i samma tenant.')
    let update = tenantUpdate(input.companyId, 'customer_sites', {
      ...(supplierInformation ? {} : { facility_data_status: 'waiting_manual_response' }), next_action: waitingMessage, updated_at: now,
    }).eq('id', siteId)
    if (site.customer_id) update = update.eq('customer_id', site.customer_id)
    if (site.updated_at) update = update.eq('updated_at', site.updated_at)
    if (site.facility_data_status) update = update.eq('facility_data_status', site.facility_data_status)
    const siteUpdate = await update.select('id')
    if (siteUpdate.error) throw siteUpdate.error
    siteChanged = !siteUpdate.data?.length
  }
  if (customerId && !siteChanged) {
    const customer = input.customerAtSend
    if (!customer) throw new Error('Kunden för nätägarärendet saknas i samma tenant.')
    // The site trigger can already have refreshed the customer's summary.
    // Keep that summary or any newer operator decision on a version conflict.
    let update = tenantUpdate(input.companyId, 'customers', { next_action: waitingMessage, updated_at: now }).eq('id', customerId)
    if (customer.updated_at) update = update.eq('updated_at', customer.updated_at)
    const customerUpdate = await update.select('id')
    if (customerUpdate.error) throw customerUpdate.error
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
  uncertain?: { id: string; reviewId: string | null }
  priorReceiptRequest?: JsonRecord | null
}) {
  if (!input.requestId) return
  if (input.priorReceiptRequest) {
    // The earlier receipt and any error linking it still belong to the
    // original send. Only return this queued request to contact review.
    const queued = input.priorReceiptRequest
    if (queued.status !== 'manual_email_queued') return
    const hold = tenantUpdate(input.companyId, 'grid_owner_information_requests', {
      status: 'needs_review', dispatch_status: 'failed',
      last_error_code: input.errorCode, last_error_message: input.message, updated_at: new Date().toISOString(),
    }).eq('id', input.requestId)
    const result = await guardRequestVersion(hold, queued, false).select('id')
    if (result.error) throw result.error
    return
  }
  const current = await readRequest(input.companyId, input.requestId)
  if (!current) return
  let reviewed = false
  if (input.uncertain) {
    // A reviewer can approve a new attempt before this worker reports the
    // previous one. Verify the outbox after reading the linked request.
    const { id, reviewId } = input.uncertain
    if (!reviewId) return
    const active = await tenantSelect(input.companyId, 'manual_email_outbox', 'id,reviewed_delivery_attempts')
      .eq('id', id).eq('request_id', input.requestId)
      .eq('status', 'delivery_uncertain').eq('delivery_review_id', reviewId).maybeSingle()
    if (active.error) throw active.error
    if (!active.data) return
    reviewed = isReviewedDelivery(current, id, latestApproval(active.data as unknown as JsonRecord))
  }
  const now = new Date().toISOString()
  const baseMetadata = current.metadata && typeof current.metadata === 'object' ? current.metadata as JsonRecord : {}
  const dispatch = supabaseService
    .from('grid_owner_information_requests')
    .update({
      status: 'needs_review',
      dispatch_status: 'failed',
      dispatch_error_code: input.errorCode,
      dispatch_error_message: input.message.slice(0, 500),
      metadata: {
        ...baseMetadata, manual_email_failed_at: now, manual_email_error_code: input.errorCode,
        ...(input.uncertain ? { manual_email_review_outbox_id: input.uncertain.id, manual_email_review_id: input.uncertain.reviewId } : {}),
      },
      updated_at: now,
    })
    .eq('company_id', input.companyId)
    .eq('id', input.requestId)
    .in('status', ['manual_email_queued', 'ready_to_send_manual_email', 'manual_email_sent', 'waiting_manual_response',
      ...(reviewed ? ['needs_review'] : [])])
  const result = await guardRequestVersion(dispatch, current, reviewed).select('id')
  if (result.error) throw result.error
}

/** Koden och en ny länk hör till en begäran som redan är skickad. De ändrar aldrig ärendets läge. */
function isAccessMail(resolution: unknown): boolean {
  return [ACCESS_CODE_KIND, NEW_LINK_KIND].includes(clean(jsonObject(resolution)?.follow_up_kind) ?? '')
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
  const { data, error } = await query.select('id,company_id,request_id,delivery_review_id,recipient_resolution')
  if (error) throw error
  for (const row of (data ?? []) as JsonRecord[]) {
    if (isAccessMail(row.recipient_resolution)) continue
    await markLinkedRequestFailed({
      companyId: String(row.company_id),
      requestId: clean(row.request_id),
      errorCode: 'delivery_uncertain',
      uncertain: { id: String(row.id), reviewId: clean(row.delivery_review_id) },
      message: 'Det är oklart om e-postmeddelandet skickades. Kontrollera providerstatus före återköning.',
    })
  }
}

export async function requeueUncertainManualEmail(input: {
  outboxId: string
  companyId: string
  actorUserId: string
  reviewedEmailAttemptId: string | null
}) {
  const now = new Date().toISOString()
  const reviewed = input.reviewedEmailAttemptId
  const pending = await tenantSelect(input.companyId, 'manual_email_outbox',
    'id,request_id,idempotency_key,delivery_review_id,recipient_resolution,attachments,stale_reason:recipient_resolution->>stale_reason')
    .eq('id', input.outboxId).eq('status', 'delivery_uncertain').maybeSingle()
  if (pending.error) throw pending.error
  const queue = pending.data as JsonRecord | null
  const changed = { ok: false as const, error: 'Transportförsöket har ändrats. Ladda om och granska det nya utfallet.' }
  if (!queue || (queue.delivery_review_id ?? null) !== reviewed) return changed
  const requestId = clean(queue.request_id)
  if (requestId) {
    const request = await readRequest(input.companyId, requestId)
    if (!request) return changed
    const issue = await manualFacilityIssue(input.companyId, request, { queue })
    const old = isManualSupplierInformationRequest(request) ? null : gridOwnerMailIssue(queue, request.request_type)
    if (issue || old) return { ok: false as const, error: (issue ?? old)!.message }
  }
  const update = supabaseService
    .from('manual_email_outbox')
    .update({
      status: 'queued',
      delivery_status: 'queued',
      delivery_reviewed_by: input.actorUserId,
      last_error: null,
      last_error_code: null,
      delivery_uncertain_at: null,
      next_attempt_at: now,
      locked_at: null,
      locked_by: null,
      updated_at: now,
    })
    .eq('company_id', input.companyId)
    .eq('id', input.outboxId)
    .eq('status', 'delivery_uncertain')
  const linked = requestId ? update.eq('request_id', requestId) : update.is('request_id', null)
  const guarded = reviewed === null ? linked.is('delivery_review_id', null) : linked.eq('delivery_review_id', reviewed)
  const { data, error } = await guarded.select('id').maybeSingle()
  if (error) throw error
  if (!data) return changed
  return { ok: true as const, outboxId: String(data.id) }
}

// A send that must never be retried automatically (stale POA, removed
// contact, DB guard rejection). The row becomes terminal 'failed' and the
// linked request goes to needs_review with the reason code.
export class PermanentManualSendError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'PermanentManualSendError'
    this.code = code
  }
}

/** AVT-078: avsändaren ska vara godkänd för bolaget även när mejlet skickas, inte bara när det köades. */
async function senderStillApproved(companyId: string, fromEmail: string, replyTo: string | null): Promise<boolean> {
  // unscoped: plattformens gemensamma brevlåda saknar bolag. Filtret nedan tar bara den och bolagets egna.
  const { data, error } = await tenantDb(companyId).unscoped().from('manual_communication_mailboxes').select('from_email,reply_to_email')
    .eq('is_active', true).eq('is_verified', true).eq('environment', resolveManualMailboxEnvironment())
    .or(`company_id.is.null,company_id.eq.${companyId}`)
  if (error) throw error
  const same = (left: unknown, right: string) => clean(left)?.toLowerCase() === right.toLowerCase()
  return ((data ?? []) as JsonRecord[]).some((mailbox) => same(mailbox.from_email, fromEmail)
    && (!replyTo || same(mailbox.reply_to_email ?? mailbox.from_email, replyTo)))
}

export function archivedPoaSha256(poa: JsonRecord): string | null {
  return clean(jsonObject(jsonObject(poa.metadata)?.document_archive)?.sha256)
    ?? /\/fullmakt-([a-f0-9]{64})\.pdf$/.exec(clean(poa.document_path) ?? '')?.[1] ?? null
}

/** Mejl till nätägare har länk i stället för bilaga. Länken måste avse samma fullmakt och samma arkiverade fil som när mejlet skrevs. */
function poaLinkIssue(row: JsonRecord, poa: JsonRecord): string | null {
  const resolution = jsonObject(row.recipient_resolution)
  if (['reply', ACCESS_CODE_KIND].includes(clean(resolution?.follow_up_kind) ?? '')) return null
  const link = jsonObject(resolution?.secure_link)
  return link && link.poa_id === poa.id && link.poa_evidence_fingerprint === poaMailEvidenceFingerprint(poa) && link.document_sha256 === archivedPoaSha256(poa)
    ? null : 'Länken i mejlet avser ett annat eller äldre fullmaktsunderlag. Skapa om utskicket med den aktuella fullmakten.'
}

/** AVT-077, AVT-081: ett första utskick har exakt en fullmakt, och den är samma fil som arkivet. En uppföljning har ingen. */
function poaAttachmentIssue(attachments: JsonRecord[], poa: JsonRecord, followUp: boolean): string | null {
  if (followUp) return attachments.length ? 'En uppföljning ska skickas utan fullmakt. Skapa om uppföljningen.' : null
  if (attachments.length !== 1) return attachments.length
    ? 'Mejlet har mer än en fullmakt bifogad. Skapa om utskicket.' : 'Fullmakten saknas i mejlet. Skapa om utskicket.'
  const archived = archivedPoaSha256(poa)
  const content = createHash('sha256').update(Buffer.from(clean(attachments[0].content) ?? '', 'base64')).digest('hex')
  return archived === content ? null : 'Den bifogade fullmakten är inte samma fil som den arkiverade. Skapa om utskicket.'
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

export function normalizeRfcMessageId(value: string): string {
  return value.replace(/^<|>$/g, '').trim().toLowerCase()
}

async function readRequestForSend(companyId: string, requestId: string) {
  const { data, error } = await supabaseService
    .from('grid_owner_information_requests')
    .select('id,company_id,customer_id,customer_site_id,request_type,channel,site_address_hash,created_at,last_error_code,status,grid_owner_id,poa_id,requires_poa,recipient_email,recipient_contact_channel_id,metadata,parsed_payload,updated_at')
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
}) {
  const now = new Date().toISOString()
  let query = supabaseService
    .from('manual_email_outbox')
    .update({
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

// A retry approved before reviewed_delivery_attempts existed can carry the
// only copy of an earlier receipt. Keep its technical ID on the same row,
// never as the current receipt or as evidence that a review was approved.
function retainLegacyReceipts(resolution: JsonRecord, claim: JsonRecord, current: string | null) {
  const prior = resolution.legacy_provider_message_ids
  const ids = new Set(Array.isArray(prior) ? prior : [])
  if (claim.provider_message_id) ids.add(claim.provider_message_id)
  if (current) ids.delete(current)
  if (Array.isArray(claim.reviewed_delivery_attempts)) {
    for (const attempt of claim.reviewed_delivery_attempts) ids.delete(jsonObject(attempt)?.provider_message_id)
  }
  const result = { ...resolution }
  if (ids.size) result.legacy_provider_message_ids = [...ids]
  else if (Array.isArray(prior)) delete result.legacy_provider_message_ids
  return result
}

function guardAcceptance(update: TenantUpdateQuery, claim: JsonRecord) {
  let guarded = update.eq('locked_at', claim.locked_at)
  for (const key of ['attempts', 'provider_message_id', 'provider_idempotency_key', 'delivery_status', 'last_error_code']) {
    guarded = claim[key] == null ? guarded.is(key, null) : guarded.eq(key, claim[key])
  }
  return guarded
}

// gridex_commit_customer_site_address cancels both queued and sending rows.
// Only the latter retain this worker's reservation. The provider may already
// have accepted that attempt. Keep the address decision on the request and
// store the receipt only on the exact invalidated outbox row.
const ADDRESS_INVALIDATION = 'Begäran ogiltigförklarades eftersom anläggningsadressen ändrades.'

async function saveAddressInvalidatedOutcome(
  companyId: string, id: string, workerId: string, claim: JsonRecord, recipient: string, outcome: JsonRecord,
) {
  if (!claim.request_id || !claim.locked_at || !claim.idempotency_key || claim.locked_by !== workerId) return null
  // Compare the destination locally, keeping it out of the filter URL.
  const current = await tenantSelect(companyId, 'manual_email_outbox', 'to_email,actual_recipient_email,updated_at')
    .eq('id', id).eq('request_id', claim.request_id).eq('status', 'failed')
    .eq('locked_by', workerId).eq('locked_at', claim.locked_at).eq('last_error', ADDRESS_INVALIDATION).maybeSingle()
  if (current.error) throw current.error
  const row = current.data as unknown as JsonRecord | null
  if (!row?.updated_at || clean(row.to_email) !== recipient ||
      clean(row.actual_recipient_email)?.toLowerCase() !== recipient.toLowerCase()) return null

  const update = tenantUpdate(companyId, 'manual_email_outbox', {
    ...outcome, last_error_code: 'site_address_changed', next_attempt_at: null,
    recipient_resolution: { ...jsonObject(outcome.recipient_resolution), stale_reason: 'site_address_changed' },
  }).eq('id', id).eq('request_id', claim.request_id).eq('external_delivery', true)
    .eq('status', 'failed').eq('last_error', ADDRESS_INVALIDATION).eq('updated_at', row.updated_at)
    .eq('locked_by', workerId).eq('idempotency_key', claim.idempotency_key).is('sent_at', null)
  const saved = await guardAcceptance(update, claim).select('id,delivery_review_id').maybeSingle()
  if (saved.error) throw saved.error
  return saved.data as JsonRecord | null
}

// A transport result may only complete this worker's attempt. When the
// database reply is lost, prove what was stored before trying the fallback.
// The provider call is deliberately outside this bounded write retry.
async function storeManualOutcome(input: {
  companyId: string
  id: string
  workerId: string
  claim: JsonRecord
  recipient: string
  attempts: number
  providerMessageId: string | null
  recipientResolution: JsonRecord
  attachments: unknown
}) {
  const { companyId, id, workerId, attempts, providerMessageId } = input
  const at = new Date().toISOString()
  const receipt = {
    provider_message_id: providerMessageId, attempts,
    recipient_resolution: retainLegacyReceipts(input.recipientResolution, input.claim, providerMessageId),
    locked_at: null, locked_by: null, updated_at: at,
  }
  const sent = providerMessageId ? {
    status: 'sent', delivery_status: 'sent', sent_at: at, delivery_uncertain_at: null,
    attachments: purgeAttachmentContent(input.attachments, at),
  } : null
  const write = async (values: JsonRecord) => {
    const update = tenantUpdate(companyId, 'manual_email_outbox', { ...receipt, ...values })
      .eq('id', id).eq('status', 'sending').eq('locked_by', workerId)
    const stored = await guardAcceptance(update, input.claim).select('id,delivery_review_id').maybeSingle()
    if (stored.error) throw stored.error
    return stored.data as JsonRecord | null
  }
  const readBack = async () => {
    const query = tenantSelect(companyId, 'manual_email_outbox',
      'status,sent_at,delivery_uncertain_at,delivery_review_id,stale_reason:recipient_resolution->>stale_reason')
      .eq('id', id).eq('attempts', attempts)
    const row = await (providerMessageId ? query.eq('provider_message_id', providerMessageId) : query.is('provider_message_id', null)).maybeSingle()
    if (row.error) throw row.error
    const value = row.data as unknown as JsonRecord | null
    if (providerMessageId && value?.status === 'sent' && Date.parse(String(value.sent_at)) === Date.parse(at)) {
      return { status: 'sent', providerMessageId, addressRecovery: value.stale_reason === 'site_address_changed' } as const
    }
    if (value?.status === 'delivery_uncertain' && Date.parse(String(value.delivery_uncertain_at)) === Date.parse(at)) {
      return { status: 'delivery_uncertain', message, reviewId: clean(value.delivery_review_id) } as const
    }
    return null
  }

  let message = 'Det är oklart om e-postmeddelandet skickades. Kontrollera leveransen före ett nytt försök.'
  let canWrite = true
  if (sent && providerMessageId) {
    message = 'Skickad e-post kunde inte slutmarkeras atomiskt.'
    try {
      if (await write({ ...sent, last_error: null, last_error_code: null })) return { status: 'sent', providerMessageId, addressRecovery: false } as const
      canWrite = false
    } catch (error) {
      message = errorMessage(error)
    }
  }
  const uncertain = {
    status: 'delivery_uncertain', delivery_status: 'delivery_uncertain',
    last_error: providerMessageId ? `delivery_uncertain_after_provider_acceptance: ${message}`.slice(0, 500) : message,
    last_error_code: 'delivery_uncertain', delivery_uncertain_at: at, next_attempt_at: null,
  }
  let failure = 'claim_lost_before_uncertain_persistence'
  for (const delay of [0, 100, 300, 600]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay))
    try {
      const confirmed = await readBack()
      if (confirmed) return confirmed
    } catch (error) {
      failure = errorMessage(error)
      if (!canWrite) continue
    }
    try {
      if (canWrite) {
        const saved = await write(uncertain)
        if (saved) return { status: 'delivery_uncertain', message, reviewId: clean(saved.delivery_review_id) } as const
        canWrite = false
        failure = 'claim_lost_before_uncertain_persistence'
      }
      // Zero rows ends normal writes. Only a proven address cancellation
      // with the original lock can still record this transport outcome.
      const saved = await saveAddressInvalidatedOutcome(companyId, id, workerId, input.claim, input.recipient, { ...receipt, ...(sent ?? uncertain) })
      if (saved) {
        if (providerMessageId) return { status: 'sent', providerMessageId, addressRecovery: true } as const
        return { status: 'delivery_uncertain', message, reviewId: clean(saved.delivery_review_id) } as const
      }
      break
    } catch (error) {
      failure = errorMessage(error)
    }
  }
  const confirmed = await readBack().catch(() => null)
  if (confirmed) return confirmed
  throw new Error(failure)
}

// OPS-047: så många gånger får urvalet göras om när bara stoppade bolag låg först i kön.
const MAX_STOPPED_COMPANY_ROUNDS = 20

export async function processManualEmailOutbox(input?: {
  companyId?: string | null
  limit?: number
  /** Bara den här raden. Används för engångskoden som nätägaren väntar på. */
  outboxId?: string
}): Promise<ProcessManualEmailOutboxResult> {
  await assertPlatformSchemaReady()
  await recoverStaleManualSendingRows(clean(input?.companyId))
  const stopped = new Set<string>()
  let total: ProcessManualEmailOutboxResult | null = null
  for (let round = 0; round < MAX_STOPPED_COMPANY_ROUNDS; round += 1) {
    const known = stopped.size
    const { result, full } = await processManualBatch(input, stopped)
    total = total ? {
      scanned: total.scanned + result.scanned, claimed: total.claimed + result.claimed, sent: total.sent + result.sent,
      failed: total.failed + result.failed, deliveryUncertain: total.deliveryUncertain + result.deliveryUncertain,
      skipped: total.skipped + result.skipped, errors: [...total.errors, ...result.errors],
    } : result
    // Inget skickades och urvalet var fullt av stoppade bolag. Raderna ligger kvar orörda; nästa bolag får sin tur.
    if (!full || result.claimed > 0 || result.failed > 0 || stopped.size === known) break
  }
  return total!
}

async function processManualBatch(input: { companyId?: string | null; limit?: number; outboxId?: string } | undefined, stopped: Set<string>):
  Promise<{ result: ProcessManualEmailOutboxResult; full: boolean }> {
  const companyFilter = clean(input?.companyId)
  const limit = Math.min(Math.max(Number(input?.limit ?? 25) || 25, 1), 100)
  const result: ProcessManualEmailOutboxResult = { scanned: 0, claimed: 0, sent: 0, failed: 0, deliveryUncertain: 0, skipped: 0, errors: [] }
  const workerId = `manual-email:${randomUUID()}`

  // 25.31: urvalet hämtar inte brev och bilagor. Tio gånger fler rader läses än de som skickas, för rättvisan
  // mellan bolagen, och bilagorna gjorde det till tiotals megabyte. Hela raden kommer med låset nedan.
  let query = supabaseService
    .from('manual_email_outbox')
    .select('id,company_id,request_id,attempts,recipient_resolution,queued_at')
    .eq('status', 'queued')
    .eq('external_delivery', true)
    .lte('next_attempt_at', new Date().toISOString())
    .order('queued_at', { ascending: true })
    .limit(companyFilter ? limit : Math.min(limit * 10, 1000))
  if (input?.outboxId) query = query.eq('id', input.outboxId)
  if (companyFilter) query = query.eq('company_id', companyFilter)
  else if (stopped.size) query = query.not('company_id', 'in', `(${[...stopped].join(',')})`)
  const { data, error } = await query
  if (error) throw error
  const rows = companyFilter ? (data ?? []) as JsonRecord[] : fairRows((data ?? []) as JsonRecord[], limit)
  const full = !companyFilter && (data ?? []).length >= Math.min(limit * 10, 1000)
  result.scanned = rows.length
  if (!rows.length) return { result, full }
  const provider = getEmailProvider()
  const environment = resolveManualMailboxEnvironment()

  for (const queued of rows) {
    let row = queued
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
    let transportMayHaveSucceeded = false
    let priorReceiptRequest: JsonRecord | null = null
    try {
      const claimDecision = await getTenantOperationDecision(companyId, 'email.send')
      if (!claimDecision.allowed) {
        result.skipped += 1
        result.errors.push(`claim ${id}: ${claimDecision.reason_code}`)
        stopped.add(companyId)
        continue
      }
    } catch (decisionError) {
      result.skipped += 1
      result.errors.push(`claim ${id}: ${errorMessage(decisionError)}`)
      stopped.add(companyId)
      continue
    }

    let reservationQuery = supabaseService
      .from('manual_email_outbox')
      .update({ status: 'sending', locked_at: new Date().toISOString(), locked_by: workerId, updated_at: new Date().toISOString() })
      .eq('company_id', companyId)
      .eq('id', id)
      .eq('status', 'queued')
      .eq('external_delivery', true)
      // OPS-046: another worker can have failed and rescheduled the row since the selection.
      .lte('next_attempt_at', new Date().toISOString())
    // A changed route must not get past the environment check above.
    const mode = recipientResolution.resolution_mode
    reservationQuery = mode == null ? reservationQuery.is('recipient_resolution->>resolution_mode', null)
      : reservationQuery.eq('recipient_resolution->>resolution_mode', mode)
    const claim = await reservationQuery.select('*').maybeSingle()
    if (claim.error) {
      const attempts = Number(row.attempts ?? 0) + 1
      const message = errorMessage(claim.error)
      if (isCheckViolation(claim.error) || attempts >= MAX_ATTEMPTS) {
        // The DB guard (e.g. site grid owner changed, owner unverified) rejects
        // 'sending'; writing 'queued' again would re-fire it forever. 'failed'
        // is terminal and allowed by the guard.
        const errorCode = isCheckViolation(claim.error) ? 'outbox_guard_rejected' : 'send_failed'
        const stored = await tenantSelect(companyId, 'manual_email_outbox', 'attachments').eq('id', id).maybeSingle()
        if (stored.error || !stored.data) {
          // Utan bilagornas uppgifter går de inte att gallra. Raden ligger kvar i kön och prövas igen.
          result.skipped += 1
          result.errors.push(`failure-update ${id}: ${stored.error?.message ?? 'row_no_longer_queued'}`)
          continue
        }
        row = { ...row, attachments: (stored.data as unknown as JsonRecord).attachments }
        const failed = await markClaimedRowFailed({ companyId, id, workerId: null, row, attempts, errorCode, message })
        if (failed.error) result.errors.push(`failure-update ${id}: ${failed.error.message}`)
        else if (!failed.data) result.errors.push(`failure-update ${id}: row_no_longer_queued`)
        if (!isAccessMail(recipientResolution)) await markLinkedRequestFailed({ companyId, requestId, errorCode, message }).catch((linkedError) => {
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
    row = claim.data as JsonRecord
    recipientResolution = jsonObject(row.recipient_resolution) ?? {}

    try {
      let toEmail = clean(row.to_email)
      const actualRecipient = clean(row.actual_recipient_email)
      const fromEmail = clean(row.from_email)
      if (!toEmail || !actualRecipient || toEmail.toLowerCase() !== actualRecipient.toLowerCase() || !fromEmail) {
        throw new Error('Mottagare/avsändare är inte verifierad för extern leverans.')
      }
      if (await isEdielReservedSender(fromEmail)) throw new Error('Manuell e-post får inte skickas från Ediel-brevlådan.')

      const waitForResume = async () => {
        result.skipped += 1
        stopped.add(companyId)
        try {
          const release = await tenantUpdate(companyId, 'manual_email_outbox', {
            status: 'queued', delivery_status: 'queued', locked_by: null, locked_at: null, updated_at: new Date().toISOString(),
          }).eq('id', id).eq('status', 'sending').eq('locked_by', workerId).select('id').maybeSingle()
          if (release.error || !release.data) result.errors.push('manual_mail_pause_release_unconfirmed')
        } catch {
          result.errors.push('manual_mail_pause_release_unconfirmed')
        }
      }
      const transportDecision = await getTenantOperationDecision(companyId, 'email.send')
      if (!transportDecision.allowed) {
        if (isSharedOutboundPause(transportDecision.reason_code)) {
          await waitForResume()
          continue
        }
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

      // Re-check the power of attorney right before the provider call: it may
      // have been revoked, replaced or expired since the row was queued.
      const request = requestId ? await readRequestForSend(companyId, requestId) : null
      // Before resolving or rewriting any address, check both directions.
      // A stale queue label cannot turn a supplier inquiry into grid-owner mail.
      const modeAtSend = clean(recipientResolution.resolution_mode)
      const target = jsonObject(request?.metadata)?.target_party
      if ((request && isManualSupplierInformationRequest(request) && modeAtSend !== 'real_current_supplier_contact') ||
          (modeAtSend === 'real_grid_owner_contact' && (!request || !requestId || request.id !== requestId ||
            request.company_id !== companyId || !clean(request.grid_owner_id) ||
            (target !== undefined && target !== 'grid_owner')))) {
        throw new PermanentManualSendError('manual_mail_target_mismatch', 'Mejlets motpart stämmer inte med ärendet. Kontrollera mottagaren.')
      }
      let validatedPoa: JsonRecord | null = null
      if (clean(recipientResolution.resolution_mode) === 'real_current_supplier_contact' && (!request || !isManualSupplierInformationRequest(request))) {
        throw new PermanentManualSendError('supplier_request_missing', 'Handelsutskicket saknar ett korrekt bundet kundärende.')
      }
      // A new review or a new contact cannot change the site for which this
      // document was prepared. Check before rewriting any recipient fields.
      if (request) {
        const issue = await manualFacilityIssue(companyId, request, { queue: row })
        if (issue) {
          priorReceiptRequest = request
          throw new PermanentManualSendError(issue.code, issue.message)
        }
      }
      const gridOwnerMail = Boolean(request && !isManualSupplierInformationRequest(request))
      if (request && gridOwnerMail) {
        const issue = gridOwnerMailIssue(row, request.request_type)
        if (issue) throw new PermanentManualSendError(issue.code, issue.message)
      }
      const accessMail = isAccessMail(recipientResolution)
      if (clean(recipientResolution.follow_up_kind) && !accessMail) {
        const partial = request && isPartialManualSupplierReply(request)
        const samePartialReply = partial && clean(recipientResolution.follow_up_reply_source_hash) === clean(jsonObject(request.parsed_payload)?.sourceHash)
        if (request?.status !== 'waiting_manual_response' && !samePartialReply) {
          throw new PermanentManualSendError('manual_follow_up_no_longer_waiting', 'Ett nytt svar eller en åtgärd har registrerats. Den köade uppföljningen skickas inte.')
        }
      }
      if (request && isManualSupplierInformationRequest(request)) {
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
      if (request) {
        const counterpartyReply = jsonObject(jsonObject(request.metadata)?.counterparty_reply)
        if (counterpartyReply?.requires_review === true) {
          throw new PermanentManualSendError('counterparty_reply_requires_review', 'Motparten har begärt komplettering eller nekat fullmakten. Granska ärendet innan nytt utskick.')
        }
        const poaId = clean(request.poa_id)
        if (poaId) {
          const poa = await readPowerOfAttorneyForSend({ companyId, poaId })
          validatedPoa = poa
          if (!poa || !manualPoaAllowsRequest(poa, request)) {
            throw new PermanentManualSendError(
              'poa_not_valid',
              'Fullmakten är inte längre giltig (återkallad, ersatt, utgången eller ännu inte giltig). Utskicket till nätägaren stoppades.',
            )
          }
        } else if (request.requires_poa === true) {
          throw new PermanentManualSendError('poa_missing', 'Fullmakt saknas på nätägarärendet. Utskicket till nätägaren stoppades.')
        }
      }

      // Re-resolve the real grid-owner recipient: a contact change after
      // queueing must not send to the old address.
      const gridOwnerId = clean(request?.grid_owner_id)
      if (request && gridOwnerId && clean(recipientResolution.resolution_mode) === 'real_grid_owner_contact') {
        const channelType = contactChannelTypeFor(row, request)
        const contact = await findGridOwnerManualContact({ companyId, gridOwnerId, channelType })
        if (!contact) {
          throw new PermanentManualSendError('grid_owner_contact_missing', 'Nätägarens verifierade kontaktväg saknas vid utskick. Utskicket stoppades.')
        }
        if (requestId && !isManualFacilityFollowUp(row)) {
          const { issue } = await inspectManualRequestOutbox({
            companyId, requestId, request, poaId: clean(request.poa_id), recipient: contact.email, atSend: true,
          })
          if (issue) {
            priorReceiptRequest = request
            throw new PermanentManualSendError(issue.code, issue.message)
          }
        }
        if (contact.email.toLowerCase() !== toEmail.toLowerCase()) {
          if (recipientResolution.mail_reply) {
            throw new PermanentManualSendError('reply_changed', 'Nätägarens adress har ändrats. Granska svaret igen innan du skickar det.')
          }
          if (accessMail) throw new PermanentManualSendError('grid_owner_contact_changed', 'Nätägarens adress har ändrats. Skicka en ny länk.')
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
          const update = supabaseService
            .from('grid_owner_information_requests')
            .update({ recipient_email: contact.email, recipient_contact_channel_id: contact.contactChannelId, updated_at: new Date().toISOString() })
            .eq('company_id', companyId)
            .eq('id', String(request.id))
          const requestChanged = await guardFacilityAddress(update, request).select('id')
          if (requestChanged.error) throw requestChanged.error
          if (!requestChanged.data?.length) throw new Error('manual_email_claim_lost_before_recipient_update')
          console.info('[manual-email-outbox] recipient re-resolved at send time', { outboxId: id, requestId, contactChannelId: contact.contactChannelId })
          toEmail = contact.email
        } else if (contact.contactChannelId && clean(request.recipient_contact_channel_id) !== contact.contactChannelId) {
          const update = supabaseService
            .from('grid_owner_information_requests')
            .update({ recipient_contact_channel_id: contact.contactChannelId, updated_at: new Date().toISOString() })
            .eq('company_id', companyId)
            .eq('id', String(request.id))
          const requestChanged = await guardFacilityAddress(update, request).select('id')
          if (requestChanged.error) throw requestChanged.error
          if (!requestChanged.data?.length) throw new Error('manual_email_claim_lost_before_recipient_update')
        }
      }

      if (validatedPoa) {
        const issues = poaMailEvidenceIssues(validatedPoa)
        if (issues.length) throw new PermanentManualSendError(issues[0].code, issues[0].message)
        const linkIssue = gridOwnerMail && request?.request_type !== 'metering_values_request' ? poaLinkIssue(row, validatedPoa) : null
        if (linkIssue) throw new PermanentManualSendError('poa_attachment_mismatch', linkIssue)
      }
      if (validatedPoa && !gridOwnerMail) {
        const attachments = Array.isArray(row.attachments) ? row.attachments as JsonRecord[] : []
        const poaAttachments = attachments.filter((attachment) => String(attachment.kind ?? '').startsWith('power_of_attorney'))
        const apiPoa = ['website_api', 'customer_portal_api'].includes(poaCaptureSource(validatedPoa))
        if (poaAttachments.some((attachment) => (attachment.poa_id && attachment.poa_id !== validatedPoa!.id)
          || (attachment.poa_document_path && attachment.poa_document_path !== validatedPoa!.document_path)
          || (attachment.poa_evidence_fingerprint && attachment.poa_evidence_fingerprint !== poaMailEvidenceFingerprint(validatedPoa!))
          || (apiPoa && !attachment.poa_evidence_fingerprint))) {
          throw new PermanentManualSendError('poa_attachment_mismatch', 'Bilagan hör till ett annat eller äldre fullmaktsunderlag. Skapa om utskicket med den aktuella fullmakten.')
        }
        const attachmentIssue = poaAttachmentIssue(poaAttachments, validatedPoa, isManualFacilityFollowUp(row))
        if (attachmentIssue) throw new PermanentManualSendError('poa_attachment_mismatch', attachmentIssue)
      }
      const replyTo = clean(row.reply_to)
      if (!await senderStillApproved(companyId, fromEmail, replyTo)) {
        throw new PermanentManualSendError('manual_sender_not_approved', 'Avsändaradressen är inte längre godkänd för bolaget. Kontrollera brevlådan och skapa om utskicket.')
      }
      const siteAtSend = await readProjectionVersion(companyId, 'customer_sites', request?.customer_site_id)
      const customerAtSend = await readProjectionVersion(companyId, 'customers', request?.customer_id)
      if (request && requestId && manualFacilityRequest(request)) {
        const latest = await readRequest(companyId, requestId)
        if (!latest || ['customer_id', 'customer_site_id', 'request_type', 'channel', 'site_address_hash', 'grid_owner_id']
          .some(field => latest[field] !== request[field])) throw new Error('manual_email_claim_lost_before_recipient_update')
        const issue = await manualFacilityIssue(companyId, latest, { queue: row })
        if (issue) {
          priorReceiptRequest = latest
          throw new PermanentManualSendError(issue.code, issue.message)
        }
      }
      // The guard checks above can take time. Leave an expired reservation to
      // stale-claim recovery, and never send after another worker took over.
      const reservation = await tenantSelect(companyId, 'manual_email_outbox', 'locked_at,to_email,request_id')
        .eq('id', id).eq('status', 'sending').eq('locked_by', workerId)
        .eq('external_delivery', true).maybeSingle()
      if (reservation.error) throw reservation.error
      const active = reservation.data as unknown as JsonRecord | null
      const lockedAt = Date.parse(String(active?.locked_at))
      if (clean(active?.to_email) !== toEmail || clean(active?.request_id) !== requestId ||
          !(lockedAt + STALE_SENDING_MINUTES * 60_000 > Date.now() + PROVIDER_SEND_TIMEOUT_MS)) {
        result.skipped += 1
        result.errors.push(`transport ${id}: manual_email_claim_lost_or_expiring`)
        continue
      }
      const rfcMessageId = manualOutboxRfcMessageId({ outboxId: id, requestId, fromEmail })
      const reply = mailReplyThread(recipientResolution.mail_reply)
      const envelope = {
        from: fromEmail,
        to: toEmail,
        replyTo: replyTo ?? undefined,
        subject: String(row.subject ?? ''),
        html: String(row.body_html ?? ''),
        text: clean(row.body_text) ?? undefined,
        attachments: toAttachments(row.attachments),
        // The provider key is bound to the actual recipient: after a contact
        // change at send time Resend must not return the earlier send.
        idempotencyKey: (() => {
          const base = clean(row.provider_idempotency_key) ?? clean(row.idempotency_key)
          if (!base) return undefined
          return recipientResolution.recipient_changed_at_send
            ? `${base}:to:${createHash('sha256').update(toEmail.toLowerCase()).digest('hex').slice(0, 16)}`
            : base
        })(),
        headers: { 'Message-ID': rfcMessageId, ...reply.headers },
      }
      // A lost response is indistinguishable from acceptance. Only an
      // explicit pre-request failure can safely return to automatic retry.
      const permission = await getTenantOperationDecision(companyId, 'email.send', {
        channel: 'manual_email', id, lock: workerId, ...envelope,
        request: { id: requestId, owner: gridOwnerId, customer: clean(request?.customer_id),
          site: clean(request?.customer_site_id), type: clean(request?.request_type), target: clean(target) },
      })
      const hold = async (reason: string) => {
        const held = await tenantUpdate(companyId, 'manual_email_outbox', {
          status: 'blocked_tenant_state', delivery_status: 'blocked_tenant_state',
          blocked_reason: reason, blocked_at: new Date().toISOString(),
          locked_at: null, locked_by: null, updated_at: new Date().toISOString(),
        }).eq('id', id).eq('status', 'sending').eq('locked_by', workerId).select('id').maybeSingle()
        result.skipped += 1
        result.errors.push(held.error || !held.data ? 'manual_mail_hold_unconfirmed' : reason)
      }
      if (!permission.allowed) {
        if (isSharedOutboundPause(permission.reason_code)) await waitForResume()
        else await hold(permission.reason_code)
        continue
      }
      // Spärren ovan prövade mejlet som det är sparat. Länken och koden läggs in först nu och sparas aldrig.
      const outgoing = { ...envelope, ...(gridOwnerMail ? await withMailSecret({ companyId, outboxId: id, worker: workerId, html: envelope.html, text: envelope.text }) : {}) }
      let receiptId: string | null = null
      try {
        receiptId = clean((await provider.sendEmail(reply.fromName ? { ...outgoing, from: `"${reply.fromName}" <${fromEmail}>` } : outgoing))?.providerMessageId)
      } catch (error) {
        if (error instanceof EmailProviderRefusedError) {
          try {
            await hold(error.reason)
          } catch {
            result.skipped += 1
            result.errors.push('manual_mail_hold_unconfirmed')
          }
          continue
        }
        if (error instanceof EmailProviderBeforeRequestError) throw error
      }
      transportMayHaveSucceeded = true

      const stored = await storeManualOutcome({
        companyId, id, workerId, claim: row, recipient: toEmail, attempts: Number(row.attempts ?? 0) + 1, providerMessageId: receiptId,
        attachments: row.attachments,
        recipientResolution: { ...recipientResolution, rfc_message_id: normalizeRfcMessageId(rfcMessageId), rfc_message_id_header: rfcMessageId },
      })
      if (stored.status === 'delivery_uncertain') {
        if (!accessMail) await markLinkedRequestFailed({
          companyId,
          requestId,
          errorCode: 'delivery_uncertain',
          uncertain: { id, reviewId: stored.reviewId },
          message: !receiptId ? stored.message : 'E-postprovidern accepterade utskicket men lokal slutstatus kunde inte bekräftas. Kontrollera providerstatus före återköning.',
        }).catch((error) => {
          result.errors.push(`linked-request ${id}: ${errorMessage(error)}`)
        })
        result.deliveryUncertain += 1
        result.errors.push(`send ${id}: delivery_uncertain: ${stored.message}`)
        continue
      }

      const { providerMessageId } = stored
      try {
        if (!stored.addressRecovery && !accessMail) await advanceLinkedRequest({
          companyId,
          requestId,
          outboxId: id,
          providerMessageId,
          approvedReviewId: latestApproval(row),
          requestAtSend: request,
          siteAtSend,
          customerAtSend,
          followUpKind: clean(recipientResolution.follow_up_kind),
        })
      } catch (linkedError) {
        const linkedMessage = errorMessage(linkedError)
        result.errors.push(`linked-request-after-send ${id}: ${linkedMessage}`)
        await markLinkedRequestFailed({
          companyId,
          requestId,
          errorCode: 'post_send_projection_failed',
          message: `E-postmeddelandet skickades men det länkade ärendet kunde inte uppdateras: ${linkedMessage}`,
        }).catch((error) => {
          result.errors.push(`linked-request-recovery ${id}: ${errorMessage(error)}`)
        })
      }

      // Resend events that arrived before the message id was stored are kept
      // unprocessed; apply them now. Never fails the already persisted send.
      try {
        const { replayPendingResendEventsForMessage } = await import('@/lib/email/resendWebhookEvents')
        await replayPendingResendEventsForMessage(providerMessageId)
      } catch (replayError) {
        result.errors.push(`pending-provider-events ${id}: ${errorMessage(replayError)}`)
      }

      result.sent += 1
    } catch (sendError) {
      const attempts = Number(row.attempts ?? 0) + 1
      const message = errorMessage(sendError)

      if (transportMayHaveSucceeded) {
        // Never retry transport or change a linked request without evidence
        // that this worker still owned and stored the transport outcome.
        result.deliveryUncertain += 1
        result.errors.push(`delivery-uncertain-update ${id}: ${message}`)
        continue
      }

      const permanentCode = sendError instanceof PermanentManualSendError
        ? sendError.code
        : isCheckViolation(sendError) ? 'outbox_guard_rejected' : null
      const permanentlyFailed = Boolean(permanentCode) || attempts >= MAX_ATTEMPTS || /inte verifierad|Ediel-brevlådan|fryst/i.test(message)
      const errorCode = permanentCode ?? (permanentlyFailed ? 'send_failed' : 'send_retry')
      let failureUpdate = permanentlyFailed
        ? await markClaimedRowFailed({ companyId, id, workerId, row, attempts, errorCode, message })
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
      else if (!failureUpdate.data) {
        result.errors.push(`failure-update ${id}: claim_lost_before_failure_persistence`)
        // The address transaction can already have retired our reservation.
        if (errorCode === SITE_ADDRESS_REVIEW.code) {
          result.skipped += 1
          continue
        }
      }
      // A conflicting relation is no authority to alter the linked request.
      if (terminal && failureUpdate.data && !isAccessMail(recipientResolution) && !['manual_mail_target_mismatch','supplier_request_missing'].includes(terminalCode)) {
        await markLinkedRequestFailed({ companyId, requestId, errorCode: terminalCode, message, priorReceiptRequest }).catch((error) => {
          result.errors.push(`linked-request ${id}: ${errorMessage(error)}`)
        })
      }
      result.failed += 1
      result.errors.push(`send ${id}: ${message}`)
    }
  }
  return { result, full }
}
