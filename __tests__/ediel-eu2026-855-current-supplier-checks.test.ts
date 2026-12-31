// ediel-defect: G2-BINDNINGSTID-SPARR
// ediel-rule: V46-EU-R21, V46-EU-R23, V46-EU-R24
//
// EU 2026/855 bilaga tabell III.1 steg 1.2 (V46-EU-R21): "Denna kontrollprocess,
// som omfattar stegen 1.2–1.4, får inte hindra eller försena bytesprocessen".
// Steg 1.4 (V46-EU-R23): "ger inte den nuvarande leverantören befogenhet att
// lägga in veto mot eller försena bytesprocessen". Steg 1.5 (V46-EU-R24): den
// nya leverantören informerar kunden.
//
// The real orchestration, unified readiness and manual commercial readiness
// run; only data, proof RPCs, legal/route/scheduler and queue ports are synthetic.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
import { createFakeDb, type FakeDb } from '@/__tests__/helpers/poaMailFakeDb'

type Row = Record<string, unknown>
const CO = '11111111-1111-4111-8111-111111111111'
const CU = '22222222-2222-4222-8222-222222222222'
const SI = '33333333-3333-4333-8333-333333333333'
const SW = '44444444-4444-4444-8444-444444444444'
const MP = '55555555-5555-4555-8555-555555555555'
const CT = '66666666-6666-4666-8666-666666666666'
const io = vi.hoisted(() => ({ db: null as unknown as FakeDb, site: {} as Row, point: {} as Row,
  rpc: vi.fn(), queue: vi.fn(), event: vi.fn(), schedule: vi.fn(), route: vi.fn() }))

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => io.db.client.from(table), rpc: io.rpc,
} }))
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
vi.mock('@/lib/ediel/rulebook/canonicalEdielFacade', async original => ({ ...await original<typeof import('@/lib/ediel/rulebook/canonicalEdielFacade')>(), canonicalProdatSubtypeForMessage: (_message: string, subtype: string | null) => subtype === 'LK' || subtype === 'C' ? subtype : 'L' }))

import { notifyCustomerOfCurrentSupplierFacts, reconcileSupplierSwitchAfterCustomerDataChange } from '@/lib/customer-operations/supplierSwitchOrchestration'
import { evaluateManualSupplierReadiness } from '@/lib/customer-operations/manualSupplierReadiness'
import type { CustomerSiteRow } from '@/lib/masterdata/types'

function current() { return io.db.tables.supplier_switch_requests[0] }
function informationEvents() {
  return io.event.mock.calls.map(([event]) => event as Row)
    .filter(event => event.eventType === 'supplier_switch.current_supplier_information')
}

function seed(sitePatch: Row = {}, requestPatch: Row = {}) {
  io.site = { id: SI, company_id: CO, customer_id: CU, facility_id: '735999000000000001', grid_owner_id: 'synthetic-owner',
    current_supplier_id: '88888888-8888-4888-8888-888888888888', current_supplier_unknown: false,
    current_supplier_response_status: 'free_to_switch', current_supplier_termination_fee: 0, metadata: {}, ...sitePatch }
  io.point = { id: MP, company_id: CO, customer_id: CU, site_id: SI, meter_point_id: '735999000000000001', grid_owner_id: 'synthetic-owner', price_area_code: 'SE3' }
  io.db = createFakeDb({ supplier_switch_requests: [{ id: SW, company_id: CO, customer_id: CU, site_id: SI, customer_site_id: SI,
    metering_point_id: MP, requested_start_date: '2027-03-01', status: 'queued', request_type: 'switch',
    prodat_variant: 'L', prodat_reason: 'Z22', lifecycle_blocked: false, lifecycle_block_source: null,
    lifecycle_block_id: null, paused_at: null, paused_by: null, pause_reason: null,
    submitted_at: null, completed_at: null, outbound_z03_message_id: null, updated_at: '2026-12-20T12:00:00Z',
    metadata: { contract_id: CT, supplier_switch_blockers: [] }, validation_snapshot: {}, ...requestPatch }],
    customer_contract_lifecycle_readiness_v: [{ customer_contract_id: CT, company_id: CO, customer_id: CU, customer_site_id: SI,
      accepted_document_count: 5, blockers: [], switch_ready: true }],
    customers: [{ id: CU, company_id: CO, status: 'active' }],
  })
}

function reconcile() {
  return reconcileSupplierSwitchAfterCustomerDataChange({ companyId: CO, customerId: CU, siteId: SI, source: 'current_supplier_response_registered' })
}

