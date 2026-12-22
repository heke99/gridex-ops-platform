import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CustomerSiteRow } from '@/lib/masterdata/types'

type Row = Record<string, unknown>
const scope = { companyId: 'company-1', customerId: 'customer-1', siteId: 'site-1' }
const manualTerms = { version: 1, companyId: scope.companyId, customerId: scope.customerId, siteId: scope.siteId,
  inboundId: 'inbound-1', requestId: 'information-1', sourceHash: 'a'.repeat(64), receivedAt: '2027-01-31T12:00:00Z',
  terms: { earliestStartDate: '2027-04-01', effectiveStartDate: '2027-04-01' } }

const io = vi.hoisted(() => ({
  site: null as unknown as CustomerSiteRow,
  selected: {} as Row,
  customer: null as Row | null,
  rpc: vi.fn(),
  findCustomerSiteById: vi.fn(), listMeteringPointsForSite: vi.fn(), listPowersOfAttorneyByCustomerId: vi.fn(), findOpenSupplierSwitchRequestForSite: vi.fn(),
  schedule: vi.fn(), lifecycle: vi.fn(), route: vi.fn(), gridOwner: vi.fn(), authorization: vi.fn(),
}))

// No own ongoing supply here; that path is proven in supplier-switch-entry-flows.
vi.mock('@/lib/customer-operations/ongoingOwnSupply', () => ({ findOngoingOwnSupply: async () => null, takeOverOngoingOwnSupply: async () => null }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: io.rpc,
  from(table: string) {
    const result = () => {
      if (table === 'supplier_switch_requests') return { data: io.selected, error: null }
      if (table === 'customers') return { data: io.customer, error: null }
      // The contract's metering point, compared with a fullmakt bound to a point.
      if (table === 'customer_contracts') return { data: { id: 'contract-1', metering_point_id: null }, error: null }
      if (table === 'customer_contract_lifecycle_readiness_v') return { data: { customer_contract_id: 'contract-1',
        company_id: 'company-1', customer_id: 'customer-1', customer_site_id: 'site-1', accepted_document_count: 5, blockers: [], switch_ready: true }, error: null }
      throw new Error(`Undeclared readiness table: ${table}`)
    }
    const query = { select() { return query }, eq() { return query }, maybeSingle: async () => result() }
    return query
  },
} }))
vi.mock('@/lib/operations/db', () => ({ findCustomerSiteById: io.findCustomerSiteById, listMeteringPointsForSite: io.listMeteringPointsForSite,
  listPowersOfAttorneyByCustomerId: io.listPowersOfAttorneyByCustomerId, findOpenSupplierSwitchRequestForSite: io.findOpenSupplierSwitchRequestForSite }))
vi.mock('@/lib/operations/supplierSwitchScheduler', () => ({ evaluateSupplierSwitchSchedule: io.schedule }))
vi.mock('@/lib/operations/switchLifecycleBlocks', () => ({ findActiveSwitchLifecycleBlock: io.lifecycle }))
vi.mock('@/lib/customer-operations/customerProcessRouteReadiness', () => ({ evaluateCustomerProcessRouteReadiness: io.route }))
vi.mock('@/lib/grid-owners/verification', () => ({ getGridOwnerVerification: io.gridOwner }))
vi.mock('@/lib/legal/authorizationChain', () => ({ verifyAuthorizationScopeCoverage: io.authorization }))

import { checkSupplierSwitchReadiness } from '@/lib/customer-operations/switchReadiness'
import { evaluateManualSupplierReadiness } from '@/lib/customer-operations/manualSupplierReadiness'

