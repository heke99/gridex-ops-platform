import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildAckTimerPlan, createAckTimersForMessage } from '@/lib/ediel/sla/createAckTimers'
import { checkAckDeadlines } from '@/lib/ediel/sla/checkAckDeadlines'
import { parseSourceReceiptInstant } from '@/lib/ediel/utilts/receivedSourceInventory'
import type { EdielMessageRow } from '@/lib/ediel/types'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({
  rows: {} as Record<string, Row[]>,
  event: vi.fn(),
  historyRead: vi.fn(),
  clearFailure: vi.fn(),
}))

vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: port.event }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      const filters: Array<(row: Row) => boolean> = []
      const orderBy: string[] = []
      let limit = Infinity
      let patch: Row | undefined
      function execute() {
        if (table === 'ediel_message_events') {
          const error = port.historyRead()
          if (error) return { data: null, error }
        }
        const rows = port.rows[table].filter(row => filters.every(filter => filter(row)))
          .sort((a, b) => {
            for (const field of orderBy) {
              const left = a[field]
              const right = b[field]
              if (left == null && right != null) return 1
              if (right == null && left != null) return -1
              const order = String(left).localeCompare(String(right))
              if (order) return order
            }
            return 0
          }).slice(0, limit)
        if (patch?.payload && !patch.status && port.clearFailure()) return { data: null, error: new Error('cleanup failed') }
        if (patch) rows.forEach(row => Object.assign(row, patch))
        return { data: rows.map(row => ({ ...row })), error: null }
      }
      const query = {
        upsert: async (rows: Row[]) => {
          port.rows[table] = rows.map(row => ({ ...row, id: row.timer_type }))
          return { error: null }
        },
        insert: (row: Row) => ({
          select: () => ({
            single: async () => {
              const rows = port.rows[table]
              if (row.id && rows.some(item => item.id === row.id)) return { data: null, error: { code: '23505' } }
              rows.push(row)
              return { data: row, error: null }
            },
          }),
        }),
        select: () => query,
        order: (field: string) => { orderBy.push(field); return query },
        limit: (count: number) => { limit = count; return query },
        eq: (field: string, value: unknown) => {
          const [column, key] = field.split('->>')
          filters.push(row => (row[field] ?? (key && (row[column] as Row)?.[key])) === value)
          return query
        },
        not: (field: string, _op: string, value: unknown) => { filters.push(row => (row[field] ?? null) !== value); return query },
        or: () => query,
        in: (field: string, values: unknown[]) => {
          filters.push(row => values.includes(row[field]))
          return query
        },
        lte: (field: string, value: string) => {
          const cutoff = parseSourceReceiptInstant(value)
          filters.push(row => {
            const sent = parseSourceReceiptInstant(row[field])
            return sent !== null && cutoff !== null && sent <= cutoff
          })
          return query
        },
        update: (value: Row) => { patch = value; return query },
        maybeSingle: async () => ({ data: execute().data?.[0] ?? null, error: null }),
        then: (resolve: (value: ReturnType<typeof execute>) => unknown) => resolve(execute()),
      }
      return query
    },
  },
}))

const { createEdielMessageEvent } = await vi.importActual<typeof import('@/lib/ediel/db')>('@/lib/ediel/db')

const source = {
  id: 'source', company_id: 'tenant', environment: 'test',
  direction: 'inbound', message_family: 'PRODAT', message_received_at: '2026-11-18T12:00:00Z',
} as EdielMessageRow
const plan = buildAckTimerPlan(source)
const later = new Date(Date.parse(plan.contrlDueAt) + 60_000).toISOString()
const beforeDue = new Date(Date.parse(plan.contrlDueAt) - 1).toISOString()
const settle = (now: string) => checkAckDeadlines({ actorUserId: 'actor', companyId: 'tenant', now })
const timer = () => port.rows.ediel_sla_timers[0]
const anchor = { receivedAt: source.message_received_at, anchorKind: 'local_ingress_at' }
const lateContrl = { dueAt: plan.contrlDueAt, sentAt: later, acknowledgementId: 'ack' }

