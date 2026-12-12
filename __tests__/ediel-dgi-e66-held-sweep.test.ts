// ediel-defect: G2-DGI-HOLD (ägarbeslut M-06), hållbarhet
// after() är inte beständig. Svepet i Ediel-driftcronen läker en avbruten ombearbetning: per
// aktivt bolag (tenantDb) hittas hållna DGI-E66 som täcks av ett uppdrag som inte längre väntar
// (active/ended/revoked) och den riktiga ombearbetningen körs med claim. Avgränsat per körning.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  process: vi.fn(), event: vi.fn(), actor: vi.fn(),
  tables: { companies: [] as Row[], ediel_service_assignments: [] as Row[], ediel_messages: [] as Row[] } as Record<string, Row[]>,
  reads: [] as Array<{ table: string; ops: unknown[][] }>,
  locks: new Map<string, unknown>(),
  readError: '' as string,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: async (name: string, args: Record<string, unknown>) => {
    const key = String(args.p_lock_key)
    if (name === 'gridex_acquire_automation_lock') { if (io.locks.has(key)) return { data: false, error: null }; io.locks.set(key, args.p_lock_token); return { data: true, error: null } }
    if (name === 'gridex_release_automation_lock') { const own = io.locks.get(key) === args.p_lock_token; if (own) io.locks.delete(key); return { data: own, error: null } }
    throw new Error(`undeclared rpc ${name}`)
  },
  from: (table: string) => {
    const ops: unknown[][] = []
    io.reads.push({ table, ops })
    const run = () => {
      if (io.readError === table) return { data: null, error: { message: 'declared read failure' } }
      let data = (io.tables[table] ?? []).filter((row) => ops.every(([op, k, v]) => op === 'eq' ? row[String(k)] === v
        : op === 'is' ? row[String(k)] === v
        : op === 'in' ? (v as unknown[]).includes(row[String(k)])
        : op === 'contains' ? JSON.stringify(row[String(k)] ?? null).includes('UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL') : true))
      if (ops.some(([op]) => op === 'order')) data = [...data].sort((a, b) => String(a.created_at ?? a.id).localeCompare(String(b.created_at ?? b.id)) || String(a.id).localeCompare(String(b.id)))
      const limit = ops.find(([op]) => op === 'limit')
      if (limit) data = data.slice(0, Number(limit[1]))
      return { data: structuredClone(data), error: null }
    }
    const q: Record<string, unknown> = { then: (done: (v: unknown) => unknown) => Promise.resolve(done(run())) }
    for (const op of ['select', 'eq', 'is', 'in', 'contains', 'or', 'order', 'limit']) q[op] = (...v: unknown[]) => { ops.push([op, ...v]); return q }
    q.maybeSingle = () => ({ then: (done: (v: unknown) => unknown) => { const r = run(); return Promise.resolve(done({ ...r, data: (r.data as Row[] | null)?.[0] ?? null })) } })
    return q
  },
} }))
vi.mock('@/lib/ediel/operationalBridge', () => ({ processEdielOperationalMessage: io.process }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: io.event }))
vi.mock('@/lib/ediel/automationActor', () => ({ resolveConfiguredEdielAutomationActorId: io.actor }))

import { sweepHeldDgiE66 } from '@/lib/ediel/services/heldDgiE66Sweep'

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = uid(1), B = uid(2), INACTIVE = uid(3), AUTOMATION = uid(50)
const company = (id: string, patch: Row = {}) => ({ id, name: id, status: 'active', lifecycle_status: 'active', is_active: true, archived_at: null, ...patch })
const assignment = (id: number, companyId: string, status: string, point = '735999999999999991') => ({ id: uid(id), company_id: companyId, environment: 'production', status,
  object_ids: [point], data_start: '2026-01-01T00:00:00Z', data_end: null })
const held = (id: number, companyId: string, point = '735999999999999991', patch: Row = {}) => ({
  id: uid(id), created_at: `2026-02-03T00:00:${String(id % 60).padStart(2, '0')}.000000+00:00`, company_id: companyId, environment: 'production',
  direction: 'inbound', message_family: 'UTILTS', message_code: 'E66',
  validation_report: { utiltsRuntime: { validation: { issues: [{ code: 'UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL' }] } } },
  parsed_payload: { utiltsRuntimeFacts: { transactions: [{ meterPointId: point, deliveryPeriodStart: '2026-02-01T00:00:00Z', deliveryPeriodEnd: '2026-02-02T00:00:00Z' }] } },
  ...patch })
const settle = (messageId: string) => { io.tables.ediel_messages.find((m) => m.id === messageId)!.validation_report = { utiltsRuntime: { validation: { issues: [] } } } }

beforeEach(() => {
  vi.clearAllMocks()
  io.reads = []; io.locks.clear(); io.readError = ''
  io.actor.mockResolvedValue(AUTOMATION)
  io.process.mockImplementation(async ({ edielMessageId }: { edielMessageId: string }) => { settle(edielMessageId); return { processed: true } })
  io.event.mockResolvedValue(undefined)
  io.tables.companies = [company(A), company(B), company(INACTIVE, { status: 'suspended' })]
  io.tables.ediel_service_assignments = [
    assignment(100, A, 'active'),
    assignment(101, A, 'held', '735999999999999992'), // väntar fortfarande på godkännande
    assignment(200, B, 'ended', '735999999999999993'),
    assignment(300, INACTIVE, 'active'),
  ]
  io.tables.ediel_messages = [
    held(10, A), // täckt av A:s aktiva uppdrag
    held(11, A, '735999999999999992'), // täckt bara av ett uppdrag som fortfarande väntar
    held(20, B, '735999999999999993'), // täckt av B:s avslutade uppdrag
    held(21, B, '735999999999999991'), // B har inget beslutat uppdrag för objektet (A:s uppdrag gäller inte B)
    held(30, INACTIVE), // inaktivt bolag sveps inte
  ]
})

