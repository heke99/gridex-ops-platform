// Fynd 026: control tower måste tenant-scopa ediel_message_events som grannfrågorna.
import { describe, expect, it, vi } from 'vitest'

const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
const recent = new Date().toISOString()

type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {
  ediel_message_events: [
    { id: 'ev-a-warn', company_id: A, ediel_message_id: 'm-a', event_type: 'parse', event_status: 'warning', message: 'A warning', created_at: recent },
    { id: 'ev-b-err', company_id: B, ediel_message_id: 'm-b', event_type: 'parse', event_status: 'error', message: 'B error', created_at: recent },
    { id: 'ev-a-failed', company_id: A, ediel_message_id: 'm-a', event_type: 'failed', event_status: 'error', message: 'A failed', created_at: recent },
    { id: 'ev-b-failed', company_id: B, ediel_message_id: 'm-b', event_type: 'failed', event_status: 'error', message: 'B failed', created_at: recent },
  ],
}

vi.mock('@/lib/ediel/db', () => ({
  listCanonicalAckConflictEvents: async () => [],
  listCanonicalDuplicateBlockEvents: async () => [],
}))

const io = vi.hoisted(() => ({ rpc: vi.fn(), head: vi.fn() }))
vi.mock('@/lib/supabase/service', () => {
  class Query implements PromiseLike<{ data: Row[]; count: number; error: null }> {
    private preds: Array<(row: Row) => boolean> = []
    constructor(private table: string) {}
    select(_fields: string, opts?: { head?: boolean }) { if (opts?.head) io.head(this.table); return this }
    limit() { return this }
    order() { return this }
    eq(c: string, v: unknown) { this.preds.push((r) => r[c] === v); return this }
    neq(c: string, v: unknown) { this.preds.push((r) => r[c] !== v); return this }
    in(c: string, vs: unknown[]) { this.preds.push((r) => vs.includes(r[c])); return this }
    is(c: string, v: unknown) { this.preds.push((r) => (r[c] ?? null) === v); return this }
    not(c: string, _op: string, v: unknown) { this.preds.push((r) => (r[c] ?? null) !== v); return this }
    gte(c: string, v: unknown) { this.preds.push((r) => String(r[c]) >= String(v)); return this }
    lte(c: string, v: unknown) { this.preds.push((r) => String(r[c]) <= String(v)); return this }
    ilike() { return this }
    then<R1, R2>(ok?: ((v: { data: Row[]; count: number; error: null }) => R1 | PromiseLike<R1>) | null, ko?: ((e: unknown) => R2 | PromiseLike<R2>) | null) {
      const data = (tables[this.table] ?? []).filter((r) => this.preds.every((p) => p(r)))
      return Promise.resolve({ data, count: data.length, error: null }).then(ok, ko)
    }
  }
  return { supabaseService: { rpc: io.rpc, from: (table: string) => new Query(table) } }
})

import { buildEdielControlTowerOperationsSummary } from '@/lib/ediel/operations/controlTower'

io.rpc.mockImplementation(async (name: string, args: { p_company_id: string | null; p_platform: boolean; p_since: string }) => {
  expect(name).toBe('gridex_control_tower_counts_v1')
  expect(args.p_platform).toBe(args.p_company_id === null)
  return { data: {
    totalMessages: 0, failedMessages: 0, inbound24h: 0, sent24h: 0, queuedOutbound: 0, ackOverdue: 0,
    missingContrl: 0, missingAperak: 0, duplicateBlocked: 0, ackConflicts: 0, unresolvedOutbound: 0,
    routeLessOutbound: 0, failedPreflight: 0, activeActorSettings: 0, enabledRouteProfiles: 0,
    disabledRouteProfiles: 0, activeRules: 0, productionQueued: 0, activeMailboxes: 0, negativeAcks: 0,
    unresolvedEdielItems: 0, outboundQueued: 0,
    failedEvents: tables.ediel_message_events.filter(row => row.event_type === 'failed' &&
      (!args.p_company_id || row.company_id === args.p_company_id) && String(row.created_at) >= args.p_since).length,
  }, error: null }
})

function eventIncidentIds(summary: Awaited<ReturnType<typeof buildEdielControlTowerOperationsSummary>>) {
  return summary.incidents.filter((i) => i.href?.startsWith('/admin/ediel/messages/m-')).map((i) => i.id).sort()
}
function transportCount(summary: Awaited<ReturnType<typeof buildEdielControlTowerOperationsSummary>>) {
  return summary.monitors.find((m) => m.key === 'failed_transport')?.value
}

