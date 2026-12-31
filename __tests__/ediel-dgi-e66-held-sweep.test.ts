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
  alarmCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  alarmError: false,
  readError: '' as string,
  readErrorCompany: '' as string,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: async (name: string, args: Record<string, unknown>) => {
    const key = String(args.p_lock_key)
    if (name === 'gridex_acquire_automation_lock') { if (io.locks.has(key)) return { data: false, error: null }; io.locks.set(key, args.p_lock_token); return { data: true, error: null } }
    if (name === 'gridex_release_automation_lock') { const own = io.locks.get(key) === args.p_lock_token; if (own) io.locks.delete(key); return { data: own, error: null } }
    if (name === 'gridex_raise_ediel_drift_alarm_v1' || name === 'gridex_resolve_ediel_drift_alarms_v1') {
      io.alarmCalls.push({ name, args })
      if (io.alarmError) return { data: null, error: { message: 'declared alarm write failure' } }
      return { data: name === 'gridex_raise_ediel_drift_alarm_v1' ? 'created' : 2, error: null }
    }
    throw new Error(`undeclared rpc ${name}`)
  },
  from: (table: string) => {
    const ops: unknown[][] = []
    io.reads.push({ table, ops })
    const run = () => {
      if (io.readError === table && (!io.readErrorCompany || ops.some(([op, k, v]) => op === 'eq' && k === 'company_id' && v === io.readErrorCompany)))
        return { data: null, error: { message: 'declared read failure' } }
      let data = (io.tables[table] ?? []).filter((row) => ops.every(([op, k, v]) => op === 'eq' ? row[String(k)] === v
        : op === 'gt' ? String(row[String(k)]) > String(v)
        : op === 'is' ? row[String(k)] === v
        : op === 'in' ? (v as unknown[]).includes(row[String(k)])
        : op === 'contains' ? JSON.stringify(row[String(k)] ?? null).includes('UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL') : true))
      // Nyckelmängdsfilter created_at.gt."c",and(created_at.eq."c",id.gt.i) som PostgREST tolkar det.
      const keyset = ops.find(([op]) => op === 'or')
      if (keyset) {
        const m = /^created_at\.gt\."([^"]+)",and\(created_at\.eq\."([^"]+)",id\.gt\.([^)]+)\)$/.exec(String(keyset[1]))
        if (!m || m[1] !== m[2]) throw new Error(`unexpected keyset ${String(keyset[1])}`)
        data = data.filter((row) => String(row.created_at) > m[1] || (row.created_at === m[1] && String(row.id) > m[3]))
      }
      if (ops.some(([op]) => op === 'order')) data = [...data].sort((a, b) => String(a.created_at ?? a.id).localeCompare(String(b.created_at ?? b.id)) || String(a.id).localeCompare(String(b.id)))
      const limit = ops.find(([op]) => op === 'limit')
      if (limit) data = data.slice(0, Number(limit[1]))
      return { data: structuredClone(data), error: null }
    }
    const q: Record<string, unknown> = { then: (done: (v: unknown) => unknown) => Promise.resolve(done(run())) }
    for (const op of ['select', 'eq', 'gt', 'is', 'in', 'contains', 'or', 'order', 'limit']) q[op] = (...v: unknown[]) => { ops.push([op, ...v]); return q }
    q.maybeSingle = () => ({ then: (done: (v: unknown) => unknown) => { const r = run(); return Promise.resolve(done({ ...r, data: (r.data as Row[] | null)?.[0] ?? null })) } })
    return q
  },
} }))
vi.mock('@/lib/ediel/operationalBridge', () => ({ processEdielOperationalMessage: io.process }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: io.event }))
vi.mock('@/lib/ediel/automationActor', () => ({ resolveConfiguredEdielAutomationActorId: io.actor }))

