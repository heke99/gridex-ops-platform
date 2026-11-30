import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST as importMonth } from '@/app/api/internal/spot/import-month/route'
import { POST as lockMonth } from '@/app/api/internal/spot/lock-month/route'

const io = vi.hoisted(() => ({
  access: vi.fn(),
  lock: vi.fn(),
  import: vi.fn(),
}))
vi.mock('@/lib/admin/apiGuards', () => ({ requireAdminApiAccess: io.access }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: async () => 'test-company' }))
vi.mock('@/lib/pricing/spot/settlementLocker', () => ({ lockSpotSettlementMonth: io.lock }))
vi.mock('@/lib/pricing/spot/spotPriceImporter', () => ({ importSpotPricesForMonth: io.import }))

function request(endpoint: string, body: Record<string, unknown>) {
  return new Request('http://unit.invalid/api/internal/spot/' + endpoint, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  io.access.mockResolvedValue({ guard: { userId: 'operator' } })
  io.lock.mockResolvedValue({ status: 'locked' })
  io.import.mockResolvedValue({ imported: 1 })
})

const conflictMessage = 'billing_month och billingMonth måste ange samma fakturamånad.'
const paths = [
  { endpoint: 'lock-month', handler: lockMonth, writer: io.lock, body: { price_area: 'SE3' } },
  { endpoint: 'import-month', handler: importMonth, writer: io.import, body: { price_areas: ['SE3'] } },
]

describe.each(paths)('spot $endpoint month selection', ({ endpoint, handler, writer, body }) => {
  it('rejects conflicting month aliases before calling its writer', async () => {
    const response = await handler(request(endpoint, { ...body, billing_month: '2026-09', billingMonth: '2026-10' }))
    if (!response) throw new Error('Spot endpoint did not return a response')
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual(endpoint === 'lock-month' ? {
      error: conflictMessage, error_code: 'invalid_spot_settlement_period', correlation_id: expect.any(String), retryable: false,
    } : { error: conflictMessage })
    expect(io.lock).not.toHaveBeenCalled()
    expect(io.import).not.toHaveBeenCalled()
    expect(io.access).toHaveBeenCalledExactlyOnceWith(['pricing.write'])
  })

  it.each([
    { billing_month: '2026-09' },
    { billingMonth: '2026-09' },
    { billing_month: '2026-09', billingMonth: '2026-09' },
  ])('passes a single consistent month to its existing writer', async fields => {
    const response = await handler(request(endpoint, { ...body, ...fields }))
    if (!response) throw new Error('Spot endpoint did not return a response')
    expect(response.status).toBe(200)
    expect(writer).toHaveBeenCalledExactlyOnceWith(endpoint === 'lock-month'
      ? { provider: 'elprisetjustnu', priceArea: 'SE3', billingMonth: '2026-09', actorUserId: 'operator', reason: null }
      : { priceAreas: ['SE3'], billingMonth: '2026-09', createdBy: 'operator' })
  })
})