describe('control tower tenant scope for ediel_message_events', () => {
  it('narrow tenant scope shows only that tenant warning/error incidents', async () => {
    const summary = await buildEdielControlTowerOperationsSummary({ companyId: A, scope: 'tenant' })
    expect(eventIncidentIds(summary)).toEqual(['ev-a-failed', 'ev-a-warn'])
  })

  it('narrow tenant scope counts only that tenant failed events (variant)', async () => {
    const summary = await buildEdielControlTowerOperationsSummary({ companyId: A, scope: 'tenant' })
    expect(transportCount(summary)).toBe('1')
  })

  it('global scope is unchanged and includes both tenants', async () => {
    const summary = await buildEdielControlTowerOperationsSummary({ companyId: null, scope: 'platform' })
    expect(eventIncidentIds(summary)).toEqual(['ev-a-failed', 'ev-a-warn', 'ev-b-err', 'ev-b-failed'])
    expect(transportCount(summary)).toBe('2')
  })
})

it('keeps event and audit keys stable across reordering, even for repeated undated rows', async () => {
  const priorEvents = tables.ediel_message_events
  const priorAudit = tables.audit_logs
  const event = { company_id: A, ediel_message_id: 'm-a', event_type: 'parse', event_status: 'warning' }
  const audit = { company_id: A, entity_type: 'ediel', action: 'parse' }
  try {
    tables.ediel_message_events = [
      { ...event, message: 'detail one' }, { ...event, message: 'detail one' }, { ...event, message: 'detail two' },
      { ...event, created_at: recent }, { ...event, id: 'existing-event' },
    ]
    tables.audit_logs = [
      { ...audit, metadata: { message: 'detail one' } }, { ...audit, metadata: { message: 'detail one' } },
      { ...audit, metadata: { message: 'detail two' } }, { ...audit, created_at: recent }, { ...audit, id: 'existing-audit' },
    ]
    const build = () => buildEdielControlTowerOperationsSummary({ companyId: A, scope: 'tenant' })
    const before = await build()
    tables.ediel_message_events.reverse()
    tables.audit_logs.reverse()
    const after = await build()
    for (const list of ['incidents', 'auditTimeline'] as const) {
      const keys = (rows: typeof before.incidents) => rows.map(({ description, id }) => JSON.stringify([description, id])).sort()
      expect(new Set(before[list].map(row => row.id)).size).toBe(5)
      expect(keys(after[list])).toEqual(keys(before[list]))
      expect(before[list].every(row => !row.id.includes('detail'))).toBe(true)
    }
    expect(before.incidents.every(row => row.href === '/admin/ediel/messages/m-a')).toBe(true)
    expect(before.incidents.slice(3)).toMatchObject([{ id: `m-a-${recent}`, createdAt: recent }, { id: 'existing-event', createdAt: null }])
    expect(before.auditTimeline.slice(3)).toMatchObject([{ id: `ediel-parse-${recent}`, createdAt: recent }, { id: 'existing-audit', createdAt: null }])
  } finally {
    tables.ediel_message_events = priorEvents
    if (priorAudit) tables.audit_logs = priorAudit
    else delete tables.audit_logs
  }
})

it('samlar mätningarna en gång och behåller listorna när siffrorna saknas', async () => {
  io.rpc.mockClear()
  io.head.mockClear()
  const scope = { companyId: A, scope: 'tenant' as const }
  const summary = await buildEdielControlTowerOperationsSummary(scope)
  expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_control_tower_counts_v1', {
    p_company_id: A, p_platform: false, p_since: new Date(Date.parse(summary.generatedAt) - 86_400_000).toISOString(),
  })
  expect(io.head).not.toHaveBeenCalled()
  for (const partial of [{ totalMessages: 1 }, null]) {
    io.rpc.mockResolvedValueOnce({ data: partial, error: null })
    const unknown = await buildEdielControlTowerOperationsSummary(scope)
    expect(unknown.sendLock.status).toBe('blocked')
    expect(unknown.metrics).toEqual([])
    expect(eventIncidentIds(unknown)).toEqual(['ev-a-failed', 'ev-a-warn'])
  }
})
