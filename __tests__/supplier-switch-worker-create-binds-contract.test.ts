// Plan §11 (phase 1, avtalsmallar-plan): when the supplier switch worker
// (processSupplierSwitch) creates the switch request for a signed contract's
// job, the request names that exact contract. Without it the active-status
// insert is refused by gridex_guard_supplier_switch_dispatch
// (supplier_switch_exact_contract_required), so a contract signed from the
// customer card could never start its switch. The contract is read from the
// job payload by payloadContractId; none is guessed when the payload has none
// or two. An already open request is reused unchanged. Synthetic ids.
import { beforeEach, expect, it, vi } from 'vitest'
import type { JobRow } from '@/lib/customer-operations/automation.part-1'

const h = vi.hoisted(() => ({
  authorize: vi.fn(), site: vi.fn(), points: vi.fn(), resume: vi.fn(), open: vi.fn(),
  createSwitch: vi.fn(), dispatch: vi.fn(), event: vi.fn(), link: vi.fn(), persist: vi.fn(),
}))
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
  findOpenSupplierSwitchRequestForSite: h.open, createSupplierSwitchRequest: h.createSwitch }))
vi.mock('@/lib/operations/readiness', () => ({ evaluateSiteSwitchReadiness: () => ({
  isReady: true, candidateMeteringPointId: id(5), issues: [],
}) }))
vi.mock('@/lib/customer-operations/automation.part-2', () => ({
  normalizeVerifiedMeteringPointIdentity: async (x: { point: unknown }) => x.point,
  linkOperationResources: h.link,
  persistSupplierSwitchBlockerMetadata: h.persist,
  classifySupplierSwitchDispatch: () => ({ scheduleWindowOnly: false, routeBlocked: false, blockers: [], primary: null }),
  processCustomerDataRequest: vi.fn(),
  processInboundResponse: vi.fn(),
}))
vi.mock('@/lib/customer-operations/automation.part-1', () => ({
  clean: (v: unknown) => typeof v === 'string' && v.trim() ? v.trim() : null,
  record: (v: unknown) => v && typeof v === 'object' && !Array.isArray(v) ? v : {},
  staleSnapshotReason: vi.fn(),
  nowIso: () => '2026-12-20T10:00:00.000Z',
  retryAt: () => '2026-12-20T11:00:00.000Z',
}))

import { processSupplierSwitch } from '@/lib/customer-operations/automation.part-3'

function id(n: number) { return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}` }

function job(companyId: string, payload: Record<string, unknown>): JobRow {
  return { id: id(1), company_id: companyId, customer_id: id(3), customer_site_id: id(4),
    metering_point_id: id(5), job_type: 'start_supplier_switch', status: 'running', priority: 25,
    idempotency_key: `contract-signed:${id(8)}`, payload,
    result: {}, attempts: 1, max_attempts: 5, run_after: '2026-12-20T00:00:00Z',
    locked_at: '2026-12-20T00:00:00Z', locked_by: 'synthetic-worker', lock_token: id(6),
    last_error: null, created_by: id(7), operation_id: id(9) }
}

let siteCompany = id(2)
beforeEach(() => {
  vi.clearAllMocks()
  siteCompany = id(2)
  h.authorize.mockImplementation(async (row: JobRow) => ({ actorUserId: id(7), companyId: row.company_id }))
  h.site.mockImplementation(async () => ({ id: id(4), company_id: siteCompany, customer_id: id(3), facility_id: '735999000000000001', grid_owner_id: id(11) }))
  h.points.mockResolvedValue([{ id: id(5), site_id: id(4), meter_point_id: '735999000000000001', grid_owner_id: id(11) }])
  h.open.mockResolvedValue(null)
  h.createSwitch.mockImplementation(async () => ({ id: id(20) }))
  h.dispatch.mockResolvedValue({ ok: true, duplicate: false })
})

const createdWith = () => h.createSwitch.mock.calls[0][1] as Record<string, unknown>

it('creates the switch request bound to the signed contract of the job', async () => {
  const outcome = await processSupplierSwitch(job(id(2), { contract_id: id(8) }))
  expect(outcome).toEqual({ status: 'completed', result: { supplier_switch_request_id: id(20), duplicate: false } })
  expect(h.createSwitch).toHaveBeenCalledTimes(1)
  expect(createdWith()).toMatchObject({ companyId: id(2), contractId: id(8), automationOrigin: 'customer_operation_job' })
})

it('reads the contract by the payload rule (customer_contract_id, case-insensitive)', async () => {
  await processSupplierSwitch(job(id(2), { customer_contract_id: id(8).toUpperCase() }))
  expect(createdWith().contractId).toBe(id(8))
})

it.each([
  ['no contract', {}],
  ['two different contracts', { contract_id: id(8), customer_contract_id: id(12) }],
  ['a malformed contract id', { contract_id: 'not-a-uuid' }],
])('guesses no contract for %s (the database guard still decides)', async (_label, payload) => {
  await processSupplierSwitch(job(id(2), payload))
  expect(createdWith().contractId).toBeNull()
})

it('reuses an already open request without creating another', async () => {
  h.open.mockResolvedValue({ id: id(21) })
  await processSupplierSwitch(job(id(2), { contract_id: id(8) }))
  expect(h.createSwitch).not.toHaveBeenCalled()
  expect(h.dispatch.mock.calls[0][0]).toMatchObject({ switchRequestId: id(21) })
})

it('each company binds its own contract in its own company (two companies)', async () => {
  await processSupplierSwitch(job(id(2), { contract_id: id(8) }))
  siteCompany = id(13)
  await processSupplierSwitch(job(id(13), { contract_id: id(14) }))
  expect(h.createSwitch.mock.calls.map((call) => [(call[1] as Record<string, unknown>).companyId, (call[1] as Record<string, unknown>).contractId]))
    .toEqual([[id(2), id(8)], [id(13), id(14)]])
})

it('a site of another company is refused before any request is created', async () => {
  siteCompany = id(13)
  const outcome = await processSupplierSwitch(job(id(2), { contract_id: id(8) }))
  expect(outcome).toEqual({ status: 'failed', result: { reason: 'site_not_found_or_wrong_tenant' } })
  expect(h.createSwitch).not.toHaveBeenCalled()
})
