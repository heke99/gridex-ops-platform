import { createHash } from 'node:crypto'
import type { EdielEnvironment } from '@/lib/ediel/types'
import { parseSourceReceiptInstant } from '@/lib/ediel/utilts/receivedSourceInventory'
import { tenantDb, unattributedDb, type UnattributedDb } from '@/lib/supabase/tenantDb'

/** Ärendetypen för ett mejl som inte kunde läsas som ett Ediel-meddelande. */
export const UNREADABLE_MAIL_ISSUE_TYPE = 'inbound_mail_processing_blocked'

/** Databasens avisering om ett original utan bolag vars svarstid löper (20261223310000). */
const NOTICE_ISSUE_TYPE = 'ediel_response_risk'

/** Mottagningens egna slutsatser om att mejlet inte gick att läsa. Andra spärrar har egna flöden. */
const UNREADABLE_MATCH_STATUSES = new Set(['missing_payload', 'physical_attachment_limit_exceeded', 'mime_structure_quarantine'])
export const concludedUnreadable = (matchStatus: unknown): boolean =>
  typeof matchStatus === 'string' && UNREADABLE_MATCH_STATUSES.has(matchStatus)

const OPEN_STATUSES = ['open', 'manual_review']
const ENDED_JOB_STATUSES = ['done', 'failed']
const UNREADABLE_REASON = 'Mejlet saknar ett läsbart Ediel-meddelande.'
const ENVIRONMENT_REASON = 'Mejlets Ediel-miljö kunde inte styrkas. Kontrollera brevlådan.'
/** Aviseringens texter, ordagrant som databasen skriver dem först i orsaken. */
const NOTICE_REASONS = [
  'Mottagande part är oklar. Avgör vem originalet gäller.',
  'Ombudets mandat för mottagaren saknas eller är ofullständigt. Komplettera avtal, mandat per roll och godkännande.',
  'Fel mottagare, svar saknas. Meddelandet är ställt till en aktör som inte finns hos oss och ska besvaras negativt. Underrätta avsändaren och sänd inte meddelandet vidare.',
]

type Row = Record<string, unknown>
type DbError = { code?: string; message?: string }
type Rows = { data: Row[] | null; error: DbError | null }
interface ScopedQuery extends PromiseLike<Rows> {
  select: (columns: string) => ScopedQuery
  eq: (column: string, value: string) => ScopedQuery
  neq: (column: string, value: string) => ScopedQuery
  is: (column: string, value: null) => ScopedQuery
  not: (column: string, operator: 'is', value: null) => ScopedQuery
  in: (column: string, values: readonly string[]) => ScopedQuery
  order: (column: string, options: { ascending: boolean }) => ScopedQuery
}

/** Mejlets bolag styr. Saknar mejlet bolag är raderna plattformens egna. */
const db = (companyId: string | null): UnattributedDb => companyId ? tenantDb(companyId) : unattributedDb()
/** Mejlet kan ha fått sitt bolag efter att raderna skapades. Då ligger raderna kvar utan bolag. */
const scopes = (companyId: string | null): Array<string | null> => companyId ? [companyId, null] : [null]
const textOrNull = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value : null

export class UnreadableMailCaseError extends Error {
  constructor(readonly code: string, cause?: DbError | null) {
    super(code, { cause: cause ? { code: cause.code ?? null } : undefined })
    this.name = 'UnreadableMailCaseError'
  }
}

/** Samma mejl ger alltid samma id. Två samtidiga körningar kan därför inte skapa två rader. */
function rowId(kind: 'message' | 'case' | 'review' | 'file', mailId: string, companyId: string | null): string {
  const bytes = createHash('sha256').update(JSON.stringify(['gridex.inbound.unreadable-mail.v1', kind, mailId, companyId])).digest()
  bytes[6] = (bytes[6] & 0x0f) | 0x80
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join('-')
}

export type UnreadableMailInput = {
  mail: Row
  /** Null när miljön inte kan styrkas. Den gissas aldrig. */
  environment: EdielEnvironment | null
  attachments: Row[]
}

/**
 * Varför dekrypteringen misslyckades, ur den rad som mottagningen själv skriver om den. Mejlets egna bilagor
 * saknar securityStatus. Bara de namngivna fälten följer med: filnamn och certifikatets bolag stannar på bilagan.
 */