function site(patch: Row = {}): CustomerSiteRow {
  return { id: 'site-1', company_id: 'company-1', customer_id: 'customer-1', site_name: 'Synthetic site',
    facility_id: '735999000000000001', grid_owner_id: 'owner-1', price_area_code: 'SE3', grid_area_code: 'STH',
    move_in_date: null, metadata: { process_type: 'supplier_switch_existing_site', requested_start_date: '2027-01-01' }, current_supplier_name: 'Synthetic previous supplier',
    current_supplier_response_status: null, current_supplier_termination_fee: null, ...patch } as unknown as CustomerSiteRow
}

function dispatch() {
  return checkSupplierSwitchReadiness({ ...scope, contractId: 'contract-1', switchRequestId: 'switch-1',
    requestedStartDate: '2027-05-01', treatNormalIssuesAsBlockers: false, now: new Date('2027-01-31T12:00:00Z') })
}

beforeEach(() => {
  vi.clearAllMocks()
  io.site = site()
  io.customer = { id: 'customer-1', company_id: 'company-1', status: 'active' }
  io.selected = { id: 'switch-1', company_id: 'company-1', customer_id: 'customer-1', site_id: 'site-1',
    metering_point_id: 'point-1', requested_start_date: '2027-04-01', status: 'queued', request_type: 'switch', prodat_variant: 'L', prodat_reason: 'Z22' }
  io.findCustomerSiteById.mockImplementation(async () => io.site)
  io.listMeteringPointsForSite.mockResolvedValue([{ id: 'point-1', company_id: 'company-1', customer_id: 'customer-1', site_id: 'site-1',
    meter_point_id: '735999000000000001', status: 'active', grid_owner_id: 'owner-1', price_area_code: 'SE3', grid_area_code: 'STH' }])
  io.listPowersOfAttorneyByCustomerId.mockResolvedValue([{ id: 'poa-1', company_id: 'company-1', customer_id: 'customer-1', site_id: 'site-1', scope: 'supplier_switch', signed_scope_snapshot: [], contract_id: 'contract-1',
    status: 'signed', signed_at: '2027-01-01T12:00:00Z', valid_from: '2027-01-01', valid_to: null, document_path: 'synthetic/poa.pdf' }])
  io.findOpenSupplierSwitchRequestForSite.mockResolvedValue(null)
  io.authorization.mockResolvedValue({ covered: true, missing: [], healed: false, schemaAvailable: true })
  io.lifecycle.mockResolvedValue(null)
  io.gridOwner.mockResolvedValue({ gridOwnerId: 'owner-1', verificationStatus: 'verified', canStartSupplierSwitch: true, canUseForProdat: true })
  io.route.mockResolvedValue({ ready: true, blockers: [], warnings: [] })
  io.schedule.mockResolvedValue({ ok: true, window: null, blockers: [] })
  io.rpc.mockImplementation(async (name: string) => {
    if (name === 'gridex_manual_supplier_start_floor_v1') return { data: '2027-04-01', error: null }
    if (name === 'gridex_manual_supplier_terms_verified_v1') return { data: true, error: null }
    throw new Error(`Undeclared readiness RPC: ${name}`)
  })
})

