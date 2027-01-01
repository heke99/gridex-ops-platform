// krav utanför masterplanens register: AT-11
// SIM-11: ett bolag svarar i sin egen roll när en fil avvisas för att rollerna i den inte stämmer överens.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ held: [] as string[], actor: vi.fn() }))
vi.mock('@/lib/ediel/config', () => ({
  getActiveEdielActorSettings: async (_environment: string, _company: string, role: string) => io.held.includes(role) ? { id: role } : null,
  getEdielRouteRuntimeByCommunicationRouteId: vi.fn(),
}))
vi.mock('@/lib/ediel/core/actorRegistry', () => ({ resolveCanonicalActorContext: io.actor }))
import { resolveCanonicalRouteContext } from '@/lib/ediel/core/routeRegistry'

beforeEach(() => { io.actor.mockReset().mockRejectedValue(new Error('stopp efter valet av roll')) })

const roleFor = async (held: string[], change: Partial<Parameters<typeof resolveCanonicalRouteContext>[0]> = {}) => {
  io.held = held
  await expect(resolveCanonicalRouteContext({ requestType: 'ediel_ack', companyId: '00000000-0000-4000-8000-00000000000a', environment: 'test',
    applicationReference: '23-DGI-E66-T', refusedHeaderRole: 'supplier', ...change } as never)).rejects.toThrow('stopp efter valet av roll')
  return io.actor.mock.calls.at(-1)![2]
}

it('bara leverantör: svaret går i leverantörsrollen', async () => expect(await roleFor(['supplier'])).toBe('supplier'))
it('båda rollerna: referensens roll gäller som förut', async () => expect(await roleFor(['supplier', 'energy_service_company'])).toBe('energy_service_company'))
it('andra utskick och filer med samma roll byter aldrig roll', async () => {
  expect(await roleFor(['supplier'], { requestType: 'meter_values' })).toBe('energy_service_company')
  expect(await roleFor(['supplier'], { refusedHeaderRole: null })).toBe('energy_service_company')
  expect(await roleFor([], { refusedHeaderRole: 'energy_service_company' })).toBe('energy_service_company')
})