function decryptFailure(attachments: Row[]): { securityStatus: 'decrypt_failed'; smimeValidationError: string | null } | null {
  const results = attachments.map((attachment) => attachment.metadata as Row | null | undefined)
  // En lyckad dekryptering ersätter ett tidigare fel.
  if (results.some((result) => result?.securityStatus === 'decrypted')) return null
  const failed = results.find((result) => result?.securityStatus === 'decrypt_failed')
  return failed ? { securityStatus: 'decrypt_failed', smimeValidationError: textOrNull(failed.smimeValidationError) } : null
}

/** Diagnosraden för mejlet. Varken innehåll, adresser eller ämne kopieras: de finns kvar på mejlet som raden pekar på. */
export function unreadableMailMessage({ mail, environment, attachments }: UnreadableMailInput): Row & { id: string } {
  const mailId = textOrNull(mail.id)
  if (!mailId) throw new UnreadableMailCaseError('unreadable_mail_id_required')
  const companyId = textOrNull(mail.company_id)
  const smimeMetadata = decryptFailure(attachments)
  const reason = smimeMetadata?.smimeValidationError ? `Mejlet kunde inte dekrypteras (S/MIME): ${smimeMetadata.smimeValidationError}`
    : mail.match_status === 'missing_payload' ? UNREADABLE_REASON : textOrNull(mail.error_message) ?? UNREADABLE_REASON

  return {
    id: rowId('message', mailId, companyId),
    company_id: companyId,
    direction: 'inbound',
    message_standard: 'email',
    // Ingen meddelandetyp är känd för ett mejl som inte kunde läsas.
    message_family: 'OTHER',
    message_code: 'OTHER',
    environment,
    test_flag: environment === 'test' ? 1 : 0,
    status: 'failed',
    transport_type: 'email',
    requires_contrl: false,
    requires_aperak: false,
    parsed_payload: {},
    validation_report: {
      status: smimeMetadata ? 'inbound_smime_decrypt_failed' : 'inbound_missing_edifact_payload',
      reason,
      inboundEmailMessageId: mailId,
      smimeMetadata,
    },
    tenant_resolution_status: companyId ? 'tenant_resolved' : 'tenant_unresolved',
    business_match_status: 'business_blocked',
    processing_status: smimeMetadata ? 'smime_decrypt_failed' : 'missing_payload',
    inbound_email_message_id: mailId,
    message_received_at: typeof mail.received_at === 'string' && parseSourceReceiptInstant(mail.received_at) !== null ? mail.received_at : null,
    parsed_at: new Date().toISOString(),
    failure_reason: reason,
  }
}

type MailReview = { state: 'active' | 'concluded' | 'gave_up' | 'missing'; job: { id: string; companyId: string | null } | null }

/** Mejlets jobb bär granskningen. `concluded` är en operatörs beslut, `gave_up` ett jobb som slutade försöka. */
async function readReview(mailId: string, companyId: string | null): Promise<MailReview> {
  let ended: MailReview | null = null
  for (const scope of scopes(companyId)) {
    const read = await (db(scope).from('inbound_processing_jobs').select('id,status,review_resolved_at') as ScopedQuery)
      .eq('inbound_email_message_id', mailId).order('created_at', { ascending: false })
    if (read.error || !read.data) throw new UnreadableMailCaseError('unreadable_mail_review_read_failed', read.error)
    if (read.data.some((job) => !ENDED_JOB_STATUSES.includes(String(job.status)))) return { state: 'active', job: null }
    const [latest] = read.data
    if (latest) ended ??= { state: latest.review_resolved_at ? 'concluded' : 'gave_up', job: { id: String(latest.id), companyId: scope } }
  }
  return ended ?? { state: 'missing', job: null }
}

