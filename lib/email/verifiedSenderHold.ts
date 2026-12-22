// Owner decision 2026-12-20 ("Alla kundmejl"): customer mail goes only from the company's own
// verified domain. While the company has no verified sender, a customer mail is held, not sent
// from the platform sender:
//
//   * the communication log keeps its idempotency key with status 'blocked' and
//     metadata.blocked_reason 'verified_sender_required';
//   * the rendered mail (subject, body, attachments) waits in tenant_email_outbox with status
//     'blocked_tenant_state' and blocked_reason 'verified_sender_required', without a from address.
//
// When the company's domain becomes verified (lib/email/domainVerification.ts, and every outbox
// worker run as a bounded safety net) the held mails of that company are released oldest first,
// at most a batch per call: each row is moved back to 'queued' exactly once (compare-and-set on
// its held state) with the verified sender, keeping its provider idempotency key and its
// communication log. A held mail older than the cut-off is not released automatically; it is
// marked 'verified_sender_required_expired' and listed for staff.
//
// Operators see one open task per company ("Verifiera avsändardomänen – kundmejl stoppas",
// unique per company while open) and, for every held legal or critical mail, a task to send the
// information by post (unique per held mail). Both unique indexes are in
// 20261224800000_verified_sender_customer_mail_hold.sql. Every query is scoped to one company
// through tenantDb, except the bounded scan that finds companies with held mail.
import { supabaseService } from '@/lib/supabase/service'
import { tenantInsert, tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'
import {
  getCompanyEmailSettings,
  getEffectiveSender,
  hasVerifiedSenderIdentity,
  type EffectiveSender,
} from './companyEmailSettings'
import { isLegalOrCritical } from './legalCriticalEmail'
import {
  VERIFIED_SENDER_REQUIRED,
  VERIFIED_SENDER_REQUIRED_EXPIRED,
  VERIFIED_SENDER_HELD_MESSAGE,
  isVerifiedSenderRequiredError,
} from './verifiedSenderRule'

export const VERIFIED_SENDER_TASK_TYPE = 'email_verified_sender_required'
export const VERIFIED_SENDER_TASK_TITLE = 'Verifiera avsändardomänen – kundmejl stoppas'
export const HELD_LEGAL_MAIL_POST_TASK_TYPE = 'email_held_legal_post_required'
/** Held mail older than this is not sent automatically when the domain is verified. */
export const HELD_CUSTOMER_EMAIL_RELEASE_MAX_AGE_DAYS = 14
/** At most this many held mails per company are released by one call. */
export const HELD_CUSTOMER_EMAIL_RELEASE_BATCH = 25
/** The sender settings page where the company verifies its domain. */
export const VERIFIED_SENDER_SETTINGS_PATH = '/admin/company-settings/avsandare-och-f-skatt'

export const EXPIRED_HELD_MAIL_TASK_TITLE = 'Hantera äldre kundmejl som inte skickades'

const HELD_OUTBOX_STATUS = 'blocked_tenant_state'
// lib/operations/types.ts CustomerOperationTaskStatus: open, in_progress, blocked; done and cancelled are closed.
const OPEN_TASK_STATUSES = ['open', 'in_progress', 'blocked']
const TASK_SOURCE = 'verified_sender_hold'

type Row = Record<string, unknown>
type QueryResult<T> = { data: T | null; error: { code?: string; message?: string } | null; count?: number | null }
type Query<T> = PromiseLike<QueryResult<T>> & {
  eq(column: string, value: unknown): Query<T>
  in(column: string, values: unknown[]): Query<T>
  gte(column: string, value: string): Query<T>
  lt(column: string, value: string): Query<T>
  order(column: string, options?: { ascending?: boolean }): Query<T>
  limit(count: number): Query<T>
  select(columns?: string): Query<T>
  maybeSingle(): PromiseLike<QueryResult<T extends Array<infer U> ? U : T>>
}

function select<T = Row[]>(companyId: string, table: string, columns: string, options?: { count?: 'exact'; head?: boolean }) {
  return tenantSelect(companyId, table, columns, options) as unknown as Query<T>
}

function update<T = Row[]>(companyId: string, table: string, values: Row) {
  return tenantUpdate(companyId, table, values) as unknown as Query<T>
}

function insert(companyId: string, table: string, values: Row) {
  return tenantInsert(companyId, table, values) as unknown as PromiseLike<QueryResult<unknown>>
}

function isUniqueViolation(error: unknown) {
  const row = error as { code?: string; message?: string } | null
  return row?.code === '23505' || /duplicate key/i.test(row?.message ?? '')
}

function errorText(error: unknown) {
  if (error instanceof Error && error.message) return error.message
  if (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string') return (error as { message: string }).message
  return String(error)
}

function objectOf(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...(value as Row) } : {}
}

function text(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function cutoffIso(now: Date) {
  return new Date(now.getTime() - HELD_CUSTOMER_EMAIL_RELEASE_MAX_AGE_DAYS * 24 * 60 * 60_000).toISOString()
}

export function maskEmailAddress(value: unknown) {
  const address = text(value)
  if (!address) return '–'
  const [local, domain] = address.split('@')
  return domain ? `${local.slice(0, 1)}•••@${domain}` : '•••'
}

// ---------------------------------------------------------------------------------------------
// Operator tasks
// ---------------------------------------------------------------------------------------------

/** One open task per company (unique index customer_operation_tasks_verified_sender_open_uidx). */
export async function ensureVerifiedSenderCompanyTask(companyId: string) {
  const existing = await select<{ id: string; title?: string | null }[]>(companyId, 'customer_operation_tasks', 'id,title')
    .eq('task_type', VERIFIED_SENDER_TASK_TYPE).in('status', OPEN_TASK_STATUSES).limit(1)
  if (existing.error) throw existing.error
  const open = existing.data?.[0]
  if (open && open.title !== EXPIRED_HELD_MAIL_TASK_TITLE) return
  const content = {
    title: VERIFIED_SENDER_TASK_TITLE,
    description: 'Kundmejl skickas bara från bolagets egen verifierade domän och avsändaradress (ägarbeslut 2026-12-20). '
      + 'Bolaget har ingen verifierad avsändare, så kundmejlen väntar. När domänen är verifierad skickas mejl som väntat högst '
      + `${HELD_CUSTOMER_EMAIL_RELEASE_MAX_AGE_DAYS} dagar automatiskt; äldre mejl listas för personalen. Verifiera domänen under Avsändare och F-skatt.`,
  }
  if (open) {
    // The open task was about old mail; the domain must be verified again, which comes first.
    const { error } = await update(companyId, 'customer_operation_tasks', { ...content, updated_at: new Date().toISOString() }).eq('id', open.id)
    if (error) throw error
    return
  }
  const { error } = await insert(companyId, 'customer_operation_tasks', {
    customer_id: null,
    task_type: VERIFIED_SENDER_TASK_TYPE,
    status: 'open',
    priority: 'high',
    ...content,
    metadata: {
      source: TASK_SOURCE, scopeType: 'company', scopeId: companyId, reasonCategory: 'E-postavsändare',
      blocked_reason: VERIFIED_SENDER_REQUIRED, settings_path: VERIFIED_SENDER_SETTINGS_PATH,
    },
  })
  if (error && !isUniqueViolation(error)) throw error
}

/**
 * Mail past the cut-off is never sent automatically, so the open task then tells staff to handle
 * it instead of closing. Staff close the task when it is done.
 */
async function keepTaskForExpiredMail(companyId: string, count: number, now: Date) {
  const { error } = await update(companyId, 'customer_operation_tasks', {
    title: EXPIRED_HELD_MAIL_TASK_TITLE,
    description: `Avsändardomänen är verifierad och nya kundmejl skickas. ${count} mejl är äldre än ${HELD_CUSTOMER_EMAIL_RELEASE_MAX_AGE_DAYS} dagar `
      + 'och skickas inte automatiskt. Kontrollera varje mejl under Avsändare och F-skatt och ge kunden informationen på annat sätt om den fortfarande behövs. '
      + 'Markera uppgiften som klar när alla är hanterade.',
    updated_at: now.toISOString(),
  }).eq('task_type', VERIFIED_SENDER_TASK_TYPE).in('status', OPEN_TASK_STATUSES)
  if (error) throw error
}

/** Closes the company task once its domain is verified and no held mail waits. */
export async function resolveVerifiedSenderCompanyTask(companyId: string, now = new Date()) {
  const at = now.toISOString()
  const { error } = await update(companyId, 'customer_operation_tasks', { status: 'done', resolved_at: at, updated_at: at })
    .eq('task_type', VERIFIED_SENDER_TASK_TYPE).in('status', OPEN_TASK_STATUSES)
  if (error) throw error
}

const OTHER_EMAIL_LABELS: Record<string, string> = {
  'withdrawal.portal_receipt': 'Bekräftelse på ånger',
  'withdrawal.decision': 'Besked om ångern gäller',
  customer_identity_change_approval: 'Godkännande av ändrade kunduppgifter',
}

/** The Swedish name of a mail; never its internal key. */
async function eventLabel(eventKey: string | null) {
  if (!eventKey) return 'Kundmejl'
  try {
    // Loaded on use: the event module imports the send pipeline, which imports this module.
    const { CANONICAL_EMAIL_EVENT_LABELS } = await import('./emailEvents')
    return CANONICAL_EMAIL_EVENT_LABELS[eventKey] ?? OTHER_EMAIL_LABELS[eventKey] ?? 'Kundmejl'
  } catch {
    return 'Kundmejl'
  }
}

async function customerLabel(companyId: string, customerId: string | null) {
  if (!customerId) return { label: 'kunden', customerNumber: null as string | null }
  const { data, error } = await select<Row>(companyId, 'customers', 'id,full_name,company_name,first_name,last_name,customer_number')
    .eq('id', customerId).maybeSingle()
  if (error || !data) return { label: 'kunden', customerNumber: null }
  const name = text(data.full_name) ?? text(data.company_name) ?? [text(data.first_name), text(data.last_name)].filter(Boolean).join(' ')
  const customerNumber = text(data.customer_number)
  return { label: [name || null, customerNumber ? `kundnummer ${customerNumber}` : null].filter(Boolean).join(', ') || 'kunden', customerNumber }
}

/** One task per held legal or critical mail (unique index customer_operation_tasks_held_legal_mail_post_uidx). */
export async function ensureHeldLegalMailPostTask(input: {
  companyId: string
  heldMailKey: string
  communicationLogId: string | null
  customerId: string | null
  eventKey: string | null
}) {
  const existing = await select(input.companyId, 'customer_operation_tasks', 'id')
    .eq('task_type', HELD_LEGAL_MAIL_POST_TASK_TYPE).eq('metadata->>heldMailKey', input.heldMailKey).limit(1)
  if (existing.error) throw existing.error
  if ((existing.data ?? []).length > 0) return
  const [label, customer] = await Promise.all([eventLabel(input.eventKey), customerLabel(input.companyId, input.customerId)])
  const { error } = await insert(input.companyId, 'customer_operation_tasks', {
    customer_id: input.customerId,
    task_type: HELD_LEGAL_MAIL_POST_TASK_TYPE,
    status: 'open',
    priority: 'high',
    title: `Skicka per post: ${label}`,
    description: `Kundmejlet ”${label}” till ${customer.label} skickades inte, eftersom bolagets avsändardomän inte är verifierad `
      + '(kundmejl skickas bara från bolagets verifierade domän). Mejlet är juridiskt eller kritiskt: skicka informationen till kunden per post. '
      + `Verifieras domänen inom ${HELD_CUSTOMER_EMAIL_RELEASE_MAX_AGE_DAYS} dagar skickas mejlet dessutom automatiskt.`,
    metadata: {
      source: TASK_SOURCE, scopeType: 'communication', heldMailKey: input.heldMailKey,
      communicationLogId: input.communicationLogId, eventKey: input.eventKey, eventLabel: label,
      customerNumber: customer.customerNumber, blocked_reason: VERIFIED_SENDER_REQUIRED, reasonCategory: 'Kundmejl väntar',
    },
  })
  if (error && !isUniqueViolation(error)) throw error
}

/**
 * The tasks for one held customer mail: the company task, and the post task when the mail is
 * legal or critical. Never throws; a failure is logged and the mail stays held.
 */
export async function ensureVerifiedSenderOperatorTasks(input: {
  companyId: string
  communicationLogId: string | null
  outboxId?: string | null
  customerId: string | null
  eventKey: string | null
  templateKey: string | null
  legalOrCritical?: boolean
}) {
  try {
    await ensureVerifiedSenderCompanyTask(input.companyId)
  } catch (error) {
    console.warn('[verified-sender] company task not recorded', errorText(error))
  }
  const legal = isLegalOrCritical({ legalOrCritical: input.legalOrCritical, eventKey: input.eventKey, templateKey: input.templateKey })
  const heldMailKey = input.communicationLogId ?? (input.outboxId ? `outbox:${input.outboxId}` : null)
  if (!legal || !heldMailKey) return
  try {
    await ensureHeldLegalMailPostTask({
      companyId: input.companyId, heldMailKey, communicationLogId: input.communicationLogId,
      customerId: input.customerId, eventKey: input.eventKey ?? input.templateKey,
    })
  } catch (error) {
    console.warn('[verified-sender] post task not recorded', errorText(error))
  }
}

// ---------------------------------------------------------------------------------------------
// Holding a queued row (outbox worker)
// ---------------------------------------------------------------------------------------------

type HeldLog = { id: string; status: string; event_key: string | null; template_key: string | null; customer_id: string | null; metadata: Row | null }

/**
 * A queued communication log becomes held. Only from 'queued': a log the provider already
 * reported on is never moved back.
 */
export async function markCommunicationLogHeld(companyId: string, logId: string, now = new Date()) {
  const current = await select<HeldLog>(companyId, 'communication_logs', 'id,status,event_key,template_key,customer_id,metadata')
    .eq('id', logId).maybeSingle()
  if (current.error) throw current.error
  const log = current.data
  if (!log) return null
  if (log.status !== 'queued') return log
  const at = now.toISOString()
  const metadata = { ...objectOf(log.metadata), blocked_reason: VERIFIED_SENDER_REQUIRED, held_at: at }
  const { data, error } = await update<HeldLog>(companyId, 'communication_logs', {
    status: 'blocked', blocked_at: at, error_message: VERIFIED_SENDER_HELD_MESSAGE, metadata,
  }).eq('id', logId).eq('status', 'queued').select('id,status,event_key,template_key,customer_id,metadata').maybeSingle()
  if (error) throw error
  return data ?? log
}

/**
 * After the worker held a claimed outbox row: its log becomes held and the operator tasks are
 * recorded. Never throws; the row itself is already held.
 */
export async function recordHeldOutboxRow(row: { id: string; company_id: string; customer_id?: string | null; communication_log_id?: string | null; email_type: string }) {
  let log: HeldLog | null = null
  if (row.communication_log_id) {
    try {
      log = await markCommunicationLogHeld(row.company_id, row.communication_log_id)
    } catch (error) {
      console.warn('[verified-sender] held log not recorded', errorText(error))
    }
  }
  await ensureVerifiedSenderOperatorTasks({
    companyId: row.company_id,
    communicationLogId: row.communication_log_id ?? null,
    outboxId: row.id,
    customerId: log?.customer_id ?? row.customer_id ?? null,
    eventKey: log?.event_key ?? row.email_type,
    templateKey: log?.template_key ?? row.email_type,
  })
}

// ---------------------------------------------------------------------------------------------
// Release
// ---------------------------------------------------------------------------------------------

type HeldOutboxRow = {
  id: string
  company_id: string
  communication_log_id: string | null
  created_at: string
  next_attempt_at: string | null
  branding_snapshot: Row | null
  blocked_reason: string | null
}

export type HeldCustomerEmailRelease = {
  companyId: string
  released: number
  expired: number
  remaining: number
  skipped?: 'sender_not_verified' | 'sender_unavailable'
}

async function moveLogToQueued(companyId: string, logId: string, sender: EffectiveSender, at: string) {
  const current = await select<{ id: string; status: string; metadata: Row | null }>(companyId, 'communication_logs', 'id,status,metadata')
    .eq('id', logId).maybeSingle()
  if (current.error) throw current.error
  if (!current.data || current.data.status !== 'blocked') return
  const metadata = objectOf(current.data.metadata)
  delete metadata.blocked_reason
  Object.assign(metadata, {
    held_reason: VERIFIED_SENDER_REQUIRED,
    released_from_hold_at: at,
    sender_snapshot: {
      from: sender.from, sender_email: sender.senderEmail, reply_to: sender.replyTo ?? null,
      mode: sender.mode, domain_verified_at: sender.domainVerifiedAt ?? null,
    },
  })
  const { error } = await update(companyId, 'communication_logs', {
    status: 'queued', sender_email: sender.senderEmail, reply_to_email: sender.replyTo ?? null, sender_mode: sender.mode,
    from_name: sender.fromName ?? null, domain_verified_at: sender.domainVerifiedAt ?? null, error_message: null, metadata,
  }).eq('id', logId).eq('status', 'blocked')
  if (error) throw error
}

async function markLogExpired(companyId: string, logId: string, at: string) {
  const current = await select<{ id: string; status: string; metadata: Row | null }>(companyId, 'communication_logs', 'id,status,metadata')
    .eq('id', logId).maybeSingle()
  if (current.error || !current.data || current.data.status !== 'blocked') return
  const metadata = { ...objectOf(current.data.metadata), held_release: 'expired_not_sent_automatically', held_expired_at: at }
  await update(companyId, 'communication_logs', { metadata }).eq('id', logId).eq('status', 'blocked')
}

/**
 * Releases one held outbox row with the verified sender: the log is moved back to queued first
 * (so the provider receipt can be recorded on it), then the row, by compare-and-set on its held
 * state. Only one caller can win the row; it is sent once with its own provider idempotency key.
 */
export async function releaseHeldOutboxRow(companyId: string, row: HeldOutboxRow, sender: EffectiveSender, now = new Date()) {
  const at = now.toISOString()
  if (row.communication_log_id) await moveLogToQueued(companyId, row.communication_log_id, sender, at)
  const due = row.next_attempt_at && row.next_attempt_at > at ? row.next_attempt_at : at
  const { data, error } = await update<Row>(companyId, 'tenant_email_outbox', {
    status: 'queued',
    from_email: sender.from,
    reply_to_email: sender.replyTo ?? null,
    blocked_reason: null,
    blocked_at: null,
    failure_reason: null,
    last_error: null,
    next_attempt_at: due,
    branding_snapshot: {
      ...objectOf(row.branding_snapshot),
      email_audience: 'customer',
      sender_mode: sender.mode,
      sender_email: sender.senderEmail,
      from_name: sender.fromName ?? null,
      domain_verified_at: sender.domainVerifiedAt ?? null,
      released_from_verified_sender_hold_at: at,
    },
    updated_at: at,
  }).eq('id', row.id).eq('status', HELD_OUTBOX_STATUS).eq('blocked_reason', row.blocked_reason ?? VERIFIED_SENDER_REQUIRED)
    .select('id').maybeSingle()
  if (error) throw error
  return Boolean(data)
}

/** Cancels a held row so a caller can queue the same mail afresh; false when another caller won it. */
export async function cancelHeldOutboxRow(companyId: string, rowId: string, now = new Date()) {
  const at = now.toISOString()
  const { data, error } = await update<Row>(companyId, 'tenant_email_outbox', {
    status: 'cancelled', failure_reason: 'superseded_after_verified_sender', next_attempt_at: null, updated_at: at,
  }).eq('id', rowId).eq('status', HELD_OUTBOX_STATUS).in('blocked_reason', [VERIFIED_SENDER_REQUIRED, VERIFIED_SENDER_REQUIRED_EXPIRED])
    .select('id').maybeSingle()
  if (error) throw error
  return Boolean(data)
}

async function countHeld(companyId: string, reason: string = VERIFIED_SENDER_REQUIRED) {
  const { count, error } = await select(companyId, 'tenant_email_outbox', 'id', { count: 'exact', head: true })
    .eq('status', HELD_OUTBOX_STATUS).eq('blocked_reason', reason)
  if (error) throw error
  return Number(count ?? 0)
}

/**
 * Releases the held customer mail of one company once its sender is verified: oldest first, at
 * most `limit` rows, each once. Rows older than the cut-off are marked expired instead and listed
 * for staff. Closes the company task when nothing is left waiting or to handle.
 */
export async function releaseHeldCustomerEmails(companyId: string, options: { limit?: number; now?: Date } = {}): Promise<HeldCustomerEmailRelease> {
  const now = options.now ?? new Date()
  const limit = Math.max(1, Math.min(Math.floor(options.limit ?? HELD_CUSTOMER_EMAIL_RELEASE_BATCH), 100))
  let sender: EffectiveSender
  try {
    sender = await getEffectiveSender(companyId, { audience: 'customer', requireSendReady: true })
  } catch (error) {
    return { companyId, released: 0, expired: 0, remaining: -1, skipped: isVerifiedSenderRequiredError(error) ? 'sender_not_verified' : 'sender_unavailable' }
  }
  if (sender.mode !== 'verified_domain') return { companyId, released: 0, expired: 0, remaining: -1, skipped: 'sender_not_verified' }

  const { data, error } = await select<HeldOutboxRow[]>(companyId, 'tenant_email_outbox',
    'id,company_id,communication_log_id,created_at,next_attempt_at,branding_snapshot,blocked_reason')
    .eq('status', HELD_OUTBOX_STATUS).eq('blocked_reason', VERIFIED_SENDER_REQUIRED)
    .order('created_at', { ascending: true }).limit(limit)
  if (error) throw error

  const cutoff = cutoffIso(now)
  const at = now.toISOString()
  let released = 0
  let expired = 0
  for (const row of data ?? []) {
    if (row.company_id !== companyId) continue
    if (String(row.created_at) < cutoff) {
      const marked = await update<Row>(companyId, 'tenant_email_outbox', { blocked_reason: VERIFIED_SENDER_REQUIRED_EXPIRED, updated_at: at })
        .eq('id', row.id).eq('status', HELD_OUTBOX_STATUS).eq('blocked_reason', VERIFIED_SENDER_REQUIRED).select('id').maybeSingle()
      if (marked.error) throw marked.error
      if (marked.data) {
        expired += 1
        if (row.communication_log_id) await markLogExpired(companyId, row.communication_log_id, at)
      }
      continue
    }
    if (await releaseHeldOutboxRow(companyId, row, sender, now)) released += 1
  }

  const remaining = await countHeld(companyId)
  if (remaining === 0) {
    try {
      const toHandle = await countHeld(companyId, VERIFIED_SENDER_REQUIRED_EXPIRED)
      if (toHandle > 0) await keepTaskForExpiredMail(companyId, toHandle, now)
      else await resolveVerifiedSenderCompanyTask(companyId, now)
    } catch (error) {
      console.warn('[verified-sender] company task not resolved', errorText(error))
    }
  }
  return { companyId, released, expired, remaining }
}

/**
 * The bounded safety net run by the outbox worker: finds companies with held customer mail
 * whose sender is verified now and releases a batch for each. One company when `companyId` is
 * given. Never throws for one company's failure.
 */
export async function releaseHeldCustomerEmailsForVerifiedCompanies(options: { companyId?: string | null; limit?: number; maxCompanies?: number; now?: Date } = {}) {
  const results: HeldCustomerEmailRelease[] = []
  let companyIds: string[]
  if (options.companyId) {
    companyIds = [options.companyId]
  } else {
    // The only cross-company read: which companies have held mail at all (bounded).
    const { data, error } = await supabaseService
      .from('tenant_email_outbox')
      .select('company_id')
      .eq('status', HELD_OUTBOX_STATUS)
      .eq('blocked_reason', VERIFIED_SENDER_REQUIRED)
      .order('created_at', { ascending: true })
      .limit(200)
    if (error) {
      if (['42P01', '42703', 'PGRST205'].includes(error.code ?? '')) return results
      throw error
    }
    companyIds = [...new Set(((data ?? []) as Array<{ company_id: string }>).map((row) => row.company_id).filter(Boolean))]
      .slice(0, Math.max(1, options.maxCompanies ?? 10))
  }
  for (const companyId of companyIds) {
    try {
      const settings = await getCompanyEmailSettings(companyId)
      if (!hasVerifiedSenderIdentity(settings) || settings.company_id !== companyId) continue
      results.push(await releaseHeldCustomerEmails(companyId, { limit: options.limit, now: options.now }))
    } catch (error) {
      console.warn('[verified-sender] held mail release failed', { companyId, error: errorText(error) })
    }
  }
  return results
}

// ---------------------------------------------------------------------------------------------
// Staff view
// ---------------------------------------------------------------------------------------------

export type HeldCustomerEmailListItem = {
  id: string
  /** The mail's Swedish name, for example "Avtalsbekräftelse". */
  emailLabel: string
  recipient: string
  customerId: string | null
  createdAt: string
  communicationLogId: string | null
}

export type VerifiedSenderHoldSummary = {
  verified: boolean
  /** Held mail that is sent automatically when the domain is verified. */
  waiting: number
  /** Held mail past the cut-off: never sent automatically, listed for staff. */
  notAutoSent: HeldCustomerEmailListItem[]
  notAutoSentCount: number
}

/** For the banner: whether the company is verified, how many mails wait and which are past the cut-off. */
export async function readVerifiedSenderHoldSummary(companyId: string, options: { now?: Date; listLimit?: number } = {}): Promise<VerifiedSenderHoldSummary> {
  const now = options.now ?? new Date()
  const cutoff = cutoffIso(now)
  const settings = await getCompanyEmailSettings(companyId)
  const verified = hasVerifiedSenderIdentity(settings) && settings.company_id === companyId
  const { data, error } = await select<Row[]>(companyId, 'tenant_email_outbox',
    'id,email_type,to_email,customer_id,created_at,communication_log_id,blocked_reason')
    .eq('status', HELD_OUTBOX_STATUS).in('blocked_reason', [VERIFIED_SENDER_REQUIRED, VERIFIED_SENDER_REQUIRED_EXPIRED])
    .order('created_at', { ascending: true }).limit(500)
  if (error) throw error
  const rows = (data ?? []).filter((row) => row.company_id === undefined || row.company_id === companyId)
  const old = rows.filter((row) => row.blocked_reason === VERIFIED_SENDER_REQUIRED_EXPIRED || String(row.created_at) < cutoff)
  const waiting = rows.length - old.length
  return {
    verified,
    waiting,
    notAutoSentCount: old.length,
    notAutoSent: await Promise.all(old.slice(0, Math.max(0, options.listLimit ?? 20)).map(async (row) => ({
      id: String(row.id),
      emailLabel: await eventLabel(text(row.email_type)),
      recipient: maskEmailAddress(row.to_email),
      customerId: text(row.customer_id),
      createdAt: String(row.created_at ?? ''),
      communicationLogId: text(row.communication_log_id),
    }))),
  }
}
