import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST as importMonth } from '@/app/api/internal/spot/import-month/route'
import { POST as lockMonth } from '@/app/api/internal/spot/lock-month/route'
import { POST as platformImportMonth } from '@/app/api/platform/energy/import/spot-prices/route'
import { ensureSpotPricesForBillingMonth, normalizeSpotAutoImportMonth } from '@/lib/pricing/spot/spotImportScheduler'

const io = vi.hoisted(() => ({
  access: vi.fn(),
  lock: vi.fn(),
  import: vi.fn(),
}))
vi.mock('@/lib/admin/apiGuards', () => ({ requireAdminApiAccess: io.access }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: 'platform-operator' }) }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: async () => 'test-company' }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/pricing/spot/settlementLocker', () => ({ lockSpotSettlementMonth: io.lock }))
vi.mock('@/lib/pricing/spot/spotPriceImporter', () => ({ importSpotPricesForMonth: io.import }))

function request(endpoint: string, body: Record<string, unknown> | null) {
  return new Request('http://unit.invalid/api/internal/spot/' + endpoint, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  io.access.mockResolvedValue({ guard: { userId: 'operator', isPlatformAdmin: true } })
  io.lock.mockResolvedValue({ status: 'locked' })
  io.import.mockResolvedValue({ imported: 1 })
})

const conflictMessage = 'billing_month och billingMonth måste ange samma fakturamånad.'
const paths = [
  { endpoint: 'lock-month', handler: lockMonth, writer: io.lock, body: { price_area: 'SE3' } },
  { endpoint: 'import-month', handler: importMonth, writer: io.import, body: { price_areas: ['SE3'] } },
]

describe.each(paths)('spot $endpoint is a Gridex-only action', ({ endpoint, handler, writer, body }) => {
  it('refuses a company role that has pricing.write, because the month is shared by every company', async () => {
    io.access.mockResolvedValue({ guard: { userId: 'tenant-pricing-manager', isPlatformAdmin: false, companyId: 'company-a' } })
    const response = await handler(request(endpoint, { ...body, billing_month: '2026-09' }))
    if (!response) throw new Error('Spot endpoint did not return a response')
    expect(response.status).toBe(403)
    expect(writer).not.toHaveBeenCalled()
  })

  it('lets a Gridex platform administrator through', async () => {
    const response = await handler(request(endpoint, { ...body, billing_month: '2026-09' }))
    if (!response) throw new Error('Spot endpoint did not return a response')
    expect(response.status).toBe(200)
    expect(writer).toHaveBeenCalledOnce()
  })
})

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

it.each([
  { billing_month: '2026-13' },
  { billingMonth: '1999-12' },
])('rejects invalid spot import months before starting an import: %o', async fields => {
  const response = await importMonth(request('import-month', { ...fields, price_areas: ['SE3'] }))

  expect(response.status).toBe(400)
  expect(io.import).not.toHaveBeenCalled()
})

it.each([
  { endpoint: 'import-month', handler: importMonth },
  { endpoint: 'platform-import-month', handler: platformImportMonth },
])('returns a month validation error for null JSON on $endpoint', async ({ endpoint, handler }) => {
  const response = await handler(request(endpoint, null))

  expect(response.status).toBe(400)
  expect(await response.json()).toEqual({ error: 'billing_month måste anges som YYYY-MM.' })
  expect(io.import).not.toHaveBeenCalled()
})

it.each([
  null,
  { billing_month: '2026-13', price_area: 'SE3' },
  { billingMonth: '1999-12', priceArea: 'SE3' },
])('rejects invalid spot settlement months before calling the lock writer: %o', async body => {
  const response = await lockMonth(request('lock-month', body))
  if (!response) throw new Error('Spot endpoint did not return a response')

  expect(response.status).toBe(400)
  expect(await response.json()).toEqual({
    error: 'billing_month måste anges som YYYY-MM.',
    error_code: 'invalid_spot_settlement_period',
    correlation_id: expect.any(String),
    retryable: false,
  })
  expect(io.lock).not.toHaveBeenCalled()
})

