import { createHash } from 'node:crypto'
import type { EdielEnvironment } from '@/lib/ediel/types'
import { parseSourceReceiptInstant } from '@/lib/ediel/utilts/receivedSourceInventory'
import { tenantDb, unattributedDb, type TenantScopedDb } from '@/lib/supabase/tenantDb'

/** Ärendetypen för ett mejl som inte kunde läsas som ett Ediel-meddelande. */
export const UNREADABLE_MAIL_ISSUE_TYPE = 'inbound_mail_processing_blocked'

/** Mottagningens egna slutsatser om att mejlet inte gick att läsa. Andra spärrar har egna flöden. */
const UNREADABLE_MATCH_STATUSES = new Set(['missing_payload', 'physical_attachment_limit_exceeded'])
export const concludedUnreadable = (matchStatus: unknown): boolean =>
  typeof matchStatus === 'string' && UNREADABLE_MATCH_STATUSES.has(matchStatus)

const OPEN_STATUSES = ['open', 'manual_review']
const UNREADABLE_REASON = 'Mejlet saknar ett läsbart Ediel-meddelande.'

type Row = Record<string, unknown>
type DbError = { code?: string; message?: string }
type Rows = { data: Row[] | null; error: DbError | null }
interface ScopedQuery extends PromiseLike<Rows> {
  select: (columns: string) => ScopedQuery
  eq: (column: string, value: string) => ScopedQuery
  neq: (column: string, value: string) => ScopedQuery
  is: (column: string, value: null) => ScopedQuery
  in: (column: string, values: readonly string[]) => ScopedQuery
  order: (column: string, options: { ascending: boolean }) => ScopedQuery
}

/** Mejlets bolag styr. Saknar mejlet bolag är raderna plattformens egna. */
const db = (companyId: string | null): Pick<TenantScopedDb, 'from'> => companyId ? tenantDb(companyId) : unattributedDb()
const textOrNull = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value : null

export class UnreadableMailCaseError extends Error {
  constructor(readonly code: string, cause?: DbError | null) {
    super(code, { cause: cause ? { code: cause.code ?? null } : undefined })
    this.name = 'UnreadableMailCaseError'
  }
}

/** Samma mejl ger alltid samma id. Två samtidiga körningar kan därför inte skapa två rader. */
function rowId(kind: 'message' | 'case', mailId: string, companyId: string | null): string {
  const bytes = createHash('sha256').update(JSON.stringify(['gridex.inbound.unreadable-mail.v1', kind, mailId, companyId])).digest()
  bytes[6] = (bytes[6] & 0x0f) | 0x80
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join('-')
}

export type UnreadableMailInput = {
  mail: Row
  environment: EdielEnvironment
  attachments: Row[]
}

/** Diagnosraden för mejlet. Varken innehåll, adresser eller ämne kopieras: de finns kvar på mejlet som raden pekar på. */
export function unreadableMailMessage({ mail, environment, attachments }: UnreadableMailInput): Row & { id: string } {
  const mailId = textOrNull(mail.id)
  if (!mailId) throw new UnreadableMailCaseError('unreadable_mail_id_required')
  const companyId = textOrNull(mail.company_id)
  const smime = attachments.find((attachment) => {
    const mimeType = String(attachment.mime_type ?? '').toLowerCase()
    const filename = String(attachment.filename ?? '').toLowerCase()
    return mimeType.includes('pkcs7') || filename.includes('smime') || filename.endsWith('.p7m')
  })
  const smimeMetadata = smime && typeof smime.metadata === 'object' && smime.metadata ? smime.metadata as Row : null
  const smimeError = textOrNull(smimeMetadata?.smimeValidationError)
  const decryptFailed = smimeMetadata?.securityStatus === 'decrypt_failed'
  const reason = smimeError ? `Mejlet kunde inte dekrypteras (S/MIME): ${smimeError}`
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
      status: decryptFailed ? 'inbound_smime_decrypt_failed' : 'inbound_missing_edifact_payload',
      reason,
      inboundEmailMessageId: mailId,
      smimeMetadata,
    },
    tenant_resolution_status: companyId ? 'tenant_resolved' : 'tenant_unresolved',
    business_match_status: 'business_blocked',
    processing_status: decryptFailed ? 'smime_decrypt_failed' : 'missing_payload',
    inbound_email_message_id: mailId,
    message_received_at: typeof mail.received_at === 'string' && parseSourceReceiptInstant(mail.received_at) !== null ? mail.received_at : null,
    parsed_at: new Date().toISOString(),
    failure_reason: reason,
  }
}

/**
 * Ett öppet ärende per mejl. Finns redan ett ärende för mejlet, även plattformens avisering om hotad
 * svarstid, används det. Ett avslutat ärende öppnas bara igen när mejlet har behandlats på nytt.
 */