beforeEach(() => {
  vi.clearAllMocks(); seed()
  io.rpc.mockImplementation(async (name: string) => {
    if (name === 'gridex_manual_supplier_start_floor_v1') return { data: '2027-03-01', error: null }
    if (name === 'gridex_manual_supplier_terms_verified_v1') return { data: true, error: null }
    throw new Error('undeclared_proof_rpc')
  })
  io.schedule.mockResolvedValue({ ok: true, window: null, blockers: [] })
  io.route.mockResolvedValue({ ready: true, blockers: [], warnings: [] })
  io.queue.mockResolvedValue({ id: 'synthetic-job', duplicate: false })
  io.event.mockResolvedValue(undefined)
})

const NON_HOLDING: Array<[string, Row, string]> = [
  ['bindningstid', { current_supplier_response_status: 'binding_period' }, 'current_supplier_binding_period'],
  ['brytavgift som status', { current_supplier_response_status: 'termination_fee' }, 'current_supplier_termination_fee'],
  ['registrerad brytavgift', { current_supplier_termination_fee: 1250 }, 'current_supplier_termination_fee'],
  ['invändning från nuvarande leverantör', { current_supplier_response_status: 'blocked' }, 'current_supplier_blocked'],
  ['väntan på svar från nuvarande leverantör', { current_supplier_response_status: 'waiting_response' }, 'current_supplier_waiting_response'],
  ['granskning av svar från nuvarande leverantör', { current_supplier_response_status: 'manual_review',
    metadata: { current_supplier_review_reason: 'supplier_conversation_requires_review' } }, 'current_supplier_manual_review'],
  ['granskning utan registrerat skäl', { current_supplier_response_status: 'manual_review' }, 'current_supplier_manual_review'],
]

// Gridex's own checks of the customer (identity, inactive customer, missing
// automation actor) are not the current supplier's veto and still hold.
// supplier_customer_context_invalid only records the direct facts and clears with them.
const GRIDEX_OWN = ['missing_automation_user']

