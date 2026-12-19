// Samlad åtgärdsplan 2026-12-19, avsnitt 8.1 och 13 (2v): an open switch
// request whose start lies inside the customer's withdrawal period, without
// an explicit early-start request, is moved to the day after the period on the
// next reconcile while it is unsent, and the dispatch gate
// (checkSupplierSwitchReadiness, called by startSupplierSwitch before any Z03)
// refuses it with a Swedish reason. Real orchestration and readiness run over
// an in-memory, company-filtered database; route, scheduler, queue and legal
// chain ports are synthetic. Signing 2026-12-11: last day 2026-12-28 (juldagen
// moved), first allowed start 2026-12-29.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from '@/__tests__/helpers/poaMailFakeDb'

type Row = Record<string, unknown>
const CO = '31111111-1111-4111-8111-111111111111'
const OTHER = '3bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const CU = '32222222-2222-4222-8222-222222222222'
const SI = '33333333-3333-4333-8333-333333333333'
const SW = '34444444-4444-4444-8444-444444444444'
const MP = '35555555-5555-4555-8555-555555555555'
const CT = '36666666-6666-4666-8666-666666666666'
const ATTEMPT = '37777777-7777-4777-8777-777777777777'
const io = vi.hoisted(() => ({ db: null as unknown as FakeDb, site: {} as Row, point: {} as Row,
  rpc: vi.fn(), queue: vi.fn(), event: vi.fn(), schedule: vi.fn(), route: vi.fn() }))

vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => io.db.client.from(table), rpc: io.rpc } }))
vi.mock('@/lib/operations/db', () => ({
  findCustomerSiteById: async () => structuredClone(io.site),
  listMeteringPointsForSite: async () => [structuredClone(io.point)],
  listPowersOfAttorneyByCustomerId: async () => [{ id: '38888888-8888-4888-8888-888888888888' }],
  findOpenSupplierSwitchRequestForSite: async () => structuredClone(io.db.tables.supplier_switch_requests[0]),
  syncOperationTasksFromReadiness: async () => undefined,
  createSupplierSwitchRequest: async () => { throw new Error('unexpected_new_switch') },
}))
vi.mock('@/lib/operations/readiness', () => ({ evaluateSiteSwitchReadiness: () => ({ isReady: true, issues: [],
  candidateMeteringPointId: '35555555-5555-4555-8555-555555555555', latestPowerOfAttorneyId: '38888888-8888-4888-8888-888888888888' }) }))
vi.mock('@/lib/customers/meteringIdentity', () => ({ getMeteringPointIdentity: (row: Row) => row.meter_point_id }))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: io.event }))
vi.mock('@/lib/customer-notifications/notificationOrchestrator', () => ({ enqueueCustomerLifecycleNotification: vi.fn() }))
vi.mock('@/lib/customer-operations/automation', () => ({ enqueueSupplierSwitchAutomation: io.queue }))
vi.mock('@/lib/operations/supplierSwitchScheduler', () => ({ evaluateSupplierSwitchSchedule: io.schedule }))
vi.mock('@/lib/operations/switchLifecycleBlocks', () => ({ findActiveSwitchLifecycleBlock: async () => null }))
vi.mock('@/lib/customer-operations/customerProcessRouteReadiness', () => ({ evaluateCustomerProcessRouteReadiness: io.route }))
vi.mock('@/lib/grid-owners/verification', () => ({ getGridOwnerVerification: async () => ({ verificationStatus: 'verified', canStartSupplierSwitch: true, canUseForProdat: true }) }))
vi.mock('@/lib/legal/authorizationChain', () => ({ verifyAuthorizationScopeCoverage: async () => ({ covered: true, missing: [], healed: false, schemaAvailable: true }) }))
vi.mock('@/lib/customer-legal/gates', () => ({ estateGate: async () => ({ mayCreateContractForSurvivor: true }) }))

import { reconcileSupplierSwitchAfterCustomerDataChange } from '@/lib/customer-operations/supplierSwitchOrchestration'
import { checkSupplierSwitchReadiness } from '@/lib/customer-operations/switchReadiness'
import { EARLY_START_EVIDENCE_TYPE } from '@/lib/customer-legal/portalWithdrawal'
import {
  SUPPLY_START_INSIDE_WITHDRAWAL_PERIOD,
  SUPPLY_START_WITHDRAWAL_CHECK_UNAVAILABLE,
} from '@/lib/customer-operations/supplyStartWithdrawalHold'

