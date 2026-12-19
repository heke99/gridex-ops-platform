import { beforeEach, expect, it, vi } from 'vitest'
import { prepareAndQueueBrpChangeZ09 } from '@/lib/ediel/flows/prodatBrpChange'

const ports = vi.hoisted(() => ({
  read: vi.fn(), rpc: vi.fn(), route: vi.fn(), assertRoute: vi.fn(), intent: vi.fn(),
  request: vi.fn(), queue: vi.fn(), lookup: vi.fn(), tenant: vi.fn(),
}))
vi.mock('@/lib/ediel/production/brpChangeSource', () => ({
  readBrpChangeSource: ports.read, assertBrpChangeCanonicalRoute: ports.assertRoute,
}))
vi.mock('@/lib/ediel/core/kernel', () => ({ resolveCanonicalOutboundContext: ports.route }))
vi.mock('@/lib/ediel/core/applicationReferenceResolver', () => ({ resolveApplicationReference: () => '23-DDQ-PRODAT' }))
vi.mock('@/lib/ediel/intent/intentEngine', () => ({ createEdielMessageIntent: ports.intent }))
vi.mock('@/lib/ediel/intent/brpChangeGateway', () => ({ renderAndQueueBrpChange: ports.queue }))
vi.mock('@/lib/cis/db', () => ({ createOutboundRequest: ports.request }))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: ports.tenant }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: ports.rpc } }))

const input = { companyId: 'company', actorUserId: 'operator', eventId: 'change' }
const basis = { ...input, status: 'authorized', environment: 'test', effectiveAt: '2027-08-31T22:00:00Z',
  identityAgency: '9', gridArea: 'ABC', legalActorId: 'actor', legalSenderId: 'supplier', legalReceiverId: 'network', pointId: 'point',
  customerId: 'customer', siteId: 'site', meteringPointId: 'mp',
  supplyPeriodId: 'period', supplySourceMessageId: 'source', supplyStateVersion: 7, sourceReference: 'verified-change' }

beforeEach(() => {
  vi.resetAllMocks()
  ports.read.mockResolvedValue(basis)
  ports.route.mockResolvedValue({ routeRuntime: { route_profile_id: 'profile' }, route: { id: 'route' } })
  ports.intent.mockResolvedValue({ id: 'intent' })
  const query = { from: () => query, select: () => query, eq: () => query, limit: () => query, returns: ports.lookup }
  ports.tenant.mockReturnValue(query)
  ports.lookup.mockResolvedValue({ data: [] })
  ports.request.mockResolvedValue({ id: 'request' })
  ports.queue.mockResolvedValue({ status: 'queued' })
})

it.each([
  ['2027-08-31T22:00:00Z', '2027-07-31'],
  ['2028-04-01T00:00:00+02:00', '2028-02-29'],
  ['2028-01-01T00:00:00+01:00', '2027-11-30'],
])('T18 stores only a provisional calendar date for %s', async (effectiveAt, date) => {
  ports.read.mockResolvedValue({ ...basis, effectiveAt })
  await prepareAndQueueBrpChangeZ09(input)
  expect(ports.request.mock.calls[0][0].payload.brpNoticeWatch).toEqual({
    rule: 'T18', nominalDate: date, exceptionReviewRequired: true, networkReceiptAt: null,
  })
  expect(ports.request.mock.calls[0][0].payload).not.toHaveProperty('brpMonthStartException')
  expect(ports.intent.mock.calls[0][0].payload).not.toHaveProperty('brpNoticeWatch')
  expect(ports.queue.mock.calls[0][0]).not.toHaveProperty('brpNoticeWatch')
  expect(ports.rpc).not.toHaveBeenCalled()
})

it.each(['late_z04_same_start', 'brp_loss_restoration'])('does not assign ordinary dates to mid-month %s', async exemption => {
  ports.read.mockResolvedValue({ ...basis, effectiveAt: '2027-09-03T00:00:00+02:00' })
  ports.rpc.mockResolvedValue({ data: exemption, error: null })
  await prepareAndQueueBrpChangeZ09(input)
  const payload = ports.request.mock.calls[0][0].payload
  expect(payload).not.toHaveProperty('brpNoticeWatch')
  expect(payload.brpMonthStartException).toEqual({
    ...(exemption === 'late_z04_same_start' ? { technicalReceipt: null, matchesInitialSource: null } : {}),
    reason: exemption, effectiveAt: '2027-09-03T00:00:00+02:00',
    supplyPeriodId: 'period', supplySourceMessageId: 'source', supplyStateVersion: 7,
  })
  expect(ports.intent.mock.calls[0][0].payload).not.toHaveProperty('brpMonthStartException')
  expect(ports.queue.mock.calls[0][0]).not.toHaveProperty('brpMonthStartException')
})
it('preserves the previous request on retry', async () => {
  ports.lookup.mockResolvedValue({ data: [{ id: 'previous' }] })
  await prepareAndQueueBrpChangeZ09(input)
  expect(ports.request).not.toHaveBeenCalled()
  expect(ports.queue).toHaveBeenCalledWith(expect.objectContaining({ outboundRequestId: 'previous' }))
})
it.each(['companyId', 'eventId'])('rejects inconsistent source %s before route resolution', async key => {
  ports.read.mockResolvedValue({ ...basis, [key]: 'other' })
  await expect(prepareAndQueueBrpChangeZ09(input)).rejects.toThrow('brp_change_source_result_invalid')
  expect(ports.route).not.toHaveBeenCalled()
  expect(ports.request).not.toHaveBeenCalled()
})