export async function ensureUnreadableMailCase(message: Row, options: { reopen: boolean }): Promise<void> {
  const mailId = textOrNull(message.inbound_email_message_id), messageId = textOrNull(message.id)
  if (!mailId || !messageId) throw new UnreadableMailCaseError('unreadable_mail_id_required')
  const companyId = textOrNull(message.company_id)
  const cases = () => db(companyId).from('ediel_unresolved_items')
  const read = await (cases().select('id,status,issue_type') as ScopedQuery)
    .eq('extracted_identifiers->>inboundEmailMessageId', mailId).order('created_at', { ascending: false })
  if (read.error || !read.data) throw new UnreadableMailCaseError('unreadable_mail_case_read_failed', read.error)
  if (read.data.some((row) => OPEN_STATUSES.includes(String(row.status)))) return
  const reason = textOrNull(message.failure_reason) ?? UNREADABLE_REASON
  const closed = textOrNull(read.data.find((row) => row.issue_type === UNREADABLE_MAIL_ISSUE_TYPE)?.id)
  if (closed) {
    if (!options.reopen) return
    const reopened = await (cases().update({ status: 'open', reason, resolved_at: null, resolved_by: null, resolution_status: null,
      updated_at: new Date().toISOString() }) as ScopedQuery).eq('id', closed).select('id')
    if (reopened.error || reopened.data?.length !== 1) throw new UnreadableMailCaseError('unreadable_mail_case_not_saved', reopened.error)
    return
  }
  const inserted = await (cases().insert({
    id: rowId('case', mailId, companyId),
    inbound_email_message_id: mailId,
    source_message_id: messageId,
    environment: message.environment ?? null,
    raw_message_type: 'EMAIL',
    message_family: 'OTHER',
    message_code: 'OTHER',
    reason,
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
  const message = unreadableMailMessage(input)
  const companyId = textOrNull(message.company_id)
  const messages = () => db(companyId).from('ediel_messages')
  const read = await (messages().select('id,status') as ScopedQuery).eq('inbound_email_message_id', String(message.inbound_email_message_id))
    .eq('message_standard', 'email').eq('direction', 'inbound').order('created_at', { ascending: true })
  if (read.error || !read.data) throw new UnreadableMailCaseError('unreadable_mail_message_read_failed', read.error)
  const existing = read.data[0]
  if (existing) {
    message.id = String(existing.id)
    if (existing.status === 'cancelled') {
      const reopened = await (messages().update({ status: 'failed', updated_at: new Date().toISOString() }) as ScopedQuery).eq('id', message.id).select('id')
      if (reopened.error || reopened.data?.length !== 1) throw new UnreadableMailCaseError('unreadable_mail_message_not_saved', reopened.error)
    }
  } else {
    const inserted = await (messages().insert(message) as ScopedQuery).select('id')
    if (inserted.error && inserted.error.code !== '23505') throw new UnreadableMailCaseError('unreadable_mail_message_not_saved', inserted.error)
  }
  await ensureUnreadableMailCase(message, { reopen: true })
}

/** Avslutar ärendet när mejlet har blivit läsbart eller när granskningen är avslutad av en operatör. */
export async function closeUnreadableMailCase(input: {
  mailId: string
  companyId: string | null
  resolution: 'mail_became_readable' | 'manual_review_resolved'
  actorUserId?: string | null
}): Promise<void> {
  // Mejlet kan ha fått sitt bolag efter att ärendet skapades. Då ligger raderna kvar utan bolag.
  for (const companyId of input.companyId ? [input.companyId, null] : [null]) await closeInScope(companyId, input)
}

async function closeInScope(companyId: string | null, input: { mailId: string; resolution: string; actorUserId?: string | null }): Promise<void> {
  const now = new Date().toISOString()
  // Aviseringen om hotad svarstid avslutas av databasen när originalet har fått sitt bolag.
  const cases = await (db(companyId).from('ediel_unresolved_items').update({
    status: 'resolved', resolution_status: input.resolution, resolved_at: now, resolved_by: input.actorUserId ?? null, updated_at: now,
  }) as ScopedQuery).eq('issue_type', UNREADABLE_MAIL_ISSUE_TYPE).eq('extracted_identifiers->>inboundEmailMessageId', input.mailId)
    .is('extracted_identifiers->>responseRisk', null).in('status', OPEN_STATUSES).select('id')
  if (cases.error) throw new UnreadableMailCaseError('unreadable_mail_case_not_closed', cases.error)
  const messages = await (db(companyId).from('ediel_messages').update({ status: 'cancelled', updated_at: now }) as ScopedQuery)
    .eq('inbound_email_message_id', input.mailId).eq('message_standard', 'email').eq('direction', 'inbound').neq('status', 'cancelled').select('id')
  if (messages.error) throw new UnreadableMailCaseError('unreadable_mail_message_not_closed', messages.error)
}
