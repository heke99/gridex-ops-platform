// Plan §11 (phase 2, avtalsmallar-plan): the supplier switch worker
// (processSupplierSwitch) uses the signed contract's own metering point (the job's
// metering_point_id, set from the contract) when that point belongs to the job's
// site, and falls back to the site's candidate rule otherwise. For a manually
// registered customer whose site has a complete address but no grid owner, a job
// with a signed contract first runs the grid-owner lookup
// (resolveCustomerSiteGridOwner, company-, customer- and site-bound) so the intake
// can continue to the fullmakt-based facility request. Synthetic ids.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { JobRow } from '@/lib/customer-operations/automation.part-1'

const h = vi.hoisted(() => ({
  authorize: vi.fn(), site: vi.fn(), points: vi.fn(), resume: vi.fn(), open: vi.fn(),
  createSwitch: vi.fn(), dispatch: vi.fn(), event: vi.fn(), readiness: vi.fn(), resolveGridOwner: vi.fn(), siteRow: vi.fn(),
}))
// The site is read company-, customer- and site-bound before the lookup.
// No own ongoing supply here; that path is proven in supplier-switch-entry-flows.
vi.mock('@/lib/customer-operations/ongoingOwnSupply', () => ({ findOngoingOwnSupply: async () => null, takeOverOngoingOwnSupply: async () => null }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  const filters: Record<string, unknown> = {}
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: (key: string, value: unknown) => { filters[key] = value; return chain },
    maybeSingle: async () => {
      const row = h.siteRow()
      const match = table === 'customer_sites' && Object.entries(filters).every(([key, value]) => row[key] === value)
      return { data: match ? row : null, error: null }
    },
  }
  return chain
} } }))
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
vi.mock('@/lib/operations/readiness', () => ({ evaluateSiteSwitchReadiness: h.readiness }))
vi.mock('@/lib/customer-operations/automation.part-2', () => ({
  normalizeVerifiedMeteringPointIdentity: async (x: { point: unknown }) => x.point,
  linkOperationResources: vi.fn(),
  persistSupplierSwitchBlockerMetadata: vi.fn(),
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
  resolveCustomerSiteGridOwner: h.resolveGridOwner,
}))

import { processSupplierSwitch } from '@/lib/customer-operations/automation.part-3'

