// Syntetisk kund, anläggning, avtal och fullmakt. Databasens bevis
// provas dessutom i ediel-verified-grid-owner-routes.test.ts.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'
import { BUILD, FINGERPRINT } from './helpers/productionActivationDatabase'
import { uid } from './helpers/newBusinessGateDatabase'
import { resolveApplicationReference } from '@/lib/ediel/core/applicationReferenceResolver'
import { resolveSwitchRuntimeEnvironment } from '@/lib/ediel/flows/switchEnvironment'
import { projectCanonicalAckMode } from '@/lib/ediel/ack/routeAckModeProjection'
import { evaluateCustomerIntake } from '@/lib/customer-operations/customerIntakeOrchestrator'
import { resolveCustomerSiteProcessContext } from '@/lib/customer-operations/customerSiteProcessContext'

const io = vi.hoisted(() => ({ db: null as unknown as FakeDb, rpc: vi.fn(), grant: vi.fn(), check: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return {
  ...io.db.client, rpc: (name: string, args: unknown) =>
    name === 'gridex_supplier_switch_power_of_attorney_v1' ? io.grant(name, args) : io.rpc(name, args),
} } }))
vi.mock('@/lib/customer-operations/switchReadiness', () => ({ checkSupplierSwitchReadiness: io.check }))
vi.mock('@/lib/platform/outboundFreeze', () => ({ assertManualEmailQueueAllowed: async () => undefined }))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: async () => undefined }))
vi.mock('@/lib/email/manualOperationsMailbox', async original => ({
  ...await original<object>(),
  resolveManualOperationsMailbox: async () => ({ id: 'mbx', mailboxType: 'facility_information_request', fromEmail: 'kontor@bolag.example' }),
}))

const company = uid(1), other = uid(2), owner = uid(3), site = uid(4), customer = uid(5), contract = uid(6), poa = uid(7)
const ids = { company_id: company, customer_id: customer }
const input = { companyId: company, customerId: customer, siteId: site, contractId: contract }
const messageFamily = 'PRODAT', messageCode = 'Z03'
const proof = {
  companyId: company, gridOwnerId: owner, sourceSha256: '1'.repeat(64), registryRouteId: uid(11),
  routeProfileId: uid(12), communicationRouteId: uid(13), capabilityFingerprint: FINGERPRINT,
  applicationReference: resolveApplicationReference({ messageFamily, businessCode: messageCode }),
  ackMode: projectCanonicalAckMode({ messageFamily, messageCode }),
  routeReadiness: {
    company_id: company, grid_owner_id: owner, grid_owner_ediel_id: '34444', message_family: messageFamily, message_code: messageCode,
    environment: 'production', actor_registry_ready: true, platform_route_ready: true, operational_route_ready: true,
    production_send_lock_status: 'approved', send_ready: true, blocker_code: null, ediel_route_profile_id: uid(12),
    communication_route_id: uid(13), platform_actor_route_id: uid(11), platform_market_actor_id: uid(14),
    company_market_party_route_id: uid(15), sender_settings_id: uid(16),
  },
}
const channel = (companyId: string | null, id: number) => ({
  id: uid(id), company_id: companyId, grid_owner_id: owner, is_enabled: true, is_verified: true,
  channel_type: 'facility_information_request', source: companyId ? 'tenant_override' : 'platform_default',
  verified_at: '2026-09-01T10:00:00Z', email: 'vag' + id + '@nat.example',
})
const context = () => resolveCustomerSiteProcessContext(input)
const evaluate = () => evaluateCustomerIntake({ ...input, autoEnsureFacilityLookup: true })

