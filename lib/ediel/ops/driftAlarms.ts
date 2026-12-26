// Rättningsplan 2026-12-07, steg 4 spår C: driftlarm för Ediel.
// Fem larm: cron som inte körts, pollningsfel, köer som växer, kvittensfristen
// (ACK-FRIST-30MIN ur regelregistret) och andelen negativa kvittenser.
// Ett läsfel döljs aldrig: slaget rapporteras som "unavailable" och dess öppna
// larm stängs inte, eftersom noll träffar då betyder okänt, inte friskt.
import { edielAckDeadlineShortestMinutes } from '@/lib/ediel/ackDeadline'
import { supabaseService } from '@/lib/supabase/service'

export type EdielDriftEnvironment = 'test' | 'production'
export type EdielDriftAlarmKind = 'cron_missed' | 'poll_failed' | 'queue_growing' | 'ack_deadline_overdue' | 'negative_ack_ratio'
export const EDIEL_DRIFT_ALARM_KINDS: readonly EdielDriftAlarmKind[] = ['cron_missed', 'poll_failed', 'queue_growing', 'ack_deadline_overdue', 'negative_ack_ratio']

export type EdielDriftAlarm = {
  companyId: string | null
  kind: EdielDriftAlarmKind
  key: string
  severity: 'warning' | 'critical'
  summary: string
  details: Record<string, unknown>
}

export type EdielDriftThresholds = {
  /** The inbound cron runs every other minute. Half of the 30-minute time limit for receipts is left when the alarm is raised. */
  cronMissedAfterMinutes: number
  pollStaleAfterMinutes: number
  queueMaxItems: number
  queueMaxAgeMinutes: number
  ackDeadlineMinutes: number
  negativeRatioWindowHours: number
  negativeRatioMinSample: number
  negativeRatioMax: number
}

/**
 * The approved alarm thresholds (coordinator decision 2026-12-08), kept in one
 * place. The receipt deadline is not a constant: it is read from the rule
 * registry (ACK-FRIST-30MIN).
 */
export const EDIEL_DRIFT_ALARM_THRESHOLDS = Object.freeze({
  cronMissedAfterMinutes: 15,
  pollStaleAfterMinutes: 30,
  queueMaxItems: 200,
  queueMaxAgeMinutes: 30,
  negativeRatioWindowHours: 24,
  negativeRatioMinSample: 10,
  negativeRatioMax: 0.2,
})

export function defaultEdielDriftThresholds(): EdielDriftThresholds {
  return { ...EDIEL_DRIFT_ALARM_THRESHOLDS, ackDeadlineMinutes: edielAckDeadlineShortestMinutes() }
}

export type EdielDriftSnapshot = {
  lastPollRunAt: string | null
  mailboxes: Array<{ id: string; companyId: string | null; name: string | null; lastError: string | null; lastSuccessfulPollAt: string | null }>
  /** Pending queue items: inbound processing jobs and outbound Ediel messages waiting for dispatch. */
  queueItems: Array<{ queue: 'inbound_processing' | 'outbox'; companyId: string | null; createdAt: string }>
  /** Sent outbound messages whose technical receipt is still pending. */
  pendingAcks: Array<{ companyId: string; messageId: string; sentAt: string }>
  /** Receipt outcomes of outbound messages acknowledged inside the ratio window. */
  ackOutcomes: Array<{ companyId: string; outcome: 'positive' | 'negative' }>
}

const minutes = (ms: number) => Math.floor(ms / 60_000)
const age = (nowMs: number, iso: string | null) => {
  const at = iso ? Date.parse(iso) : Number.NaN
  return Number.isNaN(at) ? Number.POSITIVE_INFINITY : nowMs - at
}
const companyKey = (companyId: string | null) => companyId ?? 'platform'