function id(n: number) { return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}` }

function job(input: { company?: string; point?: string | null; payload?: Record<string, unknown> } = {}): JobRow {
  return { id: id(1), company_id: input.company ?? id(2), customer_id: id(3), customer_site_id: id(4),
    metering_point_id: input.point === undefined ? id(6) : input.point, job_type: 'start_supplier_switch', status: 'running', priority: 25,
    idempotency_key: `contract-signed:${id(8)}`, payload: input.payload ?? { contract_id: id(8) },
    result: {}, attempts: 1, max_attempts: 5, run_after: '2026-12-20T00:00:00Z',
    locked_at: '2026-12-20T00:00:00Z', locked_by: 'synthetic-worker', lock_token: id(16),
    last_error: null, created_by: id(7), operation_id: id(9) }
}

const otherPoint = { id: id(5), site_id: id(4), status: 'active', meter_point_id: '735999000000000005', grid_owner_id: id(11) }
const contractPoint = { id: id(6), site_id: id(4), status: 'pending_validation', meter_point_id: '735999000000000006', grid_owner_id: id(11) }
let siteRow: Record<string, unknown>

beforeEach(() => {
  vi.clearAllMocks()
  siteRow = { id: id(4), company_id: id(2), customer_id: id(3), facility_id: '735999000000000006', grid_owner_id: id(11),
    street: 'Exempelgatan 1', postal_code: '123 45', city: 'Exempelstad' }
  h.authorize.mockImplementation(async (row: JobRow) => ({ actorUserId: id(7), companyId: row.company_id }))
  h.site.mockImplementation(async () => siteRow)
  h.siteRow.mockImplementation(() => siteRow)
  h.points.mockResolvedValue([otherPoint, contractPoint])
  // Like the real rule: the first active point, else the first point it is given.
  h.readiness.mockImplementation((params: { meteringPoints: Array<{ id: string; status: string }> }) => ({
    isReady: true, issues: [],
    candidateMeteringPointId: (params.meteringPoints.find((p) => p.status === 'active') ?? params.meteringPoints[0])?.id ?? null,
  }))
  h.open.mockResolvedValue(null)
  h.createSwitch.mockImplementation(async () => ({ id: id(20) }))
  h.dispatch.mockResolvedValue({ ok: true, duplicate: false })
  h.resume.mockResolvedValue({ nextAction: 'wait_for_grid_owner', customerMessage: 'x', state: 'waiting', blockers: [],
    references: { gridOwnerInformationRequestId: id(30) } })
  h.resolveGridOwner.mockResolvedValue({ state: 'verified', result: {} })
})

const switchPoint = () => (h.createSwitch.mock.calls[0][1] as { meteringPoint: { id: string } }).meteringPoint.id

describe('the contract’s own metering point', () => {
  it('is the switch point and the readiness point, even when the site has another active point', async () => {
    const outcome = await processSupplierSwitch(job())
    expect(outcome.status).toBe('completed')
    expect(switchPoint()).toBe(id(6))
    const params = h.readiness.mock.calls[0][0] as { meteringPoints: unknown[]; poaMeteringPoints: unknown[] }
    expect(params.meteringPoints).toEqual([contractPoint])
    // The fullmakt's point rule still sees every point of the site.
    expect(params.poaMeteringPoints).toEqual([otherPoint, contractPoint])
    expect((h.createSwitch.mock.calls[0][1] as { automationKey: string }).automationKey).toContain(id(6))
  })

  it('falls back to the site candidate when the job has no point or a point outside the site', async () => {
    await processSupplierSwitch(job({ point: null }))
    expect(switchPoint()).toBe(id(5))
    h.createSwitch.mockClear()
    await processSupplierSwitch(job({ point: id(40) }))
    expect(switchPoint()).toBe(id(5))
    expect((h.readiness.mock.calls[1][0] as { meteringPoints: unknown[] }).meteringPoints).toEqual([otherPoint, contractPoint])
  })
})

describe('grid-owner lookup for a signed contract without a grid owner', () => {
  beforeEach(() => { siteRow = { ...siteRow, facility_id: null, grid_owner_id: null } })

  it('runs company-, customer- and site-bound before the intake continues', async () => {
    const order: string[] = []
    h.resolveGridOwner.mockImplementation(async () => { order.push('grid_owner'); return { state: 'verified', result: {} } })
    h.resume.mockImplementation(async () => { order.push('intake'); return { nextAction: 'wait_for_grid_owner', customerMessage: 'x', state: 'waiting', blockers: [], references: { gridOwnerInformationRequestId: id(30) } } })
    const outcome = await processSupplierSwitch(job())
    expect(order).toEqual(['grid_owner', 'intake'])
    expect(h.resolveGridOwner).toHaveBeenCalledWith({ companyId: id(2), customerId: id(3), siteId: id(4), actorUserId: id(7),
      operationId: id(9), customerOperationJobId: id(1) })
    expect(h.resume.mock.calls[0][0]).toMatchObject({ companyId: id(2), siteId: id(4), contractId: id(8) })
    expect(outcome.status).toBe('waiting_response')
    expect(h.createSwitch).not.toHaveBeenCalled()
  })

  it('a failed lookup does not stop the intake', async () => {
    h.resolveGridOwner.mockRejectedValue(new Error('resolver down'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const outcome = await processSupplierSwitch(job())
    expect(h.resume).toHaveBeenCalledTimes(1)
    expect(outcome.status).toBe('waiting_response')
    spy.mockRestore()
  })

  it.each([
    ['no signed contract on the job', { payload: {} }, {}],
    ['grid owner, grid area and price area already set', {}, { grid_owner_id: id(11), grid_area_code: 'STH', price_area_code: 'SE3' }],
    ['an incomplete address', {}, { postal_code: '12' }],
    ['no city', {}, { city: ' ' }],
  ])('is not run with %s', async (_label, jobInput, siteChange) => {
    siteRow = { ...siteRow, ...siteChange }
    await processSupplierSwitch(job(jobInput))
    expect(h.resolveGridOwner).not.toHaveBeenCalled()
    expect(h.resume).toHaveBeenCalledTimes(1)
  })

  it('each company looks up its own site (two companies)', async () => {
    await processSupplierSwitch(job())
    siteRow = { ...siteRow, company_id: id(13) }
    await processSupplierSwitch(job({ company: id(13), payload: { contract_id: id(14) } }))
    expect(h.resolveGridOwner.mock.calls.map((call) => (call[0] as { companyId: string }).companyId)).toEqual([id(2), id(13)])
  })
})
