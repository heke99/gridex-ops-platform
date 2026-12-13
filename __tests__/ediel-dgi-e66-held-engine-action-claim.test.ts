// ediel-defect: G2-DGI-HOLD (ägarbeslut M-06), samtidighet
// "Kör UTILTS engine" på en hållen DGI-E66 tar samma per-meddelande-claim som den schemalagda
// ombearbetningen efter ett uppdragsbeslut, så de två aldrig bearbetar samma E66 samtidigt
// (ingen dubbel UTILTS-ERR E50). Andra meddelanden körs som förut, utan claim.
// Mocks följer __tests__/reality-f107-utilts-resume-action-report.test.ts. Syntetiska data.
import { beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>

const db = vi.hoisted(() => {
  const state = { messages: [] as Row[] }
  const from = (table: string) => {
    const filters: [string, unknown][] = []
    const q: Record<string, unknown> = {}
    q.select = () => q
    q.limit = () => q
    q.eq = (column: string, value: unknown) => { filters.push([column, value]); return q }
    q.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => {
      const data = (table === 'ediel_messages' ? state.messages : []).filter((row) => filters.every(([column, value]) => row[column] === value))
      return Promise.resolve({ data: structuredClone(data), error: null }).then(resolve, reject)
    }
    return q
  }
  return { state, from }
})

// automation_locks enligt gridex_acquire_automation_lock / gridex_release_automation_lock.
const locks = vi.hoisted(() => {
  const held = new Map<string, unknown>()
  const calls: Array<{ name: string; args: Record<string, unknown> }> = []
  const rpc = async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args })
    const key = String(args.p_lock_key)
    if (name === 'gridex_acquire_automation_lock') {
      if (held.has(key)) return { data: false, error: null }
      held.set(key, args.p_lock_token); return { data: true, error: null }
    }
    if (name === 'gridex_release_automation_lock') {
      const own = held.get(key) === args.p_lock_token
      if (own) held.delete(key)
      return { data: own, error: null }
    }
    throw new Error(`undeclared rpc ${name}`)
  }
  return { held, calls, rpc }
})

const io = vi.hoisted(() => ({
  access: vi.fn(), scoped: vi.fn(), process: vi.fn(), event: vi.fn(), listAcks: vi.fn(), revalidate: vi.fn(), revalidateRelated: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: db.from, rpc: locks.rpc } }))
