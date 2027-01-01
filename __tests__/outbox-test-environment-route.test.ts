import { beforeEach, expect, it, vi } from 'vitest'
const io = vi.hoisted(() => ({ reasons: [] as string[], routes: [] as Array<Record<string, unknown>>, filters: {} as Record<string, unknown> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/ediel/outbox/routeContract', () => ({ evaluateEdielRouteContract: async () => ({ ok: true, fingerprint: 'syntetisk' }) }))
vi.mock('@/lib/ediel/productionSendApproval', () => ({ getProductionSendApprovalBlocker: async () => null }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async () => ({ data: false, error: null }), from: (table: string) => {
  const filters: Record<string, unknown> = {}
  const data = () => table === 'actor_readiness_status'
    ? [{ platform_market_actor_id: 'aktor', can_use_for_prodat: false, can_use_for_utilts: false, blocking_reasons: io.reasons }]
    : io.routes.filter(route => Object.entries(filters).every(([key, value]) => route[key] === value))
  const q = { select: () => q, eq: (key: string, value: unknown) => { filters[key] = value; return q }, limit: async () => ({ data: data(), error: null }),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: data(), error: null }).then(resolve) }
  return q
} } }))
import { getEdielOutboundReadinessBlocker } from '@/lib/ediel/outbox/readinessGuard'

const route = { actor_id: 'aktor', message_family: 'PRODAT', environment: 'test', status: 'active', is_verified: true, subaddress: 'PRODAT', communication_address: 'nat@example.invalid', metadata: {} }
const message = (change = {}) => ({ id: 'm', company_id: 'bolag', direction: 'outbound', message_family: 'PRODAT', message_code: 'Z18', environment: 'test',
  receiver_ediel_id: '54321', raw_payload: '', ...change }) as never
beforeEach(() => { io.reasons = ['missing_prodat_route', 'missing_or_invalid_certificate']; io.routes = [route] })

it('testmiljöns väg räcker för ett meddelande i testmiljön', async () => {
  expect(await getEdielOutboundReadinessBlocker(message())).toBeNull()
})
it('samma väg öppnar aldrig produktionen', async () => {
  expect(await getEdielOutboundReadinessBlocker(message({ environment: 'production' }))).toContain('missing_prodat_route')
})
it.each([['ingen väg', null], ['bara en produktionsväg', { environment: 'production' }], ['en overifierad väg', { is_verified: false }],
  ['en avstängd väg', { status: 'inactive' }], ['en väg utan adress', { communication_address: null }], ['en väg utan underadress', { subaddress: null }],
  ['en annan aktörs väg', { actor_id: 'annan' }]])('%s stoppas', async (_, change) => {
  io.routes = change ? [{ ...route, ...change }] : []
  expect(await getEdielOutboundReadinessBlocker(message())).toContain('missing_prodat_route')
})
it('andra hinder än vägen gäller även i testmiljön', async () => {
  io.reasons = ['missing_prodat_route', 'actor_conflict']
  expect(await getEdielOutboundReadinessBlocker(message())).toContain('actor_conflict')
})

// SIM-15. N09 och AT-28 har bara ett hinder i produktionsvyn.
// Samma mottagare har här flera vägar, men endast rätt familj i rätt miljö får räknas.
it('prövar Z18V mot testvägen även när produktionsvyn bara saknar en PRODAT-väg', async () => {
  io.reasons = ['missing_prodat_route']
  io.routes = [{ ...route, environment: 'production' }, { ...route, message_family: 'UTILTS' }]
  expect(await getEdielOutboundReadinessBlocker(message())).toBe('prodat_receiver_not_ready:missing_prodat_route')
  io.routes.push(route)
  expect(await getEdielOutboundReadinessBlocker(message())).toBeNull()
  io.routes = [route]
  expect(await getEdielOutboundReadinessBlocker(message({ environment: 'production' })))
    .toBe('prodat_receiver_not_ready:missing_prodat_route')
})
