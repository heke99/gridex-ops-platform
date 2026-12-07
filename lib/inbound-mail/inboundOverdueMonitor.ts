import { messageForRequestType } from '@/lib/ediel/messageSemantics'
import { evaluateRule, getRule, param } from '@/lib/ediel/rules/registry'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { stockholmLocalToUtc } from '@/lib/time/stockholm'

/** Z14-påminnelsen är intern: den skapar en uppgift men rör aldrig utskicket. */
export const Z14_REMINDER_AFTER_MINUTES = 24 * 60

// Request types that can carry a Z03. Which Z03 variants start the Z04L
// deadline is the registry's decision (Z04L-FRIST, utlosandeVarianter).
const Z03_REQUEST_TYPES = ['supplier_switch', 'customer_and_supplier_change', 'move_in', 'supplier_switch_cancellation'] as const
// A Z03L whose switch request is being or has been cancelled (Z03C) is not watched.
const WITHDRAWN_SWITCH_STATUSES: readonly string[] = ['cancellation_requested', 'cancellation_sent', 'cancelled', 'cancelled_before_start']
const ACCEPTED_STATUSES = ['syntax_accepted', 'application_accepted', 'acknowledged']

type OverdueMonitor = 'ack_overdue' | 'z04_overdue' | 'z14_overdue'
// The registry-driven watch functions are newer than the generated database
// types; their arguments are validated by the functions themselves.
type WatchRpc = 'gridex_record_z04l_overdue_task_v1' | 'gridex_ediel_z14_reminders_v1' | 'gridex_ediel_close_z14_reminder_v1'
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

/**
 * Start of the rule's first period. A Z03L delivered earlier has no valid
 * period (the registry fails closed), so it is not read and not watched.
 */
function z04lWatchStart(): string {
  const first = getRule('Z04L-FRIST').perioder.map((period) => period.giltigFran).filter((value) => value !== null).sort()[0]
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
  return Math.min(...getRule('Z04L-FRIST').perioder.map((period) => Number(period.params.langd) * (UNIT_MS[String(period.params.enhet)] ?? 0)))
}

/** Request types whose Z03 variant starts the Z04L deadline at `at`, per the registry. */
function z04lRequestTypes(at: string): string[] {
  const variants = param('Z04L-FRIST', 'utlosandeVarianter', at) as readonly string[]
  return Z03_REQUEST_TYPES.filter((type) => variants.includes(z03Variant(type) ?? ''))
}

async function withdrawnSwitchIds(rows: Row[]): Promise<Set<string>> {
  const byCompany = new Map<string, string[]>()
  for (const row of rows) {
    const companyId = text(row.company_id), sourceId = text(row.source_id)
    if (!companyId || !sourceId || row.source_type !== 'supplier_switch_request') continue
    byCompany.set(companyId, [...(byCompany.get(companyId) ?? []), sourceId])
  }
  const withdrawn = new Set<string>()
  for (const [companyId, ids] of byCompany) {
    const query = tenantDb(companyId).from('supplier_switch_requests').select('id, status') as {
      in: (column: string, values: string[]) => PromiseLike<{ data: Row[] | null; error: unknown }>
    }
    const { data, error } = await query.in('id', ids)
    if (error) throw new Error('z04l_switch_state_unavailable', { cause: error })
    for (const switchRow of data ?? []) {
      if (WITHDRAWN_SWITCH_STATUSES.includes(String(switchRow.status))) withdrawn.add(`${companyId}:${String(switchRow.id)}`)
    }
  }
  return withdrawn
}

type Z04lOutcome = 'created' | 'existing' | 'skipped' | 'failed'

/**
 * Z04L-bevakningen: fristen räknas av regelregistret (Z04L-FRIST) från
 * leveranstiden för Z03L. Bara Z03L bevakas; avvisad och återtagen Z03L inte.
 */