beforeEach(() => {
  for (const [k,v] of Object.entries({ ...BUILD, VERCEL_ENV: 'production', GRIDEX_MANUAL_OPS_ENVIRONMENT: '', MANUAL_GRID_OWNER_SAFE_RECIPIENT: '' })) {
    vi.stubEnv(k, v)
  }
  io.db = createFakeDb({
    companies: [{ id: company, operating_environment: 'production', ediel_production_enabled: true, live_ediel_enabled: true,
      ediel_production_status: 'live', live_approved_at: '2026-09-01T10:00:00Z', org_number: '559999-9984', legal_name: 'Provbolag' }],
    customers: [{ ...ids, id: customer, customer_number: 'K1', full_name: 'Prov Kund', personal_number: '199001011234' }],
    customer_sites: [{ ...ids, id: site, grid_owner_id: owner, current_supplier_unknown: true, grid_area_code: 'ABC',
      address_hash: 'adress', resolution_status: 'grid_area_master_validated', street: 'Gatan 1', postal_code: '11122',
      city: 'Stockholm', facility_id: '735999999999999999' }],
    customer_contracts: [{ ...ids, id: contract, customer_site_id: site, status: 'signed', signed_at: '2026-09-01T10:00:00Z' }],
    customer_contract_lifecycle_readiness_v: [{ ...ids, customer_site_id: site, customer_contract_id: contract, agreement_signed: true, agreement_ready: true }],
    powers_of_attorney: [{ ...ids, id: poa, site_id: site, contract_id: contract, status: 'signed', scope: 'supplier_switch', signed_scope_snapshot: ['supplier_switch'],
      signed_at: '2026-09-01T10:00:00Z', accepted_at: '2026-09-01T10:00:00Z', signer_name: 'Prov Kund', signer_identity_number: '199001011234',
      method: 'bankid', source: 'admin', valid_from: '2026-09-01', revoked_at: null, created_at: '2026-09-01T10:00:00Z',
      fullmakt_snapshot: { legal_text: { title: 'Fullmakt', body: 'Påhittad provfullmakt.' } } }],
    customer_authorization_documents: [{ ...ids, id: uid(8), site_id: site, power_of_attorney_id: poa, customer_contract_id: contract, status: 'active' }],
    authorization_scopes: [{ ...ids, id: uid(9), authorization_document_id: uid(8), status: 'active', revoked_at: null, valid_from: '2026-09-01',
      covers_current_supplier_contract: true, covers_grid_owner_data: true }],
    grid_owners: [{ id: owner, company_id: null, ediel_id: '34444', platform_market_actor_id: uid(14), verified_for_customer_flow: true, verification_status: 'verified', technical_owner_only: true,
      prodat_ready_for_customer_flow: true, supplier_switch_ready: true }],
    grid_owner_contact_channels: [], grid_owner_information_requests: [], manual_email_outbox: [], ediel_outbox: [],
    metering_points: [], supplier_switch_requests: [], power_of_attorney_events: [],
  })
  io.grant.mockReset().mockResolvedValue({ data: poa, error: null })
  io.rpc.mockReset().mockResolvedValue({ data: proof, error: null })
  io.check.mockReset().mockResolvedValue({ ready: true, blockers: [], warnings: [], readinessSnapshot: {} })
})
afterEach(() => {
  expect(io.db.tables.ediel_outbox).toEqual([])
  expect(io.db.tables.supplier_switch_requests).toEqual([])
  vi.unstubAllEnvs()
})

it('allows a verified technical owner through to the regular switch checks without changing the owner flag', async () => {
  expect(await resolveSwitchRuntimeEnvironment({ companyId: company })).toBe('production')
  expect(await context()).toMatchObject({ contractReady: true, authorizationReady: true, gridOwnerReady: true, routeReady: true,
    evidence: { grid_owner: { technical_owner_only: true, verified_supplier_switch: {
      ediel_route_profile_id: uid(12), platform_actor_route_id: uid(11), source_sha256: proof.sourceSha256,
    } } } })
  expect(io.grant).toHaveBeenCalledExactlyOnceWith('gridex_supplier_switch_power_of_attorney_v1', { p_company_id: company, p_contract_id: contract })
  expect(io.rpc).toHaveBeenCalledExactlyOnceWith('ediel_verified_grid_owner_switch_v1', { p_company_id: company, p_grid_owner_id: owner })
  expect(await evaluate()).toMatchObject({ nextAction: 'start_supplier_switch' })
  io.check.mockResolvedValueOnce({ ready: false, blockers: [{ code: 'route_not_ready' }], warnings: [], readinessSnapshot: {} })
  expect(await evaluate()).toMatchObject({ nextAction: 'review_blocker', blockers: [{ code: 'route_not_ready' }] })
  expect(io.db.writes).toEqual([])
})