describe('manual supplier hard guards in unified dispatch readiness', () => {
  it('preserves the legacy ready path without introducing a proof dependency', async () => {
    expect((await dispatch()).ready).toBe(true)
    expect(io.rpc).not.toHaveBeenCalled()
  })

  // EU 2026/855 bilaga tabell III.1 steg 1.2–1.4 (G2-BINDNINGSTID-SPARR):
  // nothing from or about the current supplier holds the switch.
  it.each(['waiting_response', 'manual_review', 'binding_period', 'termination_fee', 'blocked'])
  ('does not block on current-supplier status %s and reports it as information', async (status) => {
    io.site = site({ current_supplier_response_status: status, current_supplier_name: null })
    const result = await dispatch()
    expect(result.ready).toBe(true)
    expect(result.blockers).not.toContainEqual(expect.objectContaining({ code: `current_supplier_${status}` }))
    expect(result.warnings).toContainEqual(expect.objectContaining({ code: 'current_supplier_missing' }))
  })

  it('does not block on a positive termination fee', async () => {
    io.site = site({ current_supplier_response_status: 'free_to_switch', current_supplier_termination_fee: 125 })
    const result = await dispatch()
    expect(result.ready).toBe(true)
    expect(result.blockers).not.toContainEqual(expect.objectContaining({ code: 'current_supplier_termination_fee' }))
  })

  it('does not block a moved customer (owner decision 2026-12-07)', async () => {
    io.customer = { id: 'customer-1', company_id: 'company-1', status: 'moved' }
    expect((await dispatch()).ready).toBe(true)
  })

  it('clears a stale supplier_customer_context_invalid reason when site and customer are active', async () => {
    io.site = site({ current_supplier_response_status: 'manual_review', metadata: { current_supplier_review_reason: 'supplier_customer_context_invalid' } })
    expect((await dispatch()).ready).toBe(true)
  })

  it.each(['missing_automation_user'])
  ('still blocks Gridex own customer review %s', async (reason) => {
    io.site = site({ current_supplier_response_status: 'manual_review', metadata: { current_supplier_review_reason: reason } })
    const result = await dispatch()
    expect(result.ready).toBe(false)
    expect(result.blockers).toContainEqual(expect.objectContaining({ code: 'gridex_customer_review_required' }))
  })

  // Gridex's own check is read directly, whatever the supplier status says.
  it.each([
    ['blocked plus protected identity', { current_supplier_response_status: 'blocked', protected_identity: true }, 'active'],
    ['legacy manual_review plus inactive site', { current_supplier_response_status: 'manual_review', is_active: false }, 'active'],
    ['legacy manual_review plus inactive customer', { current_supplier_response_status: 'manual_review' }, 'inactive'],
    ['free_to_switch plus terminated customer', { current_supplier_response_status: 'free_to_switch' }, 'terminated'],
  ])('blocks %s', async (_label, sitePatch, customerStatus) => {
    io.site = site(sitePatch)
    io.customer = { id: 'customer-1', company_id: 'company-1', status: customerStatus }
    const result = await dispatch()
    expect(result.ready).toBe(false)
    expect(result.blockers).toContainEqual(expect.objectContaining({ code: 'gridex_customer_review_required' }))
  })

  it.each([
    ['a customer row from another tenant', { id: 'customer-1', company_id: 'other-tenant', status: 'active' }],
    ['a missing customer row', null],
  ])('holds for %s (no own customer row)', async (_label, customer) => {
    io.customer = customer
    const result = await dispatch()
    expect(result.ready).toBe(false)
    expect(result.blockers).toContainEqual(expect.objectContaining({ code: 'gridex_customer_review_required' }))
  })

  it('does not hold a date earlier than the current supplier floor', async () => {
    io.site = site({ current_supplier_response_status: 'free_to_switch', metadata: { manual_supplier_terms: manualTerms } })
    io.selected.requested_start_date = '2027-03-31'
    const result = await dispatch()
    expect(result.ready).toBe(true)
    expect(result.readinessSnapshot.manual_supplier_commercial).toMatchObject({ sourceVerified: true, earliestSupplierStartDate: '2027-04-01', requestedStartDate: '2027-03-31' })
  })

  it('does not make dispatch wait for an unverified supplier reply', async () => {
    io.site = site({ current_supplier_response_status: 'free_to_switch', metadata: { manual_supplier_terms: manualTerms } })
    io.rpc.mockResolvedValue({ data: null, error: null })
    const result = await dispatch()
    expect(result.ready).toBe(true)
    expect(result.readinessSnapshot.manual_supplier_commercial).toMatchObject({ sourceVerified: false })
  })

  it('does not make a cancellation wait for supplier contract information', async () => {
    io.site = site({ current_supplier_response_status: 'blocked', current_supplier_termination_fee: 125 })
    io.selected.status = 'cancellation_requested'
    const result = await dispatch()
    expect(result.ready).toBe(true)
    expect(result.readinessSnapshot.manual_supplier_commercial).toMatchObject({ applies: false })
    expect(io.rpc).not.toHaveBeenCalled()
  })
})