/** Pure evaluation. Every alarm kind is decided only from the snapshot. */
export function evaluateEdielDriftAlarms(snapshot: EdielDriftSnapshot, nowIso: string, thresholds: EdielDriftThresholds): EdielDriftAlarm[] {
  const nowMs = Date.parse(nowIso)
  const alarms: EdielDriftAlarm[] = []

  const cronAge = age(nowMs, snapshot.lastPollRunAt)
  if (cronAge > thresholds.cronMissedAfterMinutes * 60_000) {
    alarms.push({
      companyId: null, kind: 'cron_missed', key: 'inbound-mail-cron', severity: 'critical',
      summary: snapshot.lastPollRunAt
        ? `Ediel-pollningen har inte körts på ${minutes(cronAge)} minuter.`
        : 'Ediel-pollningen har ingen registrerad körning.',
      details: { lastPollRunAt: snapshot.lastPollRunAt, thresholdMinutes: thresholds.cronMissedAfterMinutes },
    })
  }

  for (const mailbox of snapshot.mailboxes) {
    const staleMs = age(nowMs, mailbox.lastSuccessfulPollAt)
    const stale = staleMs > thresholds.pollStaleAfterMinutes * 60_000
    if (!mailbox.lastError && !stale) continue
    alarms.push({
      companyId: mailbox.companyId, kind: 'poll_failed', key: `mailbox:${mailbox.id}`,
      severity: stale ? 'critical' : 'warning',
      summary: mailbox.lastError
        ? `Pollningen av brevlådan ${mailbox.name ?? mailbox.id} misslyckades.`
        : `Brevlådan ${mailbox.name ?? mailbox.id} har inte pollats utan fel på ${Number.isFinite(staleMs) ? minutes(staleMs) : 'okänt antal'} minuter.`,
      details: { mailboxId: mailbox.id, lastError: mailbox.lastError, lastSuccessfulPollAt: mailbox.lastSuccessfulPollAt },
    })
  }

  const queues = new Map<string, { queue: string; companyId: string | null; count: number; oldestMs: number }>()
  for (const item of snapshot.queueItems) {
    const key = `${item.queue}:${companyKey(item.companyId)}`
    const entry = queues.get(key) ?? { queue: item.queue, companyId: item.companyId, count: 0, oldestMs: 0 }
    entry.count += 1
    entry.oldestMs = Math.max(entry.oldestMs, age(nowMs, item.createdAt))
    queues.set(key, entry)
  }
  for (const [key, entry] of queues) {
    const tooMany = entry.count > thresholds.queueMaxItems
    const tooOld = entry.oldestMs > thresholds.queueMaxAgeMinutes * 60_000
    if (!tooMany && !tooOld) continue
    alarms.push({
      companyId: entry.companyId, kind: 'queue_growing', key, severity: tooMany && tooOld ? 'critical' : 'warning',
      summary: `Kön ${entry.queue} växer: ${entry.count} poster, äldsta ${Number.isFinite(entry.oldestMs) ? minutes(entry.oldestMs) : 'okänd'} minuter.`,
      details: { queue: entry.queue, count: entry.count, oldestMinutes: Number.isFinite(entry.oldestMs) ? minutes(entry.oldestMs) : null },
    })
  }

  const overdue = new Map<string, string[]>()
  for (const ack of snapshot.pendingAcks) {
    if (age(nowMs, ack.sentAt) <= thresholds.ackDeadlineMinutes * 60_000) continue
    overdue.set(ack.companyId, [...(overdue.get(ack.companyId) ?? []), ack.messageId])
  }
  for (const [companyId, messageIds] of overdue) {
    alarms.push({
      companyId, kind: 'ack_deadline_overdue', key: 'technical-ack', severity: 'critical',
      summary: `${messageIds.length} sända meddelanden saknar kvittens efter ${thresholds.ackDeadlineMinutes} minuter.`,
      details: { count: messageIds.length, messageIds: messageIds.slice(0, 50), deadlineMinutes: thresholds.ackDeadlineMinutes },
    })
  }

  const ratios = new Map<string, { total: number; negative: number }>()
  for (const outcome of snapshot.ackOutcomes) {
    const entry = ratios.get(outcome.companyId) ?? { total: 0, negative: 0 }
    entry.total += 1
    if (outcome.outcome === 'negative') entry.negative += 1
    ratios.set(outcome.companyId, entry)
  }
  for (const [companyId, entry] of ratios) {
    if (entry.total < thresholds.negativeRatioMinSample) continue
    const ratio = entry.negative / entry.total
    if (ratio <= thresholds.negativeRatioMax) continue
    alarms.push({
      companyId, kind: 'negative_ack_ratio', key: `window:${thresholds.negativeRatioWindowHours}h`, severity: 'warning',
      summary: `${Math.round(ratio * 100)} % negativa kvittenser senaste ${thresholds.negativeRatioWindowHours} timmarna.`,
      details: { total: entry.total, negative: entry.negative, ratio, max: thresholds.negativeRatioMax },
    })
  }
  return alarms
}

type ReadResult<T> = { ok: true; value: T } | { ok: false; error: string }
const failed = (error: unknown): { ok: false; error: string } =>
  ({ ok: false, error: error && typeof error === 'object' && 'message' in error ? String((error as { message: unknown }).message) : 'read_failed' })
const text = (value: unknown) => (typeof value === 'string' && value ? value : null)

export type EdielDriftReadErrors = Partial<Record<EdielDriftAlarmKind, string>>

