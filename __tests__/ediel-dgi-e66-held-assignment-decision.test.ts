// ediel-defect: G2-DGI-HOLD (ägarbeslut M-06)
// När ett hållet DGI-uppdrag godkänns eller avslås bearbetas hållna E66 för samma bolag,
// miljö och täckning om genom den befintliga motorn (processEdielOperationalMessage).
// Projektionen i databasen avgör utfallet: aktivt uppdrag ger kvalificerad E66, avslaget ger E50.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  actor: vi.fn(), rpc: vi.fn(), process: vi.fn(), event: vi.fn(),
  tables: { ediel_service_assignments: [] as Record<string, unknown>[], ediel_messages: [] as Record<string, unknown>[] },
  reads: [] as Array<{ table: string; ops: unknown[][] }>,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: io.rpc,
  from: (table: keyof typeof io.tables) => {
    const ops: unknown[][] = []
    io.reads.push({ table, ops })
    const q: Record<string, unknown> = {
      then: (done: (v: unknown) => unknown) => {
        let data = io.tables[table].filter((row) => ops.every(([op, k, v]) => op === 'eq' ? row[String(k)] === v
          : op === 'contains' ? JSON.stringify(row[String(k)] ?? null).includes('UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL') : true))
        // Nyckelmängdsfilter created_at.gt."c",and(created_at.eq."c",id.gt.i) som PostgREST tolkar det.
        const keyset = ops.find(([op]) => op === 'or')
        if (keyset) {
          const m = /^created_at\.gt\."([^"]+)",and\(created_at\.eq\."([^"]+)",id\.gt\.([^)]+)\)$/.exec(String(keyset[1]))
          if (!m || m[1] !== m[2]) throw new Error(`unexpected keyset ${String(keyset[1])}`)
          data = data.filter((row) => String(row.created_at) > m[1] || (row.created_at === m[1] && String(row.id) > m[3]))
        }
        if (ops.some(([op]) => op === 'order')) data = [...data].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || String(a.id).localeCompare(String(b.id)))
        const limit = ops.find(([op]) => op === 'limit')
        if (limit) data = data.slice(0, Number(limit[1]))
        return Promise.resolve(done({ data, error: null }))
      },
    }
    for (const op of ['select', 'eq', 'contains', 'or', 'order', 'limit']) q[op] = (...v: unknown[]) => { ops.push([op, ...v]); return q }
    q.maybeSingle = () => ({ then: (done: (v: unknown) => unknown) => (q.then as (d: (v: unknown) => unknown) => Promise<unknown>)((r: unknown) => done({ ...(r as object), data: ((r as { data: unknown[] }).data)[0] ?? null })) })
    return q
  },
} }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: io.actor }))
vi.mock('@/lib/ediel/services/commands', () => ({ coordinateEdielServicePermission: vi.fn(async () => ({ status: 'assignment_ended', permissionId: null })) }))
vi.mock('@/lib/ediel/services/z18Trigger', () => ({ createZ18TerminationTask: vi.fn() }))
vi.mock('@/lib/ediel/flows/prodatServicePermission', () => ({ prepareAndQueueServicePermissionZ13: vi.fn(), prepareAndQueueServicePermissionZ18: vi.fn() }))
vi.mock('@/lib/ediel/operationalBridge', () => ({ processEdielOperationalMessage: io.process }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: io.event }))

import { executeEdielServiceAdministration } from '@/lib/ediel/services/administration'
import { heldDgiE66CoveredByAssignment, reprocessHeldDgiE66AfterAssignmentDecision } from '@/lib/ediel/services/heldDgiE66Reprocess'

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const own = { companyId: uid(1), actorUserId: uid(2) }
const assignmentId = uid(4)
const assignment = (patch: Record<string, unknown> = {}) => ({ id: assignmentId, company_id: own.companyId, environment: 'test', status: 'active',
  object_ids: ['735999999999999991'], product_ids: ['8716867000030'], data_start: '2026-01-01T00:00:00Z', data_end: null, ...patch })
const held = (id: number, patch: Record<string, unknown> = {}, point = '735999999999999991', start = '2026-02-01T00:00:00Z') => ({
  id: uid(id), created_at: '2026-02-03T00:00:00.000000+00:00', company_id: own.companyId, environment: 'test', direction: 'inbound', message_family: 'UTILTS', message_code: 'E66',
  validation_report: { utiltsRuntime: { validation: { issues: [{ code: 'UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL' }] } } },
  parsed_payload: { utiltsRuntimeFacts: { meterPointId: point, deliveryPeriodStart: start, deliveryPeriodEnd: '2026-02-02T00:00:00Z',
    transactions: [{ meterPointId: point, deliveryPeriodStart: start, deliveryPeriodEnd: '2026-02-02T00:00:00Z' }] } },
  ...patch })

beforeEach(() => {
  vi.clearAllMocks()
  io.reads = []
  io.actor.mockResolvedValue(undefined)
  io.process.mockResolvedValue({ processed: true })
  io.event.mockResolvedValue(undefined)
  io.rpc.mockResolvedValue({ data: { status: 'approved_waiting_permission', accessGranted: false }, error: null })
  io.tables.ediel_service_assignments = [assignment()]
  io.tables.ediel_messages = [
    held(10),
    held(11, {}, '735999999999999999'), // annat objekt
    held(12, {}, '735999999999999991', '2025-12-01T00:00:00Z'), // före uppdragets period
    held(13, { company_id: uid(99) }), // annat bolag
    held(14, { environment: 'production' }), // annan miljö
    held(15, { validation_report: { utiltsRuntime: { validation: { issues: [] } } } }), // inte hållen för godkännande
  ]
})

