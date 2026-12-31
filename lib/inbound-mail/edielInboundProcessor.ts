import { describeHeldFile, holdUnattributedPackaging } from './unattributedPackagingHold'
import { requiresUtiltsPackagingReview } from '@/lib/ediel/operations/scenarios166'
import { createHash } from 'node:crypto'
import { prepareDuplicate103Response } from '@/lib/ediel/inbound/duplicateResponses'
import { admitUnattributedTechnicalSource, InboundReceptionHeldError, readUnattributedTechnicalIntake } from '@/lib/ediel/inbound/receptions'
import { unpackInboundSmimeIfNeeded } from '@/lib/ediel/transport/smime'
import { parseEdifactPayload, parseInboundEmailContent, type ParsedEdifactEnvelope } from '@/lib/inbound-mail/edielEmailParser'
import { recoverRetainedSmimeAck } from './retainedSmimeRecovery'
import type { InboundLeaseReceipt } from './edielMailboxPoller.part-1'
import { isDeliveryStatusNotification } from './dsnClassifier'
import { inspectMimeStructure } from './mimeStructure'
import { INBOUND_ORIGINAL_ENVIRONMENT_UNVERIFIED, readRetainedInboundEnvironment } from './retainedInboundEnvironment'
import { extractPhysicalEdifactCandidate, IMAP_ORIGINAL_CUSTODY_UNVERIFIED, MULTIPLE_EDIFACT_ORIGINALS, readRetainedImapMime, splitMimeParts } from './edielMailboxPoller.part-1'
import { parseDeliveryStatusReport } from './dsnDisposition'
import { projectDsnTransportCandidates } from './dsnTransportCandidates'
import {recordDsnSourceObservation,type DsnSourceField} from './dsnSourceObservations'
import { resolveTenantForInboundEdiel } from '@/lib/inbound-mail/inboundTenantResolver'
import { planFelMottagareAperak } from '@/lib/ediel/ack/ombudFelMottagare'
import { buildEdielInterchangeReference } from '@/lib/ediel/core/referenceRegistry'
import { matchMeteringPointForInbound, matchOutboundRequestForInbound, type InboundEntityMatch } from '@/lib/inbound-mail/inboundMatcher'
import { uniqueMatchedRow } from '@/lib/inbound-mail/uniqueMatchedRow'
import { createInboundMailTask } from '@/lib/inbound-mail/inboundTaskFactory'
import { applyCanonicalInboundAckStatusUpdate } from '@/lib/inbound-mail/canonicalInboundAckStatusUpdater'
import {
  failClosedOutboundMatchForAck,
  verifyInboundAckTransportCorrelation,
} from '@/lib/inbound-mail/inboundAckTransportGuard'
import {
  applySafeInboundStatusUpdate,
  createInboundEdielMessage,
  createParseResult,
  createUnresolvedInboundEdielMessage,
  updateInboundEmailProcessingStatus,
} from '@/lib/inbound-mail/inboundStatusUpdater'
import { closeMissingFileReplyCase, closeUnreadableMailCase, concludedUnreadable, INTERCHANGE_FILE_REJECTED, INTERCHANGE_REUSE_REVIEW, recordRejectedInterchangeCase, recordUnreadableInboundMail } from '@/lib/inbound-mail/unreadableMailCase'
import type { EdielEnvironment } from '@/lib/ediel/types'
import { supabaseService } from '@/lib/supabase/service'
import { unattributedDb } from '@/lib/supabase/tenantDb'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { parseAiBiTechnicalFile } from '@/lib/ediel/aiListFormat'
import { registerInboundCanonicalMessage } from '@/lib/ediel/core/kernel'
import { decideInboundEnvironmentGate, decideTestSystemGate, inboundEnvironmentGateReport, TEST_ENVIRONMENT_MATCH_STATUS, TEST_SYSTEM_STORE_AND_ACKNOWLEDGE_ONLY } from '@/lib/ediel/inbound/environmentGate'
import { applyInboundServiceCheckModes, checkInboundInterchangeService } from '@/lib/ediel/core/inboundServiceChecks'
import { checkInterchangeFile, planOmbudContrl, type InterchangeFileCheck } from '@/lib/ediel/ack/ombudContrl'
import { answeredFileIdentity, HeldPackagingContrlError, queueHeldFileContrl } from '@/lib/ediel/ack/heldPackagingContrl'
import { conflictingFileReason, missingFileReplyReason, rejectedFileReason, unprovenOrderReason, type FileReply } from './interchangeFileCase'
import { addEdielAckDeadline } from '@/lib/ediel/ackDeadline'
import { recordHeldFileCase } from './heldFileCase'
import { persistProdatParse } from './duplicateContrlPlan'
import { findInterchangeReferenceReuse, InterchangeOrderUnprovenError, originalOfSameMail } from '@/lib/inbound-mail/interchangeReferenceReuse'
import { parseInterchange, splitInterchangePerMessage, splitMessageSegments } from '@/lib/ediel/core/parsedInterchange'

type TestCenterTenantBinding = {
  companyId: string
  customerId: string
}

// Fetch one extra row so a mailbox source is never treated as complete after
// silently processing only a prefix of its physical attachments.
const MAX_PHYSICAL_ATTACHMENTS = 128

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed || null
}

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function resolveTrustedTestCenterCompanyId(input: {
  row: Record<string, unknown>
  environment: string | null
  binding?: TestCenterTenantBinding | null
}): string | null {
  const payload = objectValue(input.row.match_payload)
  const hasTestCenterOrigin = payload.source === 'test_center_raw_edifact_import_v1'
  if (!input.binding) {
    if (hasTestCenterOrigin) throw new Error('Test Center-underlaget kan bara köras om från Test Center.')
    return null
  }
  const companyId = text(input.binding.companyId)
  const customerId = text(input.binding.customerId)
  const rowCompanyId = text(input.row.company_id)
  const raw = input.row.raw_edifact_payload
  const matchStatus = text(input.row.match_status)
  const canReprocessEnvelope = (matchStatus === 'test_center_raw_import' && input.row.processing_status === 'received') ||
    (matchStatus === 'matched' && input.row.processing_status === 'processed') ||
    (input.row.processing_status === 'manual_review' &&
      (matchStatus === 'missing' || matchStatus === 'ambiguous' || matchStatus === 'not_checked'))

  if (
    !companyId ||
    !customerId ||
    input.environment !== 'test' ||
    rowCompanyId !== companyId ||
    input.row.mailbox_id !== null ||
    input.row.raw_email != null ||
    input.row.body_text != null ||
    typeof raw !== 'string' ||
    payload.sha256 !== createHash('sha256').update(raw).digest('hex') ||
    !hasTestCenterOrigin ||
    text(payload.test_center_customer_id) !== customerId ||
    payload.external_side_effects_allowed !== false
  ) {
    throw new Error('Test Center tenantbindning kunde inte verifieras mot isolerad inbound-envelope.')
  }

  if (!canReprocessEnvelope) {
    throw new Error('Test Center-underlaget väntar på granskning och kan inte köras om.')
  }

  return companyId
}

/**
 * Shared-mailbox mail is stored before its tenant is known (company_id NULL).
 * Once the tenant is verified, attribute the mail to it before any
 * ediel_messages row is created from it: the database only links a message to
 * mail of the same company. Mail already owned by another tenant is a
 * conflict and stops processing instead of being re-attributed.
 */
async function attributeInboundEmailToTenant(input: { inboundEmailMessageId: string; companyId: string }) {
  // A missing row and a row owned by another tenant both refuse attribution.
  const db = tenantDb(input.companyId).unscoped()
  // service-role-undantag BOLAGSUPPLOSNING_FORE_KANT_BOLAG: Råposten saknar bolag före första tilldelning. Uppdateringen kräver fortfarande tomt bolag.
  const { error } = await db.from('inbound_email_messages')
    // Clear prior review data in the same write as the first attribution.
    // Processing can stop before the final status update on a retry.
    .update({ company_id: input.companyId, match_payload: {}, match_status: 'not_checked',
      error_message: null, updated_at: new Date().toISOString() })
    .eq('id', input.inboundEmailMessageId)
    .is('company_id', null)
  if (error) throw error
  const { data, error: readError } = await db.from('inbound_email_messages')
    .select('company_id')
    .eq('id', input.inboundEmailMessageId)
    .eq('company_id', input.companyId)
    .maybeSingle()
  if (readError) throw readError
  if (!data || (data as { company_id?: unknown }).company_id !== input.companyId) {
    throw new Error('inbound_email_tenant_attribution_conflict')
  }
}

/** match_payload is overwritten by later status updates, so the cleared
 * attribution is kept in audit_logs. company_id stays null: the row names two
 * companies and is readable by platform admins only. Written before the clear,
 * so a failed write leaves the mail unchanged and the job runs again. */
async function auditClearedTenantAttribution(input: {
  inboundEmailMessageId: string
  storedCompanyId: string
  /** Null när en fil med flera meddelanden stoppades och inte bara gällde det sparade bolaget. */
  verifiedCompanyId: string | null
  actorUserId: string | null
}) {
  const reason = input.verifiedCompanyId ? 'tenant_attribution_conflict' : INTERCHANGE_FILE_REJECTED
  const { error } = await supabaseService.from('audit_logs').insert({
    company_id: null,
    actor_user_id: input.actorUserId,
    entity_type: 'inbound_email_message',
    entity_id: input.inboundEmailMessageId,
    action: 'inbound_email_tenant_attribution_cleared',
    old_values: { company_id: input.storedCompanyId },
    new_values: { company_id: null, processing_status: 'manual_review', match_status: reason },
    metadata: {
      ...(input.actorUserId ? {} : { system_actor: 'inbound_mail_processor' }),
      reason,
      storedCompanyId: input.storedCompanyId,
      verifiedCompanyId: input.verifiedCompanyId,
    },
  })
  if (error) throw new Error('inbound_email_tenant_attribution_audit_failed', { cause: error })
}

