// H36/F011: the switch form options API only needs the personal number to label the customer.
// It returns the last four digits, as the customer card shows, never the full number.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const PERSONAL_NUMBER = '199001010017'
const fixture = vi.hoisted(() => ({ customer: {} as Record<string, unknown> }))

vi.mock('@/lib/admin/apiGuards', () => ({
  requireAdminApiAccess: vi.fn(async () => ({ response: null, guard: { userId: 'synthetic-user' } })),
  apiErrorResponse: vi.fn(() => new Response(null, { status: 403 })),
}))
vi.mock('@/lib/tenant/entityGuards', () => ({
  loadCustomerTenantContext: vi.fn(async () => ({ companyId: 'synthetic-company-A' })),
}))
vi.mock('@/lib/masterdata/selfSupplier', () => ({
  resolveOwnElectricitySupplier: vi.fn(async () => ({ supplier: null, resolution: 'missing' })),
}))
vi.mock('@/lib/supabase/server', () => {
  const chain = (result: () => unknown) => {
    const api: Record<string, unknown> = {}
    for (const name of ['select', 'eq', 'or', 'order', 'limit']) api[name] = () => api
    api.maybeSingle = async () => result()
    api.then = (resolve: (value: unknown) => unknown) => resolve(result())
    return api
  }
  return {
    createSupabaseServerClient: async () => ({
      from: (table: string) => chain(() => (table === 'customers'
        ? { data: fixture.customer, error: null }
        : { data: [], error: null })),
    }),
  }
})

import { GET } from '@/app/api/admin/customer-switch-form-options/route'

beforeEach(() => {
  fixture.customer = {
    id: 'customer-A', customer_type: 'private', first_name: 'Syntetisk', last_name: 'Kund',
    company_name: null, org_number: null, personal_number: PERSONAL_NUMBER,
  }
})

describe('F011: switch form options never return the full personal number', () => {
  it('returns only the masked last four digits', async () => {
    const response = await GET(new NextRequest('https://ops.example.test/api/admin/customer-switch-form-options?customerId=customer-A'))
    expect(response.status).toBe(200)
    const text = await response.text()
    expect(text).not.toContain(PERSONAL_NUMBER)
    expect(JSON.parse(text).customer).toMatchObject({ first_name: 'Syntetisk', personal_number_masked: '••••0017' })
    expect(JSON.parse(text).customer).not.toHaveProperty('personal_number')
  })

  it('keeps an organisation number, which identifies a company', async () => {
    fixture.customer = { ...fixture.customer, customer_type: 'business', personal_number: null, org_number: '556677-8899' }
    const body = await (await GET(new NextRequest('https://ops.example.test/api/admin/customer-switch-form-options?customerId=customer-A'))).json()
    expect(body.customer).toMatchObject({ org_number: '556677-8899', personal_number_masked: null })
  })
})