beforeEach(() => {
  port.historyRead.mockReset()
  port.clearFailure.mockReset()
  port.event.mockReset().mockImplementation(async event => {
    port.rows.ediel_message_events.push({
      company_id: source.company_id, ediel_message_id: event.edielMessageId,
      event_type: event.eventType, event_status: event.eventStatus,
      event_payload: event.payload,
      'event_payload->>timerId': event.payload?.timerId, 'event_payload->>status': event.payload?.status,
    })
  })
  port.rows = {
    ediel_message_events: [],
    ediel_sla_timers: [{
      id: 'timer', company_id: source.company_id, ediel_message_id: source.id, timer_type: 'contrl_due',
      status: 'open', warning_at: plan.warningAt, critical_at: plan.criticalAt, due_at: plan.contrlDueAt, payload: anchor,
    }],
    ediel_messages: [source, {
      id: 'ack', company_id: source.company_id, environment: source.environment, related_message_id: source.id,
      direction: 'outbound', message_family: 'CONTRL', status: 'sent', message_sent_at: later,
    }],
  }
})

describe('ACK deadlines use the same evaluation clock for the timer and sent receipts', () => {
  it('R-ALLM-X-063 keeps sender and ingress alarms independent without extending normal CONTRL time', async () => {
    // The UNB is declared Swedish winter time. Local ingress is observed, not proof of legal receipt.
    const message = { ...source, message_standard: 'edifact', message_code: 'Z04',
      raw_payload: "UNB+UNOC:3+11111:ZZ+22222:ZZ+261118:1100+X'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z04+X+9'UNT+3+1'UNZ+1+X'",
      message_received_at: '2026-11-18T10:04:00.000500Z',
    } as EdielMessageRow
    port.rows.ediel_messages = [message]
    port.rows.ediel_message_events = []
    await createAckTimersForMessage({ message, actorUserId: 'actor' })
    const clock = (type: string) => port.rows.ediel_sla_timers.find(row => row.timer_type === type)
    const sweep = (time: string) => settle(`2026-11-18T10:${time}Z`)
    await sweep('07:00.000500')
    expect(clock('contrl_normal_due')).toMatchObject({ status: 'expired', due_at: '2026-11-18T10:07:00.000500Z' })
    await sweep('24:00.000499')
    expect(clock('contrl_due')?.status).toBe('open')
    await sweep('24:00.000500')
    expect(clock('contrl_due')?.status).toBe('warning')
    expect(clock('contrl_sender_due')?.status).toBe('warning')
    port.event.mockRejectedValueOnce(new Error('private detail'))
    const senderAlarm = await sweep('25:00.000000')
    expect(senderAlarm).toMatchObject({ critical: 1, historyFailures: [
      { timerId: 'contrl_sender_due', companyId: 'tenant', stage: 'write' },
    ] })
    expect(JSON.stringify(senderAlarm)).not.toContain('private detail')
    expect(clock('contrl_sender_due')?.status).toBe('critical')
    expect(clock('contrl_due')?.status).toBe('warning')
    await sweep('29:00.000499')
    expect(clock('contrl_due')?.status).toBe('warning')
    await sweep('29:00.000500')
    expect(clock('contrl_due')?.status).toBe('critical')
    await sweep('34:00.000499')
    expect(clock('aperak_due')?.status).toBe('critical')
    await sweep('34:00.000500')
    expect(clock('aperak_due')?.status).toBe('expired')
  })

  it('does not promote a timer with unreadable thresholds', async () => {
    Object.assign(timer(), { warning_at: null, critical_at: 'invalid', due_at: null })
    await expect(settle(beforeDue)).resolves.toMatchObject({ updated: 0 })
    expect(timer().status).toBe('open')
  })

  it('records a late CONTRL found by the first post-deadline sweep (OPS-1811-19)', async () => {
    await expect(settle(later)).resolves.toMatchObject({ updated: 1, expired: 1 })
    expect(timer()).toMatchObject({ status: 'resolved', payload: { ...anchor, lateContrl } })
    expect(port.event).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      eventStatus: 'error',
      message: expect.stringContaining('CONTRL was sent after its deadline'),
      payload: expect.objectContaining({ status: 'resolved', lateContrl }),
    }))
  })

  it.each([beforeDue, plan.contrlDueAt])('treats an acknowledged send at %s as timely', async (sentAt) => {
    port.rows.ediel_messages[1].message_sent_at = sentAt
    await expect(settle(later)).resolves.toMatchObject({ updated: 1, expired: 0 })
    expect(timer()).toMatchObject({ status: 'resolved', payload: anchor })
    expect(timer().payload).not.toHaveProperty('lateContrl')
    expect(port.event).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ eventStatus: 'success' }))
  })

  it('uses the earliest qualified send even when late, foreign and unsent rows precede it', async () => {
    const ack = port.rows.ediel_messages[1]
    port.rows.ediel_messages.push(
      { ...ack, id: 'foreign', environment: 'production', message_sent_at: beforeDue },
      { ...ack, id: 'queued', status: 'queued', message_sent_at: beforeDue },
      { ...ack, id: 'timely', message_sent_at: plan.contrlDueAt },
    )
    await expect(settle(later)).resolves.toMatchObject({ updated: 1, expired: 0 })
    expect(timer()).toMatchObject({ status: 'resolved', payload: anchor })
    expect(timer().payload).not.toHaveProperty('lateContrl')
  })

  it('preserves the actual send fraction when CONTRL and due time share a millisecond', async () => {
    const sentAt = plan.contrlDueAt.replace('.000Z', '.000001+00:00')
    port.rows.ediel_messages[1].message_sent_at = sentAt
    await expect(settle(plan.contrlDueAt)).resolves.toMatchObject({ updated: 1, expired: 1 })
    expect(timer()).toMatchObject({ status: 'expired', payload: anchor })
    expect(timer().payload).not.toHaveProperty('lateContrl')

    await expect(settle(later)).resolves.toMatchObject({ updated: 1, expired: 0 })
    expect(timer()).toMatchObject({ status: 'resolved', payload: { lateContrl: { ...lateContrl, sentAt } } })
  })

  it('does not expire a technical deadline before its stored sub-millisecond instant', async () => {
    timer().due_at = plan.contrlDueAt.replace('.000Z', '.000002Z')
    port.rows.ediel_messages[1].message_sent_at = timer().due_at
    await expect(settle(plan.contrlDueAt)).resolves.toMatchObject({ critical: 1, expired: 0 })
    await expect(settle(later)).resolves.toMatchObject({ updated: 1, expired: 0 })
    expect(timer()).toMatchObject({ status: 'resolved', payload: anchor })
    expect(timer().payload).not.toHaveProperty('lateContrl')
  })

  it('records the breach once when concurrent sweeps find the same accepted CONTRL', async () => {
    const results = await Promise.all([settle(later), settle(later)])
    expect(results.map(({ expired }) => expired).sort()).toEqual([0, 1])
    expect(results.map(({ updated }) => updated).sort()).toEqual([0, 1])
    expect(timer()).toMatchObject({ status: 'resolved', payload: { ...anchor, lateContrl } })
    expect(port.event).toHaveBeenCalledTimes(1)
  })

  it.each(['read', 'rejected', 'recovery_write'])('reports %s failure during expiry recovery', async stage => {
    port.rows.ediel_message_events = []
    port.rows.ediel_messages = [source]
    timer().status = 'expired'
    if (stage === 'read') port.historyRead.mockReturnValueOnce(new Error('private detail'))
    if (stage === 'rejected') port.historyRead.mockImplementationOnce(() => { throw new Error('private detail') })
    if (stage === 'recovery_write') port.event.mockRejectedValueOnce(new Error('private detail'))
    const result = await settle(later)
    expect(result).toMatchObject({ updated: 0, expired: 0, historyFailures: [
      { timerId: 'timer', companyId: 'tenant', stage: stage === 'rejected' ? 'read' : stage },
    ] })
    expect(JSON.stringify(result)).not.toContain('private detail')
    expect(port.event).toHaveBeenCalledTimes(stage === 'recovery_write' ? 1 : 0)
    expect(await settle(later)).not.toHaveProperty('historyFailures')
    expect(port.event).toHaveBeenLastCalledWith(expect.objectContaining({ payload: expect.objectContaining({ recovered: true }) }))
  })

  it('retains late evidence when the existing history write fails', async () => {
    port.event.mockRejectedValueOnce(new Error('synthetic history write failure'))
    await expect(settle(later)).resolves.toMatchObject({ updated: 1, expired: 1,
      historyFailures: [{ timerId: 'timer', companyId: 'tenant', stage: 'write' }] })
    expect(timer()).toMatchObject({ status: 'resolved', payload: { ...anchor, lateContrl } })
    await expect(settle(later)).resolves.toMatchObject({ updated: 0, expired: 0 })
    expect(port.event).toHaveBeenCalledTimes(1)
  })

  it.each(['expired', 'critical'])('does not downgrade %s on an older sweep clock', async status => {
    const at = status === 'expired' ? plan.contrlDueAt : plan.criticalAt
    await settle(at)
    expect(timer().status).toBe(status)
    port.event.mockClear()
    expect(await settle(plan.warningAt)).toMatchObject({ updated: 0, expired: 0, warning: 0 })
    expect(timer()).toMatchObject({ status, updated_at: at })
    expect(port.event).not.toHaveBeenCalled()
  })

  it('does not rewind the last expired visit when both sweeps are after the deadline', async () => {
    port.rows.ediel_messages = [source]
    await settle(plan.contrlDueAt)
    await settle(later)
    expect(timer().updated_at).toBe(later)
    await settle(plan.contrlDueAt)
    expect(timer()).toMatchObject({ status: 'expired', updated_at: later })
    expect(port.event).toHaveBeenCalledTimes(1)
  })

  it('recovers a lost expiry before recording a late CONTRL exactly once across competing resolutions', async () => {
    port.event.mockRejectedValueOnce(new Error('history unavailable'))
    expect(await settle(plan.contrlDueAt)).toMatchObject({ expired: 1, historyFailures: [{ stage: 'write' }] })
    port.event.mockClear()
    const results = await Promise.all([settle(later), settle(later)])
    expect(results.map(r => r.updated).sort()).toEqual([0, 1])
    expect(results.every(r => !r.expired && !r.historyFailures)).toBe(true)
    expect(port.historyRead).toHaveBeenCalledTimes(1)
    expect(await settle(later)).toMatchObject({ updated: 0, expired: 0 })
    expect(port.event.mock.calls.map(([event]) => event.payload)).toEqual([
      expect.objectContaining({ timerId: 'timer', status: 'expired', dueAt: plan.contrlDueAt, recovered: true }),
      expect.objectContaining({ timerId: 'timer', status: 'resolved', lateContrl }),
    ])
    expect(timer()).toMatchObject({ status: 'resolved', payload: { ...anchor, lateContrl } })
  })

  it.each(['tenant', 'other'])('checks expiry history in the source tenant before resolving, existing record in %s', async company => {
    timer().status = 'expired'
    port.rows.ediel_message_events = [{
      company_id: company, ediel_message_id: source.id, event_type: 'manual_note', event_status: 'error',
      event_payload: { timerType: 'contrl_due', dueAt: plan.contrlDueAt },
      'event_payload->>timerId': 'timer', 'event_payload->>status': 'expired',
    }]
    expect(await settle(later)).toMatchObject({ updated: 1, expired: 0 })
    expect(port.event.mock.calls.map(([event]) => event.payload.status))
      .toEqual(company === 'tenant' ? ['resolved'] : ['expired', 'resolved'])
  })

  it('reports a failed expiry lookup without suppressing or duplicating the resolution', async () => {
    timer().status = 'expired'
    port.historyRead.mockReturnValueOnce(new Error('history unavailable'))
    expect(await settle(later)).toMatchObject({ updated: 1, expired: 0, historyFailures: [{ stage: 'read' }] })
    expect(port.event).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      payload: expect.objectContaining({ status: 'resolved', lateContrl }),
    }))
  })

  it('records the overdue state before a later ACK, then resolves at the receipt time', async () => {
    await expect(settle(beforeDue)).resolves.toMatchObject({ critical: 1, expired: 0 })
    expect(timer()).toMatchObject({ status: 'critical', updated_at: beforeDue })

    await expect(settle(plan.contrlDueAt)).resolves.toMatchObject({ expired: 1 })
    expect(timer()).toMatchObject({ status: 'expired', updated_at: plan.contrlDueAt })
    expect(port.event).toHaveBeenCalledWith(expect.objectContaining({
      eventStatus: 'error',
      payload: expect.objectContaining({ status: 'expired', dueAt: plan.contrlDueAt }),
    }))

    await expect(settle(later)).resolves.toMatchObject({ updated: 1, expired: 0 })
    expect(timer()).toMatchObject({ status: 'resolved', updated_at: later, payload: { ...anchor, lateContrl } })
  })

  it('waits until the exact retained ACK instant within the evaluation millisecond', async () => {
    const sentAt = later.replace('.000Z', '.000001Z')
    port.rows.ediel_messages[1].message_sent_at = sentAt

    await expect(settle(later)).resolves.toMatchObject({ expired: 1 })
    expect(timer()).toMatchObject({ status: 'expired', updated_at: later })
    await expect(settle(sentAt)).resolves.toMatchObject({ updated: 1, expired: 0 })
    expect(timer()).toMatchObject({ status: 'resolved', updated_at: sentAt })
  })

  it('keeps an application timer active until a later syntax rejection is sent', async () => {
    timer().timer_type = 'aperak_due'
    port.rows.ediel_messages[1].ack_outcome = 'negative'

    port.event.mockRejectedValueOnce(new Error('history unavailable'))
    await expect(settle(plan.aperakDueAt)).resolves.toMatchObject({ expired: 1, historyFailures: [{ stage: 'write' }] })
    expect(timer().status).toBe('expired')
    port.event.mockClear()
    await expect(settle(later)).resolves.toMatchObject({ updated: 1 })
    expect(port.event.mock.calls.map(([event]) => event.payload.status)).toEqual(['expired', 'cancelled'])
    expect(timer().status).toBe('cancelled')
    expect(timer().payload).not.toHaveProperty('lateContrl')
  })
})