/**
 * Bolagets egen brevlåda ger mejlet bolag redan vid hämtningen. En fil som ska besvaras eller delas som fil hör
 * ändå till adressens ägare, inte till ett enskilt meddelande, och tar därför samma väg som i den gemensamma
 * brevlådan: mejlet släpps, och varje meddelande får sitt bolag för sig. Mejlet pekar fortfarande på brevlådan.
 * Null: ett meddelande ur mejlet är redan sparat hos bolaget. Då ändras ingenting.
 */
async function releaseMailboxAttribution(input: { inboundEmailMessageId: string; companyId: string; version: string | null; actorUserId: string | null }): Promise<string | null> {
  const { inboundEmailMessageId, companyId, version, actorUserId } = input
  if (!version) throw new Error('inbound_packaging_source_changed')
  const db = tenantDb(companyId).unscoped()
  const stored = await db.from('ediel_messages').select('id').eq('company_id', companyId)
    .eq('inbound_email_message_id', inboundEmailMessageId).eq('direction', 'inbound').limit(1)
  if (stored.error) throw stored.error
  if (stored.data?.length) return null
  // Raden skrivs före släppet, som i auditClearedTenantAttribution: utan rad ligger bolaget kvar och jobbet körs igen.
  const reason = 'interchange_file_answered_by_address_owner'
  // Raden har inget bolag, precis som mejlet efter släppet, och kan bara läsas av plattformens administratörer.
  const { error } = await (unattributedDb().from('audit_logs').insert({
    actor_user_id: actorUserId, entity_type: 'inbound_email_message', entity_id: inboundEmailMessageId,
    action: 'inbound_email_tenant_attribution_cleared', old_values: { company_id: companyId }, new_values: { company_id: null },
    metadata: { ...(actorUserId ? {} : { system_actor: 'inbound_mail_processor' }), reason, storedCompanyId: companyId },
  }) as PromiseLike<{ error: unknown }>)
  if (error) throw new Error('inbound_email_tenant_attribution_audit_failed', { cause: error })
  const updatedAt = new Date().toISOString()
  const released = await db.from('inbound_email_messages').update({ company_id: null, updated_at: updatedAt } as never)
    .eq('company_id', companyId).eq('id', inboundEmailMessageId).eq('updated_at', version).select('id,updated_at').maybeSingle()
  if (released.error) throw released.error
  const saved = released.data as { id?: unknown; updated_at?: unknown } | null
  if (saved?.id !== inboundEmailMessageId || typeof saved.updated_at !== 'string') throw new Error('inbound_packaging_source_changed')
  return saved.updated_at
}

async function readVerifiedSmimeAcknowledgement(row: Record<string, unknown>, raw: string) {
  // All ASCII bytes survive the mailbox text projection unchanged. For any
  // other encoding, keep the original transport review until byte proof exists.
  if (/[^\x00-\x7f]/u.test(raw) || createHash('sha256').update(raw).digest('hex') !== row.raw_message_sha256) return null
  const companyId = text(row.company_id)
  const mailbox = objectValue(row.ediel_mailboxes)
  const environment = row.environment
  if (!companyId || (environment !== 'test' && environment !== 'production') ||
      mailbox.id !== row.mailbox_id || mailbox.environment !== environment ||
      (mailbox.company_id != null && mailbox.company_id !== companyId) ||
      typeof row.raw_edifact_payload !== 'string') return null

  const verified = await unpackInboundSmimeIfNeeded({ rawEmail: raw, companyId, environment }).catch(() => null)
  if (!verified?.isolatedOuterTransferIssues || verified.securityStatus !== 'decrypted' ||
      verified.matchedCompanyId !== companyId || !verified.matchedCertificateId || !verified.recipientSerialNumber ||
      !verified.decryptedText || isDeliveryStatusNotification(verified.decryptedText)) return null

  const parts = splitMimeParts(verified.decryptedText)
  if (parts.physicalEdifactCandidateCount !== 1 || !parts.rawEdifactPayload ||
      parts.rawEdifactPayload !== row.raw_edifact_payload ||
      (parts.bodyText ?? verified.decryptedText) !== row.body_text) return null
  const parsed = parseInboundEmailContent({
    rawEmail: verified.decryptedText,
    bodyText: parts.bodyText,
    attachmentText: parts.rawEdifactPayload,
  })
  if (parsed?.messageFamily !== 'CONTRL' && parsed?.messageFamily !== 'APERAK' && parsed?.messageFamily !== 'UTILTS_ERR') return null
  return parsed
}

async function observeInterchangeService(input: {
  planAt?: Date
  planMailboxId?: string | null
  verifiedImap: { id: unknown; sender: unknown; reference: unknown } | null
  inboundEmailMessageId: string
  environment: EdielEnvironment
  parsed: ParsedEdifactEnvelope
  /** Filen har flera meddelanden. Då sparas filens egen prövning, och bara en fil av CONTRL lämnas utan svar. */
  file?: { answered: boolean }
}): Promise<Record<string, unknown>> {
  const stored = input.verifiedImap
  const mismatched = stored && (stored.id !== input.inboundEmailMessageId ||
    stored.sender !== input.parsed.senderEdielId || stored.reference !== input.parsed.interchangeReference)
  const reuse = mismatched ? null : await findInterchangeReferenceReuse({
    requireSuccessfulRead: true, requireStoredMatch: Boolean(stored), allowUnindexedSource: !stored,
    inboundEmailMessageId: input.inboundEmailMessageId,
    environment: input.environment, senderEdielId: input.parsed.senderEdielId,
    interchangeReference: input.parsed.interchangeReference }).catch((error: unknown) => error instanceof InterchangeOrderUnprovenError ? 'order_unproven' as const : null)
  if (reuse === null || reuse === 'order_unproven') return {
    version: 1, findings: [], reuseUnavailable: true, ...(reuse ? { orderUnproven: true } : {}),
    ombudContrl: { status: 'held', sent: false, reason: 'interchange_reception_unproven' },
  }
  const checks = applyInboundServiceCheckModes([...checkInboundInterchangeService(input.parsed.rawPayload), ...reuse])
  const transportReference = `GXC${createHash('sha256').update(input.inboundEmailMessageId).digest('hex').slice(0, 11).toUpperCase()}`
  const plannedAt = input.planAt ?? (input.parsed.messageFamily === 'PRODAT'
    && checks.rejecting.some(item => item.defectId === 'A-UNB-DUBBLETT') ? new Date() : undefined)
  const plan = (input.file ? !input.file.answered : input.parsed.messageFamily === 'CONTRL') ? null : planOmbudContrl({ rawPayload: input.parsed.rawPayload,
    serviceChecks: checks, interchangeReference: transportReference, messageReference: '1', createdAt: plannedAt })
  return {
    version: 1,
    findings: checks.findings.map(item => ({ defectId: item.defectId, code: item.code, mode: checks.rejecting.includes(item) ? 'aktiv' : 'logg' })),
    ...(input.file ? { fileCheck: checkInterchangeFile(input.parsed.rawPayload, checks) } : {}),
    ombudContrl: plan?.status === 'planned'
      ? { status: 'planned', sent: false, outcome: plan.outcome, sender: plan.sender, receiver: plan.receiver,
        rejectingDefectIds: plan.rejectingDefectIds, loggedDefectIds: plan.loggedDefectIds,
        // Steg 8 del 2: the planned interchange-level CONTRL is stored with its
        // bytes and hash. It is sent through the technical endpoint's CONTRL in S2,
        // whose outcome follows the same active service checks.
        rawPayload: plan.rawPayload, rawPayloadSha256: createHash('sha256').update(plan.rawPayload, 'utf8').digest('hex'),
        dispatch: 'technical_endpoint_contrl',
        ...(plannedAt ? {
          plannedAt: plannedAt.toISOString(),
          mailboxId: input.planMailboxId ?? null,
          sourceSha256: createHash('sha256').update(input.parsed.rawPayload).digest('hex'),
          environment: input.environment,
        } : {}) }
      : plan ? { status: plan.status, reason: plan.reason, sent: false } : null,
  }
}

export type InboundProcessingOutcome = { status: string; companyId: string | null; parseResultId: string | null; /** Originalet kom från testsystemet och ger aldrig en affärseffekt. */ testSystem?: true; /** Samma mejl är redan behandlat. Bara filens svar kan återstå (answerSameMail). */ sameMailAgain?: true; ackOriginal?: { edielMessageId: string; mailboxId: string; environment: string } }

/**
 * Steg 8: ett original per UNH. A received interchange with several UNH–UNT
 * messages becomes one post per UNH (UNA + UNB + that message + UNZ 1). Each
 * post is its own stored original; no field of one message is read from
 * another. The mail row keeps the physical interchange as evidence.
 */
export function splitReceivedInterchange(parsed: ParsedEdifactEnvelope): ParsedEdifactEnvelope[] {
  let interchange: ReturnType<typeof parseInterchange>
  try { interchange = parseInterchange(parsed.rawPayload) } catch { return [parsed] }
  if (interchange.messages.length < 2) return [parsed]
  const posts = splitInterchangePerMessage(interchange).map(raw => parseEdifactPayload(raw))
  return posts.length === interchange.messages.length ? posts : [parsed]
}

