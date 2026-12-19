// Samlad åtgärdsplan 2026-12-19, avsnitt 13 delspår 7 (uppföljning): the
// supplier switch orchestration knows the switch request's own contract, so the
// enqueue facility gate judges that contract's metering point. A contract of
// another company or site is never handed on. Two companies; synthetic ids.
// Fixture follows manual-supplier-existing-date-reconcile.test.ts.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from '@/__tests__/helpers/poaMailFakeDb'

type Row = Record<string, unknown>
const CO = '11111111-1111-4111-8111-111111111114'
const OTHER_CO = '11111111-1111-4111-8111-1111111111b4'
const CU = '22222222-2222-4222-8222-222222222224'
const SI = '33333333-3333-4333-8333-333333333334'
const OTHER_SI = '33333333-3333-4333-8333-3333333333b4'
const SW = '44444444-4444-4444-8444-444444444444'
const MP = '55555555-5555-4555-8555-555555555555'
const CT = '66666666-6666-4666-8666-666666666614'
const APP = '99999999-9999-4999-8999-999999999914'
const io = vi.hoisted(() => ({ db: null as unknown as FakeDb, site: {} as Row, point: {} as Row,
  rpc: vi.fn(), queue: vi.fn(), event: vi.fn(), schedule: vi.fn(), route: vi.fn() }))

vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => io.db.client.from(table), rpc: io.rpc } }))
vi.mock('@/lib/operations/db', () => ({
  findCustomerSiteById: async () => structuredClone(io.site),
  listMeteringPointsForSite: async () => [structuredClone(io.point)],
  listPowersOfAttorneyByCustomerId: async () => [{ id: '77777777-7777-4777-8777-777777777777' }],
  findOpenSupplierSwitchRequestForSite: async () => structuredClone(io.db.tables.supplier_switch_requests[0]),
  syncOperationTasksFromReadiness: async () => undefined,
  createSupplierSwitchRequest: async () => { throw new Error('unexpected_new_switch') },
}))
vi.mock('@/lib/operations/readiness', () => ({ evaluateSiteSwitchReadiness: () => ({ isReady: true, issues: [],
  candidateMeteringPointId: '55555555-5555-4555-8555-555555555555', latestPowerOfAttorneyId: '77777777-7777-4777-8777-777777777777' }) }))
vi.mock('@/lib/customers/meteringIdentity', () => ({ getMeteringPointIdentity: (row: Row) => row.meter_point_id }))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: io.event }))
vi.mock('@/lib/customer-operations/automation', () => ({ enqueueSupplierSwitchAutomation: io.queue }))
vi.mock('@/lib/operations/supplierSwitchScheduler', () => ({ evaluateSupplierSwitchSchedule: io.schedule }))
vi.mock('@/lib/operations/switchLifecycleBlocks', () => ({ findActiveSwitchLifecycleBlock: async () => null }))
vi.mock('@/lib/customer-operations/customerProcessRouteReadiness', () => ({ evaluateCustomerProcessRouteReadiness: io.route }))
vi.mock('@/lib/grid-owners/verification', () => ({ getGridOwnerVerification: async () => ({ verificationStatus: 'verified', canStartSupplierSwitch: true, canUseForProdat: true }) }))
vi.mock('@/lib/legal/authorizationChain', () => ({ verifyAuthorizationScopeCoverage: async () => ({ covered: true, missing: [], healed: false, schemaAvailable: true }) }))
vi.mock('@/lib/ediel/rulebook/canonicalEdielFacade', () => ({ canonicalProdatSubtypeForMessage: (_message: string, subtype: string | null) => subtype === 'LK' || subtype === 'C' ? subtype : 'L' }))

import { ensureSupplierSwitchForReadyCustomer, reconcileSupplierSwitchAfterCustomerDataChange } from '@/lib/customer-operations/supplierSwitchOrchestration'

function contractRow(overrides: Row = {}): Row {
  return { id: CT, company_id: CO, customer_id: CU, customer_site_id: SI, site_id: SI, metering_point_id: MP, status: 'signed', ...overrides }
}

