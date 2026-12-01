// finding: OPS-1711-17
// Open information requests are filtered on status in the database before the
// page limit, and the counted total comes from the same filtered query.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>(), rows: [] as Array<Record<string, string | null>> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('http://127.0.0.1:1', 'synthetic', { auth: { persistSession: false }, global: { fetch: io.fetch } }) }
})
vi.mock('@/lib/customer-portal/caseProjection', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/customer-portal/caseProjection')>()),
  customerMayReadPortalRecords: async () => true,
}))

import { listPortalInfoRequests } from '@/lib/customer-portal/db'

const company = '00000000-0000-4000-8000-000000000001'
const customer = '00000000-0000-4000-8000-000000000002'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const request = (n: number, status: string, updated: string) => ({ id: id(100 + n), company_id: company, customer_id: customer, site_id: null, metering_point_id: null,
  request_type: 'missing_information', target_party_type: 'customer', status, requested_data_categories: null, notes: null, created_at: updated, updated_at: updated, automation_origin: null })

beforeEach(() => {
  io.fetch.mockReset().mockImplementation(async value => {
    const url = new URL(String(value))
    if (!url.pathname.endsWith('/customer_info_requests')) return Response.json([])
    const excluded = url.searchParams.get('status')?.match(/^not\.in\.\((.*)\)$/)?.[1].split(',') ?? []
    const rows = io.rows.filter(row => !excluded.includes(String(row.status)))
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
    const limit = Number(url.searchParams.get('limit'))
    return Response.json(rows.slice(0, limit), { headers: { 'content-range': `0-${Math.min(rows.length, limit) - 1}/${rows.length}` } })
  })
})

it('shows the single older open request behind eight newer completed ones and counts exactly one', async () => {
  io.rows = [...Array.from({ length: 8 }, (_, n) => request(n, 'completed', `2026-11-2${n}T10:00:00Z`)), request(9, 'open', '2026-10-01T10:00:00Z')]
  const page = await listPortalInfoRequests({ companyId: company, customerIds: [customer], customers: [{ id: customer, customer_number: 'K1' }] } as never, { count: true })
  expect(page.count).toBe(1)
  expect(page.requests.map(row => [row.id, row.status])).toEqual([[id(109), 'open']])
})