/** Antalet meddelanden i filen, och om något av dem ska besvaras med en CONTRL (en CONTRL besvaras aldrig). */
export function describeInterchangeFile(rawPayload: string): { messageCount: number; answered: boolean } {
  try {
    const { messages } = parseInterchange(rawPayload)
    return { messageCount: messages.length, answered: messages.some(message => message.family !== 'CONTRL') }
  } catch { return { messageCount: 0, answered: true } }
}

/** Avsändaren har redan använt filens UNB-referens. */
function repeatsReference(service: Record<string, unknown>): boolean {
  const { rejectingDefectIds } = objectValue(service.ombudContrl)
  return Array.isArray(rejectingDefectIds) && rejectingDefectIds.includes('A-UNB-DUBBLETT')
}

type FileOriginalQuery = { eq: (column: string, value: string) => { maybeSingle: () => PromiseLike<{ data: { raw_payload: string | null } | null; error: unknown }> } }
/** Ett original med flera meddelanden är filen själv. Ett ensamt meddelande är ett original utan känt bolag. */
async function isInterchangeFileOriginal(intake: { sourceMessageId: string }): Promise<boolean> {
  // Filens original har inget bolag. Bara dess egna bytes läses.
  const { data, error } = await (unattributedDb().from('ediel_messages').select('raw_payload') as FileOriginalQuery).eq('id', intake.sourceMessageId).maybeSingle()
  if (error) throw error
  const raw = text(data?.raw_payload)
  return raw !== null && describeInterchangeFile(raw).messageCount > 1
}

/** NY.54, R5.20: sparar hela filen som ett tekniskt original utan bolag och utan affär. Databasen avgör den tekniska ägaren. */
async function admitInterchangeFile(input: { inboundEmailMessageId: string; actorUserId: string | null; environment: EdielEnvironment
  parsed: ParsedEdifactEnvelope; interchangeService: Record<string, unknown> }): Promise<{ state: 'admitted' | 'already_received' } | { state: 'held'; code: string }> {
  if (!input.actorUserId) return { state: 'held', code: 'current_actor_required' }
  const parseResultId = await createParseResult({ inboundEmailMessageId: input.inboundEmailMessageId, companyId: null, parsed: answeredFileIdentity(input.parsed),
    interchangeService: input.interchangeService })
  try {
    await admitUnattributedTechnicalSource({ actorUserId: input.actorUserId, inboundEmailMessageId: input.inboundEmailMessageId, parseResultId,
      rawPayload: input.parsed.rawPayload, environment: input.environment })
    return { state: 'admitted' }
  } catch (error) {
    const message = objectValue(error).message
    const code = typeof message === 'string' ? /ediel_technical_\w+/.exec(message)?.[0] ?? null : null
    console.warn('[inbound-mail] interchange_file_original_held', { inboundEmailMessageId: input.inboundEmailMessageId, code })
    return code === 'ediel_technical_intake_physical_original_exists' ? { state: 'already_received' } : { state: 'held', code: code ?? 'unknown' }
  }
}

/** Köar en hållen fils eget svar. Ett stopp ger en kod till ärendet, aldrig ett annat svar. */
async function answerHeldFile(input: { inboundEmailMessageId: string; actorUserId: string | null; interchangeService: Record<string, unknown> }): Promise<FileReply> {
  const plan = objectValue(input.interchangeService.ombudContrl)
  if (plan.status !== 'planned') return { state: 'unplanned' }
  if (!input.actorUserId) return { state: 'missing', code: 'current_actor_required' }
  try {
    await queueHeldFileContrl({ inboundEmailMessageId: input.inboundEmailMessageId, actorUserId: input.actorUserId })
    return { state: 'queued', outcome: plan.outcome === 'positive' ? 'positive' : 'negative' }
  } catch (error) {
    const message = objectValue(error).message
    const code = error instanceof HeldPackagingContrlError ? error.code : typeof message === 'string' ? /ediel_\w+/.exec(message)?.[0] ?? 'unknown' : 'unknown'
    console.warn('[inbound-mail] held_file_contrl_missing', { inboundEmailMessageId: input.inboundEmailMessageId, code })
    return { state: 'missing', code }
  }
}

/** V2-BLANDADE: the post's own UNH..UNT text, byte for byte as split from the parent. */
function splitPostUnhMessage(rawPayload: string): string {
  const parsed = parseInterchange(rawPayload)
  if (parsed.messages.length !== 1) throw new Error('ediel_split_post_single_unh_required')
  const terminator = parsed.una.segmentTerminator
  return splitMessageSegments(parsed.messages[0]).join(terminator) + terminator
}

async function createSplitInterchangeChild(input: { parentInboundEmailMessageId: string; companyId: string; post: ParsedEdifactEnvelope }): Promise<string> {
  const { data, error } = await supabaseService.rpc('gridex_ediel_split_interchange_child_v1', {
    p_parent_id: input.parentInboundEmailMessageId, p_company_id: input.companyId,
    p_raw_payload: input.post.rawPayload, p_unh_message: splitPostUnhMessage(input.post.rawPayload),
  })
  if (error) throw new Error(`ediel_split_child_failed:${error.message}`)
  if (typeof data !== 'string' || !data) throw new Error('ediel_split_child_receipt_invalid')
  return data
}

/** V2-BLANDADE: one company for every UNH (or none resolved at all) keeps the
 * per-UNH path under that company; different companies, or a resolved company
 * next to an unresolved UNH, is a mixed interchange. */
export function planInterchangeTenantSplit(tenants: readonly { status: string; companyId: string | null }[]):
  { kind: 'single'; companyId: string | null } | { kind: 'mixed'; companyIds: string[] } {
  const companyIds = [...new Set(tenants.map(tenant => tenant.status === 'resolved' ? tenant.companyId : null).filter((id): id is string => Boolean(id)))]
  const unresolved = tenants.some(tenant => tenant.status !== 'resolved' || !tenant.companyId)
  if (companyIds.length > 1 || (companyIds.length === 1 && unresolved)) return { kind: 'mixed', companyIds }
  return { kind: 'single', companyId: companyIds[0] ?? null }
}

type InboundProcessingInput = {
  inboundEmailMessageId: string
  actorUserId?: string | null
  testCenterTenantBinding?: TestCenterTenantBinding | null
  expectedEnvironment?: EdielEnvironment
  lease?: InboundLeaseReceipt
  /** Native proof harness only; see lib/ediel/inbound/environmentGate.ts. */
  allowTestEnvironmentBusinessEffects?: boolean
}

export async function processInboundEmailMessage(input: InboundProcessingInput): Promise<InboundProcessingOutcome> {
  const readable: { previousCompanyId?: string | null } = {}
  const outcome = await processStoredInboundEmail(input, readable)
  // Mejlet gick inte att läsa förra gången men går nu, till exempel med ett kompletterat certifikat. Ärendet
  // stängs först när behandlingen är klar. Går det inte att stänga står det kvar, och "Processa om" stänger det.
  if (readable.previousCompanyId !== undefined) {
    await closeUnreadableMailCase({ mailId: input.inboundEmailMessageId, companyId: readable.previousCompanyId,
      resolution: 'mail_became_readable', actorUserId: input.actorUserId ?? null })
      .catch((error: unknown) => console.warn('[inbound-mail] unreadable_mail_case_not_closed', { inboundEmailMessageId: input.inboundEmailMessageId, code: error instanceof Error ? error.message : null }))
  }
  return outcome
}