it('stores one expiry across concurrent recovery attempts and rejects a conflicting record', async () => {
  port.event.mockImplementation(createEdielMessageEvent)
  timer().status = 'expired'
  port.rows.ediel_messages = [source]
  const results = await Promise.all([settle(later), settle(later)])
  expect(port.event).toHaveBeenCalledTimes(2)
  const events = port.rows.ediel_message_events
  expect(events).toHaveLength(1)
  for (const result of results) expect(result.historyFailures).toBeUndefined()
  expect(events[0].id).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
  const [input] = port.event.mock.calls[0]
  const payload = events[0].event_payload
  events[0].event_payload = { ...input.payload, dueAt: later }
  await expect(settle(later)).resolves.toMatchObject({ historyFailures: [{ stage: 'recovery_write' }] })
  events[0].event_payload = payload
  events[0].company_id = 'other'
  await expect(createEdielMessageEvent(input)).rejects.toMatchObject({ code: '23505' })
  events[0].company_id = source.company_id
  await expect(createEdielMessageEvent({ ...input, payload: { ...input.payload, dueAt: later } })).rejects.toMatchObject({ code: '23505' })
  port.rows.ediel_messages = [{ ...source, company_id: 'other' }]
  await expect(createEdielMessageEvent(input)).rejects.toThrow()
  expect(events).toHaveLength(1)
})