vi.mock('@/lib/ediel/actionAccess', () => ({ requireEdielWriteActionAccess: io.access, requireEdielSendActionAccess: io.access }))
vi.mock('@/lib/ediel/operationalBridge', () => ({ processEdielOperationalMessage: io.process }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: io.event }))
vi.mock('@/lib/ediel/inbound/businessAckMessages', () => ({ listBusinessAckMessagesForSource: io.listAcks }))
vi.mock('@/app/admin/ediel/actions.part-1', () => ({
  formString: (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null,
  isPostgresUniqueViolation: (error: unknown) => Boolean(error && typeof error === 'object' && (error as { code?: unknown }).code === '23505'),
  requireScopedEdielMessageForAction: io.scoped,
  revalidateEdiel: io.revalidate,
  revalidateRelatedMessage: io.revalidateRelated,
}))
vi.mock('@/app/admin/ediel/actions.part-2', () => ({
  isActiveEdielAckMessage: () => true, isOperationalAckMessage: () => true, isUtiltsErrAckMessage: () => false,
}))
vi.mock('@/app/admin/ediel/actions.part-4', () => ({}))
vi.mock('@/lib/ediel/prodat/prodatEnergyProduct', () => ({}))
vi.mock('@/lib/ediel/testing/utiltsAckOverrides', () => ({}))
vi.mock('@/lib/ediel/orchestrator', () => ({}))
vi.mock('@/lib/ediel/ack', () => ({}))
vi.mock('@/lib/ediel/utiltsEngine', () => ({}))
vi.mock('@/lib/ediel/testing/ackDecisionEngine', () => ({}))
vi.mock('@/lib/ediel/core/ackPreflight', () => ({}))
vi.mock('@/lib/ediel/prodat/prodatPriorPermissionFlow', () => ({}))
vi.mock('@/lib/ediel/prodat/loadPriorPermissionFlow', () => ({}))
vi.mock('@/lib/ediel/testing/prodatPermissionEngine', () => ({}))
vi.mock('@/lib/ediel/testing/aperakErrorRuleRegistry', () => ({}))
vi.mock('@/lib/ediel/operationalVerification', () => ({}))

import { runEdielOperationalMessageAction } from '@/app/admin/ediel/actions.part-3'
import { heldDgiE66ClaimKey, withHeldDgiE66Claim } from '@/lib/ediel/services/heldDgiE66Reprocess'

const COMPANY = '11111111-1111-4111-8111-111111111111'
const ACTOR = '22222222-2222-4222-8222-222222222222'
const SOURCE = '33333333-3333-4333-8333-333333333333'
const pendingApproval = { utiltsRuntime: { validation: { issues: [{ code: 'UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL' }] } } }
const source = (validation_report: Row = pendingApproval): Row => ({ id: SOURCE, company_id: COMPANY, environment: 'production', direction: 'inbound',
  message_family: 'UTILTS', message_code: 'E66', validation_report })
const form = () => { const f = new FormData(); f.set('edielMessageId', SOURCE); return f }
const lockCalls = (name: string) => locks.calls.filter((c) => c.name === name)

beforeEach(() => {
  vi.clearAllMocks()
  locks.held.clear(); locks.calls.length = 0
  db.state.messages = [source()]
  io.access.mockResolvedValue({ userId: ACTOR, companyId: COMPANY })
  io.scoped.mockImplementation(async (id: string) => db.state.messages.find((m) => m.id === id))
  io.event.mockResolvedValue({ id: 'event' })
  io.listAcks.mockResolvedValue([])
  io.process.mockResolvedValue(source({}))
})

it('a held DGI-E66 is processed by the engine under its company-scoped claim, which is released afterwards', async () => {
  io.process.mockImplementation(async () => {
    expect([...locks.held.keys()]).toEqual([heldDgiE66ClaimKey(COMPANY, SOURCE)])
    return source({})
  })
  await expect(runEdielOperationalMessageAction(form())).resolves.toEqual({ status: 'processed' })
  expect(io.process).toHaveBeenCalledExactlyOnceWith({ actorUserId: ACTOR, edielMessageId: SOURCE })
  expect(lockCalls('gridex_acquire_automation_lock').map((c) => [c.args.p_lock_key, c.args.p_company_id])).toEqual([[heldDgiE66ClaimKey(COMPANY, SOURCE), COMPANY]])
  expect(locks.held.size).toBe(0)
})

it('while the scheduled reprocess holds the claim the engine does not process the same E66', async () => {
  let release!: () => void
  const gate = new Promise<void>((done) => { release = done })
  const scheduled = withHeldDgiE66Claim({ companyId: COMPANY, messageId: SOURCE, run: () => gate })
  await new Promise((done) => setTimeout(done, 0))
  await expect(runEdielOperationalMessageAction(form())).resolves.toEqual({ status: 'reprocess_in_progress' })
  expect(io.process).not.toHaveBeenCalled()
  expect(io.listAcks).not.toHaveBeenCalled()
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({ edielMessageId: SOURCE, eventType: 'manual_note', eventStatus: 'info',
    payload: expect.objectContaining({ phase: 'dgi_e66_assignment_decision_reprocess_in_progress' }) }))
  release(); await scheduled
  // Once the claim is released the engine can run again (its reply guard still applies).
  await expect(runEdielOperationalMessageAction(form())).resolves.toEqual({ status: 'processed' })
  expect(io.process).toHaveBeenCalledTimes(1)
})