/** Ett öppet ärende ska alltid gå att avsluta på mejlets sida. Därför öppnas granskningen när jobbet är slut eller saknas. */
async function openReview(review: MailReview, mail: { id: string; companyId: string | null; mailboxId: string | null }): Promise<void> {
  if (review.state === 'active') return
  const now = new Date().toISOString()
  // Samma fält som jobbet skriver när det lämnar ett mejl till granskning. Ett tidigare beslut finns kvar i granskningsloggen.
  const fields = {
    status: 'manual_review', step: 'manual_review', error_message: null, finished_at: now, updated_at: now,
    review_resolved_at: null, review_resolution: null, review_owner: 'tenant_operations', review_priority: 'normal', review_reason: 'manual_review',
    review_sla_due_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  }
  const jobs = (scope: string | null) => db(scope).from('inbound_processing_jobs')
  // Har en annan körning redan öppnat eller köat jobbet träffar ändringen ingen rad, och det är rätt.
  const saved = review.job
    ? await (jobs(review.job.companyId).update(fields) as ScopedQuery).eq('id', review.job.id).in('status', ENDED_JOB_STATUSES).select('id')
    : await (jobs(mail.companyId).insert({ id: rowId('review', mail.id, mail.companyId), mailbox_id: mail.mailboxId, inbound_email_message_id: mail.id, ...fields }) as ScopedQuery).select('id')
  if (saved.error && saved.error.code !== '23505') throw new UnreadableMailCaseError('unreadable_mail_review_not_opened', saved.error)
}

/**
 * Ett öppet ärende per mejl. Finns redan ett ärende för mejlet, även plattformens avisering om hotad
 * svarstid, används det. Ett avslutat ärende öppnas bara igen när mejlet har behandlats på nytt.
 */
export async function ensureUnreadableMailCase(message: Row, options: { reopen: boolean; mailboxId?: string | null }): Promise<void> {
  const mailId = textOrNull(message.inbound_email_message_id)
  if (!mailId) throw new UnreadableMailCaseError('unreadable_mail_id_required')
  const companyId = textOrNull(message.company_id)
  const review = await readReview(mailId, companyId)
  if (review.state === 'concluded' && !options.reopen) return

  const cases = () => db(companyId).from('ediel_unresolved_items')
  const read = await (cases().select('id,status,issue_type,reason,environment,source_message_id,extracted_identifiers') as ScopedQuery)
    .eq('extracted_identifiers->>inboundEmailMessageId', mailId).order('created_at', { ascending: false })
  if (read.error || !read.data) throw new UnreadableMailCaseError('unreadable_mail_case_read_failed', read.error)
  const isOpen = (row: Row) => OPEN_STATUSES.includes(String(row.status))
  const isOwn = (row: Row) => row.issue_type === UNREADABLE_MAIL_ISSUE_TYPE
  const open = read.data.find((row) => isOpen(row) && isOwn(row)) ?? read.data.find(isOpen)
  const existing = open ?? read.data.find(isOwn)
  if (existing && !open && !options.reopen) return
  await openReview(review, { id: mailId, companyId, mailboxId: options.mailboxId ?? null })

  const current = {
    environment: message.environment ?? null,
    source_message_id: textOrNull(message.id),
    reason: textOrNull(message.failure_reason) ?? UNREADABLE_REASON,
  }
  if (existing) {
    // Aviseringen har databasens text. Den ändras inte här.
    const notice = !isOwn(existing) || Boolean((existing.extracted_identifiers as Row | null)?.responseRisk)
    if (open && (notice || Object.entries(current).every(([key, value]) => existing[key] === value))) return
    const saved = await (cases().update({ ...current, status: 'open', resolved_at: null, resolved_by: null, resolution_status: null,
      updated_at: new Date().toISOString() }) as ScopedQuery).eq('id', String(existing.id)).select('id')
    if (saved.error || saved.data?.length !== 1) throw new UnreadableMailCaseError('unreadable_mail_case_not_saved', saved.error)
    return
  }
  const inserted = await (cases().insert({
    id: rowId('case', mailId, companyId),
    inbound_email_message_id: mailId,
    ...current,
    raw_message_type: 'EMAIL',
    message_family: 'OTHER',
    message_code: 'OTHER',
    issue_type: UNREADABLE_MAIL_ISSUE_TYPE,
    severity: 'warning',
    status: 'open',
    extracted_identifiers: { inboundEmailMessageId: mailId },
    suggested_matches: [],
  }) as ScopedQuery).select('id')
  // En samtidig körning har redan skapat samma ärende.
  if (inserted.error?.code === '23505') return
  if (inserted.error || inserted.data?.length !== 1) throw new UnreadableMailCaseError('unreadable_mail_case_not_saved', inserted.error)
}

/**
 * Mottagningens enda väg för ett mejl som inte kunde läsas. Ett fel kastas vidare: jobbet räknas då som
 * misslyckat för just det mejlet och försöker igen vid nästa körning.
 */
