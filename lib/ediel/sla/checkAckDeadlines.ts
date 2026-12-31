import { createEdielMessageEvent } from '@/lib/ediel/db'
import { supabaseService } from '@/lib/supabase/service'
import { inboundAckTimerCompletion } from '@/lib/ediel/sla/ackTimerCompletion'
import { TECHNICAL_CONTRL_TIMER_TYPES } from '@/lib/ediel/sla/ackTimerTypes'
import type { EdielMessageRow } from '@/lib/ediel/types'

function compareAckTime(left: string, right: string): number {
  const milliseconds = Date.parse(left) - Date.parse(right)
  if (milliseconds !== 0) return milliseconds
  // PostgREST can return finer precision than the JavaScript clock.
  const subMilliseconds = (value: string) => Number(
    (value.match(/:\d{2}\.(\d+)/)?.[1] ?? '').slice(3, 6).padEnd(3, '0'),
  )
  return subMilliseconds(left) - subMilliseconds(right)
}

type AckHistoryFailure = {
  timerId: string
  companyId: string
  stage: 'read' | 'write' | 'recovery_write'
}

export type AckDeadlineReadFailure = {
  timerId: string
  companyId: string
  /** 'status': the reads succeeded but the new status could not be stored. */
  stage: 'source' | 'acknowledgements' | 'transaction_results' | 'status'
  reason: string
  /** The timer keeps its status and is re-read on the next bounded sweep. */
  retry: 'next_sweep'
}

function readFailureReason(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') return error.message
  return String(error)
}

// EDIEL03.05: a previous sweep may have committed expiry without its review event.
async function recoverExpiry(
  row: Record<string, unknown>, companyId: string, messageId: string,
  actorUserId: string, historyFailures: AckHistoryFailure[],
) {
  let stage: AckHistoryFailure['stage'] = 'read'
  try {
    const recorded = await supabaseService.from('ediel_message_events').select('id')
      .eq('company_id', companyId).eq('ediel_message_id', messageId)
      .eq('event_type', 'manual_note').eq('event_status', 'error')
      .eq('event_payload->>timerId', String(row.id)).eq('event_payload->>status', 'expired')
      .eq('event_payload->>timerType', String(row.timer_type)).eq('event_payload->>dueAt', String(row.due_at)).limit(1)
    if (recorded.error || !Array.isArray(recorded.data)) {
      historyFailures.push({ timerId: String(row.id), companyId, stage })
    } else if (recorded.data.length === 0) {
      stage = 'recovery_write'
      await createEdielMessageEvent({
        expiryCompanyId: companyId, actorUserId, edielMessageId: messageId, eventType: 'manual_note', eventStatus: 'error',
        message: 'Ediel SLA timer is now expired.',
        payload: { timerId: row.id, timerType: row.timer_type, status: 'expired', dueAt: row.due_at, recovered: true },
      })
    }
  } catch {
    historyFailures.push({ timerId: String(row.id), companyId, stage })
  }
}

