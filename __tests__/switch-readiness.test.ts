import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'
import type { PowerOfAttorneyRow } from '@/lib/operations/types'

// ---------------------------------------------------------------------------
// Mocked collaborators for the unified checkSupplierSwitchReadiness gate.
// ---------------------------------------------------------------------------

const dbMocks = vi.hoisted(() => ({
  findCustomerSiteById: vi.fn(),
  listMeteringPointsForSite: vi.fn(),
  listPowersOfAttorneyByCustomerId: vi.fn(),
  findOpenSupplierSwitchRequestForSite: vi.fn(),
}))

// The customer row read for the identity check-digit warning (null: none stored).
const customerRow = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
// The contract row (the fullmakt's metering point is compared with its point).
const contractRow = vi.hoisted(() => ({ current: { id: 'contract-1' } as Record<string, unknown> }))

const collaboratorMocks = vi.hoisted(() => ({
  evaluateSupplierSwitchSchedule: vi.fn(),
  findActiveSwitchLifecycleBlock: vi.fn(),
  evaluateCustomerProcessRouteReadiness: vi.fn(),
  getGridOwnerVerification: vi.fn(),
  contractColumns: vi.fn(),
  verifyAuthorizationScopeCoverage: vi.fn(),
}))

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      const response =
        table === 'customer_contracts'
          ? { data: contractRow.current, error: null, count: 1 }
          : table === 'customer_contract_lifecycle_readiness_v'
            ? {
                data: {
                  customer_contract_id: 'contract-1',
                  company_id: 'company-1',
                  customer_id: 'customer-1',
                  customer_site_id: 'site-1',
                  accepted_document_count: 5,
                  blockers: [],
                  switch_ready: true,
                },
                error: null,
                count: 1,
              }
            : table === 'supplier_switch_requests'
              ? { data: {
                  id: 'switch-1', company_id: 'company-1', customer_id: 'customer-1',
                  site_id: 'site-1', metering_point_id: 'mp-1', status: 'scheduled',
                  request_type: 'switch', prodat_variant: 'L', prodat_reason: 'Z22',
                  requested_start_date: '2026-06-15',
                }, error: null, count: 1 }
              : table === 'customers'
                ? { data: customerRow.current, error: null, count: 1 }
                : { data: null, error: null, count: 1 }
      const builder = {
        select: (columns: string) => {
          if (table === 'customer_contracts') collaboratorMocks.contractColumns(columns)
          return builder
        },
        eq: () => builder,
        or: () => builder,
        order: () => builder,
        limit: () => builder,
        maybeSingle: () => builder,
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve(response).then(resolve),
      }
      return builder
    },
  },
}))
vi.mock('@/lib/operations/db', () => dbMocks)
vi.mock('@/lib/operations/supplierSwitchScheduler', () => ({
  evaluateSupplierSwitchSchedule: collaboratorMocks.evaluateSupplierSwitchSchedule,
}))
vi.mock('@/lib/operations/switchLifecycleBlocks', () => ({
  findActiveSwitchLifecycleBlock: collaboratorMocks.findActiveSwitchLifecycleBlock,
}))
vi.mock('@/lib/customer-operations/customerProcessRouteReadiness', () => ({
  evaluateCustomerProcessRouteReadiness: collaboratorMocks.evaluateCustomerProcessRouteReadiness,
}))
vi.mock('@/lib/grid-owners/verification', () => ({
  getGridOwnerVerification: collaboratorMocks.getGridOwnerVerification,
}))
vi.mock('@/lib/legal/authorizationChain', () => ({
  verifyAuthorizationScopeCoverage: collaboratorMocks.verifyAuthorizationScopeCoverage,
}))

import { evaluateSiteSwitchReadiness } from '@/lib/operations/readiness'
import { checkSupplierSwitchReadiness } from '@/lib/customer-operations/switchReadiness'

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const NOW = new Date('2026-05-15T12:00:00Z')

function site(overrides: Partial<CustomerSiteRow> = {}): CustomerSiteRow {
  return {
    id: 'site-1',
    customer_id: 'customer-1',
    site_name: 'Villa Ekbacken',
    facility_id: '735999000000000006',
    grid_owner_id: 'grid-owner-1',
    price_area_code: 'SE3',
    grid_area_code: 'STH',
    move_in_date: '2026-04-01',
    current_supplier_name: 'Gamla Elbolaget AB',
    ...overrides,
  } as CustomerSiteRow
}