describe('EU 2026/855 III.1 1.2–1.4: the current supplier cannot hold the switch', () => {
  it.each(NON_HOLDING)('%s ger ingen spärr: bytet köas', async (_label, sitePatch, code) => {
    seed(sitePatch)
    const result = await reconcile()
    expect(result.blockers).toEqual([])
    expect(current()).toMatchObject({ status: 'queued', lifecycle_blocked: false, lifecycle_block_source: null })
    expect(io.queue).toHaveBeenCalledOnce()
    expect(current().metadata).toMatchObject({ supplier_switch_blockers: [],
      supplier_switch_information: [expect.objectContaining({ code })] })
  })

  it.each(NON_HOLDING)('%s blir en informationsuppgift för rätt bolag med källhänvisning', async (_label, sitePatch, code) => {
    seed(sitePatch)
    await reconcile()
    const events = informationEvents()
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ companyId: CO, customerId: CU, customerSiteId: SI, actionRequired: true, severity: 'info',
      payload: { supplier_switch_request_id: SW, current_supplier_information: [expect.objectContaining({ code })] } })
    expect(String(events[0].message)).toContain('Leverantörsbytet skickas ändå')
    expect(String(events[0].message)).toContain('EU 2026/855 bilaga tabell III.1 steg 1.2–1.5')
    expect(String(events[0].idempotencyKey)).toBe(`supplier_switch.current_supplier_information:${CO}:${SW}:${code}`)
  })

  it('releases a hold written before the change on the next reconcile', async () => {
    seed({ current_supplier_response_status: 'binding_period' }, { status: 'manual_followup_required', lifecycle_blocked: true,
      lifecycle_block_source: 'current_supplier_binding_period', paused_at: '2026-12-20T12:00:00Z', pause_reason: 'Bindningstid',
      metadata: { contract_id: CT, pending_review_reason: 'current_supplier_binding_period',
        supplier_switch_blockers: [{ code: 'current_supplier_binding_period' }] } })
    const result = await reconcile()
    expect(result.blockers).toEqual([])
    expect(current()).toMatchObject({ status: 'queued', lifecycle_blocked: false, lifecycle_block_source: null, paused_at: null })
    expect(io.queue).toHaveBeenCalledOnce()
  })

  it.each(GRIDEX_OWN)('keeps the hold for Gridex own customer review %s, under its own code', async reason => {
    seed({ current_supplier_response_status: 'manual_review', metadata: { current_supplier_review_reason: reason } })
    const result = await reconcile()
    expect(current()).toMatchObject({ status: 'manual_followup_required', lifecycle_blocked: true,
      lifecycle_block_source: 'gridex_customer_review_required' })
    expect(result.blockers).toEqual([expect.objectContaining({ code: 'gridex_customer_review_required' })])
    expect(io.queue).not.toHaveBeenCalled()
    expect(informationEvents()).toHaveLength(0)
  })

  it.each(['current_supplier_response_pending', 'current_supplier_manual_review', 'supplier_commercial_start_too_early'])
  ('releases a %s hold written before the change without moving the date', async code => {
    seed({ current_supplier_response_status: 'waiting_response' }, { status: 'manual_followup_required', lifecycle_blocked: true,
      lifecycle_block_source: code, paused_at: '2026-12-20T12:00:00Z', pause_reason: 'Väntar',
      metadata: { contract_id: CT, pending_review_reason: code, supplier_switch_blockers: [{ code }] } })
    const result = await reconcile()
    expect(result.blockers).toEqual([])
    expect(current()).toMatchObject({ status: 'queued', lifecycle_blocked: false, requested_start_date: '2027-03-01' })
    expect(io.queue).toHaveBeenCalledOnce()
  })

  it('does not raise the date to the current supplier floor (binding period end)', async () => {
    const terms = { version: 1, companyId: CO, customerId: CU, siteId: SI, terms: { contractEndDate: '2027-03-31', effectiveStartDate: '2027-04-01' } }
    seed({ metadata: { manual_supplier_terms: terms } })
    io.rpc.mockImplementation(async (name: string) => ({ data: name === 'gridex_manual_supplier_start_floor_v1' ? '2027-04-01' : true, error: null }))
    const result = await reconcile()
    expect(result.blockers).toEqual([])
    expect(current()).toMatchObject({ status: 'queued', requested_start_date: '2027-03-01' })
    expect(io.queue).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ payloadContext: expect.objectContaining({ requested_start_date: '2027-03-01' }) }))
  })

  // Steg 1.5 (V46-EU-R24): the customer is told, once per company and request,
  // through the tenant's own lifecycle mail channel.
  function customerNotices() {
    return (io.db.tables.customer_operation_jobs ?? []).filter(job => (job.payload as Row).event_type === 'supplier_switch.current_supplier_information')
  }

  it.each([
    [{ current_supplier_response_status: 'binding_period' }, 'bindningstid'],
    [{ current_supplier_response_status: 'termination_fee', current_supplier_termination_fee: 1250 }, 'brytavgift på 1250 kr'],
    [{ current_supplier_response_status: 'blocked' }, 'invändningar'],
  ])('tells the customer about %j once, with the right to cancel', async (sitePatch, phrase) => {
    seed(sitePatch)
    await reconcile()
    await reconcile()
    const jobs = customerNotices()
    expect(jobs).toHaveLength(1)
    expect(jobs[0]).toMatchObject({ company_id: CO, customer_id: CU, customer_site_id: SI, job_type: 'dispatch_lifecycle_notification',
      idempotency_key: `lifecycle_notification:current_supplier_information:${CO}:${SW}:switch.current_supplier_information` })
    const text = String(((jobs[0].payload as Row).payload as Row).case_message)
    expect(text).toContain(phrase)
    expect(text).toContain('Leverantörsbytet genomförs ändå')
    expect(text).toContain('annullera bytet innan leveransen startar')
    // The staff task stays.
    expect(informationEvents()).toHaveLength(2)
  })

  // The notice says the switch goes ahead; while Gridex's own check holds it,
  // that would be untrue. It is sent once the hold is released.
  it.each([
    ['skyddad identitet', { current_supplier_response_status: 'binding_period', protected_identity: true }, null],
    ['avslutad kund', { current_supplier_response_status: 'termination_fee', current_supplier_termination_fee: 900 }, 'terminated'],
    ['spärrad kund', { current_supplier_response_status: 'blocked' }, 'blocked'],
  ])('sends no customer notice while Gridex holds the switch (%s), and sends it after release', async (_label, sitePatch, customerStatus) => {
    seed(sitePatch as Row)
    if (customerStatus) io.db.tables.customers = [{ id: CU, company_id: CO, status: customerStatus }]
    const held = await reconcile()
    expect(held.blockers).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'gridex_customer_review_required' })]))
    expect(customerNotices()).toHaveLength(0)
    expect(io.queue).not.toHaveBeenCalled()

    io.site = { ...io.site, protected_identity: false }
    io.db.tables.customers = [{ id: CU, company_id: CO, status: 'active' }]
    const released = await reconcile()
    expect(released.blockers).toEqual([])
    expect(customerNotices()).toHaveLength(1)
    expect(io.queue).toHaveBeenCalledOnce()
  })

  it.each(['waiting_response', 'manual_review'])('does not send the customer a notice while only %s', async status => {
    seed({ current_supplier_response_status: status })
    await reconcile()
    expect(customerNotices()).toHaveLength(0)
  })

  it.each(['current_supplier_poa_rejected', 'current_supplier_poa_completion_required'])('releases a %s hold (no veto, V46-EU-R23)', async code => {
    seed({ current_supplier_response_status: 'manual_review' }, { status: 'manual_followup_required', lifecycle_blocked: true,
      lifecycle_block_source: code, paused_at: '2026-12-20T12:00:00Z', pause_reason: 'Nekad fullmakt',
      metadata: { contract_id: CT, pending_review_reason: code, supplier_switch_blockers: [{ code }] } })
    const result = await reconcile()
    expect(result.blockers).toEqual([])
    expect(current()).toMatchObject({ status: 'queued', lifecycle_blocked: false })
    expect(io.queue).toHaveBeenCalledOnce()
  })

  it.each([
    ['blocked plus protected identity', { current_supplier_response_status: 'blocked', protected_identity: true }],
    ['legacy manual_review without reason plus inactive site', { current_supplier_response_status: 'manual_review', is_active: false }],
  ])('keeps Gridex own hold for %s', async (_label, sitePatch) => {
    seed(sitePatch)
    const result = await reconcile()
    expect(result.blockers).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'gridex_customer_review_required' })]))
    expect(current()).toMatchObject({ status: 'manual_followup_required', lifecycle_blocked: true })
    expect(io.queue).not.toHaveBeenCalled()
  })

  it('keeps Gridex own hold for a legacy manual_review when the customer is inactive', async () => {
    seed({ current_supplier_response_status: 'manual_review' })
    io.db.tables.customers = [{ id: CU, company_id: CO, status: 'inactive' }]
    const result = await reconcile()
    expect(result.blockers).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'gridex_customer_review_required' })]))
    expect(io.queue).not.toHaveBeenCalled()
  })

  it('creates no information task when the current supplier reports nothing', async () => {
    await reconcile()
    expect(informationEvents()).toHaveLength(0)
    expect(io.queue).toHaveBeenCalledOnce()
  })
})

