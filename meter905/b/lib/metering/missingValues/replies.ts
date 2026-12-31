import { INITIAL_REVIEW_COUNT } from './initialReview'
import { createHash } from 'node:crypto'
import { autoReplyReason, normalizeAutoReplyHeaders } from '../../inbound-mail/autoReply'
import { MANUAL_MAILBOX_RECEIPT, qualifyManualMailboxReceipt, type ManualMailboxReceipt } from '../../inbound-mail/manualMailboxReceipt'
import type { ManualSenderVerification } from '../../inbound-mail/manualSenderVerification'
import { instantMicros } from '../../time/instantMicros'

type Period = { facilityId: string; periodStart: string; periodEnd: string }
type Environment = 'production' | 'test'

/** En rad i ett faktiskt skickat brev. Kontakten och behörigheten kontrolleras på nytt vid mottagning. */
export type MissingValuesQuestion = Period & {
  questionId: string
  companyId: string
  customerId: string
  gridOwnerId: string
  caseNumber: string
  environment: Environment
  mailboxId: string
  sentMessageId: string
  deliveryStep?: 'email' | 'reminder'
  sentAt: string
  sentTo: string
  verifiedContact: string
  open: boolean
  authorized: boolean
}

type ReplyRow = Period & {
  // Bara ytterligare kontroller. Identiteter hämtas aldrig från svaret.
  companyId?: string
  customerId?: string
  gridOwnerId?: string
  caseNumber?: string
  fileSha256?: string
  complete: boolean
}

/**
 * Endast för serverns mottagning efter lagring av originalet. DKIM-beviset kommer
 * från verifyManualMailSender, inte från mejlet. Extraktionen ska täcka alla rader,
 * bilagor och ärendenummer i det egna svaret, utan citerad historik.
 */
export type MissingValuesReply = {
  inboundId: string
  environment: Environment
  mailbox: string
  mailboxCompanyId: string | null
  [MANUAL_MAILBOX_RECEIPT]: ManualMailboxReceipt | null
  senderVerification: ManualSenderVerification
  fromEmail: string
  messageId: string
  inReplyTo: string | null
  references: readonly string[]
  autoReplyHeaders: Record<string, string>
  sourceFingerprint: string
  sourceCollision: boolean
  extraction: {
    rawSha256: string
    complete: boolean
    kind: 'answer' | 'partial' | 'question' | 'forwarded' | 'bounce' | 'auto_reply' | 'unknown'
    caseNumbers: readonly string[]
    caseSource: 'subject' | 'authored'
    files: readonly { sha256: string; safety: 'clean' | 'encrypted' | 'damaged' | 'unsafe' | 'unscanned' }[]
    rows: readonly ReplyRow[]
  }
}

type Match = Pick<MissingValuesQuestion, 'companyId' | 'gridOwnerId' | 'customerId' | 'questionId'> & { row: number }
type Reason = 'unverified' | 'unsafe_file' | 'ambiguous_thread' | 'unknown_case' | 'wrong_scope' |
  'not_authorized' | 'message_collision' | 'repeated_file' | 'ambiguous_row' | 'partial' |
  'initial_review' | 'question' | 'forwarded' | 'bounce' | 'unknown' | 'incomplete_source' | 'question_history_unverified'

export type MissingValuesDecision =
  | { status: 'duplicate' | 'ignored'; matches: []; unlinked: [] }
  | { status: 'manual'; reason: Reason; matches: Match[]; unlinked: number[] }
  | { status: 'matched'; matches: Match[]; unlinked: [] }

type Snapshot = {
  // Sök på BÅDE ärende och tråd, även avslutade frågor. Ingen sidbegränsning.
  questions: readonly MissingValuesQuestion[]
  complete: boolean
  // Distinkta produktionssvar som en människa har kontrollerat för just detta bolag.
  reviewed: { companyId: string; environment: Environment; count: number } | null
  seen: ReadonlySet<string>
}

/**
 * Kör callbacken under samma transaktion som låser frågorna, kontrollerar
 * dubbletter och sparar beslut, eventuellt ärende och unika nycklar.
 * Nycklarna får inte skrivas om transaktionen avbryts. Inga utskick, ingen
 * uppdatering av mätvärden och ingen stängning av frågor i den här modulen.
 */
export type MissingValuesReplyStore = {
  record(inboundId: string, decide: (current: Snapshot) =>
    { decision: MissingValuesDecision; claim: string[] }): Promise<MissingValuesDecision>
}

const hash = (value: string) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const id = (value: string) => typeof value === 'string' && /^[a-zA-Z0-9._:-]{1,160}$/.test(value)
const address = (value: string | undefined) => typeof value === 'string' &&
  /^[^\s@<>(),;:]+@[-a-z0-9.]+$/i.test(value) ? value.toLowerCase() : null
