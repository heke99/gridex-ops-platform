import { selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import { prepareAndQueueProdatSwitch } from '@/lib/ediel/flows/prodatSwitch'
import { expect, it, vi } from 'vitest'
import { qualifyBilateralProdatSwitchPreparation } from '@/lib/ediel/production/bilateralProdatSwitchPreparation'
import { bilateralSwitchMatches } from '@/lib/ediel/prodat/bilateralSwitchScope'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc, from(table: string) {
  expect(table).toBe('customer_contracts')
  return { select() { return this }, eq() { return this }, async maybeSingle() {
    return { data: { id: selection.contractId, company_id: scope.companyId, customer_id: selection.customerId,
      site_id: selection.siteId, status: 'signed', requested_start_mode: 'specific_date',
      requested_start_date: selection.requestedStartDate }, error: null }
  } }
} } }))
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const scope = { companyId: id(1), actorUserId: id(2), environment: 'test' as const, switchId: id(3) }
const selection = { ...scope, pointId: id(4), customerId: id(5), siteId: id(6), contractId: id(7), requestedStartDate: '2027-03-31' }
const basis = { ...selection, status: 'authorized' as const, declarationId: id(8), contractRevision: '1',
  protectedContractHash: 'a'.repeat(64), agreementSha256: 'b'.repeat(64), meteringPointId: id(4),
  pointId: '735123456789012345', identityAgency: '9' as const, legalActorId: id(9), legalSenderId: '12345',
  legalReceiverId: '54321', gridArea: 'TES', requestedMethod: 'Z03', sourceReference: 'test',
  sourceVersion: '1', sourceDigest: 'c'.repeat(64) }
const receipt = { ...selection, owner: 'immutable-bilateral-prodat-switch-preparation-v1', version: 1,
  objectId: basis.pointId, gridAreaCode: 'TES', contractHash: basis.protectedContractHash,
  senderEdielId: '12345', receiverEdielId: '54321', profileVersionId: id(10), rulePackId: id(11),
  messageProfileId: id(12), sourceVersion: '26.A:r3', sourceHash: 'd'.repeat(64), sourceGrammarHash: 'e'.repeat(64) }

it('Z03H binds a private receipt to the signed legal parties independently of UNB', async () => {
  rpc.mockResolvedValueOnce({ data: receipt })
  const q = await qualifyBilateralProdatSwitchPreparation(scope)
  expect(bilateralSwitchMatches(q, selection, basis, 'E2SE6A')).toBe(true)
  expect(bilateralSwitchMatches({ ...q }, selection, basis, 'E2SE6A')).toBe(false)
  expect(bilateralSwitchMatches(q, selection, basis, 'E2SE7A')).toBe(false)
  expect(bilateralSwitchMatches(q, selection, null, 'E2SE6A')).toBe(false)
  for (const change of [{ legalSenderId: '21660' }, { legalReceiverId: '67890' }, { gridArea: 'ABC' },
    { pointId: '735123456789012346' }, { protectedContractHash: 'f'.repeat(64) }, { companyId: id(20) },
    { contractId: id(21) }, { meteringPointId: id(22) }]) {
    expect(bilateralSwitchMatches(q, selection, { ...basis, ...change }, 'E2SE6A')).toBe(false)
  }
})

it('matches only the outbound edition even while a prior inbound version may be reviewed', async () => {
  rpc.mockResolvedValueOnce({ data: receipt })
  const q = await qualifyBilateralProdatSwitchPreparation(scope)
  for (const [referenceDate, version, matches] of [
    ['2027-03-31', '26A', true],
    ['2027-04-01', '27A', false],
    ['2027-04-14', '27A', false],
  ] as const) {
    const chosen = selectRulebookVersion({ family: 'PRODAT', code: 'Z03', referenceDate })
    expect(chosen.selectedVersion).toBe(version)
    expect(bilateralSwitchMatches(q, selection, basis, chosen.selectedVersion)).toBe(matches)
  }
})