describe('manual commercial readiness reports the facts as information', () => {
  const scope = { companyId: CO, customerId: CU, siteId: SI }
  const site = (patch: Row) => ({ id: SI, company_id: CO, customer_id: CU, metadata: {},
    current_supplier_response_status: null, current_supplier_termination_fee: null, ...patch }) as unknown as CustomerSiteRow

  it.each(NON_HOLDING)('%s: ready, no blocker, one notice', async (_label, sitePatch, code) => {
    const result = await evaluateManualSupplierReadiness({ ...scope, site: site(sitePatch), requestType: 'switch', requestedStartDate: '2027-04-01' })
    expect(result.ready).toBe(true)
    expect(result.blockers).toEqual([])
    expect(result.information).toEqual([expect.objectContaining({ code, source: expect.stringContaining('EU 2026/855') })])
  })

  it('records the verified current supplier date but does not hold an earlier start', async () => {
    const terms = { version: 1, companyId: CO, customerId: CU, siteId: SI, terms: { effectiveStartDate: '2027-04-01' } }
    io.rpc.mockImplementation(async (name: string) => ({ data: name === 'gridex_manual_supplier_start_floor_v1' ? '2027-04-01' : true, error: null }))
    const result = await evaluateManualSupplierReadiness({ ...scope, requestType: 'switch', requestedStartDate: '2027-03-01',
      site: site({ current_supplier_response_status: 'termination_fee', current_supplier_termination_fee: 900, metadata: { manual_supplier_terms: terms } }) })
    expect(result.ready).toBe(true)
    expect(result.blockers).toEqual([])
    expect(result.snapshot).toMatchObject({ sourceVerified: true, earliestSupplierStartDate: '2027-04-01' })
    expect(result.information).toEqual([expect.objectContaining({ code: 'current_supplier_termination_fee' })])
  })

  it.each(GRIDEX_OWN)('blocks Gridex own customer review %s with a separate code', async reason => {
    const result = await evaluateManualSupplierReadiness({ ...scope, requestType: 'switch', requestedStartDate: '2027-04-01',
      site: site({ current_supplier_response_status: 'manual_review', metadata: { current_supplier_review_reason: reason } }) })
    expect(result.ready).toBe(false)
    expect(result.blockers).toEqual([expect.objectContaining({ code: 'gridex_customer_review_required' })])
    expect(result.information).toEqual([])
  })
})

