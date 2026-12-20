// R44.3 P6. An unambiguous active profile still needs its own authority.
import { expect, it, vi } from 'vitest'
import { resolveCanonicalActorContext } from '@/lib/ediel/core/actorRegistry'

const ports = vi.hoisted(() => ({ profile: vi.fn(), identity: vi.fn() }))
vi.mock('@/lib/ediel/config', () => ({ getActiveEdielActorSettings: ports.profile }))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', () => ({ resolveCanonicalTenantEdielIdentity: ports.identity }))

function setup(profile: string | null, roleCodes: string[]) {
  ports.profile.mockResolvedValue({ ediel_id: '62110', actor_role: profile, environment: 'test' })
  ports.identity.mockResolvedValue({ legalEdielId: '62110', transportEdielId: '82150',
    representedByTransportAgent: true, roleCodes })
}

it.each([
  { profile: 'supplier', required: 'electricity_supplier', other: 'energy_service_company' },
  { profile: 'energy_service_company', required: 'energy_service_company', other: 'electricity_supplier' },
])('checks the sole $profile profile even without an explicit request', async ({ profile, required, other }) => {
  setup(profile, [other])
  await expect(resolveCanonicalActorContext('test', 'tenant-a')).rejects.toThrow('canonical_actor_market_role_missing:' + profile)
  setup(profile, [required])
  await expect(resolveCanonicalActorContext('test', 'tenant-a')).resolves.toMatchObject({
    actorRole: profile, legalActorEdielId: '62110', senderEdielId: '82150', marketRoles: [required],
  })
})

it.each([null, '', ' supplier ', 'other'])('never defaults an invalid profile role (%s)', async role => {
  setup(role, ['electricity_supplier', 'energy_service_company'])
  await expect(resolveCanonicalActorContext('test', 'tenant-a')).rejects.toThrow('canonical_actor_market_role_missing')
})

it('rejects a selected profile for the other role even when both are authorized', async () => {
  setup('supplier', ['electricity_supplier', 'energy_service_company'])
  await expect(resolveCanonicalActorContext('test', 'tenant-a', 'energy_service_company')).rejects.toThrow('canonical_actor_market_role_missing')
})

it.each([undefined, 'supplier'] as const)('recognizes the stored supplier alias with requested role %s', async role => {
  setup('electricity_supplier', ['electricity_supplier'])
  await expect(resolveCanonicalActorContext('test', 'tenant-a', role)).resolves.toMatchObject({
    actorRole: 'supplier', marketRoles: ['electricity_supplier'],
  })
  setup('electricity_supplier', ['energy_service_company'])
  await expect(resolveCanonicalActorContext('test', 'tenant-a', role)).rejects.toThrow('canonical_actor_market_role_missing:supplier')
})

it.each(['DDQ', 'DGI', 'esco', 'eligible_party', 'potential_supplier', ' electricity_supplier '])(
  'refuses a wire, party or malformed profile role %s', async role => {
    setup(role, ['electricity_supplier', 'energy_service_company'])
    await expect(resolveCanonicalActorContext('test', 'tenant-a')).rejects.toThrow('canonical_actor_market_role_missing')
  },
)

it('rejects contradictory stored role columns even when both roles are held', async () => {
  setup('supplier', ['electricity_supplier', 'energy_service_company'])
  ports.profile.mockResolvedValueOnce({ ediel_id: '62110', environment: 'test',
    actor_role: 'electricity_supplier', role: 'energy_service_company' })
  await expect(resolveCanonicalActorContext('test', 'tenant-a', 'supplier')).rejects.toThrow('canonical_actor_market_role_missing')
})