function meteringPoint(overrides: Partial<MeteringPointRow> = {}): MeteringPointRow {
  return {
    id: 'mp-1',
    company_id: 'company-1',
    customer_id: 'customer-1',
    site_id: 'site-1',
    meter_point_id: '735999000000000006',
    ediel_reference: null,
    status: 'active',
    grid_owner_id: 'grid-owner-1',
    price_area_code: 'SE3',
    grid_area_code: 'STH',
    ...overrides,
  } as MeteringPointRow
}

function signedPoa(overrides: Partial<PowerOfAttorneyRow> = {}): PowerOfAttorneyRow {
  return {
    id: 'poa-1',
    company_id: 'company-1',
    customer_id: 'customer-1',
    site_id: 'site-1',
    scope: 'supplier_switch',
    signed_scope_snapshot: [],
    contract_id: 'contract-1',
    status: 'signed',
    signed_at: '2026-04-20T10:00:00Z',
    valid_from: '2026-04-20',
    valid_to: null,
    document_path: 'poa/poa-1.pdf',
    reference: 'POA-1',
    notes: null,
    created_at: '2026-04-20T10:00:00Z',
    updated_at: '2026-04-20T10:00:00Z',
    created_by: null,
    updated_by: null,
    ...overrides,
  } as PowerOfAttorneyRow
}

// ---------------------------------------------------------------------------
// Pure site readiness: every blocker class
// ---------------------------------------------------------------------------

describe('evaluateSiteSwitchReadiness (pure)', () => {
  it('is ready when POA is signed for the exact site and the metering point is complete', () => {
    const result = evaluateSiteSwitchReadiness({
      site: site(),
      meteringPoints: [meteringPoint()],
      powersOfAttorney: [signedPoa()],
      now: NOW,
    })

    expect(result.isReady).toBe(true)
    expect(result.issues).toHaveLength(0)
    expect(result.candidateMeteringPointId).toBe('mp-1')
    expect(result.latestPowerOfAttorneyId).toBe('poa-1')
  })

  it.each([
    ['power_of_attorney_missing', { powersOfAttorney: [] as PowerOfAttorneyRow[] }],
    ['power_of_attorney_not_signed', { powersOfAttorney: [signedPoa({ status: 'draft' as PowerOfAttorneyRow['status'] })] }],
  ])('flags %s', (code, overrides) => {
    const result = evaluateSiteSwitchReadiness({
      site: site(),
      meteringPoints: [meteringPoint()],
      powersOfAttorney: overrides.powersOfAttorney,
      now: NOW,
    })
    expect(result.isReady).toBe(false)
    expect(result.issues.map((issue) => issue.code)).toContain(code)
  })

  it('flags an expired exact-site POA as not valid', () => {
    const result = evaluateSiteSwitchReadiness({
      site: site(),
      meteringPoints: [meteringPoint()],
      powersOfAttorney: [signedPoa({ valid_to: '2026-01-01' })],
      now: NOW,
    })
    expect(result.issues.map((issue) => issue.code)).toContain('power_of_attorney_not_signed')
  })

  it('does not use a site-less supplier-switch POA for a site-scoped operation', () => {
    const result = evaluateSiteSwitchReadiness({
      site: site(),
      meteringPoints: [meteringPoint()],
      powersOfAttorney: [signedPoa({ site_id: null })],
      now: NOW,
    })

    expect(result.isReady).toBe(false)
    expect(result.issues.map((issue) => issue.code)).toContain('power_of_attorney_missing')
    expect(result.latestPowerOfAttorneyId).toBeNull()
  })

  it('does not use Site A power of attorney for Site B', () => {
    const siteB = site({ id: 'site-2', facility_id: '735999000000000013' })
    const pointB = meteringPoint({
      id: 'mp-2',
      site_id: 'site-2',
      meter_point_id: '735999000000000013',
    })
    const result = evaluateSiteSwitchReadiness({
      site: siteB,
      meteringPoints: [pointB],
      powersOfAttorney: [signedPoa({ site_id: 'site-1' })],
      now: NOW,
    })

    expect(result.isReady).toBe(false)
    expect(result.issues.map((issue) => issue.code)).toContain('power_of_attorney_missing')
    expect(result.latestPowerOfAttorneyId).toBeNull()
  })

  it('flags metering_point_missing when the site has no metering points', () => {
    const result = evaluateSiteSwitchReadiness({
      site: site(),
      meteringPoints: [],
      powersOfAttorney: [signedPoa()],
      now: NOW,
    })
    expect(result.issues.map((issue) => issue.code)).toContain('metering_point_missing')
  })

  it('flags meter_point_id_missing when the point lacks id and verified Ediel reference', () => {
    const result = evaluateSiteSwitchReadiness({
      site: site(),
      meteringPoints: [meteringPoint({ meter_point_id: null, ediel_reference: null })],
      powersOfAttorney: [signedPoa()],
      now: NOW,
    })
    expect(result.issues.map((issue) => issue.code)).toContain('meter_point_id_missing')
  })

  it('flags grid owner / grid area / price area gaps', () => {
    const result = evaluateSiteSwitchReadiness({
      site: site({ grid_owner_id: null, grid_area_code: null, price_area_code: null }),
      meteringPoints: [meteringPoint({ grid_owner_id: null, grid_area_code: null, price_area_code: null })],
      powersOfAttorney: [signedPoa()],
      now: NOW,
    })
    const codes = result.issues.map((issue) => issue.code)
    expect(codes).toContain('grid_owner_missing')
    expect(codes).toContain('grid_area_missing')
    expect(codes).toContain('price_area_missing')
  })

  it('flags missing current supplier and move-in date as normal-priority issues', () => {
    const result = evaluateSiteSwitchReadiness({
      site: site({ current_supplier_name: null, move_in_date: null }),
      meteringPoints: [meteringPoint()],
      powersOfAttorney: [signedPoa()],
      now: NOW,
    })
    const normalIssues = result.issues.filter((issue) => issue.priority === 'normal')
    expect(normalIssues.map((issue) => issue.code).sort()).toEqual([
      'current_supplier_missing',
      'move_in_date_missing',
    ])
  })
})

