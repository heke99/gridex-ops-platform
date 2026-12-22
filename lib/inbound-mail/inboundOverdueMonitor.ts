import { messageForRequestType } from '@/lib/ediel/messageSemantics'
import { evaluateRule, getRule, param } from '@/lib/ediel/rules/registry'
import { provenReception, readZ03lEvidence, type Z03lReception } from '@/lib/ediel/operations/z03lDeadlineWatch'
import { supabaseService } from '@/lib/supabase/service'
import { edielAckDeadlineMinutesAt, edielAckDeadlineShortestMinutes } from '@/lib/ediel/ackDeadline'
import { preserveFraction } from '@/lib/ediel/sla/ackFollowUp'
import { instantMicros } from '@/lib/time/instantMicros'
import { stockholmLocalToUtc } from '@/lib/time/stockholm'

/** Z14-påminnelsen är intern: den skapar en uppgift men rör aldrig utskicket. */
export const Z14_REMINDER_AFTER_MINUTES = 24 * 60

// Request types that can carry a Z03. Which Z03 variants start the Z04L
// deadline is the registry's decision (Z04L-FRIST, utlosandeVarianter), read
// per row at its delivery time by evaluateRule.
const Z03_REQUEST_TYPES = ['supplier_switch', 'customer_and_supplier_change', 'move_in', 'supplier_switch_cancellation'] as const

type OverdueMonitor = 'ack_overdue' | 'z04_overdue' | 'z14_overdue'
// The registry-driven watch functions are newer than the generated database
// types; their arguments are validated by the functions themselves.
type WatchRpc = 'gridex_z04l_watch_candidates_v1' | 'gridex_record_z04l_overdue_task_v1' | 'gridex_record_z04l_overdue_task_v2' | 'gridex_record_z04l_anchor_missing_task_v1'
  | 'gridex_ediel_z14_reminders_v1' | 'gridex_ediel_close_z14_reminder_v1'
