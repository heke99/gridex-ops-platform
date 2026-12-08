// ediel-defect: C2-TJANSTEROLL-BOLAGSFILTER
// Callers of getEdielRouteProfileByCommunicationRouteId inside lib/ediel must
// pass a company; a route id alone never selects a tenant's route profile.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ profile: vi.fn(), routes: vi.fn(), from: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielRouteProfileByCommunicationRouteId: io.profile,
  getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), listAckMessagesForSource: vi.fn(),
  listEdielMessagesByIds: vi.fn(), linkEdielMessage: vi.fn(), updateEdielMessageStatus: vi.fn() }))
vi.mock('@/lib/cis/db', () => ({ listCommunicationRoutes: io.routes }))

import { pollAndIngestEdielMailbox } from '@/lib/ediel/flows/inboundProcessing'
import { getCustomerEdielDataBundle } from '@/lib/ediel/customerData'

const companyA = '10000000-0000-4000-8000-00000000000a'
const routeA = '20000000-0000-4000-8000-00000000000a'
const actorUserId = '30000000-0000-4000-8000-000000000001'

beforeEach(() => {
  Object.values(io).forEach((mock) => mock.mockReset())
})

describe('pollAndIngestEdielMailbox route profile', () => {
  it.each([undefined, null, ''])('refuses a route-scoped poll without company (%j) before any read', async (companyId) => {
    await expect(pollAndIngestEdielMailbox({ actorUserId, communicationRouteId: routeA, companyId }))
      .rejects.toThrow('ediel_mailbox_route_company_required')
    expect(io.profile).not.toHaveBeenCalled()
    expect(io.from).not.toHaveBeenCalled()
    expect(io.rpc).not.toHaveBeenCalled()
  })

  it('reads the route profile with the caller company', async () => {
    io.profile.mockRejectedValue(new Error('UNIT_ROUTE_PROFILE_BOUNDARY'))
    await expect(pollAndIngestEdielMailbox({ actorUserId, communicationRouteId: routeA, companyId: companyA }))
      .rejects.toThrow('UNIT_ROUTE_PROFILE_BOUNDARY')
    expect(io.profile).toHaveBeenCalledTimes(1)
    expect(io.profile).toHaveBeenCalledWith(routeA, { companyId: companyA })
  })
})

describe('getCustomerEdielDataBundle route profiles', () => {
  it('reads each profile with its route company and skips a route without company', async () => {
    const messages = { select: () => messages, eq: () => messages, order: () => messages,
      limit: async () => ({ data: [], error: null }) }
    io.routes.mockResolvedValue([
      { id: routeA, company_id: companyA, route_name: 'A', is_active: true },
      { id: 'route-without-company', company_id: null, route_name: 'X', is_active: true },
    ])
    io.profile.mockImplementation(async (id: string, scope: { companyId: string }) =>
      ({ id: `profile-${id}`, communication_route_id: id, company_id: scope.companyId }))

    const bundle = await getCustomerEdielDataBundle({
      supabase: { from: () => messages } as never, customerId: 'customer', gridOwners: [], companyId: companyA,
    })

    expect(io.profile).toHaveBeenCalledTimes(1)
    expect(io.profile).toHaveBeenCalledWith(routeA, { companyId: companyA })
    expect(bundle.routeProfiles).toEqual([{ id: `profile-${routeA}`, communication_route_id: routeA, company_id: companyA }])
  })
})