// ---------------------------------------------------------------------------
// Unified gate: tenancy, duplicate switch, snapshot shape
// ---------------------------------------------------------------------------

function primeHappyPath() {
  dbMocks.findCustomerSiteById.mockResolvedValue({ ...site(), company_id: 'company-1' })
  dbMocks.listMeteringPointsForSite.mockResolvedValue([meteringPoint()])
  dbMocks.listPowersOfAttorneyByCustomerId.mockResolvedValue([signedPoa()])
  dbMocks.findOpenSupplierSwitchRequestForSite.mockResolvedValue(null)
  collaboratorMocks.findActiveSwitchLifecycleBlock.mockResolvedValue(null)
  collaboratorMocks.getGridOwnerVerification.mockResolvedValue({
    gridOwnerId: 'grid-owner-1',
    verificationStatus: 'verified',
    canStartSupplierSwitch: true,
    canUseForProdat: true,
    verifiedForCustomerFlow: true,
    nextAction: null,
  })
  collaboratorMocks.evaluateCustomerProcessRouteReadiness.mockResolvedValue({
    ready: true,
    routeProfileId: 'route-profile-1',
    communicationRouteId: 'route-1',
    family: 'PRODAT',
    code: 'Z03',
    blockers: [],
    warnings: [],
  })
  collaboratorMocks.evaluateSupplierSwitchSchedule.mockResolvedValue({ ok: true, window: null, blockers: [] })
  collaboratorMocks.verifyAuthorizationScopeCoverage.mockResolvedValue({
    covered: true,
    missing: [],
    healed: false,
    schemaAvailable: true,
  })
}

const BASE_INPUT = {
  companyId: 'company-1',
  customerId: 'customer-1',
  siteId: 'site-1',
}

beforeEach(() => {
  vi.clearAllMocks()
  // Gridex's own check reads the tenant's customer row; a missing row holds.
  customerRow.current = { id: 'customer-1', company_id: 'company-1', status: 'active' }
  contractRow.current = { id: 'contract-1' }
  primeHappyPath()
})

