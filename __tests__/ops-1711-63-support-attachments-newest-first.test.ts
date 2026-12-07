// ops-finding: OPS-1711-63
// Regression proof: the staff case view's attachment reader (listSupportAttachmentsPage) returns the
// newest attachment on the first page and reaches the oldest one through the continuation cursor,
// within the same company, customer and case. The fix predates this package (staff page uses the
// paged reader at 441366e5); this test pins the behaviour with 101 attachments.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ rows: [] as Row[] }))
vi.mock('@/lib/env/supabaseServer', () => ({ getSupabaseServiceEnv: () => ({ url: 'http://unit', serviceRoleKey: 'unit-key' }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantInsert: vi.fn(), tenantUpdate: vi.fn(),
  tenantSelect: (companyId: string) => {
    const filters: Array<(row: Row) => boolean> = [(row) => row.company_id === companyId]
    const orders: Array<[string, boolean]> = []
    let limit = Infinity
    const q = {
      eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return q },
      or: (expr: string) => {
        const m = expr.match(/^created_at\.lt\.([^,]+),and\(created_at\.eq\.([^,]+),id\.lt\.([^)]+)\)$/)
        if (!m) throw new Error(`unexpected or: ${expr}`)
        filters.push(row => String(row.created_at) < m[1] || (row.created_at === m[2] && String(row.id) < m[3]))
        return q
      },
      order: (key: string, opts: { ascending: boolean }) => { orders.push([key, opts.ascending]); return q },
      limit: (n: number) => { limit = n; return q },
      then: (resolve: (v: unknown) => unknown) => {
        const data = io.rows.filter(row => filters.every(f => f(row))).sort((a, b) => {
          for (const [key, asc] of orders) { const c = String(a[key]).localeCompare(String(b[key])); if (c) return asc ? c : -c }
          return 0
        }).slice(0, limit)
        return Promise.resolve({ data, error: null }).then(resolve)
      },
    }
    return q
  },
}))

import { listSupportAttachmentsPage, SUPPORT_ATTACHMENT_LIST_PAGE_SIZE } from '@/lib/customer-service/supportAttachments'

const COMPANY = '00000000-0000-4000-8000-0000000000a1'
const scope = { companyId: COMPANY, customerId: 'cust-1', caseId: 'case-1', audience: 'staff' as const }
const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`

beforeEach(() => {
  io.rows = Array.from({ length: 101 }, (_, i) => ({
    id: uuid(i + 1), company_id: COMPANY, customer_id: 'cust-1', customer_case_id: 'case-1', public_reference: `ref-${i + 1}`,
    created_at: new Date(Date.parse('2026-11-01T00:00:00Z') + i * 60_000).toISOString(), scan_status: 'released',
  }))
  io.rows.push({ ...io.rows[100], id: uuid(900), public_reference: 'foreign-case', customer_case_id: 'case-2', created_at: '2027-01-01T00:00:00.000Z' })
  io.rows.push({ ...io.rows[100], id: uuid(901), public_reference: 'foreign-company', company_id: uuid(999), created_at: '2027-01-01T00:00:00.000Z' })
})

describe('OPS-1711-63 staff attachment list', () => {
  it('shows the 101st (newest) attachment on the first page and the oldest via the continuation', async () => {
    const first = await listSupportAttachmentsPage(scope, { limit: SUPPORT_ATTACHMENT_LIST_PAGE_SIZE })
    expect(first.items).toHaveLength(100)
    expect(first.items[0].public_reference).toBe('ref-101')
    expect(first.page.next_cursor).toBeTruthy()
    const second = await listSupportAttachmentsPage(scope, { limit: SUPPORT_ATTACHMENT_LIST_PAGE_SIZE, cursor: first.page.next_cursor })
    expect(second.items.map(row => row.public_reference)).toEqual(['ref-1'])
    expect(second.page.next_cursor).toBeNull()
    const all = [...first.items, ...second.items].map(row => row.public_reference)
    expect(all).not.toContain('foreign-case')
    expect(all).not.toContain('foreign-company')
  })
})
