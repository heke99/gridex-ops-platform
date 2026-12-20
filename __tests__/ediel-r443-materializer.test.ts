// R44.3. Real route materialization entry points, synthetic registry and
// persistence ports. No external storage, transport or tenant data.
import { beforeEach, expect, it, vi } from 'vitest'
import { materializeCompanyGridOwnerRoute, materializePlatformActorRoute } from '@/lib/ediel/routeMaterializer'

const io = vi.hoisted(() => ({
  ready: vi.fn(), total: null as number | null, source: vi.fn(), from: vi.fn(), sender: vi.fn(), actor: vi.fn(), writes: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from } }))
vi.mock('@/lib/actor-registry/registryMarketSource', () => ({ requireElRegistryRouteSource: io.source }))
vi.mock('@/lib/ediel/senderSettingsResolver', () => ({ resolveSenderSettings: io.sender, senderSettingProductionLockStatus: () => 'locked' }))
vi.mock('@/lib/ediel/core/actorRegistry', () => ({ resolveCanonicalActorContext: io.actor }))

const owner = { environment: 'test', is_active: true, id: 'grid', company_id: null as string | null, platform_market_actor_id: 'gridActor' }
const route = { interchange_party_id: '54321', id: 'platform', actor_id: 'gridActor', message_family: 'PRODAT', environment: 'test',
  metadata: { message_code: 'Z13' }, application_reference: null as string | null,
  status: 'active', is_verified: true, auto_send_allowed: true }
const single = (companyId: string) => materializeCompanyGridOwnerRoute({ companyId, gridOwnerId: owner.id, platformActorRouteId: route.id })
const bulk = () => materializePlatformActorRoute({ platformActorRouteId: route.id })

beforeEach(() => {
  vi.clearAllMocks()
  io.total = null
  owner.company_id = null
  owner.environment = 'test'
  owner.is_active = true
  route.metadata.message_code = 'Z13'
  route.application_reference = null
  io.source.mockResolvedValue({ actorId: route.actor_id, wire: { environment: 'test', family: 'PRODAT', applicationReference: null } })
  io.sender.mockResolvedValue({ status: 'missing', blockerCode: 'sender_settings_missing' })
  io.from.mockImplementation((table: string) => {
    const rows = table === 'platform_actor_routes' ? [route] : table === 'grid_owners' ? [owner] :
      table === 'tenant_actor_roles' ? [
        { company_id: 'power', role_code: 'electricity_supplier' },
        { company_id: 'energy', role_code: 'energy_service_company' },
        { company_id: 'next', role_code: 'energy_service_company' },
        { company_id: 'former', role_code: 'energy_service_company', valid_to: '2021-01-01' },
      ] : null
    if (!rows) return io.writes(table)
    const q = { select: () => q, eq: () => q, not: () => q, limit: () => q,
      maybeSingle: async () => ({ data: rows[0], error: null }),
      then: (resolve: (value: unknown) => unknown) => resolve({ data: rows, count: io.total ?? rows.length, error: null }) }
    return q
  })
})

it.each([
  ['Z13', 'energy', 'energy_service_company', 'energy_service_company', '23-DGI-PRODAT'],
  ['Z18', 'energy', 'energy_service_company', 'energy_service_company', '23-DGI-PRODAT'],
  ['Z03', 'power', 'supplier', 'electricity_supplier', '23-DDQ-PRODAT'],
])('resolves %s from the message before selecting one or all eligible companies', async (messageCode, companyId, actorRole, marketRole, applicationReference) => {
  route.metadata.message_code = messageCode
  await single(companyId)
  await bulk()
  expect(io.sender).toHaveBeenCalledTimes(companyId === 'energy' ? 3 : 2)
  for (const [request] of io.sender.mock.calls) {
    expect(request).toMatchObject({ companyId: request === io.sender.mock.calls[2]?.[0] ? 'next' : companyId, actorRole, marketRole, applicationReference, messageCode, environment: 'test' })
  }
  expect(io.writes).not.toHaveBeenCalled()
})

it('rejects conflicting process and registry roles before any write', async () => {
  route.application_reference = '23-DDQ-PRODAT'
  for (const call of [() => single('energy'), bulk]) {
    await expect(call()).rejects.toThrow('ediel_application_reference_route_mismatch')
  }
  expect(io.sender).not.toHaveBeenCalled()
  expect(io.writes).not.toHaveBeenCalled()
})

it('never selects a grid owner bound to a different tenant', async () => {
  owner.company_id = 'other'
  expect(await single('energy')).toMatchObject({ status: 'blocked' })
  expect(io.sender).not.toHaveBeenCalled()
})

it('checks the canonical legal actor and current role before persisting a pinned profile', async () => {
  owner.company_id = 'energy'
  io.sender.mockResolvedValue({ status: 'resolved', setting: { id: 'a', actor_role: 'energy_service_company', company_id: 'energy', ediel_id: '11111' } })
  io.actor.mockResolvedValue({ actor: { id: 'other' }, legalActorEdielId: '11111', actorRole: 'energy_service_company' })
  expect(await single('energy')).toMatchObject({ status: 'blocked' })
  expect(await bulk()).toMatchObject([{ companyId: 'energy', status: 'blocked' }])
  expect(io.actor).toHaveBeenCalledWith('test', 'energy', 'energy_service_company')
  expect(io.writes).not.toHaveBeenCalled()
})

