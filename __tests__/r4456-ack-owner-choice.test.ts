// r4456: 24.9, 24.11
import { expect, it, vi } from 'vitest'
import { resolveCanonicalRouteContext } from '@/lib/ediel/core/routeRegistry'

const io = vi.hoisted(() => ({ review: vi.fn(), owners: [] as { id: string; company_id: string | null }[], route: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/ediel/core/actorRegistry', () => ({ resolveCanonicalActorContext: async () => ({}) }))
vi.mock('@/lib/ediel/config', () => ({ getEdielRouteRuntimeByCommunicationRouteId: vi.fn() }))
vi.mock('@/lib/ediel/replyRoutes', () => ({ findReplyCommunicationRouteId: vi.fn() }))
vi.mock('@/lib/cis/db-routes', () => ({ findBestCommunicationRoute: io.route }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { from: (table: string) => {
    if (table === 'ediel_manual_review_items') return { upsert: io.review }
    const query = {
      select: () => query, or: () => query, eq: () => query, order: () => query,
      limit: (size: number) => ({ data: io.owners.slice(0, size), error: null }),
    }
    return query
  } },
}))

const companyId = '00000000-0000-4000-8000-000000000001'
const resolve = () => resolveCanonicalRouteContext({
  requestType: 'ediel_ack', companyId, environment: 'test', receiverEdielId: '12345',
  applicationReference: '23-DDQ-PRODAT',
})

it.each([null, companyId])('stops before generic ACK routing for equal matches in %s', async scope => {
  io.owners = ['one', 'two'].map(id => ({ id, company_id: scope }))
  io.route.mockReset().mockResolvedValue(null)
  const { holdAmbiguousAck, AmbiguousAckOwner } = await import('@/lib/ediel/core/ackOwnerReview')
  io.review.mockReset().mockResolvedValue({ error: null })
  const sourceId = '00000000-0000-4000-8000-000000000002'
  await expect(resolve().catch(error => holdAmbiguousAck(error, companyId, sourceId))).rejects.toThrow(AmbiguousAckOwner)
  expect(io.review).toHaveBeenCalledWith(
    expect.objectContaining({ company_id: companyId, ediel_message_id: sourceId, status: 'open', issue_type: 'route' }),
    { onConflict: 'ediel_message_id,issue_type', ignoreDuplicates: true },
  )
  expect(io.route).not.toHaveBeenCalled()
})

it('tries the exact owner route when one company match precedes a shared match', async () => {
  io.owners = [{ id: 'own', company_id: companyId }, { id: 'shared', company_id: null }]
  io.route.mockReset().mockResolvedValue(null)
  await expect(resolve()).rejects.toThrow()
  expect(io.route).toHaveBeenCalledWith(expect.objectContaining({ gridOwnerId: 'own', companyId }))
})

it('retains route lookup without an owner when no grid owner matches', async () => {
  io.owners = []
  io.route.mockReset().mockResolvedValue(null)
  await expect(resolve()).rejects.toThrow()
  expect(io.route).toHaveBeenCalledWith(expect.objectContaining({ gridOwnerId: null, companyId }))
})
