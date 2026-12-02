// finding: GDPR-RESTRICT-03 (ägarbeslut 2026-12-02, docs/gdpr/erasure-flow.md)
// CSV-exporten av analysrapporter (kundrader) utelämnar kunder med en
// begränsning av behandling (art. 18) som omfattar customer_export. Går
// kontrollen inte att göra lämnas ingen fil ut.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const COMPANY = '6b4de13d-1c5e-4db1-8d77-66eabf290311'
const RESTRICTED = '6b4de13d-1c5e-4db1-8d77-66eabf290321'
const FREE = '6b4de13d-1c5e-4db1-8d77-66eabf290322'

const io = vi.hoisted(() => ({
  restricted: [] as string[],
  error: null as null | { message: string },
  calls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  rows: [] as Array<Record<string, unknown>>,
}))

vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (name: string, args: Record<string, unknown>) => {
  io.calls.push({ name, args })
  return io.error ? { data: null, error: io.error } : { data: io.restricted.filter((id) => (args.p_customer_ids as string[]).includes(id)), error: null }
} } }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageKeyAccess: async () => ({ companyId: COMPANY }) }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: COMPANY }) }))
vi.mock('@/lib/analytics/db', () => ({
  ANALYTICS_REPORTS: [{ key: 'customer_monthly_consumption' }],
  getReportRows: async () => io.rows,
  getDeviationRows: async () => [],
  getFilteredForecastItems: async () => [],
}))

import { GET } from '@/app/admin/analytics/export/route'
import { withoutRestrictedCustomers } from '@/lib/gdpr/restriction'

const request = () => new NextRequest('http://localhost/admin/analytics/export?report=customer_monthly_consumption&month=2026-10')

beforeEach(() => {
  io.restricted = []
  io.error = null
  io.calls = []
  io.rows = [
    { customer_id: RESTRICTED, customer_number: 'K-1', kwh: 100 },
    { customer_id: FREE, customer_number: 'K-2', kwh: 200 },
  ]
})

describe('GDPR-RESTRICT-03: kundexport', () => {
  it('utelämnar begränsade kunder ur CSV-exporten', async () => {
    io.restricted = [RESTRICTED]
    const response = await GET(request())
    expect(response.status).toBe(200)
    const body = await response.text()
    expect(body).toContain('K-2')
    expect(body).not.toContain('K-1')
    expect(io.calls).toEqual([{ name: 'gridex_customers_processing_restricted_v1',
      args: { p_company_id: COMPANY, p_customer_ids: [RESTRICTED, FREE], p_operation: 'customer_export' } }])
  })

  it('lämnar ingen fil när kontrollen misslyckas', async () => {
    io.error = { message: 'connection reset' }
    const response = await GET(request())
    expect(response.status).toBe(503)
  })

  it('rader utan kund-id kontrolleras inte', async () => {
    await expect(withoutRestrictedCustomers(COMPANY, [{ month: '2026-10', kwh: 1 }], 'customer_export'))
      .resolves.toEqual({ rows: [{ month: '2026-10', kwh: 1 }], withheld: 0 })
    expect(io.calls).toEqual([])
  })
})
