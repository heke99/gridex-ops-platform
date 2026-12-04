// finding: UI-2026-12-02-08 (files previously claimed, taken over 2026-12-02)
// "Today" and "this month" must follow the Swedish calendar. At 23:30 UTC on
// 30 November it is already 1 December 00:30 in Stockholm.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  selection: vi.fn(),
  portfolioMonth: vi.fn(),
  gte: [] as Array<{ column: string; value: unknown }>,
}))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`) } }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: vi.fn(async () => ({ userId: 'staff-a', permissions: ['contracts.write'] })) }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'staff-a' } } }) } })),
}))
vi.mock('@/lib/tenant/entityGuards', () => ({
  loadCustomerTenantContext: vi.fn(async () => ({ companyId: 'company-a' })),
  assertContractTenant: vi.fn(), assertCustomerSiteTenant: vi.fn(), assertMeteringPointTenant: vi.fn(),
}))
vi.mock('@/lib/customer-contracts/db', async original => ({
  ...await original<typeof import('@/lib/customer-contracts/db')>(),
  getContractOfferById: vi.fn(async () => ({ id: 'offer-a', is_active: true, status: 'active', contract_type: 'variable_monthly',
    commercial_snapshot: { synthetic: true } })),
}))
vi.mock('@/lib/customer-contracts/signingMethod', async original => ({
  ...await original<typeof import('@/lib/customer-contracts/signingMethod')>(),
  resolveContractSigningChoice: () => ({ ok: true, createStatus: 'pending_signature', errors: {} }),
}))
vi.mock('@/lib/pricing/commercialModel', async original => ({
  ...await original<typeof import('@/lib/pricing/commercialModel')>(),
  commercialModelFromSnapshot: () => ({ components: [] }),
  resolveCommercialSelection: (input: unknown) => { io.selection(input); throw new Error('SELECTION_CAPTURED') },
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => {
      const row = table === 'metering_points' ? { price_area_code: 'SE3' }
        : table === 'customers' ? { customer_type: 'private' }
          : table === 'customer_sites' ? { annual_consumption_kwh: 4000, price_area_code: 'SE3' } : null
      const query: Record<string, unknown> = {}
      for (const method of ['select', 'eq', 'in', 'order', 'range', 'limit']) query[method] = () => query
      query.gte = (column: string, value: unknown) => { io.gte.push({ column, value }); return query }
      query.maybeSingle = async () => ({ data: row, error: null })
      query.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null, count: 0 }).then(resolve)
      return query
    },
  },
}))
vi.mock('@/lib/analytics/customerPortfolio', () => ({ getPortfolioMonthForCompany: io.portfolioMonth }))

import { createContractFromOfferAction } from '@/components/admin/customers/contracts/actions'

const LAST_MONTH_DAY_LATE = new Date('2026-11-30T23:30:00Z')
const SAME_SWEDISH_DAY = new Date('2026-11-30T22:59:00Z')
const previousTz = process.env.TZ
beforeAll(() => { process.env.TZ = 'UTC' })
afterAll(() => { process.env.TZ = previousTz })
beforeEach(() => {
  io.selection.mockReset()
  io.portfolioMonth.mockReset().mockResolvedValue({ newCustomers: 0, churnedCustomers: 0 })
  io.gte = []
})
afterEach(() => { vi.useRealTimers() })

function offerForm(startsAt?: string) {
  const form = new FormData()
  form.set('customer_id', 'customer-a')
  form.set('contract_offer_id', 'offer-a')
  form.set('site_id', 'site-a')
  form.set('metering_point_id', 'meter-a')
  if (startsAt) form.set('starts_at', startsAt)
  return form
}

describe('contract from offer: price selection start date', () => {
  it('uses the Swedish date when no start date is given', async () => {
    vi.useFakeTimers({ now: LAST_MONTH_DAY_LATE, toFake: ['Date'] })
    await expect(createContractFromOfferAction(offerForm())).rejects.toThrow('SELECTION_CAPTURED')
    expect(io.selection).toHaveBeenCalledWith(expect.objectContaining({ startDate: '2026-12-01' }))
  })

  it('keeps the Swedish date earlier the same evening', async () => {
    vi.useFakeTimers({ now: SAME_SWEDISH_DAY, toFake: ['Date'] })
    await expect(createContractFromOfferAction(offerForm())).rejects.toThrow('SELECTION_CAPTURED')
    expect(io.selection).toHaveBeenCalledWith(expect.objectContaining({ startDate: '2026-11-30' }))
  })

  it('keeps an explicitly chosen start date', async () => {
    vi.useFakeTimers({ now: LAST_MONTH_DAY_LATE, toFake: ['Date'] })
    await expect(createContractFromOfferAction(offerForm('2027-01-15'))).rejects.toThrow('SELECTION_CAPTURED')
    expect(io.selection).toHaveBeenCalledWith(expect.objectContaining({ startDate: '2027-01-15' }))
  })
})
