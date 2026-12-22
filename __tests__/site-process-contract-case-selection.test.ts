// AVT-102: another case or metering point on the same facility must never steer
// date, metering point or grid owner for the proven contract. Case and metering
// point are chosen through the contract; ambiguity or disagreeing sources stop
// with a review result, and the context records which source decided each field.
// The switch-vs-move-in decision itself (AVT-096) is not changed here.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from './helpers/siteProcessContractDb'

const db = vi.hoisted(() => ({ current: null as ReturnType<typeof createFakeDb> | null }))
const io = vi.hoisted(() => ({ readiness: vi.fn(), facility: vi.fn() }))

vi.mock('@/lib/supabase/service', async () => {
  const { fakeSupabaseService } = await import('./helpers/siteProcessContractDb')
  return {
    supabaseService: new Proxy({}, {
      get: (_target, property) => (fakeSupabaseService(db.current!) as Record<string | symbol, unknown>)[property],
    }),
  }
})
vi.mock('@/lib/customer-operations/switchReadiness', () => ({ checkSupplierSwitchReadiness: io.readiness }))
vi.mock('@/lib/customer-operations/requestMissingFacilityInformation', () => ({ requestMissingFacilityInformation: io.facility }))

import { resolveCustomerSiteProcessContext } from '@/lib/customer-operations/customerSiteProcessContext'
import { evaluateCustomerIntake } from '@/lib/customer-operations/customerIntakeOrchestrator'

const COMPANY = '11111111-1111-4111-8111-111111111111'
const OTHER_COMPANY = '99999999-9999-4999-8999-999999999999'
const CUSTOMER = '22222222-2222-4222-8222-222222222222'
const SITE = '33333333-3333-4333-8333-333333333333'
const CONTRACT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const CONTRACT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const MP_A = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1'
const MP_B = 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1'
const GO_X = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1'
const GO_Y = 'd1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1'
const POA_A = '44444444-4444-4444-8444-000000000001'
const DOC_A = '55555555-5555-4555-8555-000000000001'
const REQ_A = 'e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1'
const REQ_B = 'f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1'

function contract(id: string, extra: Record<string, unknown> = {}) {
  const isA = id === CONTRACT_A
  return {
    id,
    company_id: COMPANY,
    customer_id: CUSTOMER,
    customer_site_id: SITE,
    site_id: SITE,
    metering_point_id: isA ? MP_A : MP_B,
    energy_direction: 'consumption',
    status: 'signed',
    signed_at: isA ? '2026-11-01T10:00:00Z' : '2026-12-01T10:00:00Z',
    requested_start_date: isA ? '2027-02-01' : '2027-03-15',
    starts_at: null,
    metadata: {},
    ...extra,
  }
}

function readiness(contractId: string) {
  return { company_id: COMPANY, customer_id: CUSTOMER, customer_site_id: SITE, customer_contract_id: contractId, agreement_ready: true, agreement_signed: true }
}

function meter(id: string, extra: Record<string, unknown> = {}) {
  const isA = id === MP_A
  return {
    id,
    company_id: COMPANY,
    customer_id: CUSTOMER,
    site_id: SITE,
    customer_site_id: SITE,
    status: 'active',
    product_direction: 'consumption',
    grid_owner_id: isA ? GO_X : GO_Y,
    grid_area_code: isA ? 'AAA' : 'BBB',
    price_area_code: 'SE3',
    ediel_metering_point_id: isA ? '735999000000000001' : '735999000000000002',
    created_at: isA ? '2026-01-01T00:00:00Z' : '2026-06-01T00:00:00Z',
    ...extra,
  }
}

function switchRequest(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    company_id: COMPANY,
    customer_id: CUSTOMER,
    site_id: SITE,
    customer_site_id: SITE,
    status: 'queued',
    request_type: 'switch',
    requested_start_date: null,
    metadata: {},
    contract_id: null,
    customer_contract_id: null,
    metering_point_id: null,
    communication_route_id: null,
    ediel_route_profile_id: null,
    created_at: '2026-12-10T00:00:00Z',
    ...extra,
  }
}