const msgId = (value: string | null) => typeof value === 'string' && /^<[^<>\s@]+@[^<>\s@]+>$/.test(value) ? value : null
const key = (kind: string, ...parts: string[]) =>
  createHash('sha256').update(JSON.stringify([kind, ...parts])).digest('hex')

// Jämför verkliga tidpunkter, inklusive mikrosekunder och tidszon. Normalisera inte
// ett ogiltigt datum (till exempel 31 april) till nästa leveransperiod.
function instant(value: string) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.test(value)) return null
  const day = value.slice(0, 10)
  const time = Date.parse(day)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === day ? instantMicros(value) : null
}

function intervalKey(row: Period) {
  const start = instant(row.periodStart), end = instant(row.periodEnd)
  return id(row.facilityId) && start !== null && end !== null && start < end
    ? JSON.stringify([row.facilityId, String(start), String(end)]) : null
}

function agrees(row: ReplyRow, q: MissingValuesQuestion) {
  return (['companyId', 'customerId', 'gridOwnerId', 'caseNumber'] as const).every(k => row[k] === undefined || q[k] === row[k])
}

function correlate(mail: MissingValuesReply, snapshot: Snapshot): {decision: MissingValuesDecision; claim: string[]} {
  const { extraction: content, senderVerification: proof } = mail
  const source = mail[MANUAL_MAILBOX_RECEIPT]
  const claim: string[] = []
  const manual = (reason: Reason, links: Match[] = [], unlinked: number[] = []): {decision: MissingValuesDecision; claim: string[]} =>
    ({ decision: { status: 'manual', reason, matches: links, unlinked }, claim })
  const duplicate = (): {decision: MissingValuesDecision; claim: string[]} =>
    ({ decision: { status: 'duplicate', matches: [], unlinked: [] }, claim: [] })
  if (!id(mail.inboundId) || !['production', 'test'].includes(mail.environment) || !source || !content ||
      !hash(content.rawSha256) || content.rawSha256 !== source.rawSha256 ||
      !qualifyManualMailboxReceipt({ observation: source, mailbox: mail.mailbox, sourceFingerprint: mail.sourceFingerprint })) {
    return manual('incomplete_source')
  }
  const raw = key('mail', mail.environment, source.rawSha256)
  if (snapshot.seen.has(raw)) return duplicate()
  claim.push(raw)
  if (mail.sourceCollision !== false) return manual('message_collision')
  if (!Array.isArray(content.files) || content.files.some(f => !f || f.safety !== 'clean' || !hash(f.sha256))) return manual('unsafe_file')
  if (content.complete !== true || !Array.isArray(content.rows) || !mail.autoReplyHeaders) return manual('incomplete_source')
  if (content.kind === 'bounce' || content.kind === 'forwarded') return manual(content.kind)
  const automatic = autoReplyReason(normalizeAutoReplyHeaders(mail.autoReplyHeaders))
  if (automatic === 'multipart_report') return manual('bounce')
  if (content.kind === 'auto_reply' || automatic) {
    return { decision: { status: 'ignored', matches: [], unlinked: [] }, claim }
  }
  if (content.kind === 'question') return manual('question')
  if (content.kind !== 'answer' && content.kind !== 'partial') return manual('unknown')

  const sender = address(mail.fromEmail)
  const signed = proof?.signed_headers
  if (!sender || proof?.status !== 'verified' || proof.method !== 'dkim' || proof.version !== 1 ||
      proof.raw_sha256 !== source.rawSha256 || address(proof.from_email) !== sender ||
      proof.signing_domain !== sender.split('@')[1] || !Array.isArray(signed) ||
      !signed.includes('from') || !signed.includes('message-id') || !msgId(mail.messageId) ||
      (content.caseSource !== 'authored' && !(content.caseSource === 'subject' && signed.includes('subject')))) {
    return manual('unverified')
  }
  if (snapshot.complete !== true || !Array.isArray(content.caseNumbers) || content.caseNumbers.length !== 1 ||
      !id(content.caseNumbers[0])) return manual('unknown_case')
  const thread = msgId(mail.inReplyTo)
  if (!thread || mail.messageId === thread || !signed.includes('in-reply-to') || !Array.isArray(mail.references) ||
      (mail.references.length && (!signed.includes('references') || mail.references.some(ref => !msgId(ref)) ||
        mail.references.at(-1) !== thread || new Set(mail.references).size !== mail.references.length))) {
    return manual('ambiguous_thread')
  }

  const caseNumber = content.caseNumbers[0]
  const candidates = snapshot.questions.filter(q => q.caseNumber === caseNumber ||
    q.sentMessageId === thread || mail.references.includes(q.sentMessageId))
  if (candidates.some(q => q.caseNumber !== caseNumber)) return manual('ambiguous_thread')
  const group = candidates.filter(q => q.sentMessageId === thread)
  const first = group[0]
  if (!first || group.some(q => q.deliveryStep !== first.deliveryStep)) return manual('ambiguous_thread')
  // Only a verified original/reminder pair for the *same* question can share a case.
  // Never discard an unrelated tenant, thread or other match by filtering first.
  const selected = new Map(group.map(q => [q.questionId, q]))
  const paired = new Set<string>()
  for (const q of candidates) {
    if (q.sentMessageId === thread) continue
    const target = selected.get(q.questionId)
    if (!target || paired.has(q.questionId) || !msgId(q.sentMessageId) || !q.authorized ||
      q.companyId !== target.companyId || q.customerId !== target.customerId || q.environment !== target.environment ||
      q.gridOwnerId !== target.gridOwnerId || q.mailboxId !== target.mailboxId || q.open !== target.open ||
      intervalKey(q) !== intervalKey(target) || address(q.sentTo) !== address(target.sentTo) ||
      address(q.verifiedContact) !== address(target.verifiedContact) ||
      !((target.deliveryStep === 'reminder' && q.deliveryStep === 'email') ||
        (target.deliveryStep === 'email' && q.deliveryStep === 'reminder'))) return manual('ambiguous_thread')
    const original = target.deliveryStep === 'email' ? target : q
    const reminder = target.deliveryStep === 'reminder' ? target : q
    const sent = instant(original.sentAt), later = instant(reminder.sentAt)
    if (sent === null || later === null || later <= sent ||
      mail.references.some(ref => ref !== thread && ref !== original.sentMessageId)) return manual('ambiguous_thread')
    paired.add(q.questionId)
  }
  if ((first.deliveryStep === 'reminder' && paired.size !== group.length) ||
    (mail.references.length > 1 && first.deliveryStep !== 'reminder')) return manual('ambiguous_thread')
  if (group.some(q => !id(q.companyId) || !id(q.gridOwnerId) || !id(q.customerId) || !id(q.questionId) ||
      q.companyId !== first.companyId || q.gridOwnerId !== first.gridOwnerId || q.environment !== mail.environment ||
      q.mailboxId !== source.mailboxId || (mail.mailboxCompanyId !== null && mail.mailboxCompanyId !== q.companyId) ||
      address(q.sentTo) !== sender || address(q.verifiedContact) !== sender)) return manual('wrong_scope')

  const scope = [mail.environment, first.companyId, first.gridOwnerId]
  const message = key('message-id', ...scope, mail.messageId)
  if (snapshot.seen.has(message)) return manual('message_collision')
  if (!group.every(q => {
    const sent = instant(q.sentAt), received = instant(source.receivedAt)
    return q.authorized === true && sent !== null && received !== null && sent <= received
  })) return manual('not_authorized')

  // En upprepad bilaga i en annan tråd får inte tilldelas den nya kunden.
  const files = content.files.map(f => key('attachment', mail.environment, f.sha256))
  if (new Set(files).size !== files.length || files.some(f => snapshot.seen.has(f))) return manual('repeated_file')
  const scanned = new Set(content.files.map(f => f.sha256))
  if (content.rows.some(row => !row || (row.fileSha256 !== undefined && !scanned.has(row.fileSha256)))) {
    return manual('incomplete_source')
  }
  claim.push(message, ...files)
  const links: Match[] = [], unlinked: number[] = []
  const targets = new Map<string, MissingValuesQuestion | null>()
  const ids = new Set<string>()
  for (const q of group) {
    const interval = intervalKey(q)
    if (!interval || ids.has(q.questionId)) return manual('ambiguous_row')
    ids.add(q.questionId)
    targets.set(interval, targets.has(interval) ? null : q)
  }
  const intervals = content.rows.map(intervalKey)
  const seen = new Set<string>(), repeated = new Set<string>()
  for (const interval of intervals) {
    if (!interval) continue
    if (seen.has(interval)) repeated.add(interval)
    seen.add(interval)
  }
  for (const [row, interval] of intervals.entries()) {
    const q = interval && !repeated.has(interval) ? targets.get(interval) : null
    if (!q || q.open !== true || !agrees(content.rows[row], q)) {
      unlinked.push(row)
      continue
    }
    const { companyId, gridOwnerId, customerId, questionId } = q
    links.push({ row, companyId, gridOwnerId, customerId, questionId })
  }
  if (unlinked.length) return manual('ambiguous_row', links, unlinked)
  if (content.kind === 'partial' || !links.length || links.length !== group.filter(q => q.open).length ||
      content.rows.some(row => row.complete !== true)) return manual('partial', links)
  const { reviewed } = snapshot
  if (mail.environment === 'production' && (reviewed?.companyId !== first.companyId || reviewed.environment !== 'production' ||
      !Number.isSafeInteger(reviewed.count) || reviewed.count !== INITIAL_REVIEW_COUNT)) return manual('initial_review', links)
  return { decision: { status: 'matched', matches: links, unlinked: [] }, claim }
}

export function recordMissingValuesReply(mail: MissingValuesReply, store: MissingValuesReplyStore) {
  return store.record(mail.inboundId, snapshot => correlate(mail, snapshot))
}