async function processStoredInboundEmail(input: InboundProcessingInput, readable: { previousCompanyId?: string | null }): Promise<InboundProcessingOutcome> {
  const { data, error } = await supabaseService
    .from('inbound_email_messages')
    .select('*, ediel_mailboxes(*)')
    .eq('id', input.inboundEmailMessageId)
    .maybeSingle()

  if (error) throw error
  const row = data as Record<string, unknown> | null
  if (!row) throw new Error('Inbound email hittades inte.')
  // SV.11: svaret är sänt och innehållet borttaget. Det finns inget kvar att behandla.
  if (row.match_status === 'wrong_recipient_erased') return { status: 'manual_review', companyId: null, parseResultId: null }

  if (row.imap_uid != null && row.id !== input.inboundEmailMessageId) throw new Error('inbound_reuse_source_changed')

  const mailbox = row.ediel_mailboxes as {
    id?: string | null
    company_id?: string | null
    environment?: string | null
    mailbox?: string | null
    email_address?: string | null
    address?: string | null
  } | null
  const environment = readRetainedInboundEnvironment(row)
  // Use the same retained envelope and mailbox values that drive processing.
  // A queue claim against a legacy default is not evidence of its environment.
  if (input.expectedEnvironment && (row.environment !== input.expectedEnvironment || environment !== input.expectedEnvironment)) {
    throw new Error('inbound_processing_environment_mismatch')
  }
  const trustedExistingCompanyId = resolveTrustedTestCenterCompanyId({
    row,
    environment: text(row.environment),
    binding: input.testCenterTenantBinding,
  })

  // An existing packaging plan belongs to the original. Even an early MIME,
  // DSN or environment hold would replace match_payload and erase that plan.
  // Never rebuild, dispatch or authorize a retained reply during reprocessing.
  const priorService = objectValue(objectValue(row.match_payload).interchangeService)
  const priorPlan = objectValue(priorService.ombudContrl)
  if (priorPlan.status === 'planned' || priorPlan.sent === true || priorPlan.rawPayload !== undefined) {
    if (trustedExistingCompanyId) throw new Error('Test Center-underlaget väntar på granskning och kan inte köras om.')
    return { status: 'manual_review', companyId: null, parseResultId: null }
  }

  // A born technical-only original never acquires business authority when a
  // later registry lookup would resolve its legal party. Read before matchers.
  const protectedIntake = await readUnattributedTechnicalIntake({
    inboundEmailMessageId: input.inboundEmailMessageId,
    actorUserId: input.actorUserId ?? null,
  })
  // NY.54: filens eget original bär bara filens CONTRL. Delarna behandlas var för sig, även när filen körs om.
  if (protectedIntake && !(await isInterchangeFileOriginal(protectedIntake))) {
    if (trustedExistingCompanyId) throw new Error('Test Center-underlaget väntar på granskning och kan inte köras om.')
    await updateInboundEmailProcessingStatus({
      inboundEmailMessageId: input.inboundEmailMessageId,
      companyId: null,
      status: 'manual_review',
      matchStatus: 'technical_only_unattributed',
      matchPayload: { sourceMessageId: protectedIntake.sourceMessageId, authorizesBusinessEffect: false },
    })
    return { status: 'manual_review', companyId: null, parseResultId: protectedIntake.parseResultId }
  }

  // Ett mejl som inte kunde läsas blir ett ärende här, i mottagningen, så att det syns oavsett om
  // posten hämtades av jobbet eller för hand. Ett misslyckat sparande gör att jobbet försöker igen.
  const recordUnreadable = (matchStatus: string, errorMessage: string, attachments: Array<Record<string, unknown>> = []) =>
    recordUnreadableInboundMail({ environment, attachments,
      mail: { ...row, id: input.inboundEmailMessageId, match_status: matchStatus, error_message: errorMessage } })

  const quarantineDsn = async (raw: string,sourceField:DsnSourceField,attachmentId?:string|null) => {
    // The returned original cannot establish the report's tenant or authorize
    // business processing. Preserve mailbox attribution until attempt matching
    // and recipient verification can be performed by a transport handler.
    const companyId = text(row.company_id)
    // EDIEL02.06: an uninspectable/over-limit MIME structure stays out of business ingestion exactly like a DSN, but it is
    // not a delivery status notification: it is held as a MIME-structure quarantine of the physical original.
    if (!inspectMimeStructure(raw).deliveryStatus) {
      const errorMessage = 'Mejlets MIME-struktur kunde inte tolkas. Originalet är i karantän för granskning.'
      await updateInboundEmailProcessingStatus({
        inboundEmailMessageId: input.inboundEmailMessageId,
        companyId,
        status: 'manual_review',
        matchStatus: 'mime_structure_quarantine',
        matchPayload: { classification: 'malformed_mime', sourceField, authorizesBusinessEffect: false },
        errorMessage,
      })
      await recordUnreadable('mime_structure_quarantine', errorMessage)
      return { status: 'manual_review', companyId, parseResultId: null }
    }
    const deliveryStatusReport = parseDeliveryStatusReport(raw)
    const transportCandidates = await projectDsnTransportCandidates(row, deliveryStatusReport)
    let sourceObservation:Awaited<ReturnType<typeof recordDsnSourceObservation>>|null=null
    let observationStatus='not_qualified'
    if(companyId&&input.actorUserId&&transportCandidates.status==='candidate_found'){
      try{
        sourceObservation=await recordDsnSourceObservation({companyId,actorUserId:input.actorUserId,
          inboundEmailMessageId:input.inboundEmailMessageId,sourceField,attachmentId,rawSource:raw})
        observationStatus=sourceObservation?'source_matched_unverified':'not_qualified'
      }catch{observationStatus='source_observation_held'}
    }
    await updateInboundEmailProcessingStatus({
      inboundEmailMessageId: input.inboundEmailMessageId,
      companyId,
      status: 'manual_review',
      matchStatus: 'dsn_transport_review',
      matchPayload: { classification: 'delivery_status_notification', transportCorrelation: 'unverified',
        deliveryStatusReport, transportCandidates, sourceObservation, observationStatus },
      errorMessage: 'Leveransrapport kräver verifierad korrelation till transportförsök och mottagare.',
    })
    return { status: 'manual_review', companyId, parseResultId: null }
  }
  let verifiedAcknowledgement: Awaited<ReturnType<typeof readVerifiedSmimeAcknowledgement>> = null
  const rawEmail = row.raw_email
  const retainedImapMime = readRetainedImapMime(row)
  if (retainedImapMime.kind === 'unverified') {
    const companyId = text(row.company_id)
    await updateInboundEmailProcessingStatus({
      inboundEmailMessageId: input.inboundEmailMessageId,
      companyId,
      status: 'manual_review',
      matchStatus: IMAP_ORIGINAL_CUSTODY_UNVERIFIED,
      errorMessage: 'Det sparade mejlet kunde inte verifieras mot det mottagna IMAP-originalet.',
    })
    return { status: 'manual_review', companyId, parseResultId: null }
  }
  const holdMultipleEdifactOriginals = async () => {
    const companyId = text(row.company_id)
    await updateInboundEmailProcessingStatus({
      inboundEmailMessageId: input.inboundEmailMessageId,
      companyId,
      status: 'manual_review',
      matchStatus: MULTIPLE_EDIFACT_ORIGINALS,
      errorMessage: 'Flera EDIFACT-original finns i samma mejl. Granska originalet och be avsändaren skicka varje utbyte separat.',
    })
    return { status: 'manual_review', companyId, parseResultId: null }
  }
  if (typeof rawEmail === 'string' && isDeliveryStatusNotification(rawEmail)) {
    verifiedAcknowledgement = await readVerifiedSmimeAcknowledgement(row, rawEmail)
    if (!verifiedAcknowledgement) return quarantineDsn(rawEmail,'raw_email')
  }
  if (retainedImapMime.kind === 'verified' && retainedImapMime.mime.physicalEdifactCandidateCount > 1) {
    return holdMultipleEdifactOriginals()
  }
  if (typeof row.body_text === 'string' && isDeliveryStatusNotification(row.body_text)) {
    return quarantineDsn(row.body_text,'body_text')
  }

  const attachmentResult = await supabaseService
    .from('inbound_email_attachments')
    .select('id,raw_text,is_edifact_candidate,filename,mime_type,metadata')
    .eq('inbound_email_message_id', input.inboundEmailMessageId)
    .order('is_edifact_candidate', { ascending: false })
    .limit(MAX_PHYSICAL_ATTACHMENTS + 1)

  if (attachmentResult.error) throw attachmentResult.error
  const retainedAttachments = (attachmentResult.data ?? []) as Array<Record<string, unknown>>
  const attachments = retainedAttachments.filter(attachment => objectValue(attachment.metadata).retainedSmimeRecovery !== true)
  const hasProtectedProjection = retainedAttachments.length !== attachments.length
  if (trustedExistingCompanyId && retainedAttachments.length > 0) {
    throw new Error('Test Center-underlaget innehåller oväntade fysiska bilagor.')
  }
  if (retainedAttachments.length > MAX_PHYSICAL_ATTACHMENTS) {
    const companyId = text(row.company_id)
    const errorMessage = 'Mail innehåller fler fysiska bilagor än den kompletta mottagningsgränsen.'
    await updateInboundEmailProcessingStatus({ inboundEmailMessageId: input.inboundEmailMessageId, companyId,
      status: 'manual_review', matchStatus: 'physical_attachment_limit_exceeded', errorMessage })
    await recordUnreadable('physical_attachment_limit_exceeded', errorMessage, retainedAttachments)
    return { status: 'manual_review', companyId, parseResultId: null }
  }
  for (const attachment of attachments) {
    const raw=attachment.raw_text
    if (typeof raw==='string' && isDeliveryStatusNotification(raw)) return quarantineDsn(raw,'attachment',text(attachment.id))
  }
  // Technical lists have their own positional format, legal storage decision
  // and source-bound reconciliation. They never enter the EDIFACT/ACK engine.
  const aiCandidates = [...new Map([
    { raw: row.body_text, filename: null },
    { raw: row.raw_edifact_payload, filename: null },
    ...attachments.map(a => ({ raw: a.raw_text, filename: a.filename })),
  ].filter((candidate): candidate is { raw: string; filename: unknown } => typeof candidate.raw === 'string' && /^\uFEFF?(AI|BI);/.test(candidate.raw))
    .map(candidate => [candidate.raw, candidate] as const)).values()]
  if (!verifiedAcknowledgement && aiCandidates.length) {
    if (trustedExistingCompanyId) throw new Error('Test Center-underlaget är inte ett verifierbart UTILTS E66-original.')
    if (aiCandidates.length !== 1) throw new Error('ai_bi_reconciliation_physical_source_ambiguous')
    const companyId = text(row.company_id), actorUserId = text(input.actorUserId)
    if (!companyId || !actorUserId) throw new Error('ai_bi_reconciliation_verified_execution_context_required')
    const source = aiCandidates[0], technical = parseAiBiTechnicalFile(source.raw)
    if (row.environment !== 'test' && row.environment !== 'production') throw new Error('ai_bi_reconciliation_environment_required')
    const message = await registerInboundCanonicalMessage({ actorUserId, input: {
      actorUserId, companyId, direction: 'inbound', messageStandard: 'ai_list', messageFamily: 'AI_LIST',
      messageCode: technical.header.listType, messageVersion: technical.header.version, environment: row.environment,
      testFlag: row.environment === 'test' ? 1 : 0, status: 'received', transportType: 'imap',
      mailbox: text(row.mailbox_id), mailboxMessageId: input.inboundEmailMessageId,
      senderEdielId: technical.header.networkEdielId, receiverEdielId: technical.header.supplierEdielId,
      senderName: technical.header.networkName, receiverName: technical.header.supplierName,
      senderEmail: text(row.from_address), receiverEmail: text(row.to_address),
      rawPayload: source.raw, fileName: text(source.filename), mimeType: 'text/csv',
      parsedPayload: { importedVia: 'imap', inboundEmailMessageId: input.inboundEmailMessageId,
        ...inboundEnvironmentGateReport(decideInboundEnvironmentGate(row.environment, {
          allowTestEnvironmentBusinessEffects: input.allowTestEnvironmentBusinessEffects })) },
      requiresContrl: false, requiresAperak: false, contrlStatus: 'not_required', aperakStatus: 'not_required', utiltsErrStatus: 'not_required',
    } })
    await updateInboundEmailProcessingStatus({ inboundEmailMessageId: input.inboundEmailMessageId, companyId,
      status: 'processed', matchStatus: 'ai_bi_reconciled', matchPayload: { classification: 'ai_bi_reconciliation', sourceMessageId: message.id } })
    return { status: 'processed', companyId, parseResultId: null }
  }
  // A stored projection may mirror a physical part, but two retained parts
  // are distinct originals even when their decoded contents are identical.
  const attachmentOriginals = attachments.flatMap((attachment) => {
    const metadata = objectValue(attachment.metadata)
    const isSmimeProjection = attachment.mime_type === 'application/pkcs7-mime' &&
      attachment.filename === 'smime.p7m' && metadata.decryptedPayloadStoredInBodyText === true
    if (isSmimeProjection) return []
    const original = extractPhysicalEdifactCandidate(text(attachment.raw_text))
    return original ? [original] : []
  })
  const copies = new Set(attachmentOriginals)
  const storedProjection = extractPhysicalEdifactCandidate(text(row.raw_edifact_payload))
  if (storedProjection) copies.add(storedProjection)

  // The actual MIME is available independently of the attachment projection.
  // This also holds a legacy mail whose first stored projection hid siblings.
  const bodyText = typeof row.body_text === 'string' ? row.body_text : null
  const retainedMime = retainedImapMime.kind === 'verified'
    ? retainedImapMime.mime
    : splitMimeParts(typeof rawEmail === 'string' ? rawEmail : null)
  const retainedBody = bodyText !== rawEmail ? splitMimeParts(bodyText) : retainedMime
  for (const projection of [retainedMime.rawEdifactPayload, retainedBody.rawEdifactPayload]) {
    const original = extractPhysicalEdifactCandidate(projection)
    if (original) copies.add(original)
  }
  if (row.match_status === MULTIPLE_EDIFACT_ORIGINALS || attachmentOriginals.length > 1 ||
      (verifiedAcknowledgement && retainedMime.physicalEdifactCandidateCount > 0) ||
      copies.size > 1 || retainedMime.physicalEdifactCandidateCount > 1 || retainedBody.physicalEdifactCandidateCount > 1) {
    return holdMultipleEdifactOriginals()
  }
  const physicalParsed = verifiedAcknowledgement ?? parseInboundEmailContent({
    rawEmail: typeof rawEmail === 'string' ? rawEmail : null,
    bodyText,
    attachmentText: copies.values().next().value,
  })
  const recovery = physicalParsed || trustedExistingCompanyId ? null : await recoverRetainedSmimeAck({
    row, actorUserId: input.actorUserId, lease: input.lease, hasProtectedProjection,
  })
  const parsed = recovery?.parsed ?? physicalParsed

  if (trustedExistingCompanyId && (parsed?.messageFamily !== 'UTILTS' || parsed.messageCode?.toUpperCase() !== 'E66')) {
    throw new Error('Test Center-underlaget är inte ett verifierbart UTILTS E66-original.')
  }

  if (!parsed) {
    await updateInboundEmailProcessingStatus({
      inboundEmailMessageId: input.inboundEmailMessageId,
      companyId: typeof row.company_id === 'string' ? row.company_id : null,
      status: 'manual_review',
      matchStatus: 'missing_payload',
      errorMessage: 'Mail saknar EDIFACT payload.',
    })
    await recordUnreadable('missing_payload', 'Mail saknar EDIFACT payload.', retainedAttachments)
    return { status: 'manual_review', companyId: typeof row.company_id === 'string' ? row.company_id : null, parseResultId: null }
  }
  if (concludedUnreadable(row.match_status)) readable.previousCompanyId = text(row.company_id)

  if (!environment) {
    const companyId = text(row.company_id)
    await updateInboundEmailProcessingStatus({
      inboundEmailMessageId: input.inboundEmailMessageId, companyId, status: 'manual_review',
      matchStatus: INBOUND_ORIGINAL_ENVIRONMENT_UNVERIFIED,
      errorMessage: 'Meddelandets Ediel-miljö kunde inte verifieras. Kontrollera det sparade originalet och brevlådan.',
    })
    return { status: 'manual_review', companyId, parseResultId: null }
  }

  // CONTRL på ombudsnivå: kuvert- och tjänstekontroller och den planerade
  // tekniska kvittensen med vänd UNB, innan bolaget är känt. Nya avvisningar
  // står i läget 'logg' och sparas på tolkningsraden; inget skickas här.
  // V2-BLANDADE: a company-bound child of a split interchange has no interchange
  // of its own; the ombud checks and the CONTRL plan stay with the parent row.
  const splitParentId = text(row.split_parent_id)
  const packagingReview = requiresUtiltsPackagingReview(parsed.rawPayload)
  // Bara en fil som ska delas prövas som fil. Test Center, återläst S/MIME och verifierade kvittenser delas inte.
  const file = splitParentId || recovery || verifiedAcknowledgement || trustedExistingCompanyId ? null : describeInterchangeFile(parsed.rawPayload)
  const severalMessages = file !== null && file.messageCount > 1
  const observeAt = (planAt?: Date, wholeFile = severalMessages) => observeInterchangeService({
      planAt,
      planMailboxId: text(row.mailbox_id),
      // Recovery verifies the protected ACK separately. Its encrypted IMAP original
      // has no clear UNB keys. Still require a successful duplicate lookup.
      verifiedImap: retainedImapMime.kind === 'verified' && !recovery
        ? { id: row.id, sender: row.sender_ediel_id, reference: row.interchange_reference }
        : null,
      inboundEmailMessageId: input.inboundEmailMessageId, environment, parsed,
      ...(wholeFile && file ? { file } : {}),
    })

  const observed: Record<string, unknown> = splitParentId
    ? { version: 1, splitParentId, findings: [], ombudContrl: { status: 'held', reason: 'split_child_parent_owns_interchange', sent: false } }
    : await observeAt(packagingReview || severalMessages ? new Date() : undefined)
  // T 24-A-7 s. 13 och 25: en fil med en redan använd referens avvisas med negativ CONTRL. Den får ett eget
  // tekniskt original och svar, precis som en fil med flera meddelanden, och rör aldrig det första originalet.
  const reused = repeatsReference(observed)
  // Samma mejl läst en gång till är ingen ny överföring (T 24-A-7 s. 43). Den första läsningen har filens enda svar.
  // Kan bara den här brevlådan svara köar körningen svaret från originalet (answerSameMail). Här behandlas inget.
  const original = file && reused ? await originalOfSameMail(String(row.id), environment) : null
  if (original) {
    // Spara svarsskyldigheten i samma skrivning som gör att IMAP får arkivera kopian.
    const sameMailAnswerPending = original.answersFor && file?.answered === true && row.imap_uid != null && row.received_at_source === 'imap_internal_date'
      && (original.originals.length > 0 || original.matchStatus === INTERCHANGE_FILE_REJECTED || original.matchStatus === 'utilts_packaging_review')
    await updateInboundEmailProcessingStatus({ inboundEmailMessageId: input.inboundEmailMessageId, companyId: text(row.company_id), status: 'processed',
      matchStatus: 'same_mail_again', matchPayload: { ...objectValue(row.match_payload), authorizesBusinessEffect: false, sameMailAnswerPending } })
    return { status: 'processed', companyId: text(row.company_id), parseResultId: null, sameMailAgain: true }
  }
  // Bara brevlådans egen mottagningstid visar vilken fil som är den senaste.
  const reusedReference = !severalMessages && file?.answered === true && reused && row.received_at_source === 'imap_internal_date'
  const interchangeService = reusedReference ? await observeAt(new Date(), true) : observed
  const wholeFile = severalMessages || reusedReference

  const receivedAt = text(row.received_at), receivedTime = receivedAt ? new Date(receivedAt) : null
  const received = receivedTime && Number.isFinite(receivedTime.getTime()) ? receivedTime : null
  const fileDueAt = received ? addEdielAckDeadline(received).toISOString() : null
  const recordHeldFile = (reply: FileReply, cause?: 'interchange_file_content_held') => recordHeldFileCase({ mailId: input.inboundEmailMessageId,
    mailboxId: text(row.mailbox_id), environment, receivedAt, messageCount: file?.messageCount ?? 0, interchangeService, reply, cause })

  // Steg 8: ett original per UNH. The ombud-level service checks and CONTRL
  // plan above belong to the whole interchange; everything below is per UNH.
  const mailboxId =
    typeof row.ediel_mailbox_id === 'string'
      ? row.ediel_mailbox_id
      : typeof row.mailbox_id === 'string'
        ? row.mailbox_id
        : mailbox?.id ?? null
  const mailboxAddress = mailbox?.mailbox ?? mailbox?.email_address ?? mailbox?.address ?? null

  const resolvePostTenant = (parsed: ParsedEdifactEnvelope) => resolveTenantForInboundEdiel({
    existingCompanyId: trustedExistingCompanyId,
    // Only a company-owned mailbox is a (non-overriding) hint. The stored
    // row's company may come from the decrypting S/MIME certificate; a
    // platform-shared mailbox has no company, so EDIFACT alone decides.
    mailboxCompanyId: mailbox?.company_id ?? null,
    mailboxId,
    mailbox: mailboxAddress,
    environment,
    // NY.58: en del har filens mottagningstid men inte dess tidskälla. Databasen prövar filens.
    receivedAt: row.received_at_source || splitParentId ? text(row.received_at) : null,
    parsed,
  })

  /** Mejlet får stanna hos bolaget bara när varje meddelande är dess eget. */
  const fileCompany = async (storedCompanyId: string): Promise<string | null> => {
    for (const post of splitReceivedInterchange(parsed)) {
      const owner = await resolvePostTenant(post)
      if (owner.status !== 'resolved' || owner.companyId !== storedCompanyId) return null
    }
    return storedCompanyId
  }

  // B.Q3 / PROV.A14. Keep the technical result on the physical mail.
  // A packaging conflict cannot authorize a child, a tenant or a business effect.
  const reuseUnavailable = 'reuseUnavailable' in interchangeService && interchangeService.reuseUnavailable === true
  // Samma svar oavsett brevlåda: en fil i bolagets egen brevlåda behandlas som i den gemensamma.
  const mailboxOwner = text(mailbox?.company_id)
  if (mailboxOwner && row.company_id === mailboxOwner && file && !reuseUnavailable && (packagingReview || wholeFile)) {
    const version = await releaseMailboxAttribution({ inboundEmailMessageId: input.inboundEmailMessageId, companyId: mailboxOwner,
      version: text(row.updated_at), actorUserId: text(input.actorUserId) })
    if (version) Object.assign(row, { company_id: null, updated_at: version })
  }
  if (reuseUnavailable && 'orderUnproven' in interchangeService && !trustedExistingCompanyId) {
    // Två olika filer med samma referens kom samma sekund. Båda hålls, och ärendet säger vad som ska göras.
    const storedCompanyId = text(row.company_id), companyId = storedCompanyId ? await fileCompany(storedCompanyId) : null
    const reason = unprovenOrderReason(received ?? new Date())
    await recordRejectedInterchangeCase({ mailId: input.inboundEmailMessageId, companyId, storedCompanyId, mailboxId: text(row.mailbox_id),
      environment, reason, receivedAt, dueAt: fileDueAt, cause: 'interchange_order_unproven' })
    if (storedCompanyId) {
      if (!companyId) await auditClearedTenantAttribution({ inboundEmailMessageId: input.inboundEmailMessageId, storedCompanyId,
        verifiedCompanyId: null, actorUserId: text(input.actorUserId) })
      await updateInboundEmailProcessingStatus({ inboundEmailMessageId: input.inboundEmailMessageId, companyId, status: 'manual_review',
        matchStatus: INTERCHANGE_REUSE_REVIEW, errorMessage: reason,
        matchPayload: { ...objectValue(row.match_payload), authorizesBusinessEffect: false, interchangeService } })
      return { status: 'manual_review', companyId, parseResultId: null }
    }
  }
  if (reuseUnavailable || packagingReview) {
    if (trustedExistingCompanyId) throw new Error('Test Center-underlaget väntar på granskning och kan inte köras om.')
    // An attributed original stays under its existing custody. For an
    // unassigned original compare the version read before planning the ACK.
    if (row.company_id === null) {
      const version = text(row.updated_at)
      if (!version) throw new Error(reuseUnavailable ? 'inbound_reuse_source_changed' : 'inbound_packaging_source_changed')
      // Ärendet sparas före beslutet och säger vad filen är. Svaret köas först när planen är sparad.
      const answer = file && wholeFile && !reuseUnavailable
        ? (reply: FileReply) => recordHeldFile(reply, 'interchange_file_content_held') : null
      await answer?.({ state: 'missing', code: 'pending' })
      await holdUnattributedPackaging({
        inboundEmailMessageId: input.inboundEmailMessageId,
        version,
        reuseUnavailable,
        matchPayload: objectValue(row.match_payload),
        interchangeService,
      })
      await answer?.(await answerHeldFile({ inboundEmailMessageId: input.inboundEmailMessageId, actorUserId: text(input.actorUserId), interchangeService }))
    }
    return { status: 'manual_review', companyId: null, parseResultId: null }
  }

  // NY.54, R5.20: hela filen prövas före delningen. Bara en fil med planerad positiv CONTRL delas. Annars
  // skapas ingen del, inget original och ingen affär. Filens svar är planerat här och köas när mejlet är sparat som hållet.
  const filePlan = objectValue(interchangeService.ombudContrl)
  const filePassed = filePlan.status === 'planned' && filePlan.outcome === 'positive'
  // Filens original sparas före delarna. Det får filens enda CONTRL, och delarna får ingen egen.
  const fileOriginal = file && severalMessages && file.answered && filePassed && !protectedIntake
    ? await admitInterchangeFile({ inboundEmailMessageId: input.inboundEmailMessageId, actorUserId: text(input.actorUserId), environment, parsed, interchangeService })
    : { state: 'admitted' as const }
  if (file && wholeFile && file.answered && (!filePassed || fileOriginal.state === 'already_received')) {
    const storedCompanyId = text(row.company_id)
    const companyId = storedCompanyId ? await fileCompany(storedCompanyId) : null
    const planned = filePlan.status === 'planned'
    const reason = filePassed ? conflictingFileReason(file.messageCount, received ?? new Date())
      : rejectedFileReason(file.messageCount, interchangeService.fileCheck as InterchangeFileCheck, planned ? { state: 'missing', code: 'pending' } : { state: 'unplanned' }, received ?? new Date())
    await recordRejectedInterchangeCase({ mailId: input.inboundEmailMessageId, companyId, storedCompanyId, mailboxId: text(row.mailbox_id),
      environment, reason, receivedAt, dueAt: fileDueAt })
    if (storedCompanyId) {
      if (!companyId) await auditClearedTenantAttribution({ inboundEmailMessageId: input.inboundEmailMessageId, storedCompanyId,
        verifiedCompanyId: null, actorUserId: text(input.actorUserId) })
      await updateInboundEmailProcessingStatus({ inboundEmailMessageId: input.inboundEmailMessageId, companyId, status: 'manual_review',
        matchStatus: INTERCHANGE_FILE_REJECTED, errorMessage: reason,
        matchPayload: { ...objectValue(row.match_payload), authorizesBusinessEffect: false, interchangeService } })
    } else {
      const version = text(row.updated_at)
      if (!version) throw new Error('inbound_packaging_source_changed')
      await holdUnattributedPackaging({ inboundEmailMessageId: input.inboundEmailMessageId, version, fileRejection: reason,
        matchPayload: objectValue(row.match_payload), interchangeService })
      // NY.54: även en avvisad fil besvaras. Planen är sparad, och svaret köas från adressens ägare.
      if (!filePassed && planned) await describeHeldFile(input.inboundEmailMessageId,
        await recordHeldFile(await answerHeldFile({ inboundEmailMessageId: input.inboundEmailMessageId, actorUserId: text(input.actorUserId), interchangeService })))
    }
    return { status: 'manual_review', companyId, parseResultId: null }
  }

  const processParsedOriginal = async (parsed: ParsedEdifactEnvelope, resolvedTenant?: Awaited<ReturnType<typeof resolvePostTenant>>): Promise<InboundProcessingOutcome> => {
  // Miljöspärren: ett original i testmiljön lagras och kvitteras, men ger
  // inga affärseffekter. Beslutet fattas här, en gång, och följer originalet.
  // Detsamma gäller ett original från testsystemet i produktion (NY.68).
  const environmentGate = decideInboundEnvironmentGate(environment, {
    allowTestEnvironmentBusinessEffects: input.allowTestEnvironmentBusinessEffects,
  }) ?? decideTestSystemGate(environment, parsed.rawPayload)

  // Steg 8: bolaget väljs en gång per UNH. A split interchange passes the
  // tenant it already resolved for this UNH's own bytes.
  const resolution = resolvedTenant ?? await resolvePostTenant(parsed)
  // Incident, parse and mail projections must not retain other companies'
  // directory candidates when this message has no verified recipient.
  const tenant = resolution.status === 'resolved' && resolution.companyId ? resolution : {
    ...resolution, companyId: null, candidates: [], evidence: [],
    shared: resolution.shared && { ...resolution.shared, companyId: null, candidateCompanyIds: [], evidence: [] },
  }

  if (trustedExistingCompanyId && (tenant.status !== 'resolved' || tenant.companyId !== trustedExistingCompanyId)) {
    throw new Error('Test Center tenantbindning kunde inte verifieras efter parsning.')
  }

  if (recovery && (tenant.status !== 'resolved' || tenant.companyId !== recovery.scope.p_company_id)) {
    throw new Error('retained_smime_projection_tenant_mismatch')
  }

  // Mail stored under another company (legacy S/MIME certificate attribution)
  // than the verified tenant is held before any parse row is written, and the
  // mail row's company is cleared. Legacy inbound_smime payload rows written
  // with the certificate's company are not touched here (follow-up S1-G).
  const storedCompanyId = text(row.company_id)
  if (tenant.status === 'resolved' && tenant.companyId && storedCompanyId && storedCompanyId !== tenant.companyId) {
    await auditClearedTenantAttribution({ inboundEmailMessageId: input.inboundEmailMessageId, storedCompanyId,
      verifiedCompanyId: tenant.companyId, actorUserId: text(input.actorUserId) })
    await updateInboundEmailProcessingStatus({
      inboundEmailMessageId: input.inboundEmailMessageId,
      companyId: null,
      status: 'manual_review',
      matchStatus: 'tenant_attribution_conflict',
      errorMessage: 'Mailet var sparat under ett annat bolag än det verifierade EDIFACT-bolaget. Bolaget är nollställt; granska manuellt.',
      matchPayload: { classification: 'tenant_attribution_conflict', storedCompanyId, resolvedCompanyId: tenant.companyId, authorizesBusinessEffect: false },
    })
    return { status: 'manual_review', companyId: null, parseResultId: null }
  }

  // Never route an unassigned original to an alternative company.
  const felMottagare = tenant.status !== 'resolved' && tenant.shared?.legalReceiverUnknown === true
    ? planFelMottagareAperak({ rawPayload: parsed.rawPayload, tenantStatus: tenant.status, legalReceiverUnknown: true,
      receivedAt: text(row.received_at) ?? text(row.created_at), interchangeReference: buildEdielInterchangeReference() })
    : null
  const insert = (service: Record<string, unknown>, firstId?: string) => createParseResult({
    inboundEmailMessageId: input.inboundEmailMessageId,
    companyId: tenant.companyId,
    parsed,
    tenantResolution: tenant.shared,
    recoveredSmime: Boolean(recovery),
    interchangeService: felMottagare ? { ...service, felMottagareAperak: felMottagare } : service,
    ...(firstId ? { firstId } : {}),
  })
  const parseResultId = tenant.companyId && posts.length === 1 && parsed.messageFamily === 'PRODAT'
    && !recovery && !splitParentId && objectValue(interchangeService.ombudContrl).status === 'planned'
    ? await persistProdatParse({ companyId: tenant.companyId, inboundEmailMessageId: input.inboundEmailMessageId,
      current: interchangeService, observeAt, insert })
    : await insert(interchangeService)

  if (tenant.status !== 'resolved' || !tenant.companyId) {
    const unresolvedTenantStatus = tenant.status === 'ambiguous' ? 'ambiguous' : 'unassigned'
    // Customer tasks are skipped without a tenant. Keep the escalation on
    // both the technical incident and the inbound mail's own review record.
    const reviewReason = felMottagare?.status === 'response_required'
      ? 'SV.11 – Fel juridisk mottagare i PRODAT. Negativt APERAK ska sändas inom kvittensfristen. Underrätta avsändaren genast och sänd inte meddelandet vidare.'
      : null
    const technicalSource = await createUnresolvedInboundEdielMessage({
      companyId: tenant.companyId,
      actorUserId: input.actorUserId ?? null,
      inboundEmailMessageId: input.inboundEmailMessageId,
      parseResultId,
      parsed,
      tenantStatus: unresolvedTenantStatus,
      reasons: reviewReason ? [reviewReason, ...tenant.reasons] : tenant.reasons,
      candidates: tenant.candidates,
      environment,
      tenantResolution: tenant.shared,
    })
    const reviewMessage = technicalSource === null && ['PRODAT', 'UTILTS'].includes(parsed.messageFamily)
      ? [reviewReason, 'Teknisk incidentregistrering kunde inte bekräftas. Kontrollera original och händelselogg före omtag.'].filter(Boolean).join(' ')
      : reviewReason
    await updateInboundEmailProcessingStatus({
      inboundEmailMessageId: input.inboundEmailMessageId,
      companyId: tenant.companyId,
      status: 'manual_review',
      matchStatus: tenant.status,
      ...(reviewMessage ? { errorMessage: reviewMessage } : {}),
      matchPayload: { tenant, parsed },
    })
    await createInboundMailTask({
      companyId: tenant.companyId,
      title: 'Inkommande Ediel-mail saknar säker tenant-match',
      description: reviewReason ?? (tenant.reasons.join('\n') || 'Systemet kunde inte matcha company_id säkert.'),
      metadata: { inboundEmailMessageId: input.inboundEmailMessageId, parseResultId, tenant, parsed },
      actorUserId: input.actorUserId ?? null,
    })
    return { status: 'manual_review', companyId: null, parseResultId }
  }

  await attributeInboundEmailToTenant({ inboundEmailMessageId: input.inboundEmailMessageId, companyId: tenant.companyId })

  // Testsystemets referenser och anläggningar är påhittade. De får aldrig knytas till en riktig begäran eller mätpunkt.
  const testSystem = environmentGate?.reason === TEST_SYSTEM_STORE_AND_ACKNOWLEDGE_ONLY
  const unmatched: InboundEntityMatch = { status: 'not_checked', entityType: null, entityId: null, confidence: 0, candidates: [],
    reasons: ['Originalet kommer från testsystemet 91100 och knyts inte till bolagets affärer.'] }
  const outboundMatch = testSystem ? unmatched : await matchOutboundRequestForInbound({
    companyId: tenant.companyId,
    environment,
    parsed,
    inboundEmailMessageId: input.inboundEmailMessageId,
    parseResultId,
  })
  const meteringPointMatch = testSystem ? unmatched : await matchMeteringPointForInbound({
    receivedAt: text(row.received_at),
    companyId: tenant.companyId,
    parsed,
    inboundEmailMessageId: input.inboundEmailMessageId,
    parseResultId,
  })

  if (parsed.messageFamily === 'CONTRL' || parsed.messageFamily === 'APERAK') {
    const transportGuard = await verifyInboundAckTransportCorrelation({
      companyId: tenant.companyId,
      environment,
      parsed,
      outboundMatch,
    })
    const guardedOutboundMatch = failClosedOutboundMatchForAck({ outboundMatch, guard: transportGuard })

    const ackResult = await applyCanonicalInboundAckStatusUpdate({
      companyId: tenant.companyId,
      environment,
      parsed,
      outboundMatch: guardedOutboundMatch,
      meteringPointMatch,
      inboundEmailMessageId: input.inboundEmailMessageId,
      parseResultId,
      outboundMessageId: transportGuard.outboundMessageId,
      receivedAt: typeof row.received_at === 'string' ? row.received_at : null,
      actorUserId: recovery?.actorUserId ?? input.actorUserId ?? null,
      tenantResolution: tenant.shared,
      recovery,
      inboundEnvironmentGate: environmentGate,
    })

    await updateInboundEmailProcessingStatus({
      inboundEmailMessageId: input.inboundEmailMessageId,
      companyId: tenant.companyId,
      status: ackResult.status,
      matchStatus: ackResult.matchStatus,
      matchPayload: recovery
        ? { retainedSmimeRecovery: true, inboundEdielMessageId: ackResult.inboundEdielMessageId, parseResultId }
        : { tenant, outboundMatch: guardedOutboundMatch, transportGuard, meteringPointMatch, parsed },
    })

    return {
      status: ackResult.status, companyId: tenant.companyId, parseResultId,
      ...(ackResult.inboundEdielMessageId && mailboxId && environment
        ? { ackOriginal: { edielMessageId: ackResult.inboundEdielMessageId, mailboxId, environment } }
        : {}),
    }
  }

  // The later delivery may be the first job picked up. A technical
  // duplicate must not take ownership of the business original.
  const reuse = parsed.messageFamily === 'PRODAT' && !splitParentId && Array.isArray(interchangeService.findings)
    && interchangeService.findings.some(f => objectValue(f).defectId === 'A-UNB-DUBBLETT' && objectValue(f).mode === 'aktiv')
  const fileGuard = splitParentId || posts.length > 1 ? { oneOfSeveral: true } : {}
  const duplicateGuard = reuse ? {
    duplicateReception: {
      receivedAt: text(row.received_at),
      verifiedOrder: retainedImapMime.kind === 'verified' && !recovery && row.received_at_source === 'imap_internal_date',
    },
  } : {}
  const safeMatch = outboundMatch.status === 'matched'
  const matchStatus = environmentGate ? TEST_ENVIRONMENT_MATCH_STATUS : safeMatch ? 'matched' : outboundMatch.status

  try {
    if (environmentGate) {
      // Lagras och kvitteras: originalet sparas med spärren. Ingen
      // statusuppdatering, inget affärsflöde och ingen matchningsuppgift.
      const edielMessageId = await createInboundEdielMessage({
        actorUserId: input.actorUserId,
        companyId: tenant.companyId,
        environment,
        inboundEmailMessageId: input.inboundEmailMessageId,
        parseResultId,
        ...duplicateGuard,
        ...fileGuard,
        parsed,
        outboundMatch,
        meteringPointMatch,
        tenantResolution: tenant.shared,
        inboundEnvironmentGate: environmentGate,
      })
      if (!edielMessageId) throw new Error('ediel_inbound_original_persistence_required')
    } else if (safeMatch) {
      await applySafeInboundStatusUpdate({
        companyId: tenant.companyId,
        environment,
        parsed,
        outboundMatch,
        meteringPointMatch,
        inboundEmailMessageId: input.inboundEmailMessageId,
        parseResultId,
        ...duplicateGuard,
        ...fileGuard,
        actorUserId: input.actorUserId ?? null,
        tenantResolution: tenant.shared,
      })
    } else {
      const edielMessageId = await createInboundEdielMessage({
        actorUserId: input.actorUserId,
        companyId: tenant.companyId,
        environment,
        inboundEmailMessageId: input.inboundEmailMessageId,
        parseResultId,
        ...duplicateGuard,
        ...fileGuard,
        parsed,
        outboundMatch,
        meteringPointMatch,
        tenantResolution: tenant.shared,
      })
      // Same contract as the matched path (applySafeInboundStatusUpdate): an
      // unpersisted original fails the job so it is retried, instead of ending
      // as a manual-matching review that hides the database error.
      if (!edielMessageId) throw new Error('ediel_inbound_original_persistence_required')

      await createInboundMailTask({
        companyId: tenant.companyId,
        title: 'Inkommande Ediel-mail kräver manuell matchning',
        description: outboundMatch.reasons.join('\n'),
        metadata: { inboundEmailMessageId: input.inboundEmailMessageId, parseResultId, outboundMatch, meteringPointMatch, parsed },
        actorUserId: input.actorUserId ?? null,
      })
    }
  } catch (error) {
    if (!(error instanceof InboundReceptionHeldError)) throw error
    const receipt = error.reception
    let protocolResponseFailureCode: string | null = input.actorUserId ? null : 'current_actor_required'
    if (input.actorUserId && receipt.classification === 'protocol_duplicate') {
      try {
        await prepareDuplicate103Response({ companyId: tenant.companyId, sourceMessageId: receipt.sourceMessageId, inboundEmailMessageId: input.inboundEmailMessageId, actorUserId: input.actorUserId })
        return { status: 'protocol_response_prepared', companyId: tenant.companyId, parseResultId }
      } catch (preparationError) {
        const message = preparationError instanceof Error ? preparationError.message : ''
        protocolResponseFailureCode = message.match(/^[A-Za-z][A-Za-z0-9_]+(?=:|\s|$)/)?.[0] ?? 'duplicate_response_preparation_failed'
        // Current authority, native source or strict wire hold preserves the
        // existing held-task path. No draft/intention is committed on failure.
      }
    }
    // The native receipt/request and NEW mail hold already committed. The old
    // canonical original, first validation and ACK are deliberately untouched.
    const matchedCustomer = uniqueMatchedRow(outboundMatch).customer_id ?? uniqueMatchedRow(meteringPointMatch).customer_id
    await createInboundMailTask({
      companyId: tenant.companyId,
      customerId: typeof matchedCustomer === 'string' ? matchedCustomer : null,
      // A reference conflict has incompatible originals and is not a pending
      // duplicate answer; both originals stay reachable through the metadata.
      title: receipt.classification === 'identity_conflict'
        ? 'Referenskonflikt i Ediel-mottagning kräver granskning'
        : 'Ny Ediel-mottagning väntar på källbelagt dubblettsvar',
      description: receipt.reason,
      taskType: 'ediel_duplicate_response_held',
      metadata: { sourceId: receipt.responseRequestId, sourceMessageId: receipt.sourceMessageId, reception: receipt, protocolResponseFailureCode, inboundEmailMessageId: input.inboundEmailMessageId, parseResultId },
      actorUserId: input.actorUserId ?? null,
    })
    return { status: 'manual_review', companyId: tenant.companyId, parseResultId }
  }

  const testCenterOrigin = trustedExistingCompanyId ? objectValue(row.match_payload) : null
  // Keep the authenticated intake identity when recording the operational match.
  const matchPayload = {
    ...(testCenterOrigin ? {
      source: testCenterOrigin.source,
      test_center_customer_id: testCenterOrigin.test_center_customer_id,
      sha256: testCenterOrigin.sha256,
      actor_user_id: testCenterOrigin.actor_user_id,
      filename: testCenterOrigin.filename,
      external_side_effects_allowed: false,
    } : {}),
    tenant,
    outboundMatch,
    meteringPointMatch,
    parsed,
  }

  await updateInboundEmailProcessingStatus({
    inboundEmailMessageId: input.inboundEmailMessageId,
    companyId: tenant.companyId,
    status: safeMatch || environmentGate ? 'processed' : 'manual_review',
    matchStatus,
    matchPayload: environmentGate ? { ...matchPayload, inboundEnvironmentGate: environmentGate } : matchPayload,
  })

  return { status: safeMatch || environmentGate ? 'processed' : 'manual_review', companyId: tenant.companyId, parseResultId }
  }

  const posts = recovery || verifiedAcknowledgement || trustedExistingCompanyId ? [parsed] : splitReceivedInterchange(parsed)
  const testSystem = decideTestSystemGate(environment, parsed.rawPayload) ? { testSystem: true as const } : {}
  if (posts.length === 1) return { ...await processParsedOriginal(posts[0]), ...testSystem }
  // V2-BLANDADE: each UNH is resolved on its own bytes before anything is
  // written. The mail row is the physical interchange and binds one company
  // (its originals must belong to the mail's company). An interchange whose UNH
  // belong to different companies, or to a company and an unresolved receiver,
  // is split: the parent stays unattributed, every resolved UNH gets its own
  // company-bound child row (gridex_ediel_split_interchange_child_v1) and is
  // processed there, and an unresolved UNH stays on the parent without company.
  // A file where every UNH belongs to one company is split the same way: the
  // database accepts one reception per mail row, so message two and later would
  // never be stored on the file's own row.
  // Utan filens original finns inget att kvittera från. Delarna behandlas, och filens svar blir ett ärende.
  if (file && severalMessages && file.answered && fileOriginal.state === 'admitted') await closeMissingFileReplyCase(input.inboundEmailMessageId)
  if (file && fileOriginal.state === 'held') {
    await recordRejectedInterchangeCase({ mailId: input.inboundEmailMessageId, companyId: null, storedCompanyId: text(row.company_id),
      mailboxId: text(row.mailbox_id), environment, receivedAt, dueAt: fileDueAt,
      cause: 'interchange_file_contrl_held',
      reason: missingFileReplyReason(file.messageCount, fileOriginal.code, received ?? new Date()) })
  }
  const postTenants: Awaited<ReturnType<typeof resolvePostTenant>>[] = []
  for (const post of posts) postTenants.push(await resolvePostTenant(post))
  const split = planInterchangeTenantSplit(postTenants.map(tenant => ({ status: tenant.status, companyId: tenant.companyId })))
  const companyIds = split.kind === 'mixed' ? split.companyIds : split.companyId && !row.company_id ? [split.companyId] : []
  if (companyIds.length) {
    const perUnh = posts.map((post, index) => ({ index, messageFamily: post.messageFamily, messageCode: post.messageCode,
      transactionReference: post.transactionReference, tenantStatus: postTenants[index].status, companyId: postTenants[index].companyId,
      rawSha256: createHash('sha256').update(post.rawPayload, 'utf8').digest('hex'), childInboundEmailMessageId: null as string | null }))
    try {
      for (const [index, post] of posts.entries()) {
        const companyId = postTenants[index].status === 'resolved' ? postTenants[index].companyId : null
        if (!companyId) continue
        perUnh[index].childInboundEmailMessageId = await createSplitInterchangeChild({
          parentInboundEmailMessageId: input.inboundEmailMessageId, companyId, post })
      }
    } catch (error) {
      // Fail closed: without every company-bound child nothing is processed and no company sees the interchange.
      await updateInboundEmailProcessingStatus({
        inboundEmailMessageId: input.inboundEmailMessageId,
        companyId: null,
        status: 'manual_review',
        matchStatus: 'interchange_split_mixed_tenants',
        errorMessage: 'Filens meddelanden kunde inte delas upp per bolag. Inget av dem har behandlats, och brevet tillskrivs inget bolag.',
        matchPayload: { classification: 'interchange_split_mixed_tenants', authorizesBusinessEffect: false, companyIds,
          splitFailure: error instanceof Error ? error.message.slice(0, 200) : 'split_failed',
          originalsPerUnh: perUnh.map(item => ({ ...item, childInboundEmailMessageId: null })) },
      })
      return { status: 'manual_review', companyId: null, parseResultId: null }
    }
    const statuses: string[] = []
    // Ett fel hos ett bolag stoppar inte de andra bolagens meddelanden. Jobbet försöker igen med det som felade.
    const failures: unknown[] = []
    for (const [index, post] of posts.entries()) {
      const childId = perUnh[index].childInboundEmailMessageId
      try {
        statuses.push(childId
          ? (await processInboundEmailMessage({ ...input, inboundEmailMessageId: childId, lease: undefined })).status
          : (await processParsedOriginal(post, postTenants[index])).status)
      } catch (error) { failures.push(error) }
    }
    if (failures.length) throw failures[0]
    const allProcessed = statuses.every(status => status === 'processed')
    await updateInboundEmailProcessingStatus({
      inboundEmailMessageId: input.inboundEmailMessageId,
      companyId: null,
      status: allProcessed ? 'processed' : 'manual_review',
      matchStatus: 'interchange_split_per_unh',
      matchPayload: { classification: 'interchange_split_per_unh', authorizesBusinessEffect: false, companyIds,
        originalsPerUnh: perUnh.map((item, index) => ({ ...item, status: statuses[index] })) },
    })
    return { status: allProcessed ? 'processed' : 'manual_review', companyId: null, parseResultId: null }
  }
  const outcomes: InboundProcessingOutcome[] = []
  for (const [index, post] of posts.entries()) outcomes.push(await processParsedOriginal(post, postTenants[index]))
  const companyId = outcomes.find(outcome => outcome.companyId)?.companyId ?? null
  const allProcessed = outcomes.every(outcome => outcome.status === 'processed')
  if (!allProcessed) {
    // The mail row stays in review while any of its originals is held.
    await updateInboundEmailProcessingStatus({
      inboundEmailMessageId: input.inboundEmailMessageId,
      companyId,
      status: 'manual_review',
      matchStatus: 'multiple_messages_partial_review',
      matchPayload: { originalsPerUnh: outcomes.map((outcome, index) => ({ index, status: outcome.status, parseResultId: outcome.parseResultId })) },
    })
  }
  return { status: allProcessed ? 'processed' : 'manual_review', companyId, parseResultId: outcomes[0]?.parseResultId ?? null, ...testSystem }
}