/** Reads the snapshot. A failed read marks the alarm kinds that depend on it. */
export async function readEdielDriftSnapshot(environment: EdielDriftEnvironment, nowIso: string, thresholds: EdielDriftThresholds): Promise<{ snapshot: EdielDriftSnapshot; readErrors: EdielDriftReadErrors }> {
  const nowMs = Date.parse(nowIso)
  const readErrors: EdielDriftReadErrors = {}
  const snapshot: EdielDriftSnapshot = { lastPollRunAt: null, mailboxes: [], queueItems: [], pendingAcks: [], ackOutcomes: [] }

  // service-role-undantag PLATTFORMSTABELL_UTAN_COMPANY_ID: senaste pollkörningen i miljön; tabellen har ingen bolagskolumn.
  const run = await Promise.resolve(supabaseService.from('ediel_inbound_poll_runs').select('started_at')
    .eq('environment', environment).order('started_at', { ascending: false }).limit(1))
    .then((r): ReadResult<string | null> => r.error ? failed(r.error) : { ok: true, value: text((r.data ?? [])[0]?.started_at) }, failed)
  if (run.ok) snapshot.lastPollRunAt = run.value
  else readErrors.cron_missed = run.error

  // service-role-undantag PLATTFORMSJOBB_ALLA_BOLAG: driftlarmscronen läser alla aktiva brevlådor i miljön; varje larm skrivs på brevlådans bolag.
  const mailboxes = await Promise.resolve(supabaseService.from('ediel_mailboxes').select('id,company_id,mailbox_name,last_error,last_successful_poll_at')
    .eq('environment', environment).eq('is_active', true))
    .then((r): ReadResult<Array<Record<string, unknown>>> => r.error ? failed(r.error) : { ok: true, value: (r.data ?? []) as Array<Record<string, unknown>> }, failed)
  if (mailboxes.ok) {
    snapshot.mailboxes = mailboxes.value.map(row => ({ id: String(row.id), companyId: text(row.company_id), name: text(row.mailbox_name),
      lastError: text(row.last_error), lastSuccessfulPollAt: text(row.last_successful_poll_at) }))
  } else {
    readErrors.poll_failed = mailboxes.error
    readErrors.queue_growing = mailboxes.error
  }

  const mailboxIds = snapshot.mailboxes.map(mailbox => mailbox.id)
  // service-role-undantag PLATTFORMSJOBB_ALLA_BOLAG: inkommande kö för miljöns brevlådor, alla bolag; larmet skrivs per bolag.
  const inbound = mailboxes.ok && mailboxIds.length
    ? await Promise.resolve(supabaseService.from('inbound_processing_jobs').select('company_id,created_at')
      .in('status', ['queued', 'retry', 'processing']).in('mailbox_id', mailboxIds).limit(5000))
      .then((r): ReadResult<Array<Record<string, unknown>>> => r.error ? failed(r.error) : { ok: true, value: (r.data ?? []) as Array<Record<string, unknown>> }, failed)
    : { ok: true as const, value: [] as Array<Record<string, unknown>> }
  // service-role-undantag PLATTFORMSJOBB_ALLA_BOLAG: utgående kö för alla bolag i miljön; larmet skrivs per bolag.
  const outbox = await Promise.resolve(supabaseService.from('ediel_messages').select('company_id,created_at')
    .eq('environment', environment).eq('direction', 'outbound').in('status', ['queued', 'dispatching']).limit(5000))
    .then((r): ReadResult<Array<Record<string, unknown>>> => r.error ? failed(r.error) : { ok: true, value: (r.data ?? []) as Array<Record<string, unknown>> }, failed)
  if (inbound.ok && outbox.ok) {
    snapshot.queueItems = [
      ...inbound.value.map(row => ({ queue: 'inbound_processing' as const, companyId: text(row.company_id), createdAt: String(row.created_at) })),
      ...outbox.value.map(row => ({ queue: 'outbox' as const, companyId: text(row.company_id), createdAt: String(row.created_at) })),
    ]
  } else readErrors.queue_growing = (!inbound.ok ? inbound.error : !outbox.ok ? outbox.error : undefined) ?? readErrors.queue_growing

  const ackCutoff = new Date(nowMs - thresholds.ackDeadlineMinutes * 60_000).toISOString()
  // service-role-undantag PLATTFORMSJOBB_ALLA_BOLAG: väntande kvittenser för alla bolag i miljön; larmet skrivs per bolag.
  const pending = await Promise.resolve(supabaseService.from('ediel_messages').select('id,company_id,message_sent_at')
    .eq('environment', environment).eq('direction', 'outbound').eq('contrl_status', 'pending')
    .not('company_id', 'is', null).lt('message_sent_at', ackCutoff).limit(5000))
    .then((r): ReadResult<Array<Record<string, unknown>>> => r.error ? failed(r.error) : { ok: true, value: (r.data ?? []) as Array<Record<string, unknown>> }, failed)
  if (pending.ok) {
    snapshot.pendingAcks = pending.value.flatMap(row => text(row.company_id) && text(row.message_sent_at)
      ? [{ companyId: String(row.company_id), messageId: String(row.id), sentAt: String(row.message_sent_at) }] : [])
  } else readErrors.ack_deadline_overdue = pending.error

  const windowStart = new Date(nowMs - thresholds.negativeRatioWindowHours * 3_600_000).toISOString()
  // service-role-undantag PLATTFORMSJOBB_ALLA_BOLAG: kvittensutfall för alla bolag i miljön; andelen räknas och larmas per bolag.
  const outcomes = await Promise.resolve(supabaseService.from('ediel_messages').select('company_id,ack_outcome')
    .eq('environment', environment).eq('direction', 'outbound').not('ack_outcome', 'is', null)
    .not('company_id', 'is', null).gte('acknowledged_at', windowStart).limit(20000))
    .then((r): ReadResult<Array<Record<string, unknown>>> => r.error ? failed(r.error) : { ok: true, value: (r.data ?? []) as Array<Record<string, unknown>> }, failed)
  if (outcomes.ok) {
    snapshot.ackOutcomes = outcomes.value.flatMap(row => text(row.company_id) && (row.ack_outcome === 'positive' || row.ack_outcome === 'negative')
      ? [{ companyId: String(row.company_id), outcome: row.ack_outcome as 'positive' | 'negative' }] : [])
  } else readErrors.negative_ack_ratio = outcomes.error

  return { snapshot, readErrors }
}