it('does not confer switch permission from a flag, a different proof, an old build or a different command', async () => {
  const route = proof.routeReadiness
  for (const data of [null, { ...proof, companyId: other }, { ...proof, gridOwnerId: uid(90) }, { ...proof, routeProfileId: uid(90) },
    { ...proof, sourceSha256: '' }, { ...proof, capabilityFingerprint: 'd'.repeat(64) }, { ...proof, applicationReference: 'OTHER' },
    { ...proof, ackMode: 'none' }, ...[{ company_id: other }, { grid_owner_ediel_id: '35111' }, { grid_owner_ediel_id: '' },
      { platform_market_actor_id: uid(82) }, { grid_owner_id: uid(90) }, { message_code: 'Z01' },
      { environment: 'test' }, { send_ready: false }, { blocker_code: 'production_send_locked' }, { message_family: 'UTILTS' }]
      .map(change => ({ ...proof, routeReadiness: { ...route, ...change } }))]) {
    io.rpc.mockResolvedValueOnce({ data, error: null })
    expect(await context()).toMatchObject({ gridOwnerReady: false, routeReady: false })
  }
  io.rpc.mockRejectedValueOnce(new Error('avbrutet anrop'))
  expect(await context()).toMatchObject({ gridOwnerReady: false, routeReady: false })
  io.rpc.mockResolvedValueOnce({ error: { code: '42501' }, data: null })
  expect(await evaluate()).toMatchObject({ nextAction: 'review_blocker' })
  io.db.tables.customer_sites[0].metadata = { process_type: 'move_in' }
  expect(await context()).toMatchObject({ processType: 'move_in', gridOwnerReady: false })
  expect(io.check).not.toHaveBeenCalled()
})

it('holds a valid switch proof if the running build has no fingerprint', async () => {
  vi.stubEnv('EDIEL_CAPABILITY_BUNDLE_HASH', '')
  expect(await context()).toMatchObject({ gridOwnerReady: false, routeReady: false })
})

it('still requires a signed contract, the same site, a valid authorisation and an approved business owner', async () => {
  for (const [table, patch] of [
    ['powers_of_attorney', { revoked_at: '2026-09-02' }], ['powers_of_attorney', { site_id: uid(99) }],
    ['powers_of_attorney', { scope: 'facility_information_lookup' }], ['authorization_scopes', { covers_current_supplier_contract: false }],
    ['customer_authorization_documents', { status: 'withdrawn' }], ['customer_contracts', { signed_at: null }],
    ['customer_contract_lifecycle_readiness_v', { agreement_ready: false }], ['grid_owners', { verified_for_customer_flow: false }],
    ['grid_owners', { supplier_switch_ready: false }], ['grid_owners', { verification_status: 'under_review' }],
    ['grid_owners', { company_id: other }], ['grid_owners', { prodat_ready_for_customer_flow: false }],
  ] as const) {
    const original = io.db.tables[table][0]
    io.db.tables[table][0] = { ...original, ...patch }
    expect((await evaluate()).nextAction, table).not.toBe('start_supplier_switch')
    io.db.tables[table][0] = original
  }
  io.db.tables.metering_points = [{ ...ids, id: uid(10), site_id: site, status: 'active', grid_owner_id: owner }]
  io.db.tables.customer_sites[0].grid_owner_id = uid(30)
  expect((await evaluate()).nextAction).not.toBe('start_supplier_switch')
  expect(io.rpc).not.toHaveBeenCalled()
  expect(io.check).not.toHaveBeenCalled()
})

function mailOnly() {
  io.db.tables.customer_sites[0].facility_id = null
  io.db.tables.powers_of_attorney[0].scope = 'facility_information_lookup'
  Object.assign(io.db.tables.grid_owners[0], { verified_for_customer_flow: false, prodat_ready_for_customer_flow: false,
    supplier_switch_ready: false, verification_status: 'needs_route' })
}

