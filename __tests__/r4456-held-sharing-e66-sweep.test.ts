// r4456: D43, M05
// Mätvärden som väntar på att en begäran om energidelning avgörs bearbetas om av driftcronens svep.
import { beforeEach, expect, it, vi } from 'vitest'

type Row = { id: string, company_id: string, environment: string, validation_report: unknown }
const io = vi.hoisted(() => ({ rpc: vi.fn(), process: vi.fn(), acquire: vi.fn(), companies: vi.fn(), actor: vi.fn(), rows: [] as Row[], broken: '' }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/tenant/activeCompanies', () => ({ listActiveCompanies: io.companies }))
vi.mock('@/lib/ediel/automationActor', () => ({ resolveConfiguredEdielAutomationActorId: io.actor }))
vi.mock('@/lib/ediel/operationalBridge', () => ({ processEdielOperationalMessage: io.process }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: vi.fn(async () => null) }))
vi.mock('@/lib/automation/locks', () => {
  class AutomationAlreadyRunningError extends Error {}
  return { AutomationAlreadyRunningError, acquireAutomationLock: io.acquire, releaseAutomationLock: vi.fn(async () => null) }
})
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: (company: string) => ({ from: () => ({ select: () => {
  const filters: [string, unknown][] = []
  const found = () => io.rows.filter(row => row.company_id === company && filters.every(([key, value]) => !(key in row) || row[key as keyof Row] === value))
  const chain = {
    eq: (key: string, value: unknown) => { filters.push([key, value]); return chain }, contains: () => chain, order: () => chain,
    limit: async () => io.broken === company ? { data: null, error: { message: 'x' } } : { data: found(), error: null },
    maybeSingle: async () => ({ data: found()[0] ?? null, error: null }),
  }
  return chain
} }) }) }))

import { sweepHeldSharingE66 } from '@/lib/ediel/services/heldSharingE66Sweep'
import { AutomationAlreadyRunningError } from '@/lib/automation/locks'
import { isHeldDgiE66PendingApproval } from '@/lib/ediel/services/heldDgiE66Reprocess'

const report = (code: string) => ({ utiltsRuntime: { validation: { issues: [{ code }] } } })
const held = (id: string, company_id = 'a', environment = 'test'): Row => ({ id, company_id, environment, validation_report: report('UTILTS_DGI_SHARING_PERMISSION_PENDING') })
const at = (iso: string) => ({ environment: 'test' as const, now: () => Date.parse(iso) })
const AFTER = at('2027-05-01T10:00:00Z')
const PENDING = 'ediel_periodic_reason_sharing_permission_pending'
let answers: Record<string, string | null>
beforeEach(() => {
  vi.clearAllMocks()
  io.rows = []; io.broken = ''; answers = {}
  io.companies.mockResolvedValue([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }])
  io.actor.mockResolvedValue('robot')
  io.acquire.mockResolvedValue({ lockKey: 'k', lockToken: 't' })
  io.rpc.mockImplementation(async (_name: string, args: { p_message_id: string }) => ({ data: { holdReason: answers[args.p_message_id] ?? null }, error: null }))
  io.process.mockImplementation(async ({ edielMessageId }: { edielMessageId: string }) => {
    io.rows = io.rows.map(row => row.id === edielMessageId ? { ...row, validation_report: {} } : row)
  })
})

it('bearbetar om det som är avgjort och lämnar det som fortfarande väntar', async () => {
  io.rows = [held('klar'), held('vantar'), held('annat-bolag', 'b'), held('produktion', 'a', 'production')]
  answers = { vantar: PENDING, 'annat-bolag': 'ediel_periodic_reason_object_not_assigned' }
  expect(await sweepHeldSharingE66(AFTER)).toEqual({ environment: 'test', heldFound: 3, reprocessed: ['klar', 'annat-bolag'], companyIssues: [] })
  expect(io.process.mock.calls.map(([call]) => call)).toEqual([{ actorUserId: 'robot', edielMessageId: 'klar' }, { actorUserId: 'robot', edielMessageId: 'annat-bolag' }])
  expect(io.rpc.mock.calls.map(([, args]) => args.p_company_id)).toEqual(['a', 'a', 'b'])
  // Nästa körning rör dem inte igen.
  await sweepHeldSharingE66(AFTER)
  expect(io.process).toHaveBeenCalledTimes(2)
})

it.each([['2027-03-31T21:59:59.999Z', 0], ['2027-03-31T22:00:00Z', 1]])('börjar vid svensk midnatt den 1 april (%s)', async (now, runs) => {
  io.rows = [held('klar')]
  await sweepHeldSharingE66(at(now))
  expect(io.process).toHaveBeenCalledTimes(runs)
  expect(io.companies).toHaveBeenCalledTimes(runs)
})

it('bearbetar aldrig samma meddelande två gånger samtidigt', async () => {
  io.rows = [held('klar')]
  io.acquire.mockRejectedValueOnce(new AutomationAlreadyRunningError('k'))
  expect((await sweepHeldSharingE66(AFTER)).reprocessed).toEqual([])
  io.acquire.mockImplementationOnce(async () => { io.rows = [{ ...held('klar'), validation_report: {} }]; return { lockKey: 'k', lockToken: 't' } })
  expect((await sweepHeldSharingE66(AFTER)).reprocessed).toEqual([])
  expect(io.process).not.toHaveBeenCalled()
  expect(isHeldDgiE66PendingApproval(held('x'))).toBe(true)
  expect(isHeldDgiE66PendingApproval({ validation_report: report('ANNAT') })).toBe(false)
})

it('ett fel stoppar inte de andra och syns per bolag', async () => {
  io.rows = [held('fel'), held('klar'), held('b1', 'b')]
  io.broken = 'b'
  io.process.mockRejectedValueOnce(new Error('x'))
  expect(await sweepHeldSharingE66(AFTER)).toMatchObject({ reprocessed: ['klar'], companyIssues: [
    { companyId: 'a', reason: 'held_dgi_e66_reprocess_failed', messageIds: ['fel'] }, { companyId: 'b', reason: 'held_dgi_e66_discovery_failed' }] })
})

it('säger till när automationens användare, tiden eller bolagen saknas', async () => {
  io.rows = [held('klar')]
  io.actor.mockRejectedValueOnce(new Error('x'))
  expect((await sweepHeldSharingE66(AFTER)).companyIssues).toEqual([{ companyId: 'a', reason: 'ediel_automation_actor_unavailable' }])
  expect((await sweepHeldSharingE66({ ...AFTER, deadlineMs: AFTER.now() })).companyIssues).toEqual([{ companyId: 'a', reason: 'held_dgi_e66_sweep_budget_exhausted' }])
  io.companies.mockRejectedValueOnce(new Error('x'))
  expect(await sweepHeldSharingE66(AFTER)).toMatchObject({ unavailable: true, reprocessed: [] })
  expect(io.process).not.toHaveBeenCalled()
})