async function recordZ04lOverdue(row: Row, withdrawn: Set<string>, checkedAt: string): Promise<Z04lOutcome> {
  const companyId = text(row.company_id), requestId = text(row.id), sentAt = text(row.sent_at)
  if (!companyId || !requestId || !sentAt) return 'skipped'
  const sourceId = text(row.source_id)
  let result: ReturnType<typeof evaluateRule>
  try {
    result = evaluateRule('Z04L-FRIST', {
      utlosandeVariant: z03Variant(row.request_type),
      z03lStatus: sourceId && withdrawn.has(`${companyId}:${sourceId}`) ? 'aterkallad' : 'aktiv',
      z04lMottagenAt: null,
      kontrolleradAt: checkedAt,
    }, sentAt)
  } catch (error) {
    console.warn('[inbound-overdue] Z04L-fristen kunde inte räknas', requestId, error)
    return 'failed'
  }
  if (result.utfall.status !== 'fail') return 'skipped'
  const dueAt = String(result.utfall.detalj?.fristTill)
  const { data, error } = await watchRpc('gridex_record_z04l_overdue_task_v1', {
    p_company_id: companyId, p_request_id: requestId, p_checked_at: checkedAt, p_due_at: dueAt,
    p_rule_id: result.ruleId, p_edition_hash: result.editionHash,
    p_period_from: result.period.giltigFran, p_period_mode: result.period.lage,
  })
  if (error) {
    console.warn('[inbound-overdue] Kunde inte spara Z04L-bevakning', error)
    return 'failed'
  }
  return data === 'created' || data === 'existing' ? data : 'skipped'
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
  limit?: number
  /** Kontrolltidpunkt (ISO). Standard: nu. */
  checkedAt?: string
} = {}): Promise<{
  ackOverdue: number; z04Overdue: number; z14Overdue: number
  /** Monitors whose candidate read failed: their zero count means unknown, not "no work". */
  unavailable: OverdueMonitor[]
  failedWrites: number
}> {
  const ackDeadline = input.ackDeadlineMinutes ?? 30
  const limit = input.limit ?? 100
  const now = input.checkedAt ?? new Date().toISOString()
  const ackCutoff = new Date(Date.parse(now) - ackDeadline * 60_000).toISOString()

  let ackOverdue = 0
  let z04Overdue = 0
  let z14Overdue = 0
  const unavailable: OverdueMonitor[] = []
  let failedWrites = 0

  const { data: ackRows, error: ackError } = await supabaseService
    .from('outbound_requests')
    .select('id, company_id')
    .in('status', ['sent', 'prepared', 'queued'])
    .is('acknowledged_at', null)
    .not('company_id', 'is', null)
    .lt('sent_at', ackCutoff)
    .limit(limit)

  if (!ackError) {
    for (const row of (ackRows ?? []) as Row[]) {
      const companyId = text(row.company_id), sourceId = text(row.id)
      if (!companyId || !sourceId) continue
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

  const z04Read = await supabaseService
    .from('outbound_requests')
    .select('id, company_id, request_type, sent_at, source_type, source_id')
    .in('status', ACCEPTED_STATUSES)
    .eq('message_code', 'Z03')
    .in('request_type', z04lRequestTypes(now))
    .not('company_id', 'is', null)
    .gte('sent_at', z04lWatchStart())
    .lt('sent_at', new Date(Date.parse(now) - z04lShortestDeadlineMs()).toISOString())
    .order('sent_at', { ascending: true })
    .limit(limit)

  let withdrawn: Set<string> | null = null
  if (!z04Read.error) {
    try { withdrawn = await withdrawnSwitchIds((z04Read.data ?? []) as Row[]) } catch (error) {
      console.warn('[inbound-overdue] Kunde inte läsa återtagna leverantörsbyten', error)
    }
  } else console.warn('[inbound-overdue] Kunde inte läsa Z04L-bevakning', z04Read.error)
  if (withdrawn) {
    for (const row of (z04Read.data ?? []) as Row[]) {
      const outcome = await recordZ04lOverdue(row, withdrawn, now)
      if (outcome === 'created') z04Overdue += 1
      else if (outcome === 'failed') failedWrites += 1
    }
  } else unavailable.push('z04_overdue')

  const { data: z14Data, error: z14Error } = await watchRpc('gridex_ediel_z14_reminders_v1', {
    p_checked_at: now, p_after_minutes: Z14_REMINDER_AFTER_MINUTES, p_limit: limit,
  })
  if (z14Error) {
    console.warn('[inbound-overdue] Kunde inte skapa Z14-påminnelser', z14Error)
    unavailable.push('z14_overdue')
  } else z14Overdue = typeof z14Data === 'number' ? z14Data : 0

  return { ackOverdue, z04Overdue, z14Overdue, unavailable, failedWrites }
}