it.each([false, true])('uses the verified email channel without PRODAT, including a company override (%s)', async own => {
  mailOnly()
  io.db.tables.grid_owner_contact_channels = [channel(null, 21), channel(other, 22), ...(own ? [channel(company, 23)] : [])]
  expect(await context()).toMatchObject({ facilityReady: false, authorizationReady: true, gridOwnerReady: false, routeReady: true,
    evidence: { grid_owner: { manual_contact_channel_id: uid(own ? 23 : 21) } } })
  const intake = await evaluate()
  expect(intake, JSON.stringify(intake.blockers)).toMatchObject({ nextAction: 'wait_for_grid_owner' })
  expect(io.db.tables.manual_email_outbox).toMatchObject([{ company_id: company, to_email: own ? 'vag23@nat.example' : 'vag21@nat.example' }])
  expect(io.db.tables.grid_owner_information_requests).toMatchObject([{ customer_site_id: site, poa_id: poa, channel: 'manual_email' }])
  expect(io.rpc).not.toHaveBeenCalled()
  expect(io.grant).not.toHaveBeenCalled()
  expect(io.check).not.toHaveBeenCalled()
})

it('never borrows an address from another company or owner or reaches the queue with a withdrawn power of attorney', async () => {
  mailOnly()
  io.db.tables.grid_owner_contact_channels = [channel(other, 22), { ...channel(company, 20), grid_owner_id: uid(91) },
    { ...channel(null, 21), is_verified: false }, { ...channel(company, 23), is_enabled: false }]
  expect(await context()).toMatchObject({ routeReady: false, evidence: { grid_owner: { manual_facility_route_ready: false } } })
  expect((await evaluate()).nextAction).not.toBe('wait_for_grid_owner')
  io.db.tables.grid_owner_contact_channels = [channel(null, 21)]
  io.db.tables.powers_of_attorney[0].revoked_at = '2026-09-02'
  expect(await evaluate()).toMatchObject({ state: 'needs_contract_or_poa' })
  expect(io.db.tables.manual_email_outbox).toEqual([])
  expect(io.rpc).not.toHaveBeenCalled()
})

it('checks the selected owner against company intake before a facility lookup without requiring Z03', async () => {
  const { resolveCustomerSiteGridOwner } = await import('@/lib/customer-operations/automation.part-1')
  mailOnly()
  const choice = { id: owner, name: 'Provnät', edielId: '34444' }
  io.db.tables.gridex_verified_grid_owners_v = [{ grid_owner_id: owner, company_id: null, ediel_id: choice.edielId,
    verification_status: 'verified', verified_for_customer_flow: true, can_start_supplier_switch: false }]
  for (const data of [[], [{ ...choice, id: uid(91) }], [{ ...choice, edielId: '35555' }], [choice, { ...choice, name: 'Annat nät' }]]) {
    io.rpc.mockResolvedValueOnce({ data, error: null })
    expect(await resolveCustomerSiteGridOwner(input)).toMatchObject({ state: 'suggested', result: { automationAllowed: false, resolutionStatus: 'needs_review', gridOwnerVerificationStatus: 'unknown' } })
  }
  io.rpc.mockResolvedValueOnce({ data: [], error: { code: '42501' } })
  expect(await resolveCustomerSiteGridOwner(input)).toMatchObject({ state: 'suggested' })
  expect(io.db.writes).toEqual([])
  io.rpc.mockResolvedValueOnce({ data: [choice], error: null })
  expect(await resolveCustomerSiteGridOwner(input)).toMatchObject({ state: 'verified', result: { gridOwnerId: owner } })
  expect(io.rpc).toHaveBeenCalledTimes(6)
  for (const args of io.rpc.mock.calls) expect(args).toEqual(['ediel_verified_intake_grid_owners_v1', {
    p_company_id: company, p_grid_owner_id: owner,
  }])
  expect(io.db.tables.manual_email_outbox).toEqual([])
})