export async function recordUnreadableInboundMail(input: UnreadableMailInput): Promise<void> {
  const message: Row = unreadableMailMessage(input)
  const review = { reopen: true, mailboxId: textOrNull(input.mail.mailbox_id) }
  if (!input.environment) {
    // Diagnosraden måste ha en miljö. Ärendet skapas därför utan diagnos och säger vad som saknas.
    await ensureUnreadableMailCase({ ...message, id: null, failure_reason: `${message.failure_reason} ${ENVIRONMENT_REASON}` }, review)
    return
  }
  const messages = () => db(textOrNull(message.company_id)).from('ediel_messages')
  const read = await (messages().select('id') as ScopedQuery).eq('inbound_email_message_id', String(message.inbound_email_message_id))
    .eq('message_standard', 'email').eq('direction', 'inbound').order('created_at', { ascending: true })
  if (read.error || !read.data) throw new UnreadableMailCaseError('unreadable_mail_message_read_failed', read.error)
  if (read.data[0]) {
    message.id = String(read.data[0].id)
    // Diagnosen gäller den senaste behandlingen, även om raden har avslutats eller dolts däremellan.
    const saved = await (messages().update({ status: message.status, processing_status: message.processing_status, validation_report: message.validation_report,
      failure_reason: message.failure_reason, updated_at: new Date().toISOString() }) as ScopedQuery).eq('id', String(message.id)).select('id')
    if (saved.error || saved.data?.length !== 1) throw new UnreadableMailCaseError('unreadable_mail_message_not_saved', saved.error)
  } else {
    const inserted = await (messages().insert(message) as ScopedQuery).select('id')
    if (inserted.error && inserted.error.code !== '23505') throw new UnreadableMailCaseError('unreadable_mail_message_not_saved', inserted.error)
  }
  await ensureUnreadableMailCase(message, review)
}

/** Ett mejljobb som har gjort sina försök lämnar alltid ett öppet ärende. Falskt betyder att ärendet inte kunde sparas. */
export async function recordGaveUpInboundMail(input: { mailId: string; companyId: string | null; mailboxId: string | null; environment: EdielEnvironment | null; attempts: number }): Promise<boolean> {
  try {
    await ensureUnreadableMailCase({ inbound_email_message_id: input.mailId, company_id: input.companyId, id: null, environment: input.environment,
      failure_reason: `Mejlet kunde inte behandlas efter ${input.attempts} försök. Öppna mejlet, åtgärda felet och välj "Processa om".${input.environment ? '' : ` ${ENVIRONMENT_REASON}`}` },
    { reopen: true, mailboxId: input.mailboxId })
    return true
  } catch (error) {
    console.error('[inbound-mail] gave_up_case_not_saved', { inboundEmailMessageId: input.mailId, code: error instanceof Error ? error.message : null })
    return false
  }
}

/** Mottagningens slutsats när ett fel i en fil med flera meddelanden stoppade hela filen. */
export const INTERCHANGE_FILE_REJECTED = 'interchange_file_rejected'
/** Mottagningens slutsats när det inte går att avgöra vilken fil som använde referensen först. */
export const INTERCHANGE_REUSE_REVIEW = 'interchange_reuse_review'

/**
 * NY.54, R5.20: en fil med flera meddelanden stoppades som helhet. Ärendet sparas innan mejlet hålls, så att en
 * stoppad fil aldrig saknar ärende. Det bär samma nyckel som databasens avisering om svarstid, och därför skriver
 * databasen ingen egen avisering om oklar part. Filens innehåll och möjliga bolag kopieras inte.
 */