describe('checkSupplierSwitchReadiness (unified gate)', () => {
  it('is ready and produces a versioned readiness snapshot when all systems pass', async () => {
    const result = await checkSupplierSwitchReadiness(BASE_INPUT)

    expect(result.ready).toBe(true)
    expect(result.blockers).toHaveLength(0)
    expect(result.nextRequiredAction).toBe('Redo för leverantörsbyte.')

    expect(result.readinessSnapshot).toMatchObject({
      version: 'supplier_switch_readiness_v1',
      company_id: 'company-1',
      customer_id: 'customer-1',
      site_id: 'site-1',
      ready: true,
    })
    expect(result.readinessSnapshot.evaluated_at).toBeTruthy()
    expect(result.readinessSnapshot.site_readiness).toMatchObject({ is_ready: true })
    expect(Array.isArray(result.readinessSnapshot.blockers)).toBe(true)
    expect(Array.isArray(result.readinessSnapshot.warnings)).toBe(true)
  })

  it('blocks when the site belongs to another tenant', async () => {
    dbMocks.findCustomerSiteById.mockResolvedValue({ ...site(), company_id: 'company-2' })

    const result = await checkSupplierSwitchReadiness(BASE_INPUT)

    expect(result.ready).toBe(false)
    expect(result.blockers.map((blocker) => blocker.code)).toEqual(['site_not_found'])
    expect(result.site).toBeNull()
  })

  it('blocks a duplicate switch when an open supplier switch already exists', async () => {
    dbMocks.findOpenSupplierSwitchRequestForSite.mockResolvedValue({ id: 'switch-1', status: 'sent' })

    const result = await checkSupplierSwitchReadiness(BASE_INPUT)

    expect(result.ready).toBe(false)
    expect(result.blockers.map((blocker) => blocker.code)).toContain('duplicate_open_supplier_switch')
    expect(result.openSwitchRequestId).toBe('switch-1')
  })

  it('allows re-validation of an existing switch without flagging itself as duplicate', async () => {
    dbMocks.findOpenSupplierSwitchRequestForSite.mockResolvedValue({ id: 'switch-1', status: 'sent' })

    const result = await checkSupplierSwitchReadiness({ ...BASE_INPUT, switchRequestId: 'switch-1' })

    expect(result.blockers.map((blocker) => blocker.code)).not.toContain('duplicate_open_supplier_switch')
    expect(result.openSwitchRequestId).toBe('switch-1')
  })

  it.each(['supplier_switch', 'move_in', 'move_out', 'takeover'])('uses agreement metadata %s before deciding the owner and route', async process => {
    dbMocks.findCustomerSiteById.mockResolvedValue({ ...site({ move_in_date: null }), company_id: BASE_INPUT.companyId })
    contractRow.current = { ...contractRow.current, metadata: { process_type: process } }
    await checkSupplierSwitchReadiness({ ...BASE_INPUT, contractId: 'contract-1', now: NOW })
    expect(collaboratorMocks.contractColumns).toHaveBeenCalledWith(expect.stringMatching(/(?:^|,)metadata(?:,|$)/))
    const normalSwitch = process === 'supplier_switch'
    expect(collaboratorMocks.getGridOwnerVerification).toHaveBeenCalledWith('grid-owner-1', BASE_INPUT.companyId, { normalSwitch, environment: 'production' })
    expect(collaboratorMocks.evaluateCustomerProcessRouteReadiness).toHaveBeenCalledWith(expect.objectContaining({ normalSwitch }))
  })

  it('blocks when the grid owner is not verified for supplier switches', async () => {
    collaboratorMocks.getGridOwnerVerification.mockResolvedValue({
      gridOwnerId: 'grid-owner-1',
      verificationStatus: 'unverified',
      canStartSupplierSwitch: false,
      canUseForProdat: false,
      verifiedForCustomerFlow: false,
      nextAction: 'Verifiera nätägaren.',
    })

    const result = await checkSupplierSwitchReadiness(BASE_INPUT)

    expect(result.ready).toBe(false)
    expect(result.blockers.map((blocker) => blocker.code)).toContain('grid_owner_not_verified')
  })

  it.each([[0, 'grid_owner_no_electronic_switch'], [1, 'grid_owner_not_verified']])('says plainly when the registry only has a metering route (%s switch routes)', async (prodatRouteCount, code) => {
    collaboratorMocks.getGridOwnerVerification.mockResolvedValue({
      gridOwnerId: 'grid-owner-1', verificationStatus: 'needs_route', registryMeteringOnly: true, canStartSupplierSwitch: false, canUseForProdat: false,
      canUseForUtilts: true, prodatRouteCount, verifiedForCustomerFlow: false, nextAction: null,
    })
    const result = await checkSupplierSwitchReadiness(BASE_INPUT)
    expect(result.ready).toBe(false)
    const blocker = result.blockers.find((item) => item.source === 'grid_owner_verification')
    expect(blocker?.code).toBe(code)
    if (!prodatRouteCount) expect(result.nextRequiredAction).toMatch(/första mejl.*automatiskt/iu)
    if (!prodatRouteCount) expect(blocker?.message).toBe('Nätägaren tar inte emot leverantörsbyten elektroniskt enligt registret. Bytet behöver ordnas direkt med nätägaren.')
  })

  it('propagates EDIEL route blockers', async () => {
    collaboratorMocks.evaluateCustomerProcessRouteReadiness.mockResolvedValue({
      ready: false,
      routeProfileId: null,
      communicationRouteId: null,
      family: 'PRODAT',
      code: 'Z03',
      blockers: [{ code: 'route_profile_missing', message: 'Ruttprofil saknas.' }],
      warnings: [],
    })

    const result = await checkSupplierSwitchReadiness(BASE_INPUT)

    expect(result.ready).toBe(false)
    expect(result.blockers.some((blocker) => blocker.source === 'route_readiness')).toBe(true)
  })

  it('blocks with authorization_scope_missing when the canonical scope chain does not cover the switch', async () => {
    collaboratorMocks.verifyAuthorizationScopeCoverage.mockResolvedValue({
      covered: false,
      missing: ['current_supplier_contract'],
      healed: false,
      schemaAvailable: true,
    })

    const result = await checkSupplierSwitchReadiness(BASE_INPUT)

    expect(result.ready).toBe(false)
    expect(result.blockers.map((blocker) => blocker.code)).toContain('authorization_scope_missing')
    expect(result.readinessSnapshot.authorization_scope).toMatchObject({
      covered: false,
      missing: ['current_supplier_contract'],
    })
    expect(collaboratorMocks.verifyAuthorizationScopeCoverage).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-1',
        customerId: 'customer-1',
        siteId: 'site-1',
        required: ['current_supplier_contract'],
        powerOfAttorneyId: 'poa-1',
        healFromPowerOfAttorney: true,
      }),
    )
  })

  it('skips the scope check (POA blocker already present) when no exact-site POA exists', async () => {
    dbMocks.listPowersOfAttorneyByCustomerId.mockResolvedValue([])

    const result = await checkSupplierSwitchReadiness(BASE_INPUT)

    expect(result.ready).toBe(false)
    expect(result.blockers.map((blocker) => blocker.code)).toContain('power_of_attorney_missing')
    expect(collaboratorMocks.verifyAuthorizationScopeCoverage).not.toHaveBeenCalled()
  })

  it('blocks and skips scope healing when only another site POA exists', async () => {
    dbMocks.listPowersOfAttorneyByCustomerId.mockResolvedValue([signedPoa({ site_id: 'site-2' })])

    const result = await checkSupplierSwitchReadiness(BASE_INPUT)

    expect(result.ready).toBe(false)
    expect(result.blockers.map((blocker) => blocker.code)).toContain('power_of_attorney_missing')
    expect(collaboratorMocks.verifyAuthorizationScopeCoverage).not.toHaveBeenCalled()
  })

  it('fails closed when the authorization scope schema is missing', async () => {
    collaboratorMocks.verifyAuthorizationScopeCoverage.mockResolvedValue({
      covered: false,
      missing: ['current_supplier_contract'],
      healed: false,
      schemaAvailable: false,
    })

    const result = await checkSupplierSwitchReadiness(BASE_INPUT)

    expect(result.ready).toBe(false)
    expect(result.blockers.map((blocker) => blocker.code)).toContain('authorization_scope_missing')
  })

  it('merges scheduler blockers when re-validating a scheduled switch', async () => {
    collaboratorMocks.evaluateSupplierSwitchSchedule.mockResolvedValue({
      ok: false,
      window: { opensAt: '2026-06-01' },
      blockers: [{ code: 'supplier_switch_send_window_not_open', message: 'Sändfönstret är inte öppet.' }],
    })
    dbMocks.findOpenSupplierSwitchRequestForSite.mockResolvedValue({ id: 'switch-1', status: 'scheduled' })

    const result = await checkSupplierSwitchReadiness({ ...BASE_INPUT, switchRequestId: 'switch-1' })

    expect(result.ready).toBe(false)
    expect(result.blockers.map((blocker) => blocker.code)).toContain('supplier_switch_send_window_not_open')
    expect(result.readinessSnapshot.schedule).toMatchObject({ ok: false })
  })
})

