import { createClient } from '@supabase/supabase-js'
import { beforeEach, expect, it, vi } from 'vitest'
import { listInvoiceReviewRows } from '@/lib/billing/invoiceReviewData'

const fixture = vi.hoisted(() => ({
  cap: 1000,
  customerCap: 0,
  customerPages: 0,
  repeatCustomerPage: false,
  itemCap: 1000,
  invoiceCap: 1000,
  repeatInvoicePage: false,
  itemPages: [] as Array<{ after: string | null; status: string | null }>,
  repeatItems: false,
  items: [] as Array<{ id: string; billing_underlay_id: string; status: string; provider?: string; environment?: string; created_at: string; metadata?: { approval: { status: string } } }>,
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
          if (fixture.customerCap) {
            fixture.customerPages++
            const ids = [...lookupSet(params.get('id'))].sort()
            const cursor = params.getAll('id').find(value => value.startsWith('gt.'))?.slice(3)
            return Response.json(ids.filter(id => !cursor || fixture.repeatCustomerPage || id > cursor)
              .slice(0, fixture.customerCap).map(id => ({ id, name: 'Kund ' + id })))
          }
          return Response.json(params.getAll('id').includes('gt.customer-A') ? [] : [{ id: 'customer-A', name: 'Gemensam fakturakund' }])
        }
        if (url.pathname.endsWith('/invoice_export_items')) {
          const status = params.get('status')
          const after = params.get('id')?.replace(/^gt\./, '') ?? null
          fixture.itemPages.push({ status, after })
          return Response.json(fixture.items.filter(item => lookupSet(params.get('billing_underlay_id')).has(item.billing_underlay_id) &&
            (!status || item.status !== status.replace(/^neq\./, '')) && (!after || fixture.repeatItems || item.id > after)).slice(0, fixture.itemCap))
        }
        if (url.pathname.endsWith('/customer_invoices')) {
          const ids = lookupSet(params.get('invoice_export_item_id'))
          const after = params.get('id')?.replace(/^gt\./, '') ?? null
          const invoices = fixture.items.filter(item => ids.has(item.id))
            .map(item => ({ id: `invoice-${item.id}`, invoice_export_item_id: item.id, status: 'draft' }))
          return Response.json(invoices.filter(invoice => !after || fixture.repeatInvoicePage || invoice.id > after).slice(0, fixture.invoiceCap))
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

function lookupSet(query: string | null) {
  return new Set(query?.startsWith('in.(') ? query.slice(4, -1).split(',') : [])
}

function underlayId(value: number) {
  return `48000000-0000-4000-8000-${String(value).padStart(12, '0')}`
}

beforeEach(() => {
  fixture.customerCap = fixture.customerPages = 0
  fixture.repeatCustomerPage = false
  fixture.cap = 1000
  fixture.itemCap = 1000
  fixture.invoiceCap = 1000
  fixture.repeatInvoicePage = false
  fixture.itemPages.length = 0
  fixture.repeatItems = false
  fixture.items = [{ id: 'item-A', billing_underlay_id: underlayId(1001), status: 'pending', provider: 'capway_aptic', environment: 'test', created_at: '2026-11-07T00:00:00Z', metadata: { approval: { status: 'approved' } } }]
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
    invoiceExportItemId: 'item-A', customerInvoiceId: 'invoice-item-A', status: 'approved',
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


it('preserves the approved item after cancelled history fills the item response', async () => {
  const base = fixture.items[0]
  fixture.items = [
    ...Array.from({ length: 1000 }, (_, index) => ({ ...base, id: `cancelled-${String(index).padStart(4, '0')}`, status: 'cancelled' })),
    base,
  ]
  const rows = await listInvoiceReviewRows({ companyId: 'company-A', billingMonth: '2026-11' })
  expect(rows.find(row => row.underlayId === base.billing_underlay_id)).toMatchObject({ invoiceExportItemId: base.id, status: 'approved' })
  expect(fixture.itemPages.every(page => page.status === 'neq.cancelled')).toBe(true)
})

it('uses the latest creation time even when active items fall on different short pages', async () => {
  fixture.itemCap = 1
  const current = fixture.items[0]
  fixture.items.push({ ...current, id: 'item-Z', created_at: '2026-11-06T00:00:00Z' })
  const rows = await listInvoiceReviewRows({ companyId: 'company-A', billingMonth: '2026-11' })
  expect(rows.find(row => row.underlayId === current.billing_underlay_id)?.invoiceExportItemId).toBe(current.id)
  expect(fixture.itemPages.slice(-3).map(page => page.after)).toEqual([null, 'item-A', 'item-Z'])
})

it('fails promptly if the server repeats an active item page', async () => {
  fixture.repeatItems = true
  await expect(listInvoiceReviewRows({ companyId: 'company-A', billingMonth: '2026-11' }))
    .rejects.toThrow('invoice_review_item_cursor_not_advanced')
})


it.each([1000, 71])('keeps all 72 existing invoice mirrors at PostgREST cap %i', async cap => {
  fixture.cap = cap
  fixture.itemCap = cap
  fixture.invoiceCap = cap
  fixture.underlays = fixture.underlays.slice(0, 72)
  fixture.items = fixture.underlays.map((underlay, index) => ({
    id: `active-${String(index + 1).padStart(3, '0')}`,
    billing_underlay_id: underlay.id,
    status: 'pending', created_at: '2026-11-07T00:00:00Z', metadata: { approval: { status: 'approved' } },
  }))
  const rows = await listInvoiceReviewRows({ companyId: 'company-A', billingMonth: '2026-11' })
  expect(rows).toHaveLength(72)
  expect(rows[71]).toMatchObject({ invoiceExportItemId: 'active-072', customerInvoiceId: 'invoice-active-072', status: 'approved' })
})


it('does not return a partial review if a related invoice page repeats', async () => {
  fixture.repeatInvoicePage = true
  await expect(listInvoiceReviewRows({ companyId: 'company-A', billingMonth: '2026-11' }))
    .rejects.toThrow('invoice_review_related_cursor_not_advanced')
})

it('stops only when each requested primary key has been read, even across capped chunks', async () => {
  fixture.customerCap = 71
  fixture.underlays = fixture.underlays.slice(0, 401).map(row => ({ ...row, customer_id: row.id }))
  const rows = await listInvoiceReviewRows({ companyId: 'company-A', billingMonth: '2026-11' })
  expect(rows.map(row => row.customerName)).toEqual(fixture.underlays.map(row => 'Kund ' + row.id))
  expect(fixture.customerPages).toBe(7) // 200 + 200 + 1 ids, returned in 3 + 3 + 1 pages
})

it('rejects repeated customer pages before the remaining keys are accounted for', async () => {
  fixture.customerCap = 1
  fixture.repeatCustomerPage = true
  fixture.underlays = fixture.underlays.slice(0, 2).map(row => ({ ...row, customer_id: row.id }))
  await expect(listInvoiceReviewRows({ companyId: 'company-A', billingMonth: '2026-11' }))
    .rejects.toThrow('invoice_review_related_cursor_not_advanced')
})