import { raiseHeldDgiE66SweepAlarms, sweepHeldDgiE66 } from '@/lib/ediel/services/heldDgiE66Sweep'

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
  io.reads = []; io.locks.clear(); io.readError = ''; io.readErrorCompany = ''; io.alarmCalls = []; io.alarmError = false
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
    expect(await sweepHeldDgiE66({ environment: 'production', deadlineMs: 0, now: () => 1 })).toMatchObject({ status: 'partial', runs: [],
      reason: 'held_dgi_e66_sweep_budget_exhausted', companyIssues: [{ companyId: A, reason: 'held_dgi_e66_sweep_budget_exhausted' }] })
  })

  it('miljön styr: inga produktions-E66 sveps i test', async () => {
    expect(await sweepHeldDgiE66({ environment: 'test' })).toEqual({ environment: 'test', status: 'nothing_held', heldFound: 0, runs: [], companyIssues: [] })
    expect(io.actor).not.toHaveBeenCalled()
  })

  it('utan konfigurerad automationsaktör rapporteras failed och inget bearbetas', async () => {
    io.actor.mockRejectedValue(new Error('ediel_actor_invalid_uuid'))
    expect(await sweepHeldDgiE66({ environment: 'production' })).toMatchObject({ status: 'failed', reason: 'ediel_automation_actor_unavailable', heldFound: 4, runs: [],
      companyIssues: [{ companyId: A, reason: 'ediel_automation_actor_unavailable' }, { companyId: B, reason: 'ediel_automation_actor_unavailable' }] })
    expect(io.process).not.toHaveBeenCalled()
  })

  it('en läsfel rapporteras som failed, aldrig som klart', async () => {
    io.readError = 'ediel_messages'
    expect(await sweepHeldDgiE66({ environment: 'production' })).toMatchObject({ status: 'failed', reason: 'held_dgi_e66_discovery_failed',
      companyIssues: [{ companyId: A, reason: 'held_dgi_e66_discovery_failed' }, { companyId: B, reason: 'held_dgi_e66_discovery_failed' }] })
    io.readError = 'ediel_service_assignments'
    expect(await sweepHeldDgiE66({ environment: 'production' })).toMatchObject({ status: 'failed', reason: 'held_dgi_e66_assignment_read_failed',
      companyIssues: [{ companyId: A, reason: 'held_dgi_e66_assignment_read_failed' }, { companyId: B, reason: 'held_dgi_e66_assignment_read_failed' }] })
    expect(io.process).not.toHaveBeenCalled()
  })

  it('ett misslyckat meddelande ger partial och lämnar E66 hållen till nästa körning', async () => {
    io.process.mockRejectedValueOnce(new Error('engine_down'))
    const result = await sweepHeldDgiE66({ environment: 'production' })
    expect(result.status).toBe('partial')
    expect(result.runs[0].result.failed).toEqual([uid(10)])
    // T.ex. automationsaktören saknar metering.write i bolaget: bolaget larmas med meddelandena.
    expect(result.companyIssues).toEqual([{ companyId: A, reason: 'held_dgi_e66_reprocess_failed', messageIds: [uid(10)] }])
    expect(io.tables.ediel_messages.find((m) => m.id === uid(10))!.validation_report).toMatchObject({ utiltsRuntime: { validation: { issues: [{ code: 'UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL' }] } } })
  })

  it('larmar varje bolagsproblem genom driftlarmen, bolagsbundet, och stänger inget efter ett ofullständigt svep', async () => {
    io.actor.mockRejectedValue(new Error('ediel_actor_invalid_uuid'))
    const sweep = await sweepHeldDgiE66({ environment: 'production' })
    await expect(raiseHeldDgiE66SweepAlarms(sweep, '2026-12-12T10:00:00Z')).resolves.toEqual({ raised: 2, resolved: 0, failedWrites: 0 })
    expect(io.alarmCalls.map((c) => [c.name, c.args.p_company_id, c.args.p_environment, c.args.p_alarm_kind, c.args.p_alarm_key, c.args.p_severity])).toEqual([
      ['gridex_raise_ediel_drift_alarm_v1', A, 'production', 'held_dgi_e66_sweep', 'ediel_automation_actor_unavailable', 'critical'],
      ['gridex_raise_ediel_drift_alarm_v1', B, 'production', 'held_dgi_e66_sweep', 'ediel_automation_actor_unavailable', 'critical'],
    ])
  })

  it('ett fullständigt svep utan problem stänger svepets öppna larm', async () => {
    const sweep = await sweepHeldDgiE66({ environment: 'production' })
    expect(sweep.status).toBe('done')
    await expect(raiseHeldDgiE66SweepAlarms(sweep, '2026-12-12T10:00:00Z')).resolves.toEqual({ raised: 0, resolved: 2, failedWrites: 0 })
    expect(io.alarmCalls).toEqual([{ name: 'gridex_resolve_ediel_drift_alarms_v1',
      args: { p_environment: 'production', p_alarm_kind: 'held_dgi_e66_sweep', p_active_keys: [], p_resolved_at: '2026-12-12T10:00:00Z' } }])
  })

  it('misslyckade larmskrivningar räknas och kastar aldrig', async () => {
    io.alarmError = true
    io.process.mockRejectedValueOnce(new Error('ediel_tenant_actor_forbidden'))
    const sweep = await sweepHeldDgiE66({ environment: 'production' })
    await expect(raiseHeldDgiE66SweepAlarms(sweep)).resolves.toEqual({ raised: 0, resolved: 0, failedWrites: 1 })
  })

  it('ett läsfel i ett bolag avbryter inte svepet för övriga bolag', async () => {
    io.readError = 'ediel_messages'; io.readErrorCompany = A
    const result = await sweepHeldDgiE66({ environment: 'production' })
    expect(result).toMatchObject({ status: 'failed', reason: 'held_dgi_e66_discovery_failed', companyIssues: [{ companyId: A, reason: 'held_dgi_e66_discovery_failed' }] })
    expect(result.runs.map((r) => [r.companyId, r.result.reprocessed])).toEqual([[B, [uid(20)]]])
    // Ett ofullständigt svep stänger inga larm.
    await expect(raiseHeldDgiE66SweepAlarms(result)).resolves.toMatchObject({ raised: 1, resolved: 0 })
  })

  it('en E66 som även täcks av ett uppdrag som fortfarande väntar bearbetas inte om, varje körning', async () => {
    io.tables.ediel_service_assignments.push(assignment(102, A, 'held')) // väntar och täcker samma objekt som uppdrag 100
    for (let run = 0; run < 2; run++) {
      const result = await sweepHeldDgiE66({ environment: 'production' })
      expect(result.status).toBe('done')
      // Första körningen besvarar B:s E66; A:s överlappande E66 rörs aldrig.
      expect(result.runs.map((r) => r.companyId)).toEqual(run === 0 ? [B] : [])
    }
    expect(io.process.mock.calls.map(([p]) => p.edielMessageId)).toEqual([uid(20)])
  })

  it('en föräldralös E66 bakom många väntande-täckta hanteras ändå (de fyller aldrig fönstret)', async () => {
    io.tables.ediel_service_assignments = [assignment(100, A, 'active'), assignment(102, A, 'held'), assignment(103, A, 'active', '735999999999999994')]
    const stamp = (n: number) => `2026-02-03T${String(Math.floor(n / 3600)).padStart(2, '0')}:${String(Math.floor(n / 60) % 60).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}.000000+00:00`
    io.tables.ediel_messages = Array.from({ length: 450 }, (_, n) => held(1000 + n, A, '735999999999999991', { created_at: stamp(n) }))
    io.tables.ediel_messages.push(held(5000, A, '735999999999999994', { created_at: stamp(460) }))
    const result = await sweepHeldDgiE66({ environment: 'production', messageLimit: 5 })
    expect(result).toMatchObject({ status: 'done', heldFound: 451, companyIssues: [] })
    expect(result.runs.map((r) => [r.assignmentId, r.result.reprocessed])).toEqual([[uid(103), [uid(5000)]]])
    expect(io.process.mock.calls.map(([p]) => p.edielMessageId)).toEqual([uid(5000)])
  })

  it('ett avskuret meddelandefönster ger partial med larm, aldrig done, och stänger inga larm', async () => {
    io.tables.ediel_messages.push(held(13, A), held(14, A))
    const result = await sweepHeldDgiE66({ environment: 'production', messageLimit: 1 })
    expect(result).toMatchObject({ status: 'partial', reason: 'held_dgi_e66_sweep_budget_exhausted', companyIssues: [{ companyId: A, reason: 'held_dgi_e66_sweep_budget_exhausted' }] })
    await expect(raiseHeldDgiE66SweepAlarms(result, '2026-12-12T10:00:00Z')).resolves.toEqual({ raised: 1, resolved: 0, failedWrites: 0 })
    expect(io.alarmCalls.map((c) => [c.name, c.args.p_company_id, c.args.p_alarm_key, c.args.p_severity])).toEqual([
      ['gridex_raise_ediel_drift_alarm_v1', A, 'held_dgi_e66_sweep_budget_exhausted', 'warning']])
  })

  it('en avskuren uppdragsläsning (gränsen 200) ger partial, aldrig done', async () => {
    io.tables.ediel_service_assignments.push(...Array.from({ length: 200 }, (_, n) => assignment(10000 + n, A, 'ended', `73599999999${String(n).padStart(7, '0')}`)))
    const result = await sweepHeldDgiE66({ environment: 'production' })
    expect(result.status).toBe('partial')
    expect(result.companyIssues).toContainEqual({ companyId: A, reason: 'held_dgi_e66_sweep_budget_exhausted' })
  })

  it('svepets tidsgräns gäller inne i ombearbetningen: ett uppdrag med många E66 stannar som incomplete', async () => {
    io.tables.ediel_messages = Array.from({ length: 40 }, (_, n) => held(2000 + n, A, '735999999999999991', { created_at: `2026-02-03T00:00:${String(n).padStart(2, '0')}.000000+00:00` }))
    let clock = 0
    io.process.mockImplementation(async ({ edielMessageId }: { edielMessageId: string }) => { clock += 10; settle(edielMessageId); return { processed: true } })
    const result = await sweepHeldDgiE66({ environment: 'production', deadlineMs: 30, now: () => clock })
    expect(result.status).toBe('partial')
    expect(result.runs).toHaveLength(1)
    expect(result.runs[0].result).toMatchObject({ status: 'incomplete' })
    expect(result.runs[0].result.reprocessed).toHaveLength(3)
    expect(io.locks.size).toBe(0)
  })
})