describe('platform spot import month selection', () => {
  it.each([
    { billing_month: '2026-13' },
    { billingMonth: '1999-12' },
  ])('rejects invalid billing months before starting an import: %o', async fields => {
    const response = await platformImportMonth(request('platform-import-month', fields))

    expect(response.status).toBe(400)
    expect(io.import).not.toHaveBeenCalled()
  })

  it('keeps canonical month precedence, area normalization and success payload', async () => {
    const response = await platformImportMonth(request('platform-import-month', {
      billing_month: '2026-09', billingMonth: '2026-10', priceAreas: ' se3 ',
    }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, result: { imported: 1 } })
    expect(io.import).toHaveBeenCalledExactlyOnceWith({
      billingMonth: '2026-09', priceAreas: ['SE3'], createdBy: 'platform-operator', triggerSource: 'manual',
    })
  })

  it.each([
    { price_areas: false },
    { price_areas: 0 },
    { priceAreas: 3 },
    { price_areas: { area: 'SE3' } },
    { price_areas: 'SE9' },
    { priceAreas: ['SE3', 'SE5'] },
    { price_areas: [3] },
  ])('rejects a malformed area selection with 400 before starting an import: %o', async fields => {
    const response = await platformImportMonth(request('platform-import-month', { billing_month: '2026-09', ...fields }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'price_areas får endast innehålla SE1, SE2, SE3 eller SE4.' })
    expect(io.import).not.toHaveBeenCalled()
  })

  it.each([
    { fields: {}, areas: ['SE1', 'SE2', 'SE3', 'SE4'] },
    { fields: { price_areas: null }, areas: ['SE1', 'SE2', 'SE3', 'SE4'] },
    { fields: { price_areas: '' }, areas: ['SE1', 'SE2', 'SE3', 'SE4'] },
    { fields: { price_areas: [] }, areas: ['SE1', 'SE2', 'SE3', 'SE4'] },
    { fields: { price_areas: 'se1, SE4' }, areas: ['SE1', 'SE4'] },
    { fields: { priceAreas: ['se2'] }, areas: ['SE2'] },
  ])('preserves accepted area selections: $fields', async ({ fields, areas }) => {
    const response = await platformImportMonth(request('platform-import-month', { billing_month: '2026-09', ...fields }))

    expect(response.status).toBe(200)
    expect(io.import).toHaveBeenCalledExactlyOnceWith({
      billingMonth: '2026-09', priceAreas: areas, createdBy: 'platform-operator', triggerSource: 'manual',
    })
  })
})

describe('internal spot import area selection', () => {
  it.each([
    { price_areas: 'SE3' },
    { priceAreas: { area: 'SE3' } },
    { price_areas: false, priceAreas: null },
    { price_areas: null, priceAreas: 42 },
  ])('rejects a malformed area selection before starting an import: %o', async fields => {
    const response = await importMonth(request('import-month', { billing_month: '2026-09', ...fields }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'price_areas måste vara en lista.' })
    expect(io.import).not.toHaveBeenCalled()
  })

  it.each([
    { price_areas: ['SE5'] },
    { priceAreas: ['SE3', 'SE5'] },
    { price_areas: [null], priceAreas: ['SE3'] },
  ])('rejects invalid area entries before starting an import: %o', async fields => {
    const response = await importMonth(request('import-month', { billing_month: '2026-09', ...fields }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'price_areas får endast innehålla SE1, SE2, SE3 eller SE4.' })
    expect(io.import).not.toHaveBeenCalled()
  })

  it.each([
    { fields: {}, areas: undefined },
    { fields: { price_areas: null, priceAreas: null }, areas: undefined },
    { fields: { price_areas: null, priceAreas: ['SE3'] }, areas: ['SE3'] },
    { fields: { price_areas: false, priceAreas: ['SE3'] }, areas: ['SE3'] },
    { fields: { price_areas: [], priceAreas: ['SE4'] }, areas: [] },
    { fields: { price_areas: ['SE3', 'SE2'], priceAreas: ['SE4'] }, areas: ['SE3', 'SE2'] },
    { fields: { price_areas: ['SE3'], priceAreas: 'SE4' }, areas: ['SE3'] },
  ])('preserves the accepted area selection: $fields', async ({ fields, areas }) => {
    const response = await importMonth(request('import-month', { billing_month: '2026-09', ...fields }))

    expect(response.status).toBe(200)
    expect(io.import).toHaveBeenCalledExactlyOnceWith({
      billingMonth: '2026-09', priceAreas: areas, createdBy: 'operator',
    })
  })
})

describe('scheduled spot import month selection', () => {
  it.each(['2026-13', '1999-12'])('rejects invalid billing month %s before starting an import', async billingMonth => {
    await expect(ensureSpotPricesForBillingMonth({ billingMonth, force: true, reason: 'cron' }))
      .rejects.toThrow('billing_month måste anges som YYYY-MM eller previous.')
    expect(io.import).not.toHaveBeenCalled()
  })

  it('keeps explicit valid months and the previous-month default', () => {
    const now = new Date('2026-01-15T12:00:00Z')

    expect(normalizeSpotAutoImportMonth('2026-09', now)).toBe('2026-09')
    for (const value of [undefined, null, '', 'previous']) {
      expect(normalizeSpotAutoImportMonth(value, now)).toBe('2025-12')
    }
  })

  it.each([
    ['2026-03-31T21:59:59Z', '2026-02'],
    ['2026-03-31T22:00:00Z', '2026-03'],
    ['2026-12-31T22:59:59Z', '2026-11'],
    ['2026-12-31T23:00:00Z', '2026-12'],
  ])('switches the default month at Swedish midnight on %s', (instant, expected) => {
    const now = new Date(instant)

    expect(normalizeSpotAutoImportMonth(null, now)).toBe(expected)
    expect(normalizeSpotAutoImportMonth('previous', now)).toBe(expected)
    expect(normalizeSpotAutoImportMonth('2026-09', now)).toBe('2026-09')
  })
})