// The step 1.5 notice says the switch goes ahead. It must never reach a customer
// whose switch is being cancelled, has ended or is not a normal switch.
describe('step 1.5 notice gate', () => {
  function customerNotices() {
    return (io.db.tables.customer_operation_jobs ?? []).filter(job => (job.payload as Row).event_type === 'supplier_switch.current_supplier_information')
  }
  const notify = (companyId = CO) => notifyCustomerOfCurrentSupplierFacts({ companyId, customerId: CU, siteId: SI })

  it.each([
    { status: 'cancellation_requested' }, { status: 'cancellation_sent' },
    { prodat_variant: 'C', prodat_reason: 'Z24' }, { request_type: 'move_in', prodat_variant: 'LK', prodat_reason: 'Z23' },
  ])('sends no notice from the orchestration for %j', async requestPatch => {
    seed({ current_supplier_response_status: 'binding_period' }, requestPatch)
    await reconcile().catch(() => undefined)
    expect(customerNotices()).toHaveLength(0)
  })

  describe('the real notifyCustomerOfCurrentSupplierFacts', () => {
    it('notifies an open normal switch once per company and request', async () => {
      seed({ current_supplier_response_status: 'termination_fee', current_supplier_termination_fee: 500 })
      expect(await notify()).toBe(true)
      expect(await notify()).toBe(true)
      expect(customerNotices()).toHaveLength(1)
      expect(customerNotices()[0]).toMatchObject({ company_id: CO, customer_id: CU,
        idempotency_key: `lifecycle_notification:current_supplier_information:${CO}:${SW}:switch.current_supplier_information` })
    })

    it.each([
      { status: 'cancellation_requested' }, { status: 'cancellation_sent' }, { status: 'cancelled_before_start' },
      { status: 'completed' }, { status: 'rejected' }, { status: 'failed' }, { status: 'manual_followup_required' },
      { prodat_variant: 'C', prodat_reason: 'Z24' }, { request_type: 'move_in', prodat_variant: 'LK', prodat_reason: 'Z23' },
    ])('sends nothing for %j', async requestPatch => {
      seed({ current_supplier_response_status: 'binding_period' }, requestPatch)
      expect(await notify()).toBe(false)
      expect(customerNotices()).toHaveLength(0)
    })

    it.each([
      ['protected identity', { current_supplier_response_status: 'binding_period', protected_identity: true }, 'active'],
      ['terminated customer', { current_supplier_response_status: 'binding_period' }, 'terminated'],
    ])('sends nothing while Gridex holds the switch (%s)', async (_label, sitePatch, status) => {
      seed(sitePatch as Row)
      io.db.tables.customers = [{ id: CU, company_id: CO, status }]
      expect(await notify()).toBe(false)
      expect(customerNotices()).toHaveLength(0)
    })

    it('sends nothing when the customer row is missing', async () => {
      seed({ current_supplier_response_status: 'binding_period' })
      io.db.tables.customers = []
      expect(await notify()).toBe(false)
    })

    it('sends nothing for another company', async () => {
      seed({ current_supplier_response_status: 'binding_period' })
      expect(await notify('99999999-9999-4999-8999-999999999999')).toBe(false)
      expect(customerNotices()).toHaveLength(0)
    })

    it('sends nothing when there is no restriction to tell', async () => {
      seed({ current_supplier_response_status: 'waiting_response' })
      expect(await notify()).toBe(false)
    })
  })
})

// Owner decision 2026-12-07: a moved customer may move in to a new site with the
// same company; moved is not a stop.
describe('moved customer with a new site', () => {
  it('queues the move-in without a Gridex hold', async () => {
    seed({ move_in_date: '2027-03-01' }, { request_type: 'move_in', prodat_variant: 'LK', prodat_reason: 'Z23' })
    io.db.tables.customers = [{ id: CU, company_id: CO, status: 'moved' }]
    const result = await reconcile()
    expect(result.blockers).not.toContainEqual(expect.objectContaining({ code: 'gridex_customer_review_required' }))
    expect(current()).toMatchObject({ status: 'queued', lifecycle_blocked: false })
    expect(io.queue).toHaveBeenCalledOnce()
  })
})

