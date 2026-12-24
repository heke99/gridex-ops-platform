// scenario: 4, 3
// Effektivisering 4 (and the invoice-preparation listing part of 3): opening one
// customer's invoices reads that customer's underlays with the company filter,
// instead of every underlay, item, invoice and customer of the company's month.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ reads: [] as URL[] }))
const underlays = Array.from({ length: 300 }, (_, i) => ({
  id: `u-${String(i).padStart(4, '0')}`, company_id: 'co-1', customer_id: i === 7 ? 'cust-7' : `cust-${i}`,
  status: 'validated', readiness_status: 'ready', total_kwh: 10,
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('http://127.0.0.1:54321', 'scenario-4', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input: RequestInfo | URL) => {
          const url = new URL(String(input))
          if (['gridex_acquire_automation_lock','gridex_release_automation_lock','gridex_billing_month_ready_v1'].includes(url.pathname.split('/').at(-1)!)) return Response.json(true)
          io.reads.push(url)
          expect(url.searchParams.get('company_id')).toBe('eq.co-1')
          if (url.pathname.endsWith('/billing_underlays')) {
            const customer = url.searchParams.get('customer_id')?.replace(/^eq\./, '')
            const exact = url.searchParams.getAll('id').find(v => v.startsWith('eq.'))?.slice(3)
            const after = url.searchParams.getAll('id').find(v => v.startsWith('gt.'))?.slice(3)
            return Response.json(underlays.filter(row => (!customer || row.customer_id === customer) && (!exact || row.id === exact) && (!after || row.id > after)).slice(0, 1000))
          }
          if (url.pathname.endsWith('/customers')) return Response.json([{ id: 'cust-7', name: 'Vald kund' }].filter(() => !url.searchParams.getAll('id').some(v => v.startsWith('gt.'))))
          return Response.json([])
        },
      },
    }),
  }
})

import { listInvoiceReviewRows } from '@/lib/billing/invoiceReviewData'

beforeEach(() => { io.reads.length = 0 })

it('reads only the selected customer when a customer is given', async () => {
  const rows = await listInvoiceReviewRows({ companyId: 'co-1', billingMonth: '2026-11', customerId: 'cust-7' })
  expect(rows.map(row => row.customerId)).toEqual(['cust-7'])
  const underlayReads = io.reads.filter(url => url.pathname.endsWith('/billing_underlays'))
  expect(underlayReads.every(url => url.searchParams.get('customer_id') === 'eq.cust-7')).toBe(true)
  const customerRead = io.reads.find(url => url.pathname.endsWith('/customers'))
  expect(customerRead?.searchParams.get('id')).toBe('in.(cust-7)')
})

it('keeps the company month when no customer is given', async () => {
  const rows = await listInvoiceReviewRows({ companyId: 'co-1', billingMonth: '2026-11' })
  expect(rows).toHaveLength(300)
  expect(io.reads.filter(url => url.pathname.endsWith('/billing_underlays')).every(url => !url.searchParams.has('customer_id'))).toBe(true)
})

vi.mock('server-only', () => ({}))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => undefined }))

it('3: invoice preparation for one customer reads only that customer\'s underlays', async () => {
  const { prepareInvoiceDraftsForReview } = await import('@/lib/billing/invoiceReviewPrepare')
  await prepareInvoiceDraftsForReview({ companyId: 'co-1', billingMonth: '2026-11', customerId: 'cust-7', provider: 'nordfin' }).catch(() => undefined)
  const underlayReads = io.reads.filter(url => url.pathname.endsWith('/billing_underlays'))
  expect(underlayReads.length).toBeGreaterThan(0)
  expect(underlayReads.every(url => url.searchParams.get('customer_id') === 'eq.cust-7')).toBe(true)
  const itemReads = io.reads.filter(url => url.pathname.endsWith('/invoice_export_items'))
  expect(itemReads.every(url => (url.searchParams.get('billing_underlay_id') ?? 'in.(u-0007)') === 'in.(u-0007)')).toBe(true)
})

it('3: an exact underlay scope is read by id', async () => {
  const { prepareInvoiceDraftsForReview } = await import('@/lib/billing/invoiceReviewPrepare')
  await prepareInvoiceDraftsForReview({ companyId: 'co-1', billingMonth: '2026-11', billingUnderlayId: 'u-0007', provider: 'nordfin' }).catch(() => undefined)
  const underlayReads = io.reads.filter(url => url.pathname.endsWith('/billing_underlays'))
  expect(underlayReads.every(url => url.searchParams.getAll('id').includes('eq.u-0007'))).toBe(true)
})