export async function checkAckDeadlines(params: {
  actorUserId: string
  companyId?: string | null
  now?: string | null
  limit?: number
}): Promise<{ warning: number; critical: number; expired: number; updated: number; readFailures: AckDeadlineReadFailure[]; historyFailures?: AckHistoryFailure[]; unboundTimers: number | null }> {
  const now = params.now ?? new Date().toISOString()
  const nowMs = Date.parse(now)
  if (!Number.isFinite(nowMs)) throw new Error('ack_deadline_now_invalid')
  const limit = Math.min(Math.max(Math.floor(params.limit ?? 200), 1), 500)
  const readTimers = async (statuses: string[], order: string) => {
    // OPS-1711-56: only tenant-bound timers enter the ordered, limited work set.
    let query = supabaseService.from('ediel_sla_timers')
      .select('id, company_id, ediel_message_id, timer_type, warning_at, critical_at, due_at, status, payload, updated_at')
      .in('status', statuses).not('company_id', 'is', null).not('ediel_message_id', 'is', null)
    if (statuses.includes('resolved')) query = query.eq('payload->>expiryHistoryPending', 'v1')
    if (params.companyId) query = query.eq('company_id', params.companyId)
    const result = await query.order(order, { ascending: true }).limit(limit)
    if (result.error) throw result.error
    return result.data ?? []
  }
  // An expired backlog must not consume the active timer budget. Expired rows
  // rotate by last visit so late ACK reconciliation also makes bounded progress.
  const active = await readTimers(['open', 'warning', 'critical'], 'due_at')
  const expiredRows = await readTimers(['expired'], 'updated_at')
  // A terminal decision must survive a failed audit write. Revisit only marked
  // rows, without spending the active or expired selection budget.
  const pending = await readTimers(['resolved', 'cancelled'], 'updated_at')
  const data = [...active, ...expiredRows]
  const selected = new Set(data.map(row => row.id))
  for (const row of pending) {
    if (!selected.has(row.id) && (row.status === 'resolved' || row.status === 'cancelled')) data.push(row)
  }
  // Unbound active timers are an operator worklist, never attributed to a tenant here. Global sweep only.
  let unboundTimers: number | null = null
  if (!params.companyId) {
    const unbound = await supabaseService.from('ediel_sla_timers').select('id', { count: 'exact', head: true })
      .in('status', ['open', 'warning', 'critical']).or('company_id.is.null,ediel_message_id.is.null')
    unboundTimers = unbound.error || typeof unbound.count !== 'number' ? null : unbound.count
  }

  let warning = 0
  let critical = 0
  let expired = 0
  let updated = 0
  // A read failure local to one timer is reported on that row; the sweep continues (OPS-1711-29).
  // Failures reading the timer selection itself stay thrown above because they affect every row.
  const historyFailures: AckHistoryFailure[] = []
  const readFailures: AckDeadlineReadFailure[] = []
  const reportReadFailure = (row: Record<string, unknown>, stage: AckDeadlineReadFailure['stage'], error: unknown) => {
    readFailures.push({ timerId: String(row.id), companyId: String(row.company_id), stage, reason: readFailureReason(error), retry: 'next_sweep' })
  }

  const rotate = async (row: Record<string, unknown>) => {
    if (!['expired', 'resolved', 'cancelled'].includes(String(row.status))) return
    if (row.updated_at === now) return
    try {
      const visited = await supabaseService.from('ediel_sla_timers')
        .update({ updated_at: now }).eq('id', row.id).eq('company_id', row.company_id)
        .eq('ediel_message_id', row.ediel_message_id).eq('status', row.status).lte('updated_at', now)
      if (visited.error) throw visited.error
    } catch {
      // A failed queue rotation must not suppress a committed terminal note.
      historyFailures.push({ timerId: String(row.id), companyId: String(row.company_id), stage: 'write' })
    }
  }

  const finishExpiry = async (row: Record<string, unknown>) => {
    const payload = row.payload
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)
      || !('expiryHistoryPending' in payload) || payload.expiryHistoryPending !== 'v1') return
    const failures = historyFailures.length
    await recoverExpiry(row, String(row.company_id), String(row.ediel_message_id), params.actorUserId, historyFailures)
    if (historyFailures.length !== failures) return rotate(row)
    // Clear only our marker on the same revision. Keep any late-CONTRL proof
    // added by the database trigger. An interrupted cleanup is safe to retry.
    const restored: Record<string, unknown> = { ...payload }
    delete restored.expiryHistoryPending
    try {
      const { error } = await supabaseService.from('ediel_sla_timers')
        .update({ payload: restored }).eq('id', row.id).eq('company_id', row.company_id)
        .eq('ediel_message_id', row.ediel_message_id).eq('status', row.status)
        .eq('updated_at', row.updated_at).eq('payload->>expiryHistoryPending', 'v1')
      if (error) throw error
    } catch {
      historyFailures.push({ timerId: String(row.id), companyId: String(row.company_id), stage: 'write' })
      await rotate(row)
    }
  }

  // Effektivisering 7: the selected timers' sources are read per company in bounded
  // groups instead of once per timer. A failed group read stays a per-timer failure.
  type SourceRow = { id: string; company_id: string; environment: string; direction: string; message_family: string; raw_payload: unknown }
  const sourceIdsByCompany = new Map<string, Set<string>>()
  for (const row of (data ?? []) as Array<Record<string, unknown>>) {
    if (typeof row.company_id !== 'string' || typeof row.ediel_message_id !== 'string') continue
    const ids = sourceIdsByCompany.get(row.company_id) ?? new Set<string>()
    ids.add(row.ediel_message_id)
    sourceIdsByCompany.set(row.company_id, ids)
  }
  const sourceByKey = new Map<string, SourceRow>()
  const sourceReadErrors = new Map<string, unknown>()
  for (const [companyId, idSet] of sourceIdsByCompany) {
    const ids = [...idSet]
    for (let offset = 0; offset < ids.length; offset += 200) {
      const chunk = ids.slice(offset, offset + 200)
      const { data: sources, error: sourcesError } = await supabaseService.from('ediel_messages')
        .select('id,company_id,environment,direction,message_family,raw_payload')
        .eq('company_id', companyId).in('id', chunk)
      if (sourcesError) {
        for (const id of chunk) sourceReadErrors.set(`${companyId}:${id}`, sourcesError)
        continue
      }
      for (const source of (sources ?? []) as SourceRow[]) {
        if (source.company_id === companyId && chunk.includes(source.id)) sourceByKey.set(`${companyId}:${source.id}`, source)
      }
    }
  }

  for (const row of (data ?? []) as Array<Record<string, unknown>>) {
    // Null-tenant raw receipts remain unassigned; a global sweep must never
    // convert them into another tenant's operational record.
    if (typeof row.company_id !== 'string' || typeof row.ediel_message_id !== 'string') continue
    const sourceKey = `${row.company_id}:${row.ediel_message_id}`
    const sourceError = sourceReadErrors.get(sourceKey)
    if (sourceError) { reportReadFailure(row, 'source', sourceError); await rotate(row); continue }
    const source = sourceByKey.get(sourceKey)
    if (!source) { await rotate(row); continue }
    if (row.status === 'resolved' || row.status === 'cancelled') {
      await finishExpiry(row)
      continue
    }
    const technicalContrl = TECHNICAL_CONTRL_TIMER_TYPES.has(String(row.timer_type))
    // Only PRODAT application completion reads the sent ACK bytes.
    const physicalProdatAperak = source.message_family === 'PRODAT' && row.timer_type === 'aperak_due'
    const columns = 'id,company_id,environment,related_message_id,direction,status,message_sent_at,message_family,ack_outcome,validation_report'
    const messages = supabaseService.from('ediel_messages')
    const baseQuery = (physicalProdatAperak ? messages.select(`${columns},raw_payload,source_operation_id`) : messages.select(columns))
      .eq('company_id', row.company_id).eq('related_message_id', row.ediel_message_id)
      .eq('direction', 'outbound')
      // Compare at database precision before applying the receipt limit.
      .lte('message_sent_at', now)
    // A technical deadline is judged by the first sent CONTRL, so a late receipt keeps its breach evidence.
    const { data: acknowledgements, error: ackError } = technicalContrl && !physicalProdatAperak
      ? await baseQuery.eq('environment', source.environment).eq('message_family', 'CONTRL').eq('status', 'sent')
        .order('message_sent_at', { ascending: true, nullsFirst: false }).order('id', { ascending: true }).limit(1)
      : await baseQuery.in('message_family', ['CONTRL', 'APERAK', 'UTILTS_ERR']).limit(2000)
    if (ackError) { reportReadFailure(row, 'acknowledgements', ackError); await rotate(row); continue }
    let transactionResults: Array<Record<string, unknown>> = []
    if (source.message_family === 'UTILTS' && row.timer_type === 'aperak_due') {
      const results = await supabaseService.from('ediel_ack_transaction_results')
        .select('company_id,environment,source_message_id,source_transaction_id,finalized_at,response_message_id')
        .eq('company_id', row.company_id).eq('source_message_id', row.ediel_message_id).limit(1000)
      if (results.error) { reportReadFailure(row, 'transaction_results', results.error); await rotate(row); continue }
      transactionResults = results.data ?? []
    }
    const observedAcks = (acknowledgements ?? []).filter(ack => typeof ack.message_sent_at === 'string'
      && compareAckTime(ack.message_sent_at, now) <= 0)
    const completion = inboundAckTimerCompletion({
      source: source as EdielMessageRow, timerType: String(row.timer_type),
      acknowledgements: observedAcks,
      transactionResults,
    })
    const deadline = typeof row.due_at === 'string' ? row.due_at : ''
    const firstContrl = technicalContrl && completion === 'resolved' ? observedAcks[0] : undefined
    const lateContrl = typeof firstContrl?.message_sent_at === 'string'
      && compareAckTime(firstContrl.message_sent_at, deadline) > 0
      ? { dueAt: deadline, sentAt: firstContrl.message_sent_at, acknowledgementId: firstContrl.id }
      : null
    // Use the same precision for pre-alerts and expiry. Invalid instants compare as NaN.
    const deadlineReached = compareAckTime(deadline, now) <= 0
    const criticalReached = compareAckTime(String(row.critical_at ?? ''), now) <= 0
    const warningReached = compareAckTime(String(row.warning_at ?? ''), now) <= 0
    // A delayed sweep can observe a newer status than its own clock.
    // Keep the stronger alarm and its timestamp unless an ACK settles it.
    if (!completion && ((row.status === 'expired' && compareAckTime(now, deadline) < 0) ||
        (row.status === 'critical' && !deadlineReached && !criticalReached))) continue
    const status = completion ?? (row.status === 'expired' || deadlineReached
      ? 'expired'
      : criticalReached
        ? 'critical'
        : warningReached
          ? 'warning'
          : String(row.status ?? 'open'))

    if (status === row.status) {
      if (status === 'expired') {
        await recoverExpiry(row, row.company_id, row.ediel_message_id, params.actorUserId, historyFailures)
        await rotate(row)
      }
      continue
    }

    // Keep the delivery outcome and deadline evidence together if the history write later fails.
    const timerPayload = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
      ? row.payload : { previousPayload: row.payload ?? null }
    const { data: changed, error: updateError } = await supabaseService
      .from('ediel_sla_timers')
      .update({
        status,
        updated_by: params.actorUserId,
        updated_at: now,
        ...(row.status === 'expired' || lateContrl ? { payload: {
          ...timerPayload,
          ...(lateContrl ? { lateContrl } : {}),
          ...(row.status === 'expired' ? { expiryHistoryPending: 'v1' } : {}),
        } } : {}),
      })
      .eq('id', row.id)
      .eq('company_id', row.company_id)
      .eq('status', row.status)
      .eq('ediel_message_id', row.ediel_message_id)
      .eq('due_at', row.due_at)
      .select('id, status, payload, updated_at')
    // PROD-227: a single row that cannot be stored must not stop the later deadlines in every sweep.
    if (updateError) { reportReadFailure(row, 'status', updateError); await rotate(row); continue }
    if (!changed?.length) continue

    if (row.status === 'expired') await finishExpiry({ ...row, ...changed[0] })

    const newlyExpired = status === 'expired' || (lateContrl !== null && row.status !== 'expired')
    try {
      await createEdielMessageEvent({
        ...(status === 'expired' ? { expiryCompanyId: row.company_id } : {}),
        actorUserId: params.actorUserId,
        edielMessageId: row.ediel_message_id,
        eventType: 'manual_note',
        eventStatus: newlyExpired ? 'error' : completion ? 'success' : 'warning',
        message: `Ediel SLA timer is now ${status}.${lateContrl ? ' CONTRL was sent after its deadline.' : ''}`,
        payload: { timerId: row.id, timerType: row.timer_type, status, dueAt: row.due_at, ...(lateContrl ? { lateContrl } : {}) },
      })
    } catch {
      // The status has committed. Report the audit gap without replaying the transition.
      historyFailures.push({ timerId: String(row.id), companyId: row.company_id, stage: 'write' })
    }

    updated += 1
    if (status === 'warning') warning += 1
    if (status === 'critical') critical += 1
    if (newlyExpired) expired += 1
  }

  return { warning, critical, expired, updated, readFailures, unboundTimers, ...(historyFailures.length ? { historyFailures } : {}) }
}
