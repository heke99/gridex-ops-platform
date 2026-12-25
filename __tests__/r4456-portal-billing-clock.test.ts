// r4456: 21.4, PM.10, NY.63
import { expect, it, vi } from 'vitest'

const rpc = vi.hoisted(() => vi.fn(async () => ({ data: [], error: null })))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
vi.mock('@/lib/supabase/server', () => ({}))

import { listPortalMonthlyConsumption, summarizeConsumptionByMonth } from '@/lib/customer-portal/db'

it.each([
  ['2026-06-30T22:59:59Z', '2026-06'],
  ['2026-06-30T23:00:00Z', '2026-07'],
  ['2026-12-31T22:59:59Z', '2026-12'],
  ['2026-12-31T23:00:00Z', '2027-01'],
])('samma månad i översikt och summering vid %s', async (instant, month) => {
  const scope = { companyId: 'company', customerIds: ['customer'] }
  await listPortalMonthlyConsumption(scope as never, { now: new Date(instant), months: 1 })
  expect(rpc).toHaveBeenLastCalledWith('gridex_portal_monthly_consumption_v2', {
    p_company_id: scope.companyId, p_customer_ids: scope.customerIds, p_from_month: month+'-01', p_to_month: month+'-01',
  })
  expect(summarizeConsumptionByMonth([{ period_start: instant, value_kwh: 2 } as never]))
    .toMatchObject([{ monthKey: month, totalKwh: 2 }])
})