function gridOwner(id: string) {
  return { id, verified_for_customer_flow: true, technical_owner_only: false, verification_status: 'verified', prodat_ready_for_customer_flow: true, supplier_switch_ready: true, route_status: 'ready' }
}

function seed(overrides: Partial<Record<string, Array<Record<string, unknown>>>> = {}) {
  db.current!.rows = {
    customer_sites: [{ id: SITE, company_id: COMPANY, customer_id: CUSTOMER, facility_id: null, normalized_facility_id: null, grid_owner_id: GO_X, grid_area_code: 'AAA', price_area_code: 'SE3', current_supplier_name: 'Gammal leverantör', metadata: {} }],
    customer_contracts: [contract(CONTRACT_A), contract(CONTRACT_B)],
    customer_contract_lifecycle_readiness_v: [readiness(CONTRACT_A), readiness(CONTRACT_B)],
    metering_points: [meter(MP_B), meter(MP_A)],
    supplier_switch_requests: [],
    powers_of_attorney: [{
      id: POA_A, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, customer_site_id: SITE,
      contract_id: CONTRACT_A, customer_contract_id: CONTRACT_A, metering_point_id: null,
      scope: 'supplier_switch', status: 'signed', signed_at: '2026-11-01T10:00:00Z', accepted_at: '2026-11-01T10:00:00Z',
      valid_from: '2026-11-01', valid_to: '2028-12-31', valid_until: null, expires_at: null, revoked_at: null,
      signed_scope_snapshot: ['supplier_switch'], scope_summary: {}, fullmakt_snapshot: {}, created_at: '2026-11-01T10:00:00Z',
    }],
    customer_authorization_documents: [{ id: DOC_A, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, power_of_attorney_id: POA_A, customer_contract_id: CONTRACT_A, status: 'active' }],
    authorization_scopes: [{ id: 's1', company_id: COMPANY, customer_id: CUSTOMER, authorization_document_id: DOC_A, status: 'active', revoked_at: null, valid_from: '2026-11-01', valid_to: '2028-12-31', covers_current_supplier_contract: true, covers_grid_owner_data: true }],
    grid_owners: [gridOwner(GO_X), gridOwner(GO_Y)],
    grid_owner_contact_channels: [],
    grid_owner_information_requests: [],
    ...overrides,
  }
}

const contextFor = (contractId: string | null, companyId = COMPANY) =>
  resolveCustomerSiteProcessContext({ companyId, customerId: CUSTOMER, siteId: SITE, contractId })

const codes = (blockers: Array<{ code: string }>) => blockers.map((blocker) => blocker.code)

beforeEach(() => {
  db.current = createFakeDb()
  io.readiness.mockReset()
  io.readiness.mockResolvedValue({ ready: true, blockers: [], warnings: [], nextRequiredAction: 'start', readinessSnapshot: {} })
  io.facility.mockReset()
})