export async function recordRejectedInterchangeCase(input: {
  mailId: string
  /** Bolaget bara när alla filens meddelanden är dess egna. Annars null: då ser bara plattformen ärendet. */
  companyId: string | null
  /** Mejlets bolag före beslutet. Granskningen kan ligga där. */
  storedCompanyId: string | null
  mailboxId: string | null
  environment: EdielEnvironment
  reason: string
  receivedAt: string | null
  dueAt: string | null
  /** Filen är behandlad men dess CONTRL kunde inte skapas, eller felfri men med ett innehåll som en person avgör. */
  cause?: 'interchange_file_contrl_held' | 'interchange_file_content_held' | 'interchange_order_unproven'
}): Promise<void> {
  await openReview(await readReview(input.mailId, input.storedCompanyId), { id: input.mailId, companyId: input.companyId, mailboxId: input.mailboxId })
  const now = new Date().toISOString()
  // Nyckeln är unik över alla bolag. Ett tidigare ärende utan bolag får inte dölja bolagets eget.
  const eventKey = input.companyId ? `${input.companyId}:${input.mailId}` : input.mailId
  const cases = () => db(input.companyId).from('ediel_unresolved_items')
  const fields = {
    inbound_email_message_id: input.mailId, source_message_id: null, environment: input.environment, reason: input.reason,
    issue_type: UNREADABLE_MAIL_ISSUE_TYPE, severity: 'critical', status: 'open', updated_at: now,
    extracted_identifiers: { inboundEmailMessageId: input.mailId, responseRisk: { eventKey, cause: input.cause ?? INTERCHANGE_FILE_REJECTED,
      matchStatus: input.cause === 'interchange_file_content_held' ? 'utilts_packaging_review'
        : input.cause === 'interchange_order_unproven' ? INTERCHANGE_REUSE_REVIEW : INTERCHANGE_FILE_REJECTED, receivedAt: input.receivedAt, dueAt: input.dueAt, notifiedAt: now } },
  }
  const read = await (cases().select('id') as ScopedQuery).eq('extracted_identifiers->responseRisk->>eventKey', eventKey)
  if (read.error || !read.data) throw new UnreadableMailCaseError('interchange_file_case_read_failed', read.error)
  if (read.data[0]) {
    const saved = await (cases().update({ ...fields, resolved_at: null, resolved_by: null, resolution_status: null }) as ScopedQuery)
      .eq('id', String(read.data[0].id)).select('id')
    if (saved.error || saved.data?.length !== 1) throw new UnreadableMailCaseError('interchange_file_case_not_saved', saved.error)
    return
  }
  const inserted = await (cases().insert({ id: rowId('file', input.mailId, input.companyId), ...fields }) as ScopedQuery).select('id')
  // En samtidig körning har redan skapat samma ärende.
  if (inserted.error?.code === '23505') return
  if (inserted.error || inserted.data?.length !== 1) throw new UnreadableMailCaseError('interchange_file_case_not_saved', inserted.error)
}

/** Filens ärende väntar fortfarande på en person. */
export async function hasOpenFileCase(mailId: string): Promise<boolean> {
  const { data, error } = await (unattributedDb().from('ediel_unresolved_items').select('id') as ScopedQuery)
    .eq('extracted_identifiers->responseRisk->>eventKey', mailId).in('status', OPEN_STATUSES)
  if (error) throw new UnreadableMailCaseError('interchange_file_case_read_failed', error)
  return Boolean(data?.length)
}

/** Granskningen gäller hela filen. Avslutas den av en operatör är även filens ärende avgjort. */
export const concludedFileReview = (matchStatus: unknown): boolean =>
  typeof matchStatus === 'string' && [INTERCHANGE_FILE_REJECTED, INTERCHANGE_REUSE_REVIEW, 'utilts_packaging_review', 'multiple_messages_partial_review'].includes(matchStatus)

/** Filens original finns nu, så svaret skapas av kvittensmotorn. Bara ärendet om att svaret saknades avslutas. */
export async function closeMissingFileReplyCase(mailId: string): Promise<void> {
  const now = new Date().toISOString()
  const closed = await (unattributedDb().from('ediel_unresolved_items').update({ status: 'resolved', resolution_status: 'file_reply_authorized', resolved_at: now, updated_at: now }) as ScopedQuery)
    .eq('extracted_identifiers->responseRisk->>eventKey', mailId).eq('extracted_identifiers->responseRisk->>cause', 'interchange_file_contrl_held').in('status', OPEN_STATUSES).select('id')
  if (closed.error) throw new UnreadableMailCaseError('unreadable_mail_case_not_closed', closed.error)
}

