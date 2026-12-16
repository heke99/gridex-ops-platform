import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { prepareAndQueueSwitchCancellation } from '@/lib/ediel/flows/prodatSwitchCancellation'

const ports = vi.hoisted(() => ({
  read: vi.fn(), route: vi.fn(), assertRoute: vi.fn(), intent: vi.fn(), request: vi.fn(),
  queue: vi.fn(), lookup: vi.fn(), tenant: vi.fn(),
}))
vi.mock('@/lib/ediel/production/switchCancellationSource', () => ({
  readSwitchCancellationSource: ports.read, assertSwitchCancellationRoute: ports.assertRoute,
}))
vi.mock('@/lib/ediel/core/kernel', () => ({ resolveCanonicalOutboundContext: ports.route }))
vi.mock('@/lib/ediel/core/applicationReferenceResolver', () => ({ resolveApplicationReference: () => '23-DDQ-PRODAT' }))
vi.mock('@/lib/ediel/intent/intentEngine', () => ({ createEdielMessageIntent: ports.intent }))
vi.mock('@/lib/ediel/intent/switchCancellationGateway', () => ({ renderAndQueueSwitchCancellation: ports.queue }))
vi.mock('@/lib/cis/db', () => ({ createOutboundRequest: ports.request }))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: ports.tenant }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

const input = { actorUserId: 'operator', switchRequestId: 'case', companyId: 'A', environment: 'test' } as const
const source = { ...input, status: 'authorized', originalMessageId: 'original', originalSubtype: 'L',
  pointId: 'point', li: 'original-li', legalSenderId: 'supplier', legalReceiverId: 'network',
  startAt: '2027-03-28T22:00:00Z', deadline: '2027-03-25', operationId: 'operation' }
beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-03-28T21:59:59Z'))
  ports.read.mockResolvedValue(source)
  ports.route.mockResolvedValue({ routeRuntime: { route_profile_id: 'profile' }, route: { id: 'route' } })
  ports.intent.mockResolvedValue({ id: 'intent', operationId: 'operation' })
  const query = { from: () => query, select: () => query, eq: () => query, limit: () => query, returns: ports.lookup }
  ports.tenant.mockReturnValue(query)
  ports.lookup.mockResolvedValue({ data: [] })
  ports.request.mockResolvedValue({ id: 'request' })
  ports.queue.mockResolvedValue({ status: 'queued' })
})
afterEach(() => { vi.useRealTimers() })

it('T06 records only the network confirmation watch from Stockholm start, separate from the supplier deadline', async () => {
  await prepareAndQueueSwitchCancellation(input)
  expect(ports.tenant).toHaveBeenCalledWith('A')
  expect(ports.request.mock.calls[0][0].payload.networkConfirmationWatch).toEqual({
    rule: 'T06', date: '2027-03-28', status: 'watch', canSend: false, grantAccess: false, externalCode: null,
  })
  expect(ports.intent.mock.calls[0][0].payload).not.toHaveProperty('networkConfirmationWatch')
  expect(ports.queue).toHaveBeenCalledOnce()
})
it('T06 flags a passed local date for investigation', async () => {
  vi.setSystemTime(new Date('2027-03-28T22:00:00Z'))
  await prepareAndQueueSwitchCancellation(input)
  expect(ports.request.mock.calls[0][0].payload.networkConfirmationWatch.status).toBe('investigate')
})
it('T07 does not infer network receipt from an LK queue event', async () => {
  ports.read.mockResolvedValue({ ...source, originalSubtype: 'LK' })
  await prepareAndQueueSwitchCancellation(input)
  expect(ports.request.mock.calls[0][0].payload).not.toHaveProperty('networkConfirmationWatch')
})
it('does not replace an existing request on retry', async () => {
  ports.lookup.mockResolvedValue({ data: [{ id: 'prior' }] })
  await prepareAndQueueSwitchCancellation(input)
  expect(ports.request).not.toHaveBeenCalled()
  expect(ports.queue).toHaveBeenCalledWith(expect.objectContaining({ outboundRequestId: 'prior' }))
})
it('creates no request if the source is held', async () => {
  ports.read.mockResolvedValue({ status: 'held', missing: ['source'] })
  await prepareAndQueueSwitchCancellation(input)
  expect(ports.request).not.toHaveBeenCalled()
  expect(ports.queue).not.toHaveBeenCalled()
})
