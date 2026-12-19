// ediel-defect: G2-DGI-HOLD (ägarbeslut M-06), samtidighet
// De två UTILTS-åtgärderna i app/admin/ediel/actions.part-4.ts som anropar
// processInboundUtiltsMessage direkt tar samma per-meddelande-claim som ombearbetningen efter
// ett uppdragsbeslut när meddelandet är en hållen DGI-E66; andra meddelanden körs som förut.
// Claimet är den riktiga withHeldDgiE66Claim över automation_locks-RPC:erna. Syntetiska data.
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
  access: vi.fn(), scoped: vi.fn(), process: vi.fn(), event: vi.fn(), register: vi.fn(), revalidateRelated: vi.fn(),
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
vi.mock('@/lib/ediel/flows/utiltsDataRequest', () => ({ processInboundUtiltsMessage: io.process }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: io.event, createEdielTestRun: vi.fn(), updateEdielMessageStatus: vi.fn() }))
vi.mock('@/lib/ediel/core/kernel', () => ({ registerInboundCanonicalMessage: io.register, resolveCanonicalOutboundContext: vi.fn() }))
vi.mock('@/lib/ediel/utilts', () => ({ buildInboundUtiltsMessageInput: (input: Row) => input }))
vi.mock('@/app/admin/ediel/actions.part-1', () => ({
  formNumber: () => null,
  formString: (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null,
  getProdatDraftBuilder: vi.fn(), parseEdielTestRoleCode: vi.fn(), parseEdielTestSuite: vi.fn(),
  requireScopedEdielMessageForAction: io.scoped, revalidateEdiel: vi.fn(), revalidateRelatedMessage: io.revalidateRelated,
}))
for (const name of ['@/lib/admin/guards', '@/lib/ediel/ack', '@/lib/ediel/flows/shared', '@/lib/ediel/orchestrator', '@/lib/ediel/portalTestCustomer',
  '@/lib/ediel/prodat', '@/lib/ediel/safeApplyReview', '@/lib/ediel/testing/selftest', '@/lib/ediel/utiltsEngine', '@/lib/masterdata/db',
  '@/lib/operations/db', '@/lib/tenant/governance', '@/lib/tenant/scope', '@/lib/ediel/flows/receivedProdatStructuralAcks',
  '@/lib/ediel/inbound/businessAckMessages', '@/lib/ediel/rulebook/utiltsAckPolicy']) vi.doMock(name, () => ({}))

const COMPANY = '11111111-1111-4111-8111-111111111111'
const ACTOR = '22222222-2222-4222-8222-222222222222'
const SOURCE = '33333333-3333-4333-8333-333333333333'
const pendingApproval = { utiltsRuntime: { validation: { issues: [{ code: 'UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL' }] } } }
const source = (validation_report: Row = pendingApproval): Row => ({ id: SOURCE, company_id: COMPANY, environment: 'production', direction: 'inbound',
  message_family: 'UTILTS', message_code: 'E66', validation_report })
const billingForm = () => { const f = new FormData(); f.set('edielMessageId', SOURCE); return f }
const registerForm = () => { const f = new FormData(); f.set('messageCode', 'E66'); f.set('externalReference', 'SYNTHETIC'); f.set('transactionReference', 'T1'); return f }

let actions: typeof import('@/app/admin/ediel/actions.part-4')
let reprocess: typeof import('@/lib/ediel/services/heldDgiE66Reprocess')
let message: Row

beforeEach(async () => {
  vi.clearAllMocks()
  locks.held.clear(); locks.calls.length = 0
  message = source()
  io.access.mockResolvedValue({ userId: ACTOR, companyId: COMPANY })
  io.scoped.mockImplementation(async (id: string) => (id === SOURCE ? message : null))
  io.register.mockImplementation(async () => message)
  io.event.mockResolvedValue({ id: 'event' })
  io.process.mockResolvedValue({ message })
  actions ??= await import('@/app/admin/ediel/actions.part-4')
  reprocess ??= await import('@/lib/ediel/services/heldDgiE66Reprocess')
})

const holdClaim = () => {
  let release!: () => void
  const gate = new Promise<void>((done) => { release = done })
  const claim = reprocess.withHeldDgiE66Claim({ companyId: COMPANY, messageId: SOURCE, run: () => gate })
  return { release: async () => { release(); await claim } }
}
const tick = () => new Promise((done) => setTimeout(done, 0))

it.each(['processEdielUtiltsBillingAction', 'registerInboundUtiltsAction'] as const)('%s processes a held DGI-E66 under its company-scoped claim and releases it', async (name) => {
  io.process.mockImplementation(async () => {
    expect([...locks.held.keys()]).toEqual([reprocess.heldDgiE66ClaimKey(COMPANY, SOURCE)])
    return { message }
  })
  const run = name === 'processEdielUtiltsBillingAction' ? actions.processEdielUtiltsBillingAction(billingForm()) : actions.registerInboundUtiltsAction(registerForm())
  await expect(run).resolves.toEqual({ status: 'processed' })
  expect(io.process).toHaveBeenCalledExactlyOnceWith({ actorUserId: ACTOR, edielMessageId: SOURCE })
  expect(locks.calls.filter((c) => c.name === 'gridex_acquire_automation_lock').map((c) => [c.args.p_lock_key, c.args.p_company_id]))
    .toEqual([[reprocess.heldDgiE66ClaimKey(COMPANY, SOURCE), COMPANY]])
  expect(locks.held.size).toBe(0)
})

it.each(['processEdielUtiltsBillingAction', 'registerInboundUtiltsAction'] as const)('%s does not process a held DGI-E66 while the reprocess holds its claim', async (name) => {
  const claim = holdClaim(); await tick()
  const run = name === 'processEdielUtiltsBillingAction' ? actions.processEdielUtiltsBillingAction(billingForm()) : actions.registerInboundUtiltsAction(registerForm())
  await expect(run).resolves.toEqual({ status: 'reprocess_in_progress' })
  expect(io.process).not.toHaveBeenCalled()
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({ edielMessageId: SOURCE, eventType: 'manual_note', eventStatus: 'info',
    payload: { phase: 'dgi_e66_assignment_decision_reprocess_in_progress' } }))
  await claim.release()
})