it('does not use a production switch approval for a move, takeover, test or an unspecified process', async () => {
  const { getGridOwnerVerification, assertGridOwnerVerifiedForSwitch } = await import('@/lib/grid-owners/verification')
  const { evaluateGridOwnerBusinessApproval } = await import('@/lib/ediel/gridOwnerBusinessApproval')
  const { normalSupplierSwitch } = await import('@/lib/grid-owners/verifiedSupplierSwitch')
  io.db.tables.gridex_verified_grid_owners_v = [{ grid_owner_id: owner, company_id: null, ediel_id: '34444',
    verification_status: 'under_review', verified_for_customer_flow: false, can_start_supplier_switch: false }]
  io.db.tables.gridex_company_route_readiness_v = []
  const normal = { environment: 'production', normalSwitch: true } as const
  const verify = { companyId: company, gridOwnerId: owner, process: 'supplier_switch' } as const
  for (const scope of [{ environment: 'test', normalSwitch: true }, { environment: 'production', normalSwitch: false },
    { normalSwitch: true }, { environment: null, normalSwitch: true }] as const) {
    await expect(assertGridOwnerVerifiedForSwitch(owner, company, scope)).rejects.toThrow('grid_owner_not_verified')
    expect(await evaluateGridOwnerBusinessApproval({ ...verify, ...scope })).toMatchObject({ businessProductionApproved: false })
  }
  expect(await evaluateGridOwnerBusinessApproval(verify)).toMatchObject({ businessProductionApproved: false })
  expect(await evaluateGridOwnerBusinessApproval({ ...verify, ...normal, process: 'facility_lookup' })).toMatchObject({ businessProductionApproved: false })
  expect(io.rpc).not.toHaveBeenCalled()
  expect(await getGridOwnerVerification(owner, company)).toMatchObject({ canStartSupplierSwitch: false })
  expect(await assertGridOwnerVerifiedForSwitch(owner, company, normal)).toMatchObject({ canStartSupplierSwitch: true })
  expect(await evaluateGridOwnerBusinessApproval({ ...verify, ...normal })).toMatchObject({ businessProductionApproved: true })
  const worker = { normalSwitch: true, environment: 'company' } as const
  expect(await assertGridOwnerVerifiedForSwitch(owner, company, worker)).toMatchObject({ canStartSupplierSwitch: true })
  io.db.tables.companies[0].operating_environment = 'test'
  io.rpc.mockClear()
  await expect(assertGridOwnerVerifiedForSwitch(owner, company, worker)).rejects.toThrow('grid_owner_not_verified')
  expect(io.rpc).not.toHaveBeenCalled()
  await expect(assertGridOwnerVerifiedForSwitch(owner, company, normal)).rejects.toThrow('grid_owner_not_verified')
  expect(await context()).toMatchObject({ gridOwnerReady: false, routeReady: false })
  io.db.tables.companies[0].operating_environment = 'production'
  io.rpc.mockClear()
  const request = { ...ids, id: uid(20), site_id: site, request_type: 'switch', status: 'queued' }
  for (const change of [{ request_type: 'move_in' }, { request_type: 'move_out_takeover' }, { process_type: 'move_in' },
    { process_type: 'takeover' }, { metadata: { process_type: 'move_in' } }, { prodat_variant: 'LK' }, { z03_variant: 'H' }, { prodat_reason: 'ZZZ' }]) {
    const current = { ...request, ...change }
    io.db.tables.supplier_switch_requests = [current]
    expect(normalSupplierSwitch(current, {})).toBe(false)
    expect(await context()).toMatchObject({ gridOwnerReady: false, routeReady: false })
  }
  io.db.tables.supplier_switch_requests = []
  io.db.tables.customer_sites[0].metadata = { process_type: 'takeover' }
  expect(normalSupplierSwitch(null, io.db.tables.customer_sites[0])).toBe(false)
  expect(await context()).toMatchObject({ gridOwnerReady: false, routeReady: false })
  io.db.tables.customer_sites[0].metadata = {}
  io.db.tables.customer_sites[0].move_in_date = '2027-01-03'
  expect(await context()).toMatchObject({ gridOwnerReady: false, routeReady: false })
  expect(io.rpc).not.toHaveBeenCalled()
  expect(normalSupplierSwitch(request, { move_in_date: '2021-01-04' })).toBe(true)
})