const CUSTOMERS: Record<string, Row> = {
  consumer: { customer_type: 'private', org_number: null },
  soleTrader: { customer_type: 'business', org_number: '19800101-1234' },
  limitedCompany: { customer_type: 'business', org_number: '556677-8899' },
}

function seed(kind: keyof typeof CUSTOMERS, options: { date?: string; earlyStart?: boolean; evidenceCompany?: string; request?: Row } = {}) {
  io.site = { id: SI, company_id: CO, customer_id: CU, facility_id: '735999000000000001', grid_owner_id: 'synthetic-owner',
    current_supplier_unknown: false, current_supplier_response_status: null, metadata: {} }
  io.point = { id: MP, company_id: CO, customer_id: CU, site_id: SI, meter_point_id: '735999000000000001', grid_owner_id: 'synthetic-owner', price_area_code: 'SE3' }
  io.db = createFakeDb({
    supplier_switch_requests: [{ id: SW, company_id: CO, customer_id: CU, site_id: SI, customer_site_id: SI,
      metering_point_id: MP, requested_start_date: options.date ?? '2026-12-20', status: 'queued', request_type: 'switch',
      prodat_variant: 'L', prodat_reason: 'Z22', lifecycle_blocked: false, lifecycle_block_source: null,
      lifecycle_block_id: null, paused_at: null, paused_by: null, pause_reason: null, contract_id: CT, customer_contract_id: CT,
      submitted_at: null, completed_at: null, outbound_z03_message_id: null, updated_at: '2026-12-11T10:00:00Z',
      metadata: { contract_id: CT, supplier_switch_blockers: [] }, validation_snapshot: {}, ...options.request }],
    customer_contract_lifecycle_readiness_v: [{ customer_contract_id: CT, company_id: CO, customer_id: CU, customer_site_id: SI,
      accepted_document_count: 5, blockers: [], switch_ready: true }],
    customers: [{ id: CU, company_id: CO, status: 'active', ...CUSTOMERS[kind] }],
    customer_contracts: [{ id: CT, company_id: CO, customer_id: CU, status: 'signed', site_id: SI, customer_site_id: SI,
      signed_at: '2026-12-11T09:00:00.000Z', withdrawal_deadline_at: null, metering_point_id: MP, metadata: { signature_request_id: ATTEMPT } }],
    customer_contract_evidence: options.earlyStart === undefined ? [] : [{
      company_id: options.evidenceCompany ?? CO, customer_contract_id: CT, evidence_type: EARLY_START_EVIDENCE_TYPE,
      captured_at: '2026-12-11T08:59:00.000Z',
      evidence_snapshot: { signature_request_id: ATTEMPT, contract_id: CT, company_id: CO, requested: options.earlyStart, text_version: 'synthetic' } }],
  })
}

function current() { return io.db.tables.supplier_switch_requests[0] }
function reconcile() {
  return reconcileSupplierSwitchAfterCustomerDataChange({ companyId: CO, customerId: CU, siteId: SI, source: 'customer_data_change' })
}
function dispatchGate() {
  return checkSupplierSwitchReadiness({ companyId: CO, customerId: CU, siteId: SI, switchRequestId: SW, treatNormalIssuesAsBlockers: false })
}
const codes = (blockers: Array<{ code: string }>) => blockers.map(blocker => blocker.code)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-11T12:00:00.000Z'))
  vi.clearAllMocks()
  seed('consumer')
  io.rpc.mockImplementation(async () => ({ data: null, error: null }))
  io.schedule.mockResolvedValue({ ok: true, window: null, blockers: [] })
  io.route.mockResolvedValue({ ready: true, blockers: [], warnings: [] })
  io.queue.mockResolvedValue({ id: 'synthetic-job', duplicate: false })
  io.event.mockResolvedValue(undefined)
})
afterEach(() => vi.useRealTimers())