describe('manual supplier commercial source as information', () => {
  function evaluate(patch: Row = {}, sitePatch: Row = {}) {
    return evaluateManualSupplierReadiness({ ...scope, site: site({ current_supplier_response_status: 'free_to_switch',
      metadata: { manual_supplier_terms: manualTerms }, ...sitePatch }), requestType: 'switch', requestedStartDate: '2027-04-01', ...patch })
  }

  it('records the exact source proof and the current supplier date', async () => {
    const result = await evaluate()
    expect(result.ready).toBe(true)
    expect(result.snapshot).toMatchObject({ sourceVerified: true, earliestSupplierStartDate: '2027-04-01', requestedStartDate: '2027-04-01' })
    expect(io.rpc.mock.calls).toEqual([
      ['gridex_manual_supplier_start_floor_v1', { p_company_id: 'company-1', p_customer_id: 'customer-1', p_site_id: 'site-1' }],
      ['gridex_manual_supplier_terms_verified_v1', { p_company_id: 'company-1', p_customer_id: 'customer-1', p_site_id: 'site-1', p_snapshot: manualTerms }],
    ])
  })

  it.each(['2027-03-01', '2027-04-01', '2027-05-01'])('allows start %s regardless of the current supplier date', async (requestedStartDate) => {
    expect((await evaluate({ requestedStartDate })).ready).toBe(true)
  })

  it.each([false, null, 'true', {}])('records but does not block on source proof %j', async (proof) => {
    io.rpc.mockImplementation(async (name: string) => ({ data: name === 'gridex_manual_supplier_terms_verified_v1' ? proof : '2027-04-01', error: null }))
    const result = await evaluate()
    expect(result.ready).toBe(true)
    expect(result.snapshot.sourceVerified).toBe(false)
    expect(result.snapshot.earliestSupplierStartDate).toBeNull()
  })

  it('records a thrown transport error as unverified without blocking', async () => {
    io.rpc.mockRejectedValue(new Error('synthetic transport outage'))
    const result = await evaluate()
    expect(result.ready).toBe(true)
    expect(result.snapshot.sourceVerified).toBe(false)
  })

  it('does not read proof for a forged metadata value', async () => {
    const result = await evaluate({}, { metadata: { manual_supplier_terms: '2027-01-01' } })
    expect(result.ready).toBe(true)
    expect(result.snapshot.sourceVerified).toBe(false)
    expect(io.rpc).not.toHaveBeenCalled()
  })

  it('rejects a site outside the supplied tenant or customer before proof reads', async () => {
    const result = await evaluate({}, { company_id: 'other-tenant' })
    expect(result.ready).toBe(false)
    expect(io.rpc).not.toHaveBeenCalled()
  })

  it.each([
    { requestType: 'move_in' }, { requestType: 'move_out_takeover' },
    { requestType: 'switch', transactionSubtype: 'LK' }, { requestType: 'switch', transactionSubtype: 'Z03LK' },
    { requestType: 'switch', transactionSubtype: 'C' }, { requestType: 'switch', transactionSubtype: 'Z03C' },
    { requestType: 'switch', requestStatus: 'cancellation_requested' },
  ])('does not inherit commercial normal-switch restrictions for %j', async (flow) => {
    const result = await evaluate(flow, { current_supplier_response_status: 'blocked', current_supplier_termination_fee: 500 })
    expect(result.ready).toBe(true)
    expect(result.snapshot.applies).toBe(false)
    expect(io.rpc).not.toHaveBeenCalled()
  })

  it('does not require a dispatch date for the current supplier floor', async () => {
    expect((await evaluate({ requestedStartDate: null })).ready).toBe(true)
  })
})