function watchRpc(name: WatchRpc, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }> {
  const call = supabaseService.rpc.bind(supabaseService) as unknown as (name: WatchRpc, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
  return call(name, args)
}
type Row = Record<string, unknown>
const text = (value: unknown) => (typeof value === 'string' && value ? value : null)

function z03Variant(requestType: unknown): string | null {
  const message = typeof requestType === 'string' ? messageForRequestType(requestType) : null
  return message?.messageCode === 'Z03' && message.subtype ? `Z03${message.subtype}` : null
}

const z04lPeriods = () => getRule('Z04L-FRIST').perioder

/**
 * Start of the rule's first period. A Z03L delivered earlier has no valid
 * period (the registry fails closed), so it is not read and not watched.
 */
function z04lWatchStart(): string {
  const first = z04lPeriods().map((period) => period.giltigFran).filter((value) => value !== null).sort()[0]
  const [year, month, day] = String(first).split('-').map(Number)
  return stockholmLocalToUtc({ year, month, day }).toISOString()
}

const UNIT_MS: Readonly<Record<string, number>> = { minuter: 60_000, timmar: 3_600_000, kalenderdagar: 86_400_000, arbetsdagar: 86_400_000 }
/**
 * Shortest Z04L deadline in any registry period, as a lower bound in
 * milliseconds. A Z03L delivered later than this before the check cannot be
 * overdue and is not read. Day deadlines end at the end of the last day, so
 * whole days are a safe lower bound.
 */
function z04lShortestDeadlineMs(): number {
  return Math.min(...z04lPeriods().map((period) => Number(period.params.langd) * (UNIT_MS[String(period.params.enhet)] ?? 0)))
}

/**
 * Request types whose Z03 variant starts the deadline in any period. This only
 * narrows the read; each row is then evaluated at its own delivery time.
 */
function z04lRequestTypes(): string[] {
  const variants = new Set(z04lPeriods().flatMap((period) => period.params.utlosandeVarianter as readonly string[]))
  return Z03_REQUEST_TYPES.filter((type) => variants.has(z03Variant(type) ?? ''))
}

type Z04lOutcome = 'created' | 'existing' | 'skipped' | 'failed' | 'write_failed'

/**
 * Z04L-bevakningen: fristen räknas av regelregistret (Z04L-FRIST) från den
 * mottagning som nätföretagets egen kvittens styrker (T25/J02), med perioden och
 * läget vid den tidpunkten. Utan styrkt mottagning räknas den från leveranstiden
 * och märks som uppskattad. Bara Z03L bevakas; avvisade och återtagna Z03L har
 * databasfrågan redan filtrerat bort. En rad utan leveranstid räknas som
 * misslyckad och får en manuell uppgift.
 */
async function recordZ04lOverdue(row: Row, checkedAt: string): Promise<Z04lOutcome> {
  const companyId = text(row.company_id), requestId = text(row.id), sentAt = text(row.sent_at)
  if (!companyId || !requestId) return 'failed'
  if (!sentAt) {
    const { error } = await watchRpc('gridex_record_z04l_anchor_missing_task_v1', { p_company_id: companyId, p_request_id: requestId, p_checked_at: checkedAt })
    if (error) console.warn('[inbound-overdue] Kunde inte spara Z04L-uppgift för saknad leveranstid', error)
    return error ? 'write_failed' : 'failed'
  }
  let reception: Z03lReception | null = null
  try {
    const evidence = await readZ03lEvidence(companyId, requestId)
    reception = evidence ? provenReception(evidence) : null
  } catch (error) {
    // Bevakningen faller tillbaka på den uppskattade fristen i stället för att utebli.
    console.warn('[inbound-overdue] Nätföretagets mottagning av Z03L kunde inte läsas', requestId, error)
  }
  const anchorAt = reception?.at ?? sentAt
  let result: ReturnType<typeof evaluateRule>
  try {
    result = evaluateRule('Z04L-FRIST', {
      utlosandeVariant: z03Variant(row.request_type),
      z03lStatus: 'aktiv',
      z04lMottagenAt: null,
      kontrolleradAt: checkedAt,
    }, anchorAt)
  } catch (error) {
    console.warn('[inbound-overdue] Z04L-fristen kunde inte räknas', requestId, error)
    return 'failed'
  }
  const until = result.utfall.detalj?.fristTill
  if ((result.utfall.status !== 'fail' && result.utfall.status !== 'pending') || typeof until !== 'string') return 'skipped'
  // Registret räknar i millisekunder. En timfrist behåller ankarets mikrosekunder, så att
  // exakt 24 timmar är i tid och en mikrosekund senare är för sent.
  const dueAt = param('Z04L-FRIST', 'enhet', anchorAt) === 'timmar' ? preserveFraction(new Date(until), anchorAt) : until
  const due = instantMicros(dueAt), checked = instantMicros(checkedAt)
  if (due === null || checked === null || checked <= due) return 'skipped'
  const { data, error } = await watchRpc(reception ? 'gridex_record_z04l_overdue_task_v2' : 'gridex_record_z04l_overdue_task_v1', {
    ...(reception ? { p_anchor_at: reception.at, p_anchor_message_id: reception.messageId } : {}),
    p_company_id: companyId, p_request_id: requestId, p_checked_at: checkedAt, p_due_at: dueAt,
    p_rule_id: result.ruleId, p_edition_hash: result.editionHash,
    p_period_from: result.period.giltigFran, p_period_mode: result.period.lage,
  })
  if (error) {
    console.warn('[inbound-overdue] Kunde inte spara Z04L-bevakning', error)
    return 'write_failed'
  }
  return data === 'created' || data === 'existing' ? data : 'skipped'
}

/** Default number of candidate pages per run; the rest is reported as deferred. */
export const Z04L_MAX_PAGES_PER_RUN = 50

type Cursor = { sentAt: string | null; id: string }
// Same order as the database key (coalesce(sent_at, -infinity), id). Lowercase
// UUID text sorts like the uuid type.
function cursorAfter(next: Cursor, previous: Cursor | null): boolean {
  if (!previous) return true
  // UUID is a tie-breaker only for equal PostgreSQL instants, including microseconds.
  const a = next.sentAt === null ? -Infinity : instantMicros(next.sentAt)
  const b = previous.sentAt === null ? -Infinity : instantMicros(previous.sentAt)
  if (a === null || b === null) return false
  return a > b || (a === b && next.id.toLowerCase() > previous.id.toLowerCase())
}

/**
 * Walks the Z04L candidates page by page with the key (sent_at, id). The read
 * only returns rows that are not withdrawn and are not settled by a Z04L task,
 * so the window holds only Z03L that may still need an alarm. At most maxPages
 * pages are read per run; a full last page reports the rest as deferred to the
 * next run. A cursor that does not advance aborts the run with the error
 * z04l_cursor_stalled, and the monitor is reported as unavailable.
 */
async function watchZ04l(checkedAt: string, pageSize: number, maxPages: number) {
  const counts = { created: 0, failed: 0, writeFailed: 0, scanned: 0, available: true, deferred: false, stalled: false }
  let cursor: Cursor | null = null
  for (let page = 0; ; page += 1) {
    if (page >= maxPages) {
      counts.deferred = true
      return counts
    }
    const { data, error } = await watchRpc('gridex_z04l_watch_candidates_v1', {
      p_request_types: z04lRequestTypes(), p_min_sent_at: z04lWatchStart(),
      p_max_sent_at: new Date(Date.parse(checkedAt) - z04lShortestDeadlineMs()).toISOString(),
      p_after_sent_at: cursor?.sentAt ?? null, p_after_id: cursor?.id ?? null, p_limit: pageSize,
    })
    if (error || !Array.isArray(data)) {
      console.warn('[inbound-overdue] Kunde inte läsa Z04L-bevakning', error)
      counts.available = false
      return counts
    }
    for (const row of data as Row[]) {
      counts.scanned += 1
      const outcome = await recordZ04lOverdue(row, checkedAt)
      if (outcome === 'created') counts.created += 1
      else if (outcome === 'failed') counts.failed += 1
      else if (outcome === 'write_failed') counts.writeFailed += 1
    }
    const last = (data as Row[]).at(-1)
    if (data.length < pageSize || !last) return counts
    const next: Cursor = { sentAt: text(last.sent_at), id: String(text(last.id)) }
    if (!text(last.id) || !cursorAfter(next, cursor)) {
      console.error('[inbound-overdue] z04l_cursor_stalled: Z04L-läsningens markör flyttade sig inte; körningen avbryts', next)
      counts.available = false
      counts.stalled = true
      return counts
    }
    cursor = next
  }
}

/** Z14 har kommit: stäng den interna påminnelsen för utskicket inom bolaget. */
export async function closeZ14ReminderOnArrival(input: { companyId: string; requestId: string; closedAt?: string }): Promise<number> {
  const { data, error } = await watchRpc('gridex_ediel_close_z14_reminder_v1', {
    p_company_id: input.companyId, p_request_id: input.requestId, p_closed_at: input.closedAt ?? new Date().toISOString(),
  })
  if (error) throw new Error('z14_reminder_close_failed', { cause: error })
  return typeof data === 'number' ? data : 0
}

export async function createInboundOverdueTasks(input: {
  ackDeadlineMinutes?: number
  /** Sidstorlek. Z04L-bevakningen bläddrar igenom alla sidor. */
  limit?: number
  /** Kontrolltidpunkt (ISO). Standard: nu. */
  checkedAt?: string
  /** Högst så många Z04L-sidor per körning. Standard: Z04L_MAX_PAGES_PER_RUN. */
  z04MaxPages?: number
} = {}): Promise<{
  ackOverdue: number; z04Overdue: number; z14Overdue: number
  /** Z03L the Z04L watch could not evaluate (no delivery time or no rule period). Each gets a manual task or a warning. */
  z04Failed: number
  /** Monitors whose candidate read failed or aborted: their zero count means unknown, not "no work". */
  unavailable: OverdueMonitor[]
  /** Monitors that reached the page limit; the rest is read on the next run. */
  deferred: OverdueMonitor[]
  failedWrites: number
}> {
  const now = input.checkedAt ?? new Date().toISOString()
  const nowMs = Date.parse(now)
  // Kvittensfristen ur regelregistret (ACK-FRIST-30MIN) räknas vid varje rads ankare
  // (sent_at). Läsningen förfiltrerar med den kortaste fristen i någon period.
  const ackDeadlineAt = (anchor: Date) => input.ackDeadlineMinutes ?? edielAckDeadlineMinutesAt(anchor)
  const ackPrefilter = input.ackDeadlineMinutes ?? edielAckDeadlineShortestMinutes()
  const limit = input.limit ?? 100
  const ackCutoff = new Date(nowMs - ackPrefilter * 60_000).toISOString()

  let ackOverdue = 0
  let z04Overdue = 0
  let z14Overdue = 0
  const unavailable: OverdueMonitor[] = []
  let failedWrites = 0

  const { data: ackRows, error: ackError } = await supabaseService
    .from('outbound_requests')
    .select('id, company_id, sent_at')
    .in('status', ['sent', 'prepared', 'queued'])
    .is('acknowledged_at', null)
    .not('company_id', 'is', null)
    .lt('sent_at', ackCutoff)
    .order('sent_at', { ascending: true })
    .limit(limit)

  if (!ackError) {
    for (const row of (ackRows ?? []) as Row[]) {
      const companyId = text(row.company_id), sourceId = text(row.id)
      const anchor = typeof row.sent_at === 'string' ? new Date(row.sent_at) : null
      if (!companyId || !sourceId || !anchor || !Number.isFinite(anchor.getTime())) continue
      const ackDeadline = ackDeadlineAt(anchor)
      if (anchor.getTime() + ackDeadline * 60_000 >= nowMs) continue
      const { data, error } = await supabaseService.rpc('gridex_record_inbound_overdue_task_v1', {
        p_company_id: companyId, p_request_id: sourceId, p_monitor: 'ack_overdue', p_checked_at: now, p_deadline_minutes: ackDeadline,
      })
      if (error) {
        console.warn('[inbound-overdue] Kunde inte spara ärende och begäransstatus', error)
        failedWrites += 1
      } else if (data === true) ackOverdue += 1
    }
  } else {
    console.warn('[inbound-overdue] Kunde inte läsa outbound ack overdue', ackError)
    unavailable.push('ack_overdue')
  }

  const z04 = await watchZ04l(now, limit, input.z04MaxPages ?? Z04L_MAX_PAGES_PER_RUN)
  z04Overdue = z04.created
  if (!z04.available) unavailable.push('z04_overdue')
  const deferred: OverdueMonitor[] = z04.deferred ? ['z04_overdue'] : []
  failedWrites += z04.writeFailed

  const { data: z14Data, error: z14Error } = await watchRpc('gridex_ediel_z14_reminders_v1', {
    p_checked_at: now, p_after_minutes: Z14_REMINDER_AFTER_MINUTES, p_limit: limit,
  })
  if (z14Error) {
    console.warn('[inbound-overdue] Kunde inte skapa Z14-påminnelser', z14Error)
    unavailable.push('z14_overdue')
  } else z14Overdue = typeof z14Data === 'number' ? z14Data : 0

  return { ackOverdue, z04Overdue, z14Overdue, z04Failed: z04.failed, unavailable, deferred, failedWrites }
}
