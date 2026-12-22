// Samlad åtgärdsplan 2026-12-19, avsnitt 13 delspår 7 (uppföljning): the
// supplier switch worker reads its contract by the same rule as the customer
// data worker (payloadContractId): contract_id or customer_contract_id, and two
// different values or a malformed value give no contract. Harness follows
// signed-contract-missing-facility-continuation.test.ts; synthetic ids.
import { beforeEach, expect, it, vi } from 'vitest'
import type { JobRow } from '@/lib/customer-operations/automation.part-1'
const h = vi.hoisted(() => ({ authorize: vi.fn(), site: vi.fn(), points: vi.fn(), resume: vi.fn(),
  createSwitch: vi.fn(), dispatch: vi.fn(), event: vi.fn(), stale: vi.fn() }))
// No own ongoing supply here; that path is proven in supplier-switch-entry-flows.
vi.mock('@/lib/customer-operations/ongoingOwnSupply', () => ({ findOngoingOwnSupply: async () => null, takeOverOngoingOwnSupply: async () => null }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/operations/businessActions/supplierSwitchWorkerAuthority', () => ({ authorizeSupplierSwitchWorkerJob: h.authorize, SwitchOrdererNotAuthorizedError: class extends Error {}, isSwitchPerson: () => true }))
vi.mock('@/lib/customer-operations/switchOrderer', () => ({ closeSwitchOrdererTask: async () => undefined, openSwitchOrdererTask: async () => undefined, readSwitchOrderer: async () => null }))
vi.mock('@/lib/operations/businessActions/startSupplierSwitch', () => ({ startSupplierSwitchForWorker: h.dispatch }))
vi.mock('@/lib/customer-operations/customerIntakeOrchestrator', () => ({ resumeCustomerIntake: h.resume }))
vi.mock('@/lib/grid-owners/verification', () => ({ getGridOwnerVerification: async () => ({ canStartSupplierSwitch: true }) }))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: h.event }))
vi.mock('@/lib/website/customerApplicationWorkflowBridge', () => ({ transitionCorrelatedCustomerApplicationWorkflow: vi.fn() }))
vi.mock('@/lib/operations/db', () => ({ findCustomerSiteById: h.site, listMeteringPointsForSite: h.points,
  listPowersOfAttorneyByCustomerId: async () => [], syncOperationTasksFromReadiness: vi.fn(),
  findOpenSupplierSwitchRequestForSite: vi.fn(), createSupplierSwitchRequest: h.createSwitch }))
vi.mock('@/lib/operations/readiness', () => ({ evaluateSiteSwitchReadiness: () => ({
  isReady: false, candidateMeteringPointId: null, issues: [{ title: 'Anläggningsuppgifter saknas' }],
}) }))
vi.mock('@/lib/customer-operations/automation.part-2', () => ({ normalizeVerifiedMeteringPointIdentity: async (x: { point: unknown }) => x.point }))
vi.mock('@/lib/customer-operations/automation.part-1', () => ({
  clean: (v: unknown) => typeof v === 'string' && v.trim() ? v.trim() : null,
  record: (v: unknown) => v && typeof v === 'object' && !Array.isArray(v) ? v : {},
  staleSnapshotReason: h.stale,
}))
import { processSupplierSwitch } from '@/lib/customer-operations/automation.part-3'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
function job(payload: Record<string, unknown>): JobRow {
  return { id: id(1), company_id: id(2), customer_id: id(3), customer_site_id: id(4),
    metering_point_id: null, job_type: 'start_supplier_switch', status: 'running', priority: 25,
    idempotency_key: `supplier-switch:${id(3)}:${id(4)}`, payload,
    result: {}, attempts: 1, max_attempts: 5, run_after: '2026-10-28T00:00:00Z',
    locked_at: '2026-10-28T00:00:00Z', locked_by: 'synthetic-worker', lock_token: id(6),
    last_error: null, created_by: id(7), operation_id: id(9) }
}
beforeEach(() => {
  vi.clearAllMocks()
  h.authorize.mockResolvedValue({ actorUserId: id(7), companyId: id(2) })
  h.site.mockResolvedValue({ id: id(4), company_id: id(2), customer_id: id(3), facility_id: null, grid_owner_id: id(11) })
  h.points.mockResolvedValue([])
  h.resume.mockResolvedValue({ state: 'facility_lookup_waiting_response', nextAction: 'wait_for_grid_owner',
    customerMessage: '', adminMessage: '', blockers: [], warnings: [], references: { gridOwnerInformationRequestId: id(10) } })
})

const intakeContract = () => (h.resume.mock.calls[0][0] as { contractId: unknown }).contractId

it.each([
  ['contract_id', { contract_id: id(8) }, id(8)],
  ['customer_contract_id', { customer_contract_id: id(8) }, id(8)],
  ['both, the same', { contract_id: id(8), customer_contract_id: id(8).toUpperCase() }, id(8)],
])('hands the intake the payload contract from %s', async (_label, payload, expected) => {
  await processSupplierSwitch(job(payload))
  expect(intakeContract()).toBe(expected)
})

it.each([
  ['two different contracts', { contract_id: id(8), customer_contract_id: id(12) }],
  ['a malformed contract id', { contract_id: 'not-a-uuid' }],
  ['no contract', {}],
])('decides without a contract for %s', async (_label, payload) => {
  await processSupplierSwitch(job(payload))
  expect(intakeContract()).toBeNull()
  expect(h.createSwitch).not.toHaveBeenCalled(); expect(h.dispatch).not.toHaveBeenCalled()
})