// ediel-defect: D6-Z03-FULLMAKT
// The unified gate selects the governing fullmakt like the database send gate
// (gridex_supplier_switch_power_of_attorney_v1): bound to the switch contract
// and to the selected switch's metering point.
describe('checkSupplierSwitchReadiness binds the fullmakt to the switch contract and metering point', () => {
  const poaCodes = (result: Awaited<ReturnType<typeof checkSupplierSwitchReadiness>>) =>
    result.blockers.map((blocker) => blocker.code).filter((code) => code.startsWith('power_of_attorney'))
  const poa = (extra: Record<string, unknown>) => signedPoa(extra as unknown as Partial<PowerOfAttorneyRow>)

  it("compares the fullmakt's metering point with the contract's point, like the SQL gate", async () => {
    dbMocks.listMeteringPointsForSite.mockResolvedValue([meteringPoint(), meteringPoint({ id: 'mp-2' })])
    contractRow.current = { id: 'contract-1', metering_point_id: 'mp-1' }
    dbMocks.listPowersOfAttorneyByCustomerId.mockResolvedValue([poa({ metering_point_id: 'mp-2' })])
    // The contract is for mp-1: a fullmakt bound to mp-2 does not authorize it.
    expect(poaCodes(await checkSupplierSwitchReadiness({ ...BASE_INPUT, switchRequestId: 'switch-1' }))).toEqual(['power_of_attorney_missing'])
    dbMocks.listPowersOfAttorneyByCustomerId.mockResolvedValue([poa({ metering_point_id: 'mp-1' })])
    expect(poaCodes(await checkSupplierSwitchReadiness({ ...BASE_INPUT, switchRequestId: 'switch-1' }))).toEqual([])
    // A contract without a point: any point of the customer at this site, never another site's point.
    contractRow.current = { id: 'contract-1', metering_point_id: null }
    dbMocks.listPowersOfAttorneyByCustomerId.mockResolvedValue([poa({ metering_point_id: 'mp-2' })])
    expect(poaCodes(await checkSupplierSwitchReadiness({ ...BASE_INPUT, switchRequestId: 'switch-1' }))).toEqual([])
    dbMocks.listPowersOfAttorneyByCustomerId.mockResolvedValue([poa({ metering_point_id: 'mp-elsewhere' })])
    expect(poaCodes(await checkSupplierSwitchReadiness({ ...BASE_INPUT, switchRequestId: 'switch-1' }))).toEqual(['power_of_attorney_missing'])
  })

  it('reads the signed scope exactly like jsonb ?: Supplier_Switch does not cover a Z03', async () => {
    dbMocks.listPowersOfAttorneyByCustomerId.mockResolvedValue([poa({ signed_scope_snapshot: ['Supplier_Switch'] })])
    expect(poaCodes(await checkSupplierSwitchReadiness(BASE_INPUT))).toEqual(['power_of_attorney_missing'])
    dbMocks.listPowersOfAttorneyByCustomerId.mockResolvedValue([poa({ signed_scope_snapshot: [' supplier_switch'] })])
    expect(poaCodes(await checkSupplierSwitchReadiness(BASE_INPUT))).toEqual(['power_of_attorney_missing'])
    dbMocks.listPowersOfAttorneyByCustomerId.mockResolvedValue([poa({ signed_scope_snapshot: ['supplier_switch'] })])
    expect(poaCodes(await checkSupplierSwitchReadiness(BASE_INPUT))).toEqual([])
  })

  it('requires the fullmakt to be bound to the contract the switch is for', async () => {
    dbMocks.listPowersOfAttorneyByCustomerId.mockResolvedValue([poa({ contract_id: 'contract-2' })])
    expect(poaCodes(await checkSupplierSwitchReadiness(BASE_INPUT))).toEqual(['power_of_attorney_missing'])
    dbMocks.listPowersOfAttorneyByCustomerId.mockResolvedValue([poa({ contract_id: 'contract-1', customer_contract_id: 'contract-2' })])
    expect(poaCodes(await checkSupplierSwitchReadiness(BASE_INPUT))).toEqual(['power_of_attorney_missing'])
    dbMocks.listPowersOfAttorneyByCustomerId.mockResolvedValue([poa({ contract_id: null, customer_contract_id: 'contract-1' })])
    expect(poaCodes(await checkSupplierSwitchReadiness(BASE_INPUT))).toEqual([])
  })

  it('blocks a fullmakt awaiting verification even when every other gate passes', async () => {
    dbMocks.listPowersOfAttorneyByCustomerId.mockResolvedValue([poa({ status: 'pending_verification', signed_at: null })])
    const result = await checkSupplierSwitchReadiness(BASE_INPUT)
    expect(result.ready).toBe(false)
    expect(poaCodes(result)).toEqual(['power_of_attorney_not_signed'])
  })
})