it('shares the original expiry key with recovery and keeps terminal notes independent', async () => {
  port.event.mockImplementation(createEdielMessageEvent)
  await expect(settle(plan.contrlDueAt)).resolves.toMatchObject({ expired: 1 })
  const events = port.rows.ediel_message_events
  expect(events).toHaveLength(1)
  const original = events.pop()!
  expect(original.id).toBeTruthy()
  const result = await settle(later)
  expect(result.historyFailures).toBeUndefined()
  expect(events).toHaveLength(2)
  expect(events[0].id).toBe(original.id)
  expect(events[1]).not.toHaveProperty('id')
  expect(events[1].event_status).toBe('success')
})

it.each(['read', 'recovery_write'])('retries missing expiry after terminal %s failure without replaying resolution', async stage => {
  timer().status = 'expired'
  if (stage === 'read') port.historyRead.mockReturnValueOnce(new Error('temporary'))
  else port.event.mockRejectedValueOnce(new Error('temporary'))
  expect(await settle(later)).toMatchObject({ updated: 1, historyFailures: [{ stage }] })
  expect(timer()).toMatchObject({ status: 'resolved', payload: { ...anchor, lateContrl } })
  expect(await settle(later)).toMatchObject({ updated: 0, expired: 0 })
  expect(port.rows.ediel_message_events.map(row => (row.event_payload as Row).status)).toEqual(['resolved', 'expired'])
  expect(timer().payload).toEqual({ ...anchor, lateContrl })
  port.historyRead.mockClear()
  await settle(later)
  expect(port.historyRead).not.toHaveBeenCalled()
  expect(port.rows.ediel_message_events).toHaveLength(2)
})

