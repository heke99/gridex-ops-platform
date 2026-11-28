import { createClient } from '@supabase/supabase-js'
import { beforeEach, expect, it, vi } from 'vitest'
import { listInvoiceReviewRows } from '@/lib/billing/invoiceReviewData'

const fixture = vi.hoisted(() => ({
  cap: 1000,
  repeatPage: false,
  pages: [] as Array<{ order: string | null; after: string | null }>,
  underlays: [] as Array<{ id: string; company_id: string; customer_id: string; underlay_year: number; underlay_month: number; status: string; readiness_status: string }>,
}))

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: createClient('http://127.0.0.1:54321', 'inert-invoice-review-fixture', {
    auth: { persistSession: false, detectSessionInUrl: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input))
        if (url.origin !== 'http://127.0.0.1:54321' || init?.method !== 'GET') throw new Error('Unexpected invoice-review request')
        const params = url.searchParams
        expect(params.get('company_id')).toBe('eq.company-A')
        if (url.pathname.endsWith('/customers')) {
          return Response.json([{ id: 'customer-A', name: 'Gemensam fakturakund' }])
        }
        if (url.pathname.endsWith('/invoice_export_items')) {
          return Response.json(params.get('billing_underlay_id')?.includes(underlayId(1001))
            ? [{ id: 'item-A', billing_underlay_id: underlayId(1001), status: 'pending', metadata: { approval: { status: 'approved' } } }]
            : [])
        }
        if (url.pathname.endsWith('/customer_invoices')) {
          return Response.json([{ id: 'invoice-A', invoice_export_item_id: 'item-A', status: 'draft' }])
        }
        if (!url.pathname.endsWith('/billing_underlays')) throw new Error('Unexpected invoice-review table')
        expect(params.get('underlay_year')).toBe('eq.2026')
        expect(params.get('underlay_month')).toBe('eq.11')
        const order = params.get('order')
        const after = params.get('id')?.replace(/^gt\./, '') ?? null
        fixture.pages.push({ order, after })
        const offset = Number(params.get('offset') ?? 0)
        const size = Math.min(fixture.cap, Number(params.get('limit') ?? fixture.cap))
        const selected = fixture.underlays.filter(row =>
          `eq.${row.company_id}` === params.get('company_id') && `eq.${row.underlay_year}` === params.get('underlay_year') &&
          `eq.${row.underlay_month}` === params.get('underlay_month') && (!after || fixture.repeatPage || row.id > after))
        // OFFSET requests with the same customer sort key can independently return
        // any tie order. Swap one tie across the second page's boundary.
        if (order === 'customer_id.asc' && offset === 1000) {
          [selected[999], selected[1000]] = [selected[1000], selected[999]]
        }
        return Response.json(selected.slice(offset, offset + size))
      },
    },
  }),
}))

function underlayId(value: number) {
  return `48000000-0000-4000-8000-${String(value).padStart(12, '0')}`
}

beforeEach(() => {
  fixture.cap = 1000
  fixture.repeatPage = false
  fixture.pages.length = 0
  fixture.underlays = Array.from({ length: 1004 }, (_, index) => ({
    id: underlayId(index + 1), company_id: index === 1002 ? 'company-B' : 'company-A', customer_id: 'customer-A',
    underlay_year: 2026, underlay_month: index === 1003 ? 12 : 11, status: 'validated', readiness_status: 'ready',
  }))
})

it.each([1000, 400])('lists all same-customer underlays once at a server cap of %i', async cap => {
  fixture.cap = cap
  const rows = await listInvoiceReviewRows({ companyId: 'company-A', billingMonth: '2026-11' })
  expect(rows.map(row => row.underlayId)).toEqual(Array.from({ length: 1002 }, (_, index) => underlayId(index + 1)))
  expect(rows.every(row => row.customerName === 'Gemensam fakturakund')).toBe(true)
  expect(rows.find(row => row.underlayId === underlayId(1001))).toMatchObject({
    invoiceExportItemId: 'item-A', customerInvoiceId: 'invoice-A', status: 'approved',
  })
  expect(fixture.pages.every(page => page.order === 'id.asc')).toBe(true)
  expect(fixture.pages.at(-1)?.after).toBe(underlayId(1002))
})

it('fails promptly if the server repeats the previous page', async () => {
  fixture.repeatPage = true
  await expect(listInvoiceReviewRows({ companyId: 'company-A', billingMonth: '2026-11' }))
    .rejects.toThrow('invoice_review_underlay_cursor_not_advanced')
  expect(fixture.pages).toHaveLength(2)
})