it('holds a green test or nonstandard route for a technical owner even when the previous view was positive', async () => {
  const { getGridOwnerVerification } = await import('@/lib/grid-owners/verification')
  const { getCompanyGridOwnerRouteReadiness } = await import('@/lib/ediel/companyRouteReadiness')
  io.db.tables.gridex_verified_grid_owners_v = [{ grid_owner_id: owner, company_id: null, ediel_id: '34444',
    verification_status: 'verified', verified_for_customer_flow: true, can_start_supplier_switch: true }]
  io.db.tables.gridex_company_route_readiness_v = [proof.routeReadiness, { ...proof.routeReadiness, environment: 'test' }]
  for (const technical of [true, false]) {
    io.db.tables.grid_owners[0].technical_owner_only = technical
    for (const options of [{ environment: 'test', normalSwitch: true }, { environment: 'production', normalSwitch: false }] as const) {
      expect.soft(await getGridOwnerVerification(owner, company, options)).toMatchObject({
        canStartSupplierSwitch: !technical, verifiedForCustomerFlow: !technical,
      })
      const route = await getCompanyGridOwnerRouteReadiness({ companyId: company, gridOwnerId: owner, messageFamily, messageCode, ...options })
      expect.soft(Boolean(route?.send_ready)).toBe(!technical)
    }
  }
  expect(io.rpc).not.toHaveBeenCalled()
})

it('does not request a switch route with mismatched, future, unrelated or superseded authority', async () => {
  const original = io.db.tables.powers_of_attorney[0]
  for (const patch of [{ signed_scope_snapshot: ['meter_data'] }, { signed_scope_snapshot: 'supplier_switch' },
    { signed_scope_snapshot: ['Supplier_Switch'] }, { scope: 'meter_data' }, { accepted_at: '2100-01-01' },
    { contract_id: null }, { metering_point_id: uid(80) }, { site_id: uid(90), customer_site_id: site },
    { contract_id: uid(90), customer_contract_id: contract }]) {
    io.db.tables.powers_of_attorney[0] = { ...original, ...patch }
    expect(await context(), JSON.stringify(patch)).toMatchObject({ authorizationReady: false, gridOwnerReady: false, routeReady: false })
  }
  io.db.tables.powers_of_attorney[0] = original
  io.grant.mockRejectedValueOnce(new Error('saknat beslut'))
  expect(await context()).toMatchObject({ authorizationReady: false, gridOwnerReady: false, routeReady: false })
  io.grant.mockResolvedValueOnce({ data: uid(88), error: null })
  expect(await context()).toMatchObject({ authorizationReady: false, gridOwnerReady: false, routeReady: false })
  io.db.tables.powers_of_attorney.push({ ...original, id: uid(88), status: 'revoked', revoked_at: '2026-10-01', created_at: '2026-10-01' })
  io.grant.mockResolvedValueOnce({ data: null, error: null })
  expect(await context()).toMatchObject({ authorizationReady: false, gridOwnerReady: false, routeReady: false })
  expect(io.rpc).not.toHaveBeenCalled()
})

it('requires a current mandate and proof for an imported nontechnical owner, but preserves an older own non-registry decision', async () => {
  const local = io.db.tables.grid_owners[0]
  Object.assign(local, { company_id: company, technical_owner_only: false, verification_metadata: { verified_registry_routes: [uid(11)] } })
  expect(await context()).toMatchObject({ authorizationReady: true, gridOwnerReady: true, routeReady: true })
  expect(io.rpc).toHaveBeenCalledOnce()
  io.rpc.mockResolvedValue({ data: null, error: null })
  expect(await context()).toMatchObject({ gridOwnerReady: false, routeReady: false })
  io.grant.mockResolvedValue({ data: null, error: null })
  expect(await context()).toMatchObject({ authorizationReady: false, gridOwnerReady: false, routeReady: false })
  local.verification_metadata = {}
  io.db.tables.platform_actor_routes = [{ actor_id: uid(14), message_family: 'PRODAT', environment: 'production', registry_market: 'EL' }]
  expect(await context()).toMatchObject({ gridOwnerReady: false, routeReady: false })
  io.db.tables.platform_actor_routes[0].registry_market = null
  io.grant.mockClear()
  io.rpc.mockClear()
  expect(await context()).toMatchObject({ authorizationReady: true, gridOwnerReady: true, routeReady: true })
  expect(io.grant).not.toHaveBeenCalled()
  expect(io.rpc).not.toHaveBeenCalled()
  const { getGridOwnerVerification } = await import('@/lib/grid-owners/verification')
  const { evaluateGridOwnerBusinessApproval } = await import('@/lib/ediel/gridOwnerBusinessApproval')
  io.db.tables.gridex_verified_grid_owners_v = [{ grid_owner_id: owner, company_id: company, ediel_id: '34444',
    verification_status: 'verified', verified_for_customer_flow: true, can_start_supplier_switch: true }]
  io.db.tables.gridex_company_route_readiness_v = [{ ...proof.routeReadiness }]
  const scope = { normalSwitch:true,environment:'production' } as const
  const allowed = async (result: boolean) => {
    expect((await getGridOwnerVerification(owner,company,scope))?.canStartSupplierSwitch).toBe(result)
    expect((await evaluateGridOwnerBusinessApproval({ ...scope,companyId:company,gridOwnerId:owner,process:'supplier_switch' })).businessProductionApproved).toBe(result)
  }
  await allowed(true)
  expect(io.rpc).not.toHaveBeenCalled()
  io.db.tables.platform_actor_routes[0].source = 'xml_import'
  await allowed(false)
  local.platform_market_actor_id = null
  expect(await context()).toMatchObject({ gridOwnerReady: true, routeReady: true })
  await allowed(true)
})