// ediel-defect: D4-ID-FORMAT
// The normalisation is format only, so a stored identity with a wrong check
// digit is still sent (until the identity backfill). Readiness warns without
// blocking; 199001011234 is the identity of the locked native fixtures.
describe('checkSupplierSwitchReadiness warns about an identity with a wrong check digit', () => {
  const identityWarnings = (result: Awaited<ReturnType<typeof checkSupplierSwitchReadiness>>) =>
    result.warnings.filter((warning) => warning.code === 'customer_identity_checksum_invalid')

  it.each([
    [{ personal_number: '199001011234' }],
    [{ personal_number: '811218-9875' }],
    [{ org_number: '556036-0794', personal_number: '811218-9876' }],
  ])('warns but stays ready for %j', async (customer) => {
    customerRow.current = { id: 'customer-1', company_id: 'company-1', ...customer }
    const result = await checkSupplierSwitchReadiness(BASE_INPUT)
    expect(result.ready).toBe(true)
    expect(result.blockers).toEqual([])
    expect(identityWarnings(result)).toEqual([{
      code: 'customer_identity_checksum_invalid',
      message: expect.stringContaining('fel kontrollsiffra'),
      source: 'legal',
    }])
    expect(result.readinessSnapshot.warnings).toEqual(result.warnings)
  })

  it.each([
    [{ personal_number: '811218-9876' }],
    [{ org_number: '556036-0793', personal_number: '811218-9875' }],
    [{ personal_number: null, org_number: null }],
  ])('does not warn for %j', async (customer) => {
    customerRow.current = { id: 'customer-1', company_id: 'company-1', ...customer }
    const result = await checkSupplierSwitchReadiness(BASE_INPUT)
    expect(result.ready).toBe(true)
    expect(identityWarnings(result)).toEqual([])
  })

  it('does not warn, but holds as Gridex own check, for a missing customer row', async () => {
    customerRow.current = null
    const result = await checkSupplierSwitchReadiness(BASE_INPUT)
    expect(identityWarnings(result)).toEqual([])
    expect(result.ready).toBe(false)
    expect(result.blockers).toContainEqual(expect.objectContaining({ code: 'gridex_customer_review_required' }))
  })
})