/** Avslutar ärendet när mejlet har blivit läsbart eller när granskningen är avslutad av en operatör. */
export async function closeUnreadableMailCase(input: {
  mailId: string
  companyId: string | null
  resolution: 'mail_became_readable' | 'manual_review_resolved'
  /** Granskningen gällde ett oläsbart mejl eller en stoppad fil. Då är även aviseringen om svarstid besvarad. */
  includeNotice?: boolean
  actorUserId?: string | null
}): Promise<void> {
  const now = new Date().toISOString()
  if (input.resolution === 'mail_became_readable') await keepNoticeOnly(input.mailId, now)
  for (const companyId of scopes(input.companyId)) {
    let cases = (db(companyId).from('ediel_unresolved_items').update({
      status: 'resolved', resolution_status: input.resolution, resolved_at: now, resolved_by: input.actorUserId ?? null, updated_at: now,
    }) as ScopedQuery).in('issue_type', input.includeNotice ? [UNREADABLE_MAIL_ISSUE_TYPE, NOTICE_ISSUE_TYPE] : [UNREADABLE_MAIL_ISSUE_TYPE])
      .eq('extracted_identifiers->>inboundEmailMessageId', input.mailId).in('status', OPEN_STATUSES)
    // Annars avslutas aviseringen av databasen när originalet har fått sitt bolag.
    if (!input.includeNotice) cases = cases.is('extracted_identifiers->>responseRisk', null)
    const closed = await cases.select('id')
    if (closed.error) throw new UnreadableMailCaseError('unreadable_mail_case_not_closed', closed.error)
    const messages = await (db(companyId).from('ediel_messages').update({ status: 'cancelled', updated_at: now }) as ScopedQuery)
      .eq('inbound_email_message_id', input.mailId).eq('message_standard', 'email').eq('direction', 'inbound').neq('status', 'cancelled').select('id')
    if (messages.error) throw new UnreadableMailCaseError('unreadable_mail_message_not_closed', messages.error)
  }
}

/**
 * Databasen lägger aviseringen om oklar part på ett ärende som redan är öppet. När mejlet har blivit läsbart är
 * bara aviseringen sann. Ärendet blir då samma avisering som för ett mejl som var läsbart från början.
 * Det gäller även när granskningen av det oläsbara mejlet hann avslutas: beslutet gällde att mejlet inte gick att
 * läsa, inte vem originalet gäller. Databasen gör en avisering per mejl, så den öppnas igen här.
 */
async function keepNoticeOnly(mailId: string, now: string): Promise<void> {
  const cases = () => db(null).from('ediel_unresolved_items')
  const merged = await (cases().select('id,reason,status,resolution_status,issue_type') as ScopedQuery).in('issue_type', [UNREADABLE_MAIL_ISSUE_TYPE, NOTICE_ISSUE_TYPE])
    .eq('extracted_identifiers->>inboundEmailMessageId', mailId).not('extracted_identifiers->>responseRisk', 'is', null)
  if (merged.error || !merged.data) throw new UnreadableMailCaseError('unreadable_mail_case_read_failed', merged.error)
  const kept = merged.data.filter((item) => item.resolution_status === 'manual_review_resolved' && !OPEN_STATUSES.includes(String(item.status))
    || item.issue_type === UNREADABLE_MAIL_ISSUE_TYPE && OPEN_STATUSES.includes(String(item.status)))
  if (!kept.length) return
  const read = await (db(null).from('inbound_email_messages').select('environment,message_family,message_code,sender_ediel_id,receiver_ediel_id,interchange_reference') as ScopedQuery).eq('id', mailId)
  if (read.error || !read.data) throw new UnreadableMailCaseError('unreadable_mail_case_read_failed', read.error)
  const [mail] = read.data
  // Mejlet har fått sitt bolag. Då har databasen redan avslutat aviseringen.
  if (!mail) return
  for (const item of kept) {
    const saved = await (cases().update({
      issue_type: NOTICE_ISSUE_TYPE, reason: NOTICE_REASONS.find((reason) => String(item.reason).startsWith(reason)) ?? item.reason,
      inbound_email_message_id: mailId, source_message_id: null, environment: mail.environment, raw_message_type: null,
      message_family: mail.message_family, message_code: mail.message_code, raw_sender: mail.sender_ediel_id, raw_receiver: mail.receiver_ediel_id,
      raw_interchange_reference: mail.interchange_reference, updated_at: now,
      ...(OPEN_STATUSES.includes(String(item.status)) ? {} : { status: 'open', resolution_status: null, resolved_at: null, resolved_by: null }),
    }) as ScopedQuery).eq('id', String(item.id)).select('id')
    if (saved.error) throw new UnreadableMailCaseError('unreadable_mail_case_not_saved', saved.error)
  }
}