it('isolates a rejected mandate from the next company and propagates infrastructure failures', async () => {
  const refused = new Error('canonical_actor_market_role_missing:energy_service_company')
  io.sender.mockImplementation(async ({ companyId }) => ({
    status: 'resolved', setting: { id: 'a', company_id: companyId, actor_role: 'energy_service_company', ediel_id: '11111' },
  }))
  io.actor.mockRejectedValueOnce(refused).mockRejectedValueOnce(refused)
    .mockResolvedValueOnce({ actor: { id: 'other' }, legalActorEdielId: '11111', actorRole: 'energy_service_company' })
  expect(await single('energy')).toMatchObject({ companyId: 'energy', status: 'blocked' })
  expect(await bulk()).toMatchObject([{ companyId: 'energy', status: 'blocked' }, { companyId: 'next', status: 'blocked' }])
  expect(io.actor).toHaveBeenLastCalledWith('test', 'next', 'energy_service_company')
  io.actor.mockRejectedValueOnce(new Error('database_unavailable'))
  await expect(single('energy')).rejects.toThrow('database_unavailable')
  expect(io.writes).not.toHaveBeenCalled()
})

it('stops when the count exceeds the page of tenant roles', async () => {
  io.total = 1001
  await expect(bulk()).rejects.toThrow('incomplete_tenant_actor_roles')
  expect(io.sender).not.toHaveBeenCalled()
})

it('rejects a conflicting stored APP even if the secondary default matches', async () => {
  io.sender.mockResolvedValue({ status: 'resolved', setting: { id: 'a', actor_role: 'energy_service_company',
    company_id: 'energy', ediel_id: '11111', application_reference: '23-DDQ-PRODAT', default_application_reference: '23-DGI-PRODAT' } })
  io.actor.mockResolvedValue({ actor: { id: 'a' }, actorRole: 'energy_service_company', legalActorEdielId: '11111' })
  expect(await single('energy')).toMatchObject({ status: 'blocked' })
  expect(io.writes).not.toHaveBeenCalled()
})

vi.mock('@/lib/ediel/companyRouteReadiness', () => ({ getCompanyGridOwnerRouteReadiness: io.ready }))
vi.mock('@/lib/ediel/routeProfileProductionReadiness', () => ({ evaluateRouteProfileProductionReadiness: vi.fn() }))

it.each(['insert', 'update', 'stale readiness'])('persists the DGI actor link used for subsequent route decisions (%s)', async mode => {
  owner.company_id = 'energy'
  const setting = { id: 'energy-profile', actor_role: 'energy_service_company', company_id: 'energy',
    ediel_id: '11111', application_reference: '23-DGI-PRODAT' }
  io.sender.mockResolvedValue({ status: 'resolved', setting })
  io.actor.mockResolvedValue({ actor: setting, actorRole: setting.actor_role, legalActorEdielId: setting.ediel_id })
  const profile: Record<string, unknown> = mode === 'update'
    ? { id: 'profile', actor_setting_id: 'previous', metadata: { platform_actor_route_id: route.id } } : {}
  const ids: Record<string, string> = { communication_routes: 'comm', ediel_route_profiles: 'profile', company_market_party_routes: 'party' }
  io.writes.mockImplementation((table: string) => {
    const rows = table === 'ediel_route_profiles' && mode === 'update' ? [profile] : []
    const save = (payload: Record<string, unknown>) => {
      if (table === 'ediel_route_profiles') Object.assign(profile, payload)
      return q
    }
    const q = {
      select: () => q, eq: () => q, limit: () => q, insert: save, update: save,
      single: async () => ({ data: { id: ids[table] }, error: null }),
      then: (resolve: (v: unknown) => void) => resolve({ data: rows, count: rows.length, error: null }),
    }
    return q
  })
  io.ready.mockResolvedValue({ operational_route_ready: true, communication_route_id: 'comm',
    ediel_route_profile_id: mode === 'stale readiness' ? 'another' : 'profile',
    company_market_party_route_id: 'party', platform_actor_route_id: route.id, environment: 'test' })
  const result = await single('energy')
  const multiple = await bulk()
  expect(multiple).toMatchObject([{ status: mode === 'stale readiness' ? 'blocked' : 'materialized' }])
  if (mode === 'stale readiness') {
    expect(result).toMatchObject({ status: 'blocked', reasonCode: 'route_materialization_postcheck_failed' })
  } else {
    expect(result).toMatchObject({ status: 'materialized', edielRouteProfileId: 'profile' })
    expect(profile).toMatchObject({ company_id: 'energy', actor_setting_id: setting.id,
      application_reference: '23-DGI-PRODAT', metadata: { sender_settings_id: setting.id } })
  }
})

it.each([{ environment: 'production' }, { is_active: false }])(
  'excludes an ineligible owner before any single or bulk write %j', async change => {
    Object.assign(owner, change)
    expect(await single('energy')).toMatchObject({ status: 'blocked' })
    expect(await bulk()).toEqual([])
    expect(io.sender).not.toHaveBeenCalled()
    expect(io.writes).not.toHaveBeenCalled()
  },
)