// r4456: NY.12
it('compares the contract with the selected switch date even when the caller suggests a later start', async () => {
  contractRow.current = {
    id: 'contract-1', is_distance_agreement: true, signed_at: '2026-05-01T10:00:00Z',
    withdrawal_information_sent_at: '2026-05-29T10:00:00Z',
  }
  const input = { ...BASE_INPUT, switchRequestId: 'switch-1', requestedStartDate: '2026-07-01' }
  const held = await checkSupplierSwitchReadiness(input)
  expect(held.ready).toBe(true)
  expect(held.warnings.map(b => b.code)).toContain('switch_withdrawal_review_required')
  expect(held.blockers.map(b => b.code)).not.toContain('switch_withdrawal_review_required')
  expect(held.readinessSnapshot.switch_withdrawal).toMatchObject({
    lastWithdrawalDay: '2026-06-12', lastRecallDay: '2026-06-11', blocked: true,
  })
  contractRow.current.withdrawal_information_sent_at = '2026-05-28T10:00:00Z'
  const released = await checkSupplierSwitchReadiness(input)
  expect([...released.blockers, ...released.warnings].map(b => b.code)).not.toContain('switch_withdrawal_review_required')
  expect(released.readinessSnapshot.switch_withdrawal).toMatchObject({ blocked: false })
  const other = await checkSupplierSwitchReadiness({ ...input, companyId: 'company-2' })
  expect(other.ready).toBe(false)
  expect(other.readinessSnapshot.switch_withdrawal).toBeUndefined()
})
