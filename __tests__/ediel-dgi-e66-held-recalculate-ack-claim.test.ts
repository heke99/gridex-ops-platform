// ediel-defect: G2-DGI-HOLD (ägarbeslut M-06), samtidighet
// "Räkna om inbound ACK" (rerun_inbound_runtime_decision, app/admin/ediel/actions.part-2.ts) tar för
// en hållen DGI-E66 samma per-meddelande-claim som ombearbetningen efter ett uppdragsbeslut, läser om
// meddelandet bolagsbundet under claimet och kör bara om det fortfarande hålls. Andra meddelanden
// körs som förut. Den riktiga withHeldDgiE66Claim körs över automation_locks-RPC:erna. Syntetiska data.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>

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

// These actions use the real claim helper, but must never trigger the
// separate assignment replay path or load its inbound processing graph.
const replay = vi.hoisted(() => vi.fn(() => { throw new Error('unexpected assignment replay') }))
vi.mock('@/lib/ediel/operationalBridge', () => ({ processEdielOperationalMessage: replay }))
afterEach(() => { expect(replay).not.toHaveBeenCalled() })

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: locks.rpc, from: () => { throw new Error('unexpected table read') } } }))
vi.mock('@/lib/ediel/actionAccess', () => ({ requireEdielWriteActionAccess: io.access, requireEdielSendActionAccess: io.access }))
vi.mock('@/lib/ediel/flows/inboundProcessing', () => ({ processInboundEdielMessage: io.process }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: io.event }))
vi.mock('@/lib/ediel/inbound/businessAckMessages', () => ({ listBusinessAckMessagesForSource: io.listAcks }))
vi.mock('@/app/admin/ediel/actions.part-1', () => ({
  formString: (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null,
  requireScopedEdielMessageForAction: io.scoped, revalidateEdiel: io.revalidate, revalidateRelatedMessage: io.revalidateRelated,
}))
for (const name of ['@/lib/admin/guards', '@/lib/ediel/actorTestingEngine', '@/lib/ediel/core/ackPreflight', '@/lib/ediel/fileEngine', '@/lib/ediel/orchestrator', '@/lib/ediel/systemTestPackages', '@/lib/ediel/systemTestSettings', '@/lib/ediel/testing/agtEngine', '@/lib/ediel/testing/agtRunMetadata', '@/lib/ediel/testing/agtRuntime', '@/lib/ediel/testing/tgtAutopilot', '@/lib/ediel/testing/tgtEdifact', '@/lib/ediel/testing/tgtRegistry', '@/lib/ediel/testing/tgtTestDataStore', '@/lib/inbound-mail/runDurableE66', '@/lib/tenant/governance', '@/lib/tenant/liveAccess', '@/lib/tenant/scope', 'next/navigation', '@/lib/ediel/core/kernel', '@/lib/ediel/services/authorization', '@/lib/ediel/testing/negativeFixtureAuthority', '@/lib/ediel/testing/positiveFixtureAuthority', '@/lib/ediel/testing/tgtCanonicalDraftRoute', '@/lib/ediel/testing/tgtCustomerLifeEventSource', '@/lib/ediel/testing/tgtDateEventContext', '@/lib/ediel/testing/tgtDateEventSource', '@/lib/ediel/testing/tgtEdifact.part-4', '@/lib/ediel/testing/tgtRegisterFacts', '@/lib/ediel/testing/tgtReportingPermissionContext', '@/lib/ediel/testing/tgtReportingPermissionDraft', '@/lib/ediel/testing/tgtTestData']) vi.doMock(name, () => ({}))

const COMPANY = '11111111-1111-4111-8111-111111111111'
const ACTOR = '22222222-2222-4222-8222-222222222222'
const SOURCE = '33333333-3333-4333-8333-333333333333'
const pendingApproval = { utiltsRuntime: { validation: { issues: [{ code: 'UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL' }] } } }
const answered = { utiltsRuntime: { validation: { issues: [{ code: 'UTILTS_DGI_PERIOD_NOT_ASSIGNED' }] } } }
const source = (validation_report: Row = pendingApproval): Row => ({ id: SOURCE, company_id: COMPANY, environment: 'production', direction: 'inbound',
  message_family: 'UTILTS', message_code: 'E66', inbound_email_message_id: null, validation_report })
const form = () => { const f = new FormData(); f.set('edielMessageId', SOURCE); return f }
const tick = () => new Promise((done) => setTimeout(done, 0))

let actions: typeof import('@/app/admin/ediel/actions.part-2')
let reprocess: typeof import('@/lib/ediel/services/heldDgiE66Reprocess')

beforeEach(async () => {
  vi.clearAllMocks()
  locks.held.clear(); locks.calls.length = 0
  io.access.mockResolvedValue({ userId: ACTOR, companyId: COMPANY })
  io.scoped.mockResolvedValue(source())
  io.event.mockResolvedValue({ id: 'event' })
  io.listAcks.mockResolvedValue([])
  io.process.mockResolvedValue(source(answered))
  actions ??= await import('@/app/admin/ediel/actions.part-2')
  reprocess ??= await import('@/lib/ediel/services/heldDgiE66Reprocess')
})

it('a held DGI-E66 is recalculated under its company-scoped claim after a scoped re-read, and the claim is released', async () => {
  io.process.mockImplementation(async () => {
    expect([...locks.held.keys()]).toEqual([reprocess.heldDgiE66ClaimKey(COMPANY, SOURCE)])
    return source(answered)
  })
  await expect(actions.recalculateInboundAckAction(form())).resolves.toBeUndefined()
  expect(io.process).toHaveBeenCalledExactlyOnceWith({ actorUserId: ACTOR, edielMessageId: SOURCE })
  expect(io.scoped).toHaveBeenCalledTimes(2)
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ result: 'runtime_completed' }) }))
  expect(locks.held.size).toBe(0)
})

it('while the scheduled reprocess holds the claim the recalculation does not run', async () => {
  let release!: () => void
  const gate = new Promise<void>((done) => { release = done })
  const scheduled = reprocess.withHeldDgiE66Claim({ companyId: COMPANY, messageId: SOURCE, run: () => gate })
  await tick()
  await expect(actions.recalculateInboundAckAction(form())).resolves.toBeUndefined()
  expect(io.process).not.toHaveBeenCalled()
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({ edielMessageId: SOURCE, eventStatus: 'info',
    payload: { recalculationAction: 'rerun_inbound_runtime_decision', phase: 'dgi_e66_assignment_decision_reprocess_in_progress' } }))
  release(); await scheduled
})

it('when the scheduled reprocess answered the E66 just before the claim, the recalculation does not run', async () => {
  io.scoped.mockResolvedValueOnce(source()).mockResolvedValueOnce(source(answered))
  await expect(actions.recalculateInboundAckAction(form())).resolves.toBeUndefined()
  expect(io.process).not.toHaveBeenCalled()
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({ edielMessageId: SOURCE, eventStatus: 'info',
    payload: { recalculationAction: 'rerun_inbound_runtime_decision', phase: 'dgi_e66_assignment_decision_reprocess_already_settled' } }))
  expect(locks.held.size).toBe(0)
})

it('a message that is not held for assignment approval is recalculated as before, without a claim', async () => {
  io.scoped.mockResolvedValue(source(answered))
  await actions.recalculateInboundAckAction(form())
  expect(io.process).toHaveBeenCalledExactlyOnceWith({ actorUserId: ACTOR, edielMessageId: SOURCE })
  expect(io.scoped).toHaveBeenCalledTimes(1)
  expect(locks.calls).toEqual([])
})
