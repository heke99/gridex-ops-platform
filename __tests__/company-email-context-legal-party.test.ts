// Plan 20261219 AVT-039: without a tenant legal profile, the customer-facing legal
// party comes from the company's registered legal name, org.nr and address, never
// from its display (brand) name. Two companies; every read is bound to its company.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const io = vi.hoisted(() => ({
  companies: {} as Record<string, Record<string, unknown>>,
  reads: [] as Array<{ table: string; filters: Array<[string, unknown]> }>,
}))

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      const filters: Array<[string, unknown]> = []
      const q: Record<string, unknown> = {}
      Object.assign(q, {
        select: () => q,
        eq(column: string, value: unknown) { filters.push([column, value]); return q },
        async maybeSingle() {
          io.reads.push({ table, filters })
          const id = filters.find(([column]) => column === 'id' || column === 'company_id')?.[1]
          return { data: table === 'companies' ? io.companies[String(id)] ?? null : null, error: null }
        },
      })
      return q
    },
  },
}))

import { companyEmailContext } from '@/lib/website/customerApplicationCommunication'

beforeEach(() => {
  io.reads.length = 0
  io.companies = {
    'company-A': { name: 'Alfa El', legal_name: 'Alfa Elhandel AB', org_number: '559111-1111', address_line_1: 'Alfagatan 1', postal_code: '111 11', city: 'Stockholm', branding: {} },
    'company-B': { name: 'Beta Energi AB', legal_name: null, org_number: '559222-2222', address_line_1: null, postal_code: null, city: null, branding: { brand_name: 'Beta' } },
  }
})

describe('companyEmailContext: legal party apart from the brand', () => {
  it('uses the registered legal name, org.nr and address when the legal profile is missing', async () => {
    const company = await companyEmailContext('company-A')
    expect(company).toMatchObject({
      name: 'Alfa El',
      legalName: 'Alfa Elhandel AB',
      organizationNumber: '559111-1111',
      postalAddress: 'Alfagatan 1, 111 11 Stockholm',
    })
    expect(io.reads.every(read => read.filters.some(([, value]) => value === 'company-A'))).toBe(true)
  })

  it('another company without a legal name keeps its company name as party and its brand as brand', async () => {
    const company = await companyEmailContext('company-B')
    expect(company).toMatchObject({ name: 'Beta', legalName: 'Beta Energi AB', organizationNumber: '559222-2222', postalAddress: null })
    expect(JSON.stringify(company)).not.toContain('Alfa')
  })
})