describe('M-06: svepet läker en avbruten ombearbetning', () => {
  it('ombearbetar per bolag bara hållna E66 som täcks av ett beslutat uppdrag i samma bolag', async () => {
    const result = await sweepHeldDgiE66({ environment: 'production' })
    expect(result.status).toBe('done')
    expect(result.heldFound).toBe(4)
    expect(result.runs.map((r) => [r.companyId, r.assignmentId, r.decision, r.result.reprocessed])).toEqual([
      [A, uid(100), 'approved', [uid(10)]],
      [B, uid(200), 'rejected', [uid(20)]],
    ])
    expect(io.process.mock.calls.map(([p]) => p)).toEqual([
      { actorUserId: AUTOMATION, edielMessageId: uid(10) }, { actorUserId: AUTOMATION, edielMessageId: uid(20) }])
    // Varje läsning av meddelanden och uppdrag är bolagsbunden.
    for (const read of io.reads.filter((r) => r.table !== 'companies')) expect(read.ops.some(([op, k]) => op === 'eq' && k === 'company_id')).toBe(true)
    expect(io.reads.some((r) => r.ops.some(([op, k, v]) => op === 'eq' && k === 'company_id' && v === INACTIVE))).toBe(false)
  })

  it('en andra körning hittar inget att göra när de täckta E66 redan är besvarade', async () => {
    await sweepHeldDgiE66({ environment: 'production' })
    const again = await sweepHeldDgiE66({ environment: 'production' })
    expect(again).toMatchObject({ status: 'done', heldFound: 2, runs: [] })
    expect(io.process).toHaveBeenCalledTimes(2)
  })

  it('en pågående ombearbetning (claim) bearbetas inte igen av svepet', async () => {
    io.locks.set(`ediel:held-dgi-e66:${A}:${uid(10)}`, 'other-run')
    const result = await sweepHeldDgiE66({ environment: 'production' })
    expect(result.runs[0].result.claimedElsewhere).toEqual([uid(10)])
    expect(io.process.mock.calls.map(([p]) => p.edielMessageId)).toEqual([uid(20)])
  })

  it('är avgränsad per körning: gränsen och tidsbudgeten ger partial, resten tas nästa körning', async () => {
    const limited = await sweepHeldDgiE66({ environment: 'production', reprocessLimit: 1 })
    expect(limited.status).toBe('partial')
    expect(limited.runs).toHaveLength(1)
    const next = await sweepHeldDgiE66({ environment: 'production', reprocessLimit: 1 })
    expect(next.runs.map((r) => r.assignmentId)).toEqual([uid(200)])
    const timed = await sweepHeldDgiE66({ environment: 'production', deadlineMs: 0, now: () => 1 })
    // Kvar finns bara E66 utan beslutat uppdrag: inget att starta, även efter tidsbudgeten.
    expect(timed).toMatchObject({ status: 'done', heldFound: 2, runs: [] })
    io.tables.ediel_messages.push(held(12, A))
    expect(await sweepHeldDgiE66({ environment: 'production', deadlineMs: 0, now: () => 1 })).toMatchObject({ status: 'partial', runs: [] })
  })

  it('miljön styr: inga produktions-E66 sveps i test', async () => {
    expect(await sweepHeldDgiE66({ environment: 'test' })).toEqual({ environment: 'test', status: 'nothing_held', heldFound: 0, runs: [] })
    expect(io.actor).not.toHaveBeenCalled()
  })

  it('utan konfigurerad automationsaktör rapporteras failed och inget bearbetas', async () => {
    io.actor.mockRejectedValue(new Error('ediel_actor_invalid_uuid'))
    expect(await sweepHeldDgiE66({ environment: 'production' })).toMatchObject({ status: 'failed', reason: 'ediel_automation_actor_unavailable', heldFound: 4, runs: [] })
    expect(io.process).not.toHaveBeenCalled()
  })

  it('en läsfel rapporteras som failed, aldrig som klart', async () => {
    io.readError = 'ediel_messages'
    expect(await sweepHeldDgiE66({ environment: 'production' })).toMatchObject({ status: 'failed', reason: 'held_dgi_e66_discovery_failed' })
    io.readError = 'ediel_service_assignments'
    expect(await sweepHeldDgiE66({ environment: 'production' })).toMatchObject({ status: 'failed', reason: 'held_dgi_e66_assignment_read_failed' })
    expect(io.process).not.toHaveBeenCalled()
  })

  it('ett misslyckat meddelande ger partial och lämnar E66 hållen till nästa körning', async () => {
    io.process.mockRejectedValueOnce(new Error('engine_down'))
    const result = await sweepHeldDgiE66({ environment: 'production' })
    expect(result.status).toBe('partial')
    expect(result.runs[0].result.failed).toEqual([uid(10)])
    expect(io.tables.ediel_messages.find((m) => m.id === uid(10))!.validation_report).toMatchObject({ utiltsRuntime: { validation: { issues: [{ code: 'UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL' }] } } })
  })
})