const io = vi.hoisted(() => ({
  route: vi.fn(), request: vi.fn(), site: vi.fn(), point: vi.fn(), grid: vi.fn(),
}))
vi.mock('@/lib/operations/db', () => ({ getSupplierSwitchRequestById: io.request, createSupplierSwitchEvent: vi.fn() }))
vi.mock('@/lib/masterdata/db', () => ({
  getCustomerSiteById: io.site, getMeteringPointById: io.point, getGridOwnerById: io.grid,
}))
vi.mock('@/lib/ediel/flows/shared', () => ({
  ensureActorUserId: (actor: string) => actor, makeServerClient: vi.fn(), findOrCreateSwitchOutbound: vi.fn(),
}))
vi.mock('@/lib/ediel/flows/routeDecisionContext', () => ({ resolveDecisionBackedOutboundContext: io.route }))
vi.mock('@/lib/ediel/rulebook/canonicalRulePackRegistry', () => ({ resolveCanonicalRulePack: vi.fn(async () => ({})) }))
vi.mock('@/lib/ediel/flows/prodatSwitchCancellation', () => ({ prepareAndQueueSwitchCancellation: vi.fn() }))
vi.mock('@/lib/ediel/intent/switchRenderGateway', () => ({ renderAndQueueNormalSwitch: vi.fn() }))
vi.mock('@/lib/ediel/intent/intentEngine', () => ({ createEdielMessageIntent: vi.fn() }))

// Databasens kontroll pekar ut fullmakten för avtalet. Dokumentet till den prövas i ediel-s1e-z03-poa-send-gate-sql.test.ts.
const document = vi.hoisted(() => vi.fn())
vi.mock('@/lib/legal/authorizationChain', () => ({ resolveAuthorizationDocumentIdForPowerOfAttorney: document }))
const power = id(60)

for (const [variant, reason] of [['L', 'Z22'], ['LK', 'Z23'], ['H', 'Z25']]) {
  it.each([
    ['foreign company', { company_id: id(56) }, false],
    ['other environment', { environment: 'production' }, false],
    ['inactive', { is_active: false }, false],
    ['retired', { lifecycle_status: 'retired' }, false],
    ['other owner', { id: id(57) }, false],
    ['site conflict', {}, false],
    ['point conflict', {}, false],
    ['shared row', { company_id: null }, true],
    ['own row', {}, true],
  ] as const)(`F208 Z03${variant} checks the grid owner before resolving contacts • %s`, async (scenario, change, allowed) => {
    const common = { company_id: scope.companyId, customer_id: selection.customerId, grid_owner_id: id(55) }
    io.request.mockResolvedValue({ ...common, id: scope.switchId, site_id: selection.siteId, metering_point_id: selection.pointId,
      customer_contract_id: selection.contractId, requested_start_date: selection.requestedStartDate, prodat_variant: variant, prodat_reason: reason })
    io.site.mockResolvedValue({ ...common, grid_owner_id: scenario === 'site conflict' ? id(58) : common.grid_owner_id, id: selection.siteId })
    io.point.mockResolvedValue({ ...common, grid_owner_id: scenario === 'point conflict' ? id(59) : common.grid_owner_id, id: selection.pointId, site_id: selection.siteId })
    io.grid.mockResolvedValue({ id: common.grid_owner_id, company_id: scope.companyId, ediel_id: '54321',
      environment: 'test', is_active: true, lifecycle_status: 'active', ...change })
    rpc.mockReset().mockResolvedValue({ data: { power_of_attorney_id: power }, error: null })
    document.mockReset().mockResolvedValue(id(61))
    io.route.mockReset().mockRejectedValue(new Error('route reached'))
    await expect(prepareAndQueueProdatSwitch({ actorUserId: scope.actorUserId, switchRequestId: scope.switchId,
      messageCode: 'Z03', environment: 'test' })).rejects.toThrow(allowed ? 'route reached' : 'prodat_grid_owner_mismatch')
    expect(io.route).toHaveBeenCalledTimes(allowed ? 1 : 0)
    expect(document).toHaveBeenCalledTimes(allowed ? 1 : 0)
    if (!allowed) return
    expect(document).toHaveBeenCalledWith({ companyId: scope.companyId, powerOfAttorneyId: power, siteId: selection.siteId })
    // Utan en fullmakt som databasen pekar ut går ingen anmälan vidare.
    rpc.mockResolvedValue({ data: {}, error: null })
    await expect(prepareAndQueueProdatSwitch({ actorUserId: scope.actorUserId, switchRequestId: scope.switchId,
      messageCode: 'Z03', environment: 'test' })).rejects.toThrow('Det finns ingen giltig fullmakt')
    expect(io.route).toHaveBeenCalledTimes(1)
  })
}