const approve = { action: 'approve_assignment', commandId: uid(3), assignmentId, expectedVersion: 1 }

describe('M-06: hållna DGI-E66 efter beslut om uppdraget', () => {
  it('godkänt uppdrag bearbetar om bara hållna E66 i samma bolag, miljö och täckning', async () => {
    await expect(executeEdielServiceAdministration({ ...own, command: approve })).resolves.toMatchObject({ status: 'approved_waiting_permission' })
    expect(io.process.mock.calls.map(([p]) => p)).toEqual([{ actorUserId: own.actorUserId, edielMessageId: uid(10) }])
    const read = io.reads.find((r) => r.table === 'ediel_messages')!
    expect(read.ops).toContainEqual(['eq', 'company_id', own.companyId])
    expect(read.ops).toContainEqual(['eq', 'environment', 'test'])
    expect(io.reads.find((r) => r.table === 'ediel_service_assignments')!.ops).toContainEqual(['eq', 'company_id', own.companyId])
  })

  it('avslaget uppdrag (end_assignment) bearbetar om samma E66 så att projektionen ger UTILTS-ERR E50', async () => {
    io.tables.ediel_service_assignments = [assignment({ status: 'ended' })]
    await executeEdielServiceAdministration({ ...own, command: { action: 'end_assignment', assignmentId, expectedVersion: 1 } })
    expect(io.process.mock.calls.map(([p]) => p.edielMessageId)).toEqual([uid(10)])
  })

  it('ett godkännande som hålls (uppdraget fortfarande held) bearbetar inget', async () => {
    io.rpc.mockResolvedValue({ data: { status: 'held', missing: ['x'] }, error: null })
    io.tables.ediel_service_assignments = [assignment({ status: 'held' })]
    await executeEdielServiceAdministration({ ...own, command: approve })
    expect(io.process).not.toHaveBeenCalled()
  })

  it('andra kommandon bearbetar inget', async () => {
    io.rpc.mockResolvedValue({ data: { status: 'pending' }, error: null })
    await executeEdielServiceAdministration({ ...own, command: { action: 'stage_evidence', commandId: uid(3), assignmentId, expectedVersion: 1,
      fields: { kind: 'end_user_contract', source_reference: 'SYNTHETIC', source_sha256: 'a'.repeat(64), source_version: 'f', valid_from: '2026-01-01T00:00:00Z', valid_to: null } } })
    expect(io.process).not.toHaveBeenCalled()
  })

  it('ett fel vid ombearbetning ändrar inte kommandots resultat och nästa meddelande körs ändå', async () => {
    io.tables.ediel_messages = [held(10), held(16)]
    io.process.mockRejectedValueOnce(new Error('engine_down'))
    await expect(executeEdielServiceAdministration({ ...own, command: approve })).resolves.toMatchObject({ status: 'approved_waiting_permission' })
    expect(io.process).toHaveBeenCalledTimes(2)
  })

  it('täckningen kräver bolag, miljö, objekt och period', () => {
    const a = assignment()
    expect(heldDgiE66CoveredByAssignment(held(10), a)).toBe(true)
    expect(heldDgiE66CoveredByAssignment(held(11, {}, '735999999999999999'), a)).toBe(false)
    expect(heldDgiE66CoveredByAssignment(held(13, { company_id: uid(99) }), a)).toBe(false)
    expect(heldDgiE66CoveredByAssignment(held(14, { environment: 'production' }), a)).toBe(false)
    expect(heldDgiE66CoveredByAssignment(held(12, {}, '735999999999999991', '2025-12-01T00:00:00Z'), a)).toBe(false)
    expect(heldDgiE66CoveredByAssignment(held(10), { ...a, data_end: '2026-02-01T12:00:00Z' })).toBe(false)
  })

  it('täckta E66 bortom första sidan om 200 bearbetas om (nyckelmängdssidor på created_at, id)', async () => {
    const stamp = (n: number) => `2026-02-03T00:${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}.000000+00:00`
    // 450 hållna E66 för andra objekt; två täckta ligger på sida 2 och 3, en delar tidsstämpel med sidgränsen.
    io.tables.ediel_messages = Array.from({ length: 450 }, (_, n) => held(1000 + n, { created_at: stamp(n) }, '735999999999999999'))
    io.tables.ediel_messages.push(held(5000, { created_at: stamp(199) }), held(5001, { created_at: stamp(420) }))
    const result = await reprocessHeldDgiE66AfterAssignmentDecision({ ...own, assignmentId, decision: 'approved' })
    expect(result).toEqual({ status: 'done', reprocessed: [uid(5000), uid(5001)], failed: [] })
    expect(io.reads.filter((r) => r.table === 'ediel_messages')).toHaveLength(3)
    for (const read of io.reads.filter((r) => r.table === 'ediel_messages')) expect(read.ops).toContainEqual(['eq', 'company_id', own.companyId])
  })

  it('når ombearbetningen sidgränsen rapporteras den som ofullständig, aldrig done', async () => {
    const stamp = (n: number) => `2026-02-03T${String(Math.floor(n / 3600)).padStart(2, '0')}:${String(Math.floor(n / 60) % 60).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}.000000+00:00`
    io.tables.ediel_messages = Array.from({ length: 200 * 50 + 1 }, (_, n) => held(100000 + n, { created_at: stamp(n) }, '735999999999999999'))
    const result = await reprocessHeldDgiE66AfterAssignmentDecision({ ...own, assignmentId, decision: 'approved' })
    expect(result.status).toBe('incomplete')
    expect(io.reads.filter((r) => r.table === 'ediel_messages')).toHaveLength(50)
  })
})