it('ber om granskning när anläggningen har både inflyttningsdatum och nuvarande elhandlare', async () => {
  const stored = io.db.tables.customer_sites[0]
  Object.assign(stored, { current_supplier_unknown: false, move_in_date: '2026-11-01', current_supplier_name: 'Annan Elhandel' })
  expect(await context()).toMatchObject({ processType: 'unknown', blockers: expect.arrayContaining([expect.objectContaining({ code: 'start_kind_conflict' })]) })
  stored.current_supplier_name = null
  expect((await context()).processType).toBe('move_in')
  Object.assign(stored, { move_in_date: null, current_supplier_name: 'Annan Elhandel' })
  expect((await context()).processType).toBe('supplier_switch_existing_site')
})

it('hittar avtalets fullmakt bakom 20 nyare fullmakter för andra avtal', async () => {
  const original = io.db.tables.powers_of_attorney[0]
  Object.assign(original, { scope: 'facility_information', signed_scope_snapshot: ['facility_information', 'supplier_switch'] })
  io.db.tables.customer_sites[0].facility_id = null
  for (let index = 0; index < 25; index += 1) io.db.tables.powers_of_attorney.push({ ...original, id: uid(200 + index), contract_id: uid(300 + index), created_at: `2026-09-${String(2 + index % 20).padStart(2, '0')}T10:00:00Z` })
  expect((await context()).evidence).toMatchObject({ authorization: { power_of_attorney_id: poa } })
})

it('kräver ett uttryckligt registerbesked i rätt bolag före mejl för byte', async () => {
  const { getGridOwnerVerification } = await import('@/lib/grid-owners/verification')
  const { manualSwitchOwner } = await import('@/lib/grid-owners/manualSwitchOwner')
  const row = { grid_owner_id: owner, company_id: null, ediel_id: '34444', verification_status: 'needs_route',
    platform_market_actor_id: uid(14), can_use_for_utilts: true, can_use_for_prodat: false,
    can_start_supplier_switch: false, prodat_route_count: 0, verified_for_customer_flow: false }
  io.db.tables.gridex_verified_grid_owners_v = [row]
  io.rpc.mockResolvedValue({ data: null, error: null })
  const manual = async () => manualSwitchOwner(await getGridOwnerVerification(owner, company, { normalSwitch: true, environment: 'company' }), owner)
  expect(await manual()).toBe(true)
  for (const change of [{ prodat_route_count: null }, { prodat_route_count: 1 }, { can_use_for_prodat: null },
    { platform_market_actor_id: null }, { company_id: other }, { can_start_supplier_switch: true }]) {
    io.db.tables.gridex_verified_grid_owners_v = [{ ...row, ...change }]
    expect(await manual()).toBe(false)
  }
  io.db.tables.gridex_verified_grid_owners_v = [row]
  io.db.tables.companies[0].operating_environment = 'test'
  expect(await manual()).toBe(false)
  io.db.tables.companies[0].operating_environment = 'production'
  Object.assign(io.db.tables.grid_owners[0], { technical_owner_only: false, platform_market_actor_id: null })
  expect(await manual()).toBe(false)
})