it('while the billing action processes a held DGI-E66 the reprocess cannot claim it', async () => {
  let release!: () => void
  const gate = new Promise<void>((done) => { release = done })
  io.process.mockImplementation(async () => { await gate; return { message } })
  const action = actions.processEdielUtiltsBillingAction(billingForm())
  await tick()
  const run = vi.fn()
  await expect(reprocess.withHeldDgiE66Claim({ companyId: COMPANY, messageId: SOURCE, run })).resolves.toEqual({ claimed: false })
  expect(run).not.toHaveBeenCalled()
  release()
  await expect(action).resolves.toEqual({ status: 'processed' })
})

it.each(['processEdielUtiltsBillingAction', 'registerInboundUtiltsAction'] as const)('%s runs other messages as before, without a claim', async (name) => {
  message = source({})
  const run = name === 'processEdielUtiltsBillingAction' ? actions.processEdielUtiltsBillingAction(billingForm()) : actions.registerInboundUtiltsAction(registerForm())
  await expect(run).resolves.toEqual({ status: 'processed' })
  expect(io.process).toHaveBeenCalledExactlyOnceWith({ actorUserId: ACTOR, edielMessageId: SOURCE })
  expect(locks.calls).toEqual([])
})

it('the billing action reads the message through the tenant-scoped action guard', async () => {
  io.scoped.mockRejectedValueOnce(new Error('company_access_denied'))
  await expect(actions.processEdielUtiltsBillingAction(billingForm())).rejects.toThrow('company_access_denied')
  expect(io.process).not.toHaveBeenCalled()
  expect(locks.calls).toEqual([])
})

it.each(['processEdielUtiltsBillingAction', 'registerInboundUtiltsAction'] as const)('%s does not process a held DGI-E66 the scheduled reprocess answered just before the claim', async (name) => {
  // The tenant-scoped re-read under the claim sees the answered message.
  const settled = source({ utiltsRuntime: { validation: { issues: [{ code: 'UTILTS_DGI_PERIOD_NOT_ASSIGNED' }] } } })
  if (name === 'processEdielUtiltsBillingAction') io.scoped.mockResolvedValueOnce(source()).mockResolvedValueOnce(settled)
  else io.scoped.mockResolvedValueOnce(settled)
  const run = name === 'processEdielUtiltsBillingAction' ? actions.processEdielUtiltsBillingAction(billingForm()) : actions.registerInboundUtiltsAction(registerForm())
  await expect(run).resolves.toEqual({ status: 'already_settled' })
  expect(io.process).not.toHaveBeenCalled()
  expect(io.scoped).toHaveBeenLastCalledWith(SOURCE, { userId: ACTOR, companyId: COMPANY })
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({ edielMessageId: SOURCE, eventStatus: 'info',
    payload: { phase: 'dgi_e66_assignment_decision_reprocess_already_settled' } }))
  expect(locks.held.size).toBe(0)
})

// Steg 8 (PR-F): the claimed UTILTS actions read the final decision of their own
// invocation. The real flow carries UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL into
// that decision (ediel-s8-utilts-operator-final-decision.test.ts); here the flow
// is mocked and returns a result with that decision attached for this source.
const pendingDecision = { issues: [{ code: 'UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL' }] } as unknown as import('@/lib/ediel/core/runtimeDecision').CanonicalRuntimeDecision
const stillPendingNote = expect.objectContaining({ edielMessageId: SOURCE, eventType: 'manual_note',
  payload: { phase: 'dgi_e66_manual_utilts_still_pending', source: 'final_decision', issue: 'UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL' } })
it.each(['processEdielUtiltsBillingAction', 'registerInboundUtiltsAction'] as const)('%s under its claim writes the note when the final decision is still pending', async (name) => {
  const { withUtiltsFinalDecision } = await import('@/lib/ediel/flows/utiltsFinalDecisionResult')
  io.process.mockImplementation(async () => withUtiltsFinalDecision({ message }, pendingDecision, { companyId: COMPANY, messageId: SOURCE }))
  const run = name === 'processEdielUtiltsBillingAction' ? actions.processEdielUtiltsBillingAction(billingForm()) : actions.registerInboundUtiltsAction(registerForm())
  await expect(run).resolves.toEqual({ status: 'processed' })
  expect(io.event).toHaveBeenCalledWith(stillPendingNote)
  expect(locks.held.size).toBe(0)
})
it.each(['processEdielUtiltsBillingAction', 'registerInboundUtiltsAction'] as const)('%s without a claim (not held) writes no note', async (name) => {
  const { withUtiltsFinalDecision } = await import('@/lib/ediel/flows/utiltsFinalDecisionResult')
  message = source({})
  io.process.mockImplementation(async () => withUtiltsFinalDecision({ message }, pendingDecision, { companyId: COMPANY, messageId: SOURCE }))
  const run = name === 'processEdielUtiltsBillingAction' ? actions.processEdielUtiltsBillingAction(billingForm()) : actions.registerInboundUtiltsAction(registerForm())
  await expect(run).resolves.toEqual({ status: 'processed' })
  expect(io.event).not.toHaveBeenCalledWith(stillPendingNote)
  expect(locks.calls).toEqual([])
})