it('rotates an expired timer missing its source so later receipts can settle', async () => {
  const run = () => checkAckDeadlines({ actorUserId: 'actor', companyId: 'tenant', now: later, limit: 1 })
  timer().status = 'expired'
  timer().updated_at = plan.contrlDueAt
  port.rows.ediel_sla_timers.unshift({ ...timer(), id: 'missing', ediel_message_id: 'absent', updated_at: beforeDue })
  await run()
  expect(timer()).toMatchObject({ id: 'missing', status: 'expired', updated_at: later })
  expect(port.event).not.toHaveBeenCalled()
  expect(await run()).toMatchObject({ updated: 1 })
  expect(port.rows.ediel_sla_timers[1].status).toBe('resolved')
})

it('recovers a cancelled APERAK expiry only for its own company without recreating the cancellation', async () => {
  Object.assign(timer(), { status: 'expired', timer_type: 'aperak_due', updated_at: beforeDue })
  port.rows.ediel_messages[1].ack_outcome = 'negative'
  port.historyRead.mockReturnValueOnce(new Error('temporary'))
  expect(await settle(later)).toMatchObject({ updated: 1, historyFailures: [{ stage: 'read' }] })
  expect(timer()).toMatchObject({ status: 'cancelled', payload: { expiryHistoryPending: 'v1' } })
  await checkAckDeadlines({ actorUserId: 'actor', companyId: 'other', now: later })
  expect(port.event).toHaveBeenCalledTimes(1)
  port.historyRead.mockReturnValueOnce(new Error('retry'))
  expect(await settle(later)).toMatchObject({ updated: 0, historyFailures: [{ stage: 'read' }] })
  expect(await settle(later)).toMatchObject({ updated: 0 })
  expect(port.rows.ediel_message_events.map(row => row.event_payload)).toEqual([
    expect.objectContaining({ status: 'cancelled', timerType: 'aperak_due' }),
    expect.objectContaining({ status: 'expired', timerType: 'aperak_due', recovered: true }),
  ])
  expect(timer().payload).toEqual(anchor)
})

