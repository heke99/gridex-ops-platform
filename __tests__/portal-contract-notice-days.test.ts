// A contract with a notice period in days showed neither days nor months in the customer portal API.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { publicPortalContract } from '@/lib/customer-portal/publicDto'

const io = vi.hoisted(() => ({ selects: [] as string[] }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async () => ({ data: null, error: null }), from: (table: string) => {
  const query: Record<string, unknown> = {}
  for (const method of ['eq', 'in', 'or', 'order', 'limit', 'is', 'not', 'lt']) query[method] = () => query
  return Object.assign(query, {
    select: (columns: string) => { if (table === 'customer_contracts') io.selects.push(columns); return query },
    insert: async () => ({ error: null }),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
  })
} } }))
import { listPortalContracts } from '@/lib/customer-portal/apiData'

beforeAll(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterAll(() => { vi.restoreAllMocks() })

describe('the notice period of a contract in the customer portal API', () => {
  it('is shown in days when the contract states days', () => {
    expect(publicPortalContract('company', { id: 'contract', notice_months: null, notice_days: 14 })).toMatchObject({ notice_months: null, notice_days: 14 })
    expect(publicPortalContract('company', { id: 'contract', notice_months: 1, notice_days: null })).toMatchObject({ notice_months: 1, notice_days: null })
  })
  it('is left out when the column was not read', () => {
    expect(publicPortalContract('company', { id: 'contract', notice_months: 1 })).not.toHaveProperty('notice_days')
  })
  it('is read from the contract', async () => {
    await listPortalContracts({ companyId: '00000000-0000-4000-8000-0000000000a1', customerId: '00000000-0000-4000-8000-0000000000c1', client: { id: 'client', company_id: 'company' } } as never)
    expect(io.selects[0]?.split(',')).toContain('notice_days')
  })
})
