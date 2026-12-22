// FK-08: the customer's invoices, status, payment, credit and PDF copy on the staff customer card
import { NextRequest } from 'next/server'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ tables: {} as Record<string, Array<Record<string, unknown>>>, fail: false, totals: vi.fn(), access: vi.fn(), company: vi.fn(), copy: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: (company: string, table: string) => {
  let rows = (io.tables[table] ?? []).filter(row => row.company_id === company)
  const q = {
    eq: (column: string, value: unknown) => { rows = rows.filter(row => row[column] === value); return q },
    neq: (column: string, value: unknown) => { rows = rows.filter(row => row[column] !== value); return q },
    in: (column: string, values: unknown[]) => { rows = rows.filter(row => values.includes(row[column])); return q },
    order: () => q, limit: () => q, maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(io.fail ? { data: null, error: { code: 'XX000' } } : { data: rows, error: null }).then(resolve),
  }
  return q
} }))
vi.mock('@/lib/customer-portal/invoiceCreditTotals', () => ({ withInvoiceCreditTotals: io.totals }))
vi.mock('@/lib/billing/invoiceRebillLinks', () => ({ readInvoiceRebillLinks: async () => new Map() }))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentOperationalAction: async () => false }))
vi.mock('@/lib/admin/apiGuards', () => ({ requireAdminApiAccess: io.access, requireAdminOperationalCompany: io.company }))
vi.mock('@/lib/customer-portal/invoicePdfCopyResponse', () => ({ invoicePdfCopyResponse: io.copy }))
import { GET } from '@/app/api/internal/invoices/[id]/pdf/route'
import CustomerInvoicesCard from '@/components/admin/customers/CustomerInvoicesCard'

const id = (n: number) => `43000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [A, B, customer, paid, open, foreign, item] = [1, 2, 3, 4, 5, 6, 7].map(id)
const row = (rowId: string, extra: Row = {}) => ({ id: rowId, company_id: A, customer_id: customer, invoice_number: 'F-1', period_start: '2026-11-01', period_end: '2026-11-30',
  due_date: '2026-12-28', status: 'sent', amount_inc_vat: 500, paid_at: null, source_system: 'billing', invoice_export_item_id: null, canonical_export_item_id: null, ...extra })
beforeEach(() => {
  vi.resetAllMocks()
  io.fail = false
  io.tables = {
    customer_invoices: [row(paid, { status: 'paid', paid_at: '2026-12-20T10:00:00Z' }), row(open, { invoice_number: 'F-2', invoice_export_item_id: item }),
      row(foreign, { company_id: B, invoice_number: 'F-ANNAN' }), row(id(8), { status: 'draft', invoice_number: null })],
    invoice_export_items: [{ id: item, company_id: A, provider_status: 'partially_paid' }],
    customers: [{ id: customer, company_id: A, full_name: 'Test Kund' }],
  }
  io.totals.mockImplementation(async (_company: string, rows: Row[]) => rows.map(entry => entry.id === open
    ? { ...entry, credited_amount: 100, credit_deducted_amount: 50, amount_to_pay: 450 } : { ...entry, credited_amount: 0 }))
  io.access.mockResolvedValue({ guard: { userId: id(9) } })
  io.company.mockResolvedValue(A)
  io.copy.mockResolvedValue(new Response('%PDF'))
})
const card = async (canReadBilling = true) => {
  const element = await CustomerInvoicesCard({ companyId: A, customerId: customer, canReadBilling })
  return element ? renderToStaticMarkup(element as ReactElement).replace(/[\u00a0\u202f]/g, ' ') : null
}

it('lists the invoices of the customer in the own company with payment, credit and copy', async () => {
  const html = (await card())!
  expect(html).toContain('Betald 2026-12-20')
  expect(html).toContain('Delvis betald')
  expect(html).toContain('Krediterat med kreditnota: 100,00 kr')
  expect(html).toContain('Att betala: 450,00 kr')
  expect(html).toContain(`/api/internal/invoices/${open}/pdf`)
  expect(html).not.toContain(`/api/internal/invoices/${id(8)}/pdf`)
  expect(html).not.toContain('F-ANNAN')
})
it('shows nothing without the read right, and says so when the invoices cannot be read', async () => {
  expect(await card(false)).toBeNull()
  io.fail = true
  vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(await card()).toContain('kunde inte läsas')
})
it('gives staff the customer copy bound to the company and customer of the invoice only', async () => {
  const get = (invoiceId: string) => GET(new NextRequest('http://x/'), { params: Promise.resolve({ id: invoiceId }) })
  expect((await get(open)).status).toBe(200)
  expect(await io.copy.mock.calls[0][0]()).toMatchObject({ companyId: A, customerIds: [customer] })
  expect((await get(foreign)).status).toBe(404)
  expect(io.copy).toHaveBeenCalledTimes(1)
})
