// H65: the unresolved outbound actions answer in plain Swedish: no field names,
// no "outbound request", "route" or "tenant-användare".
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const io = vi.hoisted(() => ({ outbound: vi.fn(), resolve: vi.fn(), scope: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: vi.fn(async () => ({ userId: 'actor', companyId: 'company-a', isPlatformAdmin: false })),
  isPlatformAdminContext: (ctx: { isPlatformAdmin?: boolean }) => ctx.isPlatformAdmin === true,
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: 'actor' } } }) },
}) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => ({ insert: async () => ({ error: null }) }) } }))
vi.mock('@/lib/cis/db', () => ({ getOutboundRequestById: io.outbound, listUnresolvedOutboundRequests: vi.fn(), resolveLegacyOutboundRoute: io.resolve }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: io.scope }))

import { assignRouteToUnresolvedOutboundAction, rerunUnresolvedRouteResolutionAction } from '@/app/admin/outbound/unresolved/actions'

const TECHNICAL = /outbound|_id|route|tenant/i
const form = (fields: Record<string, string>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields)) data.set(key, value)
  return data
}
const message = (run: () => Promise<unknown>) => run().then(() => '', (error: Error) => error.message)

beforeEach(() => {
  vi.clearAllMocks()
  io.scope.mockResolvedValue({ companyId: 'company-a' })
  io.outbound.mockResolvedValue({ id: 'out-a', customer_id: 'customer-a', company_id: 'company-a' })
})

describe('H65: unresolved outbound actions', () => {
  it.each([
    ['rerun without ids', () => rerunUnresolvedRouteResolutionAction(form({})), 'Utskicket kunde inte hittas. Ladda om sidan och försök igen.'],
    ['assign without ids', () => assignRouteToUnresolvedOutboundAction(form({})), 'Utskicket kunde inte hittas. Ladda om sidan och försök igen.'],
    ['assign without a chosen connection', () => assignRouteToUnresolvedOutboundAction(form({ outbound_request_id: 'out-a', customer_id: 'customer-a' })), 'Välj en anslutning för utskicket.'],
  ])('%s', async (_name, run, expected) => {
    const text = await message(run)
    expect(text).toBe(expected)
    expect(text).not.toMatch(TECHNICAL)
  })

  it('another company reads as no access, without technical words', async () => {
    io.outbound.mockResolvedValue({ id: 'out-b', customer_id: 'customer-b', company_id: 'company-b' })
    const text = await message(() => rerunUnresolvedRouteResolutionAction(form({ outbound_request_id: 'out-b', customer_id: 'customer-b' })))
    expect(text).toBe('Du saknar åtkomst till det här utskicket.')
    expect(io.resolve).not.toHaveBeenCalled()
  })

  it.each([
    ['route_unavailable', 'Den valda anslutningen kan inte användas för utskicket.'],
    ['transport_history', 'Kontrollera utskickets transporthistorik innan du byter anslutning.'],
  ])('a held %s result explains what to do', async (reason, expected) => {
    io.resolve.mockResolvedValue({ status: 'held', reason })
    const text = await message(() => rerunUnresolvedRouteResolutionAction(form({ outbound_request_id: 'out-a', customer_id: 'customer-a' })))
    expect(text).toBe(expected)
    expect(text).not.toMatch(TECHNICAL)
  })

  it('a row without company is refused for a company user in plain words', async () => {
    io.scope.mockResolvedValue({ companyId: null })
    io.outbound.mockResolvedValue({ id: 'out-x', customer_id: 'customer-a', company_id: null })
    const text = await message(() => rerunUnresolvedRouteResolutionAction(form({ outbound_request_id: 'out-x', customer_id: 'customer-a' })))
    expect(text).toBe('Utskicket tillhör inte ditt bolag.')
  })
})
