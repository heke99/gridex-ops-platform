// lib/operations/db imports the supply start withdrawal hold. portalWithdrawal.ts pulls the e-mail outbox,
// webhook and OpenAPI release stack (several MB of JSON), so the hold loads it only when a floor is
// resolved; importing the operations data layer (customer intake, switch readiness) stays light.
// A failing load still fails closed: the switch is held as unavailable, never started earlier.
import { describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ loaded: 0 }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-legal/portalWithdrawal', () => {
  io.loaded += 1
  return {
    customerWithdrawalRight: () => null,
    earliestSupplyStartDay: () => null,
    portalWithdrawalWindow: () => null,
    readEarlyStartChoice: async () => null,
  }
})
vi.mock('@/lib/supabase/tenantDb', () => ({
  tenantDb: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { customer_type: 'company', org_number: '5560000000' }, error: null }) }) }) }) }),
}))

describe('supply start withdrawal hold import', () => {
  it('does not load the withdrawal and e-mail stack until a floor is resolved', async () => {
    const hold = await import('@/lib/customer-operations/supplyStartWithdrawalHold')
    expect(hold.holdSupplyStartUntilWithdrawalEnds('2027-01-10', { earliestStartDay: '2027-01-05' })).toMatchObject({ startDate: '2027-01-10' })
    expect(io.loaded).toBe(0)
    const floor = await hold.resolveSupplyStartWithdrawalFloor({ companyId: 'company-a', customerId: 'customer-a', now: new Date('2026-12-19T12:00:00Z') })
    expect(io.loaded).toBe(1)
    expect(floor).toMatchObject({ unavailable: false, earliestStartDay: null })
  })

  it('holds the switch as unavailable when the withdrawal rules cannot be loaded', async () => {
    vi.resetModules()
    vi.doMock('@/lib/customer-legal/portalWithdrawal', () => { throw new Error('module unavailable') })
    const hold = await import('@/lib/customer-operations/supplyStartWithdrawalHold')
    const floor = await hold.resolveSupplyStartWithdrawalFloor({ companyId: 'company-a', customerId: 'customer-a', now: new Date('2026-12-19T12:00:00Z') })
    expect(floor).toMatchObject({ unavailable: true, earliestStartDay: null })
  })
})