it.each(['imap_internal_date', 'poll_observed_at'])('preserves technical Z04 time and provenance %s on a new request', async source => {
  const receivedAt = '2027-08-31T23:00:00.000001+00:00'
  ports.read.mockResolvedValue({ ...basis, effectiveAt: '2027-09-03T00:00:00+02:00' })
  ports.rpc.mockResolvedValueOnce({ data: 'late_z04_same_start' })
    .mockResolvedValueOnce({ data: { source, receivedAt, extra: 'omit' } }).mockResolvedValueOnce({ data: null })
  await prepareAndQueueBrpChangeZ09(input)
  expect(ports.rpc).toHaveBeenNthCalledWith(2, 'gridex_read_ediel_inbound_receipt_clock_v1',
    { p_company_id: 'company', p_source_message_id: 'source' })
  expect(ports.request.mock.calls[0][0].payload.brpMonthStartException.technicalReceipt)
    .toEqual({ source, receivedAt })
})

it('does not replace the receipt on an existing late Z04 request', async () => {
  ports.read.mockResolvedValue({ ...basis, effectiveAt: '2027-09-03T00:00:00+02:00' })
  ports.rpc.mockResolvedValueOnce({ data: 'late_z04_same_start' })
  ports.lookup.mockResolvedValue({ data: [{ id: 'previous' }] })
  await prepareAndQueueBrpChangeZ09(input)
  expect(ports.rpc).toHaveBeenCalledTimes(1)
  expect(ports.request).not.toHaveBeenCalled()
})
it('stops before request creation and queue on receipt lookup error', async () => {
  ports.read.mockResolvedValue({ ...basis, effectiveAt: '2027-09-03T00:00:00+02:00' })
  ports.rpc.mockResolvedValueOnce({ data: 'late_z04_same_start' }).mockResolvedValueOnce({ error: new Error('clock') })
  await expect(prepareAndQueueBrpChangeZ09(input)).rejects.toThrow('clock')
  expect(ports.request).not.toHaveBeenCalled()
  expect(ports.queue).not.toHaveBeenCalled()
})

const effectiveAt = '2027-09-03T00:00:00+02:00'
const originalLine = { point: 'point', identityAgency: '9', gridArea: 'ABC', li: 'transaction', start: '202709022300' }
const qualified = {
  sourceObjects: [originalLine],
  qualified: true, basisKind: 'exact_source_point', periodId: 'period', companyId: 'company',
  customerId: 'customer', siteId: 'site', meteringPointId: 'mp', legalActorId: 'actor',
  dsoEdielId: 'network', sourceMessageId: 'source', initialSourceMessageId: 'source',
  marketStateVersion: 7, marketStartAt: '2027-09-02T22:00:00Z', at: effectiveAt,
}
it.each([
  [{}, true], [{ initialSourceMessageId: 'earlier' }, false],
  ...['qualified', 'basisKind', 'periodId', 'companyId', 'customerId', 'siteId', 'meteringPointId',
    'legalActorId', 'dsoEdielId', 'sourceMessageId', 'marketStateVersion', 'at', 'marketStartAt']
    .map(key => [{ [key]: 'other' }, null] as const),
  [{ marketStartAt: '2027-09-02T22:00:00.000001Z' }, null],
  [{ initialSourceMessageId: null }, null],
  [{ sourceObjects: [] }, null], [{ sourceObjects: [originalLine, originalLine] }, null],
  ...[{ point: 'other' }, { gridArea: 'other' }, { identityAgency: '89' }, { li: ' ' },
    { start: '202709030000' }].map(patch => [{ sourceObjects: [{ ...originalLine, ...patch }] }, null] as const),
] as const)('distinguishes initial Z04 from current evidence %j', async (patch, expected) => {
  ports.read.mockResolvedValue({ ...basis, effectiveAt })
  ports.rpc.mockResolvedValueOnce({ data: 'late_z04_same_start' })
    .mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({ data: { ...qualified, ...patch } })
  await prepareAndQueueBrpChangeZ09(input)
  expect(ports.rpc).toHaveBeenNthCalledWith(3, 'ediel_read_source_supply_at_v1', {
    p_company_id: 'company', p_actor_user_id: 'operator', p_period_id: 'period', p_at: effectiveAt,
  })
  expect(ports.request.mock.calls[0][0].payload.brpMonthStartException.matchesInitialSource).toBe(expected)
})
