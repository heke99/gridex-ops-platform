// ediel-s4: driftlarm — cron som inte körts, pollningsfel, växande kö, 30-minutersfristen, andel negativa kvittenser
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Result = { data: unknown; error: unknown }
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Result>,
  rpcs: [] as Array<{ name: string; args: Record<string, unknown> }>,
  rpcResult: (name: string): Result => ({ data: name.includes('raise') ? 'created' : 0, error: null }),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => {
      const result = Promise.resolve(db.tables[table] ?? { data: [], error: null })
      const chain: Record<string, unknown> = {}
      for (const method of ['select', 'eq', 'in', 'not', 'lt', 'gte', 'order']) chain[method] = () => chain
      chain.limit = () => result
      chain.then = (resolve: (value: Result) => unknown, reject: (error: unknown) => unknown) => result.then(resolve, reject)
      return chain
    },
    rpc: (name: string, args: Record<string, unknown>) => { db.rpcs.push({ name, args }); return Promise.resolve(db.rpcResult(name)) },
  },
}))

import { defaultEdielDriftThresholds, evaluateEdielDriftAlarms, runEdielDriftAlarms, type EdielDriftSnapshot } from '@/lib/ediel/ops/driftAlarms'

const now = '2026-12-08T12:00:00.000Z'
const minutesAgo = (value: number) => new Date(Date.parse(now) - value * 60_000).toISOString()
const healthy = (): EdielDriftSnapshot => ({
  lastPollRunAt: minutesAgo(4),
  mailboxes: [{ id: 'mb-1', companyId: null, name: 'Delad', lastError: null, lastSuccessfulPollAt: minutesAgo(4) }],
  queueItems: [{ queue: 'outbox', companyId: 'company-a', createdAt: minutesAgo(2) }],
  pendingAcks: [{ companyId: 'company-a', messageId: 'm-1', sentAt: minutesAgo(10) }],
  ackOutcomes: Array.from({ length: 10 }, (_, index) => ({ companyId: 'company-a', outcome: index < 2 ? 'negative' as const : 'positive' as const })),
})
const thresholds = { ...defaultEdielDriftThresholds(), ackDeadlineMinutes: 30 }
const kinds = (snapshot: EdielDriftSnapshot) => evaluateEdielDriftAlarms(snapshot, now, thresholds).map((alarm) => alarm.kind)

describe('Steg 4: every Ediel drift alarm fires', () => {
  it('a healthy snapshot raises nothing', () => {
    expect(kinds(healthy())).toEqual([])
  })

  it('cron_missed: the poll cron has not run for three intervals', () => {
    expect(kinds({ ...healthy(), lastPollRunAt: minutesAgo(16) })).toEqual(['cron_missed'])
    expect(kinds({ ...healthy(), lastPollRunAt: null })).toEqual(['cron_missed'])
  })

  it('poll_failed: a mailbox reports an error or has not polled successfully', () => {
    const errored = healthy(); errored.mailboxes[0].lastError = 'imap_login_failed'
    expect(evaluateEdielDriftAlarms(errored, now, thresholds)).toEqual([expect.objectContaining({ kind: 'poll_failed', companyId: null, key: 'mailbox:mb-1', severity: 'warning' })])
    const stale = healthy(); stale.mailboxes[0].lastSuccessfulPollAt = minutesAgo(45)
    expect(evaluateEdielDriftAlarms(stale, now, thresholds)).toEqual([expect.objectContaining({ kind: 'poll_failed', severity: 'critical' })])
  })

  it('queue_growing: too many items or a too old item, scoped per company and queue', () => {
    const many = healthy(); many.queueItems = Array.from({ length: 201 }, () => ({ queue: 'outbox' as const, companyId: 'company-a', createdAt: minutesAgo(1) }))
    expect(evaluateEdielDriftAlarms(many, now, thresholds)).toEqual([expect.objectContaining({ kind: 'queue_growing', companyId: 'company-a', key: 'outbox:company-a' })])
    const old = healthy(); old.queueItems.push({ queue: 'inbound_processing', companyId: null, createdAt: minutesAgo(31) })
    expect(evaluateEdielDriftAlarms(old, now, thresholds)).toEqual([expect.objectContaining({ kind: 'queue_growing', companyId: null, key: 'inbound_processing:platform' })])
  })

  it('ack_deadline_overdue: a sent message passes the 30-minute receipt deadline', () => {
    const late = healthy(); late.pendingAcks.push({ companyId: 'company-b', messageId: 'm-2', sentAt: minutesAgo(31) })
    expect(evaluateEdielDriftAlarms(late, now, thresholds)).toEqual([expect.objectContaining({ kind: 'ack_deadline_overdue', companyId: 'company-b', details: expect.objectContaining({ messageIds: ['m-2'], deadlineMinutes: 30 }) })])
    expect(defaultEdielDriftThresholds().ackDeadlineMinutes).toBe(30)
  })

  it('negative_ack_ratio: more than 20 % negative receipts with a sufficient sample', () => {
    const negative = healthy(); negative.ackOutcomes[2] = { companyId: 'company-a', outcome: 'negative' }
    expect(evaluateEdielDriftAlarms(negative, now, thresholds)).toEqual([expect.objectContaining({ kind: 'negative_ack_ratio', companyId: 'company-a' })])
    const small = healthy(); small.ackOutcomes = [{ companyId: 'company-a', outcome: 'negative' }]
    expect(kinds(small)).toEqual([])
  })
})

describe('Steg 4: the alarm run writes alarms and never hides read failures', () => {
  beforeEach(() => {
    db.rpcs = []
    db.tables = {
      ediel_inbound_poll_runs: { data: [{ started_at: minutesAgo(60) }], error: null },
      ediel_mailboxes: { data: [{ id: 'mb-1', company_id: 'company-a', mailbox_name: 'A', last_error: 'imap_connection_failed', last_successful_poll_at: minutesAgo(2) }], error: null },
      inbound_processing_jobs: { data: [], error: null },
      ediel_messages: { data: [], error: null },
    }
  })

  it('raises each alarm through the service-role RPC with its company scope', async () => {
    const run = await runEdielDriftAlarms({ environment: 'production', checkedAt: now })
    expect(run.created).toBe(2)
    const raised = db.rpcs.filter((call) => call.name === 'gridex_raise_ediel_drift_alarm_v1').map((call) => [call.args.p_alarm_kind, call.args.p_company_id])
    expect(raised).toEqual([['cron_missed', null], ['poll_failed', 'company-a']])
    const resolveCalls = db.rpcs.filter((call) => call.name === 'gridex_resolve_ediel_drift_alarms_v1')
    expect(resolveCalls.find((call) => call.args.p_alarm_kind === 'poll_failed')?.args.p_active_keys).toEqual(['company-a|mailbox:mb-1'])
  })

  it('a failed read is reported as unavailable and leaves that kind open instead of resolving it', async () => {
    db.tables.ediel_inbound_poll_runs = { data: null, error: { message: 'permission denied' } }
    const run = await runEdielDriftAlarms({ environment: 'production', checkedAt: now })
    expect(run.unavailable).toEqual({ cron_missed: 'permission denied' })
    expect(db.rpcs.some((call) => call.args.p_alarm_kind === 'cron_missed')).toBe(false)
  })
})