it('does not overwrite a newer timer revision while clearing the retry marker', async () => {
  timer().status = 'expired'
  port.historyRead.mockImplementationOnce(() => {
    timer().updated_at = new Date(Date.parse(later) + 1000).toISOString()
    timer().payload = { ...(timer().payload as Row), note: 'kept' }
    return null
  })
  await settle(later)
  expect(timer().payload).toMatchObject({ note: 'kept', expiryHistoryPending: 'v1' })
  await settle(new Date(Date.parse(later) + 2000).toISOString())
  expect(timer().payload).toEqual({ ...anchor, lateContrl, note: 'kept' })
  expect(port.event).toHaveBeenCalledTimes(2)
})

it('rotates a failed marker cleanup without blocking a second terminal timer', async () => {
  const run = () => checkAckDeadlines({ actorUserId: 'actor', companyId: 'tenant', now: later, limit: 1 })
  Object.assign(timer(), { status: 'resolved', updated_at: beforeDue, payload: { ...anchor, expiryHistoryPending: 'v1' } })
  port.rows.ediel_sla_timers.push({ ...timer(), id: 'second', timer_type: 'aperak_due', status: 'cancelled', updated_at: plan.contrlDueAt })
  port.clearFailure.mockReturnValueOnce(true)
  expect(await run()).toMatchObject({ historyFailures: [{ stage: 'write', timerId: 'timer' }] })
  expect(timer().updated_at).toBe(later)
  await run()
  expect(port.rows.ediel_sla_timers[1].payload).toEqual(anchor)
  await run()
  expect(timer().payload).toEqual(anchor)
  expect(port.event.mock.calls.map(([event]) => event.payload.timerId)).toEqual(['timer', 'second'])
})

it('keeps legacy JSON and records the terminal event even if cleanup rejects', async () => {
  Object.assign(timer(), { status: 'expired', payload: ['legacy'] })
  port.clearFailure.mockImplementationOnce(() => { throw new Error('offline') })
  expect(await settle(later)).toMatchObject({ updated: 1, historyFailures: [{ stage: 'write' }] })
  expect(port.event.mock.calls.map(([event]) => event.payload.status)).toEqual(['expired', 'resolved'])
  await settle(later)
  expect(timer().payload).toEqual({ previousPayload: ['legacy'], lateContrl })
  expect(port.event).toHaveBeenCalledTimes(2)
})
