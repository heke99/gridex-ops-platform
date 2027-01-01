import { expect, it, vi } from 'vitest'
import { listMeteringCases } from '@/lib/metering/mailRequest/cases'

const probe = vi.hoisted(() => {
  const companies = Array.from({ length: 6 }, (_, index) => ({ company_id: 'company-' + index }))
  let active = 0, peak = 0, total = 0
  async function count() {
    total++
    peak = Math.max(peak, ++active)
    await new Promise(resolve => setTimeout(resolve, 5))
    active--
  }
  const names = (company: string) => ({
    async in(_field: string, ids: string[]) {
      await count()
      return { data: ids.map(id => ({ id, company_id: company, name: company, full_name: company })) }
    },
  })
  return { companies, count, names, stats: () => ({ active, peak, total }) }
})
vi.mock('@/lib/metering/mailRequest/store', () => ({
  SUPPLEMENT_ACTIONS: [], meteringMailRpc: async () => probe.companies,
}))
vi.mock('@/lib/customers/protectedIdentity', () => ({
  protectedCustomerIds: async () => { await probe.count(); return new Set() },
}))
vi.mock('@/lib/supabase/tenantDb', () => ({
  tenantDb: (company: string) => ({ unscoped: () => ({ from: () => ({ select: () => probe.names(company) }) }) }),
}))
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: (company: string, table: string) => table !== 'metering_request_cases' ? probe.names(company) : {
    order() { return this },
    async range() {
      return { data: [{ id: company, company_id: company, customer_id: 'c', customer_site_id: 's',
        grid_owner_id: 'g', updated_at: '2026-12-01', status: 'lost' }] }
    },
  },
}))

it('reads all five sources for each company without multiplying the peak by the company count', async () => {
  const cases = await listMeteringCases({ companyId: null })
  expect(cases).toHaveLength(6)
  expect(cases.map(row => row.kund.namn)).toEqual(probe.companies.map(row => row.company_id))
  expect(probe.stats()).toEqual({ active: 0, peak: 5, total: 30 })
})