export type EdielDriftAlarmRun = {
  environment: EdielDriftEnvironment
  checkedAt: string
  raised: number
  created: number
  resolved: number
  /** Alarm kinds whose read failed: shown as unknown, their open alarms stay open. */
  unavailable: EdielDriftReadErrors
  failedWrites: number
  alarms: EdielDriftAlarm[]
}

type DriftRpc = 'gridex_raise_ediel_drift_alarm_v1' | 'gridex_resolve_ediel_drift_alarms_v1'
function driftRpc(name: DriftRpc, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }> {
  const call = supabaseService.rpc.bind(supabaseService) as unknown as (name: DriftRpc, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
  return call(name, args)
}

export async function runEdielDriftAlarms(input: { environment: EdielDriftEnvironment; checkedAt?: string; thresholds?: Partial<EdielDriftThresholds> }): Promise<EdielDriftAlarmRun> {
  const checkedAt = input.checkedAt ?? new Date().toISOString()
  const thresholds = { ...defaultEdielDriftThresholds(), ...input.thresholds }
  const { snapshot, readErrors } = await readEdielDriftSnapshot(input.environment, checkedAt, thresholds)
  const alarms = evaluateEdielDriftAlarms(snapshot, checkedAt, thresholds)
    .filter(alarm => !readErrors[alarm.kind])
  let created = 0
  let failedWrites = 0
  for (const alarm of alarms) {
    const { data, error } = await driftRpc('gridex_raise_ediel_drift_alarm_v1', {
      p_company_id: alarm.companyId, p_environment: input.environment, p_alarm_kind: alarm.kind, p_alarm_key: alarm.key,
      p_severity: alarm.severity, p_summary: alarm.summary, p_details: alarm.details, p_raised_at: checkedAt,
    })
    if (error) failedWrites += 1
    else if (data === 'created') created += 1
  }
  let resolved = 0
  for (const kind of EDIEL_DRIFT_ALARM_KINDS) {
    if (readErrors[kind]) continue
    // Scoped per company: one company's recovery never closes another company's alarm.
    const activeKeys = [...new Set(alarms.filter(alarm => alarm.kind === kind).map(alarm => `${companyKey(alarm.companyId)}|${alarm.key}`))]
    const { data, error } = await driftRpc('gridex_resolve_ediel_drift_alarms_v1', {
      p_environment: input.environment, p_alarm_kind: kind, p_active_keys: activeKeys, p_resolved_at: checkedAt,
    })
    if (error) failedWrites += 1
    else if (typeof data === 'number') resolved += data
  }
  return { environment: input.environment, checkedAt, raised: alarms.length, created, resolved, unavailable: readErrors, failedWrites, alarms }
}