function seed(contracts: Row[] = [contractRow()]) {
  io.site = { id: SI, company_id: CO, customer_id: CU, facility_id: '735999000000000001', grid_owner_id: 'synthetic-owner',
    current_supplier_id: '88888888-8888-4888-8888-888888888888', current_supplier_unknown: false,
    current_supplier_response_status: 'free_to_switch', current_supplier_termination_fee: 0, metadata: {} }
  io.point = { id: MP, company_id: CO, customer_id: CU, site_id: SI, meter_point_id: '735999000000000001', grid_owner_id: 'synthetic-owner', price_area_code: 'SE3' }
  io.db = createFakeDb({
    supplier_switch_requests: [{ id: SW, company_id: CO, customer_id: CU, site_id: SI, customer_site_id: SI,
      metering_point_id: MP, requested_start_date: '2027-03-01', status: 'queued', request_type: 'switch',
      prodat_variant: 'L', prodat_reason: 'Z22', lifecycle_blocked: false, lifecycle_block_source: null,
      lifecycle_block_id: null, paused_at: null, paused_by: null, pause_reason: null,
      submitted_at: null, completed_at: null, outbound_z03_message_id: null, updated_at: '2026-10-18T12:00:00Z',
      metadata: { contract_id: CT, supplier_switch_blockers: [] }, validation_snapshot: {} }],
    customer_contract_lifecycle_readiness_v: [{ customer_contract_id: CT, company_id: CO, customer_id: CU, customer_site_id: SI,
      accepted_document_count: 5, blockers: [], switch_ready: true }],
    customer_contracts: contracts,
    customers: [{ id: CU, company_id: CO, status: 'active' }],
  })
}

function reconcile() {
  return reconcileSupplierSwitchAfterCustomerDataChange({ companyId: CO, customerId: CU, siteId: SI, source: 'customer_site_form' })
}

function readyCustomer(context: Row = {}) {
  return ensureSupplierSwitchForReadyCustomer({ companyId: CO, customerId: CU, siteId: SI, applicationId: APP, source: 'website_customer_applications', context })
}

function queuedPayload(): Row {
  expect(io.queue).toHaveBeenCalledOnce()
  return (io.queue.mock.calls[0][0] as { payloadContext: Row }).payloadContext
}

beforeEach(() => {
  vi.clearAllMocks(); seed()
  io.rpc.mockResolvedValue({ data: null, error: null })
  io.schedule.mockResolvedValue({ ok: true, window: null, blockers: [] })
  io.route.mockResolvedValue({ ready: true, blockers: [], warnings: [] })
  io.queue.mockResolvedValue({ id: 'synthetic-job', duplicate: false })
  io.event.mockResolvedValue(undefined)
})

describe('reconcile after a customer data change', () => {
  it('hands the switch request\'s own contract to the enqueue facility gate', async () => {
    const result = await reconcile()
    expect(io.db.tables.supplier_switch_requests[0]).toMatchObject({ contract_id: CT, customer_contract_id: CT })
    expect(result).toMatchObject({ jobId: 'synthetic-job' })
    expect(queuedPayload()).toMatchObject({ contract_id: CT, customer_site_id: SI, supplier_switch_request_id: SW })
  })

  it.each([
    ['another company', [contractRow({ company_id: OTHER_CO })]],
    ['another site', [contractRow({ customer_site_id: OTHER_SI, site_id: OTHER_SI })]],
    ['conflicting site columns', [contractRow({ site_id: OTHER_SI })]],
  ])('keeps the old contract-less gate for a contract of %s', async (_label, contracts) => {
    seed(contracts)
    await reconcile()
    expect(queuedPayload()).not.toHaveProperty('contract_id')
  })
})

describe('ready customer from a website application', () => {
  it('adds the verified switch request contract when the application context has none', async () => {
    await readyCustomer()
    expect(queuedPayload()).toMatchObject({ contract_id: CT, application_id: APP })
  })

  it('still stops before enqueue when the only contract belongs to another company', async () => {
    seed([contractRow({ company_id: OTHER_CO })])
    const result = await readyCustomer()
    expect(result).toMatchObject({ jobId: null, blockedBeforeDispatch: true, blockers: [expect.objectContaining({ code: 'contract_missing' })] })
    expect(io.queue).not.toHaveBeenCalled()
  })

  it('keeps the application context contract as before', async () => {
    await readyCustomer({ contractId: CT })
    expect(queuedPayload()).toMatchObject({ contract_id: CT })
  })
})