describe('the dispatch gate refuses a start inside the withdrawal period', () => {
  it('consumer without early start: refused with a Swedish reason naming the first allowed day', async () => {
    const result = await dispatchGate()
    expect(result.ready).toBe(false)
    const blocker = result.blockers.find(item => item.code === SUPPLY_START_INSIDE_WITHDRAWAL_PERIOD)
    expect(blocker?.message).toMatch(/ångerfrist[\s\S]*2026-12-28[\s\S]*tidigast 2026-12-29/)
    expect(result.readinessSnapshot.supply_start_withdrawal_hold).toMatchObject({ earliest_start_day: '2026-12-29', requested_start_date: '2026-12-20' })
  })

  it('consumer with an explicit early-start request: the requested day stands', async () => {
    seed('consumer', { earlyStart: true })
    const result = await dispatchGate()
    expect(codes(result.blockers)).not.toContain(SUPPLY_START_INSIDE_WITHDRAWAL_PERIOD)
    expect(result.ready).toBe(true)
  })

  it('a sole trader is refused like a consumer', async () => {
    seed('soleTrader')
    expect(codes((await dispatchGate()).blockers)).toContain(SUPPLY_START_INSIDE_WITHDRAWAL_PERIOD)
  })

  it('a limited company is not affected', async () => {
    seed('limitedCompany')
    expect((await dispatchGate()).ready).toBe(true)
  })

  it("another company's early-start evidence is ignored", async () => {
    seed('consumer', { earlyStart: true, evidenceCompany: OTHER })
    expect(codes((await dispatchGate()).blockers)).toContain(SUPPLY_START_INSIDE_WITHDRAWAL_PERIOD)
  })

  it('a start on the first allowed day passes', async () => {
    seed('consumer', { date: '2026-12-29' })
    expect((await dispatchGate()).ready).toBe(true)
  })

  it('unreadable facts hold the dispatch', async () => {
    seed('consumer')
    delete io.db.tables.customers
    io.db.tables.customers = []
    expect(codes((await dispatchGate()).blockers)).toContain(SUPPLY_START_WITHDRAWAL_CHECK_UNAVAILABLE)
  })
})

describe('reconcile moves an unsent start to the day after the withdrawal period', () => {
  it('consumer without early start: 2026-12-20 becomes 2026-12-29, recorded and queued', async () => {
    const result = await reconcile()
    expect(current()).toMatchObject({ requested_start_date: '2026-12-29', status: 'queued', lifecycle_blocked: false })
    expect((current().metadata as Row).supply_start_withdrawal_hold).toMatchObject({
      holder: 'consumer', contract_id: CT, last_withdrawal_day: '2026-12-28', earliest_start_day: '2026-12-29',
      requested_start_date: '2026-12-20', effective_start_date: '2026-12-29', moved: true, early_start_requested: false,
    })
    expect(result).toMatchObject({ requestedStartDate: '2026-12-29', blockers: [], jobId: 'synthetic-job' })
    expect(io.queue).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ payloadContext: expect.objectContaining({ requested_start_date: '2026-12-29' }) }))
    expect(io.event).toHaveBeenCalledWith(expect.objectContaining({
      eventType: 'supplier_switch.start_held_for_withdrawal_period', companyId: CO, customerId: CU,
      payload: expect.objectContaining({ supplier_switch_request_id: SW, previous_start_date: '2026-12-20', start_date: '2026-12-29' }),
    }))
  })

  it('consumer with early start keeps 2026-12-20', async () => {
    seed('consumer', { earlyStart: true })
    await reconcile()
    expect(current().requested_start_date).toBe('2026-12-20')
    expect(io.queue).toHaveBeenCalledOnce()
  })

  it('sole trader without early start is moved', async () => {
    seed('soleTrader')
    await reconcile()
    expect(current().requested_start_date).toBe('2026-12-29')
  })

  it('a limited company keeps its date', async () => {
    seed('limitedCompany')
    await reconcile()
    expect(current().requested_start_date).toBe('2026-12-20')
  })

  it("another company's early-start evidence does not keep the date", async () => {
    seed('consumer', { earlyStart: true, evidenceCompany: OTHER })
    await reconcile()
    expect(current().requested_start_date).toBe('2026-12-29')
  })

  it('an already sent switch is not rewritten; staff are told to act instead', async () => {
    seed('consumer', { request: { submitted_at: '2026-12-11T11:00:00Z', status: 'submitted', outbound_z03_message_id: '39999999-9999-4999-8999-999999999999' } })
    await reconcile()
    expect(current()).toMatchObject({ requested_start_date: '2026-12-20', status: 'submitted' })
    expect(io.event).toHaveBeenCalledWith(expect.objectContaining({
      eventType: 'supplier_switch.sent_start_inside_withdrawal_period', actionRequired: true, severity: 'warning',
    }))
  })
})