describe('AVT-102: ärende och mätpunkt väljs genom det bevisade avtalet', () => {
  it('basfall: avtal A utan andra ärenden är klart och redovisar källorna', async () => {
    seed()
    const context = await contextFor(CONTRACT_A)
    expect(context.blockers).toEqual([])
    expect(context.selectionReady).toBe(true)
    expect(context.contractId).toBe(CONTRACT_A)
    expect(context.meteringPointId).toBe(MP_A)
    expect(context.gridOwnerId).toBe(GO_X)
    expect(context.requestedStartDate).toBe('2027-02-01')
    expect(context.evidence.field_sources).toMatchObject({
      metering_point: 'customer_contracts.metering_point_id',
      grid_owner_id: 'metering_points.grid_owner_id',
      requested_start_date: 'customer_contracts.requested_start_date',
    })
  })

  it('öppet ärende för avtal B ger inte B:s startdatum åt avtal A och stoppar för granskning', async () => {
    seed({ supplier_switch_requests: [switchRequest(REQ_B, { request_type: 'move_in', customer_contract_id: CONTRACT_B, contract_id: CONTRACT_B, requested_start_date: '2027-03-15' })] })
    const context = await contextFor(CONTRACT_A)
    expect(context.requestedStartDate).toBe('2027-02-01')
    expect(context.selectionReady).toBe(false)
    expect(codes(context.blockers)).toContain('other_contract_open_case_on_site')

    const decision = await evaluateCustomerIntake({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT_A })
    expect(decision.state).toBe('needs_admin_review')
    expect(decision.nextAction).toBe('review_blocker')
    expect(codes(decision.blockers)).toContain('other_contract_open_case_on_site')
    expect(decision.references.supplierSwitchRequestId).toBeNull()
    expect(io.readiness).not.toHaveBeenCalled()
  })

  it('eget ärende för avtal A bestämmer datum och ärendereferens', async () => {
    seed({ supplier_switch_requests: [switchRequest(REQ_A, { status: 'submitted', submitted_at: '2026-12-10T00:00:00Z', customer_contract_id: CONTRACT_A, requested_start_date: '2027-02-10', metering_point_id: MP_A })] })
    const context = await contextFor(CONTRACT_A)
    expect(context.selectionReady).toBe(true)
    expect(context.requestedStartDate).toBe('2027-02-10')
    expect(context.evidence.field_sources).toMatchObject({ requested_start_date: `supplier_switch_requests.requested_start_date:${REQ_A}` })

    const decision = await evaluateCustomerIntake({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT_A })
    expect(decision.state).toBe('supplier_switch_waiting_response')
    expect(decision.references.supplierSwitchRequestId).toBe(REQ_A)
  })

  it('två öppna ärenden för samma avtal är tvetydigt', async () => {
    seed({ supplier_switch_requests: [
      switchRequest(REQ_A, { customer_contract_id: CONTRACT_A, requested_start_date: '2027-02-10' }),
      switchRequest(REQ_B, { contract_id: CONTRACT_A, requested_start_date: '2027-02-20', created_at: '2026-12-11T00:00:00Z' }),
    ] })
    const context = await contextFor(CONTRACT_A)
    expect(context.selectionReady).toBe(false)
    expect(codes(context.blockers)).toContain('switch_request_ambiguous_for_contract')
    expect(context.requestedStartDate).toBe('2027-02-01')
  })

  it('ärende utan avtalslänk eller med motstridiga avtalsfält används inte och stoppar', async () => {
    seed({ supplier_switch_requests: [switchRequest(REQ_B, { requested_start_date: '2027-03-15' })] })
    let context = await contextFor(CONTRACT_A)
    expect(codes(context.blockers)).toContain('switch_request_contract_link_missing')
    expect(context.requestedStartDate).toBe('2027-02-01')

    seed({ supplier_switch_requests: [switchRequest(REQ_B, { contract_id: CONTRACT_A, customer_contract_id: CONTRACT_B, requested_start_date: '2027-03-15' })] })
    context = await contextFor(CONTRACT_A)
    expect(codes(context.blockers)).toContain('switch_request_contract_link_conflict')
    expect(context.requestedStartDate).toBe('2027-02-01')
  })

  it('två aktiva mätpunkter: avtalets mätpunkt och nätägare väljs, inte den först returnerade', async () => {
    seed()
    const context = await contextFor(CONTRACT_A)
    expect(context.meteringPointId).toBe(MP_A)
    expect(context.meteringPointExternalId).toBe('735999000000000001')
    expect(context.gridOwnerId).toBe(GO_X)
    expect(context.gridAreaCode).toBe('AAA')
  })

  it('avtal utan mätpunkt och två aktiva kandidater ger granskning', async () => {
    seed({ customer_contracts: [contract(CONTRACT_A, { metering_point_id: null }), contract(CONTRACT_B)] })
    const context = await contextFor(CONTRACT_A)
    expect(context.meteringPointId).toBeNull()
    expect(context.selectionReady).toBe(false)
    expect(codes(context.blockers)).toContain('metering_point_ambiguous')

    const decision = await evaluateCustomerIntake({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT_A })
    expect(decision.state).toBe('needs_admin_review')
    expect(codes(decision.blockers)).toContain('metering_point_ambiguous')
    expect(io.readiness).not.toHaveBeenCalled()
    expect(io.facility).not.toHaveBeenCalled()
  })

  it('avtal utan mätpunkt och en enda aktiv kandidat i rätt riktning används', async () => {
    seed({
      customer_contracts: [contract(CONTRACT_A, { metering_point_id: null })],
      metering_points: [meter(MP_B, { product_direction: 'production' }), meter(MP_A)],
    })
    const context = await contextFor(CONTRACT_A)
    expect(context.meteringPointId).toBe(MP_A)
    expect(context.selectionReady).toBe(true)
  })

  it('avtalets mätpunkt saknas på anläggningen eller ärendet pekar på annan mätpunkt', async () => {
    seed({ metering_points: [meter(MP_B)] })
    let context = await contextFor(CONTRACT_A)
    expect(context.meteringPointId).toBeNull()
    expect(codes(context.blockers)).toContain('contract_metering_point_not_on_site')

    seed({ supplier_switch_requests: [switchRequest(REQ_A, { customer_contract_id: CONTRACT_A, metering_point_id: MP_B })] })
    context = await contextFor(CONTRACT_A)
    expect(context.meteringPointId).toBeNull()
    expect(codes(context.blockers)).toContain('metering_point_source_conflict')
  })

  it('mätpunktens och anläggningens nätägare är olika: granskning', async () => {
    seed()
    db.current!.rows.customer_sites[0].grid_owner_id = GO_Y
    const context = await contextFor(CONTRACT_A)
    expect(context.gridOwnerId).toBeNull()
    expect(codes(context.blockers)).toContain('grid_owner_source_conflict')

    const decision = await evaluateCustomerIntake({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT_A })
    expect(decision.state).toBe('needs_admin_review')
    expect(codes(decision.blockers)).toContain('grid_owner_source_conflict')
  })

  it('orkestratorn skickar avtal A:s datum till readiness', async () => {
    seed()
    const decision = await evaluateCustomerIntake({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT_A })
    expect(decision.state).toBe('ready_for_supplier_switch')
    expect(io.readiness).toHaveBeenCalledWith(expect.objectContaining({ contractId: CONTRACT_A, requestedStartDate: '2027-02-01' }))
  })

  it('annat bolag: anläggningen nekas och annat bolags ärende påverkar inte', async () => {
    seed()
    await expect(contextFor(CONTRACT_A, OTHER_COMPANY)).rejects.toThrow('customer_site_not_found_or_wrong_scope')

    seed({ supplier_switch_requests: [switchRequest(REQ_B, { company_id: OTHER_COMPANY, customer_contract_id: CONTRACT_A, requested_start_date: '2027-03-15' })] })
    const context = await contextFor(CONTRACT_A)
    expect(context.selectionReady).toBe(true)
    expect(context.requestedStartDate).toBe('2027-02-01')
    const decision = await evaluateCustomerIntake({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT_A })
    expect(decision.references.supplierSwitchRequestId).toBeNull()
  })

  it('saknade anläggningsuppgifter begärs för avtalet, även när anläggningen har två signerade avtal', async () => {
    seed({
      customer_contracts: [contract(CONTRACT_A, { metering_point_id: null }), contract(CONTRACT_B, { metering_point_id: null })],
      metering_points: [],
    })
    io.facility.mockResolvedValue({ status: 'manual_email_queued', requestId: 'req-1', blockers: [], nextAction: { code: 'wait', message: 'Väntar.' } })
    const decision = await evaluateCustomerIntake({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT_A, autoEnsureFacilityLookup: true })
    expect(io.facility).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT_A }))
    expect(decision.state).toBe('facility_lookup_waiting_response')
  })
})
