// OPS-1711-15: the export download reads every item of the run in stable order and never
// returns an incomplete file as HTTP 200.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const COMPANY = '00000000-0000-4000-8000-0000000000a1'
const RUN = '00000000-0000-4000-8000-0000000000b1'
const io = vi.hoisted(() => ({ run: {} as Record<string, unknown>, items: [] as Array<Record<string, unknown>>, cap: 1000, itemFilters: [] as string[] }))

// Skyddad kund prövas i ediel-r443-protected-billing-partner.test.ts.
vi.mock('@/lib/customers/protectedIdentity', async original => ({ ...await original<typeof import('@/lib/customers/protectedIdentity')>(),
  protectedExportAccess: async () => 'none', customerFileAccess: async () => 'none', requireCustomerFileAccess: async () => undefined, logProtectedExportHandover: async () => undefined }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageKeyAccess: async () => ({ permissions: ['billing_underlay.export'] }) }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: COMPANY }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  const filters: Array<[string, unknown]> = []
  const orders: string[] = []
  let range: [number, number] | null = null
  const query: Record<string, unknown> = {
    select: () => query,
    eq: (key: string, value: unknown) => { filters.push([key, value]); if (table === 'billing_export_run_items') io.itemFilters.push(key); return query },
    order: (key: string) => { orders.push(key); return query },
    range: (from: number, to: number) => { range = [from, to]; return query },
    maybeSingle: async () => ({ data: filters.every(([k, v]) => io.run[k] === v) ? io.run : null, error: null }),
    then: (resolve: (value: unknown) => unknown) => {
      const matched = io.items.filter(row => filters.every(([k, v]) => row[k] === v))
      const sorted = orders.length ? [...matched].sort((a, b) => orders.map(k => String(a[k]).localeCompare(String(b[k]))).find(c => c !== 0) ?? 0) : matched
      const window = range ? sorted.slice(range[0], range[1] + 1) : sorted
      return resolve({ data: window.slice(0, io.cap), error: null })
    },
  }
  return query
} } }))

import { GET } from '@/app/admin/billing/export-center/[id]/download/route'

function items(count: number, company = COMPANY): Row[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `item-${String(index).padStart(5, '0')}`, company_id: company, billing_export_run_id: RUN,
    created_at: '2026-11-01T00:00:00Z', idempotency_key: `key-${index}`, energy_direction: 'consumption', payload_snapshot: {}, adapter_payload_snapshot: {},
  }))
}
const download = () => GET(new NextRequest(`https://synthetic.example/admin/billing/export-center/${RUN}/download?format=json`), { params: Promise.resolve({ id: RUN }) })

beforeEach(() => {
  io.cap = 1000
  io.itemFilters = []
  io.run = { id: RUN, company_id: COMPANY, period_month: '2026-10', export_format: 'json', rows_total: 1001 }
})

describe('OPS-1711-15 complete billing export download', () => {
  it('returns all 1 001 rows across the database row cap', async () => {
    io.items = items(1001)
    const response = await download()
    expect(response.status).toBe(200)
    const body = JSON.parse(await response.text())
    const rows = Array.isArray(body) ? body : body.rows ?? body.items
    expect(rows).toHaveLength(1001)
    expect(io.itemFilters).toContain('company_id')
  })

  it('returns no file when the stored rows do not match the run total', async () => {
    io.items = items(1000)
    const response = await download()
    expect(response.status).toBe(409)
    expect(response.headers.get('content-disposition')).toBeNull()
  })

  it('keeps foreign-tenant rows out of the count and the file', async () => {
    io.run.rows_total = 2
    io.items = [...items(2), ...items(3, '00000000-0000-4000-8000-0000000000a2').map(row => ({ ...row, id: `foreign-${row.id}` }))]
    const response = await download()
    expect(response.status).toBe(200)
    expect(await response.text()).not.toContain('foreign-')
  })
})

describe('OPS-1711-15 variant: invalid export rows', () => {
  it('answers 422 without a file when a row fails file validation', async () => {
    io.run.rows_total = 2
    io.items = items(2).map((row, index) => index === 1 ? { ...row, energy_direction: null } : row)
    const response = await download()
    expect(response.status).toBe(422)
    expect(response.headers.get('content-disposition')).toBeNull()
    expect(await response.text()).toContain('billing_export_energy_direction_missing')
  })
})