it('while the engine holds the claim the scheduled reprocess cannot claim the same E66', async () => {
  let release!: () => void
  const gate = new Promise<void>((done) => { release = done })
  io.process.mockImplementation(async () => { await gate; return source({}) })
  const engine = runEdielOperationalMessageAction(form())
  await new Promise((done) => setTimeout(done, 0))
  const run = vi.fn()
  await expect(withHeldDgiE66Claim({ companyId: COMPANY, messageId: SOURCE, run })).resolves.toEqual({ claimed: false })
  expect(run).not.toHaveBeenCalled()
  release()
  await expect(engine).resolves.toEqual({ status: 'processed' })
})

it('a message that is not held for assignment approval runs as before, without a claim', async () => {
  db.state.messages = [source({})]
  await expect(runEdielOperationalMessageAction(form())).resolves.toEqual({ status: 'processed' })
  expect(locks.calls).toEqual([])
})

it('when the scheduled reprocess answered the E66 just before the claim, the engine does not process it again', async () => {
  // First read: still held. Re-read under the claim: after() has just answered it.
  io.scoped.mockResolvedValueOnce(source()).mockResolvedValueOnce(source({ utiltsRuntime: { validation: { issues: [{ code: 'UTILTS_DGI_PERIOD_NOT_ASSIGNED' }] } } }))
  await expect(runEdielOperationalMessageAction(form())).resolves.toEqual({ status: 'already_settled' })
  expect(io.process).not.toHaveBeenCalled()
  expect(io.listAcks).not.toHaveBeenCalled()
  expect(io.scoped).toHaveBeenCalledTimes(2)
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({ edielMessageId: SOURCE, eventStatus: 'info',
    payload: { phase: 'dgi_e66_assignment_decision_reprocess_already_settled' } }))
  expect(locks.held.size).toBe(0)
})

// Steg 8 (PR-F): the claimed engine action reads the final decision of its own
// invocation. The real flow carries UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL into
// that decision (ediel-s8-utilts-operator-final-decision.test.ts); here the bridge
// is mocked and returns a result with that decision attached for this source.
const pendingDecision = { issues: [{ code: 'UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL' }] } as unknown as import('@/lib/ediel/core/runtimeDecision').CanonicalRuntimeDecision
const stillPendingNote = expect.objectContaining({ edielMessageId: SOURCE, eventType: 'manual_note',
  payload: { phase: 'dgi_e66_engine_action_still_pending', source: 'final_decision', issue: 'UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL' } })
it('a claimed engine run whose final decision is still pending approval writes the note', async () => {
  const { withUtiltsFinalDecision } = await import('@/lib/ediel/flows/utiltsFinalDecisionResult')
  io.process.mockImplementation(async () => withUtiltsFinalDecision({ processed: true }, pendingDecision, { companyId: COMPANY, messageId: SOURCE }))
  await expect(runEdielOperationalMessageAction(form())).resolves.toEqual({ status: 'processed' })
  expect(io.event).toHaveBeenCalledWith(stillPendingNote)
  expect(locks.held.size).toBe(0)
})
it('an unclaimed engine run (not held) writes no note even when its final decision carries the code', async () => {
  const { withUtiltsFinalDecision } = await import('@/lib/ediel/flows/utiltsFinalDecisionResult')
  db.state.messages = [source({})]
  io.process.mockImplementation(async () => withUtiltsFinalDecision({ processed: true }, pendingDecision, { companyId: COMPANY, messageId: SOURCE }))
  await expect(runEdielOperationalMessageAction(form())).resolves.toEqual({ status: 'processed' })
  expect(io.event).not.toHaveBeenCalledWith(stillPendingNote)
  expect(locks.calls).toEqual([])
})
it('a claimed engine run for another company\'s decision writes no note', async () => {
  const { withUtiltsFinalDecision } = await import('@/lib/ediel/flows/utiltsFinalDecisionResult')
  io.process.mockImplementation(async () => withUtiltsFinalDecision({ processed: true }, pendingDecision, { companyId: '99999999-9999-4999-8999-999999999999', messageId: SOURCE }))
  await expect(runEdielOperationalMessageAction(form())).resolves.toEqual({ status: 'processed' })
  expect(io.event).not.toHaveBeenCalledWith(stillPendingNote)
})
