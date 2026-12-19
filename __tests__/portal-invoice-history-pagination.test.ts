import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import PortalInvoicesPage from '@/app/portal/fakturor/page'
import { listPortalInvoices } from '@/lib/customer-portal/db'
import type { CustomerPortalContext } from '@/lib/customer-portal/types'

const io = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-portal/db', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/db')>(),
  getCustomerPortalContext: async () => context,
}))
vi.mock('@/lib/billing/readInvoiceEdielReview', () => ({ readPortalInvoiceReviewMonths: async () => [] }))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('https://portal-invoice-history.example.invalid', 'synthetic-fixture', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: io.fetch },
    }),
  }
})

const id = (serial: number) => `f1ada705-0000-4000-8000-${String(serial).padStart(12, '0')}`
const company = id(1)
const account = id(2)
const secondAccount = id(3)
const context: CustomerPortalContext = {
  companyId: company, customerIds: [account, secondAccount], customers: [], userEmail: null,
  branding: {
    companyId: company, brandName: 'Syntetiskt elbolag', portalName: 'Kundportal', supportEmail: null,
    websiteUrl: null, logoUrl: null, primaryColor: '#047857',
  },
}

it('navigates from 100 published invoices to older linked-account invoices, preserving file eligibility', async () => {
  const owned = Array.from({ length: 103 }, (_, i) => {
    const created_at = new Date(Date.UTC(2022, Math.floor(i / 2), 28, 9)).toISOString()
    return {
      id: id(i + 100), company_id: company, customer_id: i % 2 === 0 ? account : secondAccount,
      invoice_number: `SYNTETISK-${i + 100}`, created_at, issued_at: i === 0 ? null : created_at,
      due_date: '2026-11-30', amount_inc_vat: 1200, currency: 'SEK',
      pdf_path: i === 2 ? '/synthetic-pdf-present' : null,
      status: i === 1 ? 'credited' : 'issued',
    }
  })
  const excluded = [
    { ...owned[102], id: id(203), company_id: id(4), invoice_number: 'FRÄMMANDE BOLAG' },
    { ...owned[102], id: id(204), customer_id: id(5), invoice_number: 'FRÄMMANDE KONTO' },
    { ...owned[102], id: id(205), status: 'draft', invoice_number: 'OSLÄPPT UNDERLAG' },
  ]
  const reads: URL[] = []
  const creditCalls: Array<{ p_company_id: string; p_invoice_ids: string[] }> = []
  io.fetch.mockImplementation(async (target, init) => {
    const url = new URL(String(target))
    // finding: BILLNEG01.04 — finite port of gridex_invoice_credit_totals_v1 (SQL in invoice-credit-totals-sql.test.ts).
    if (url.pathname === '/rest/v1/rpc/gridex_invoice_credit_totals_v1' || url.pathname === '/rest/v1/rpc/gridex_invoice_credit_totals_v2') {
      const args = JSON.parse(String(init?.body)) as { p_company_id: string; p_invoice_ids: string[] }
      creditCalls.push(args)
      return Response.json(owned.filter(row => row.company_id === args.p_company_id && args.p_invoice_ids.includes(row.id))
        .map(row => ({ invoice_id: row.id, credited_amount_inc_vat: row.id === id(102) ? '200.00' : '0.00',
          remaining_amount_inc_vat: row.id === id(102) ? '1000.00' : '1200.00',
          // QB8-1: id(102)'s credit note is deducted on id(202), the newest invoice.
          ...(row.id === id(202) ? { credit_deducted_inc_vat: '200.00', amount_to_pay_inc_vat: '1000.00',
            deducted_credit_notes: [{ creditNumber: 'KR-000001', originalInvoiceNumber: 'KREDITERAD-ORIGINAL', amountIncVat: '200.00', released: false }] }
            : { credit_deducted_inc_vat: null, amount_to_pay_inc_vat: null, deducted_credit_notes: [] }) })))
    }
    expect(url.origin + url.pathname).toBe('https://portal-invoice-history.example.invalid/rest/v1/customer_invoices')
    expect(init?.method).toBe('GET')
    expect(url.searchParams.get('company_id')).toBe('eq.' + company)
    expect(url.searchParams.get('customer_id')).toBe(`in.(${account},${secondAccount})`)
    reads.push(url)
    const statuses = url.searchParams.get('status')!.slice(4, -1).split(',')
    expect(statuses).toContain('issued')
    expect(statuses).toContain('credited')
    const newest = (date: string | null) => date === null ? -Infinity : Date.parse(date)
    let rows = [...owned, ...excluded].filter(row => row.company_id === company
      && [account, secondAccount].includes(row.customer_id) && statuses.includes(row.status))
      .sort((a, b) => newest(b.issued_at) - newest(a.issued_at)
        || newest(b.created_at) - newest(a.created_at) || b.id.localeCompare(a.id))
    const or = url.searchParams.get('or')
    if (or) {
      const cursorId = or.match(/id\.lt\.([a-f0-9-]+)/)?.[1]
      expect(cursorId).toBeTruthy()
      const cursor = owned.find(row => row.id === cursorId)!
      expect(cursor).toBeDefined()
      expect(or).toContain(cursor.created_at)
      if (cursor.issued_at === null) expect(url.searchParams.get('issued_at')).toBe('is.null')
      else expect(or).toContain('issued_at.is.null')
      rows = rows.slice(rows.findIndex(row => row.id === cursor.id) + 1)
    }
    expect(rows.length).toBeLessThan(1000)
    return Response.json(rows.slice(0, Number(url.searchParams.get('limit'))))
  })

  const first = renderToStaticMarkup(await PortalInvoicesPage())
  expect(first.match(/href="\/portal\/fakturor\/[^"]+"/g) ?? []).toHaveLength(100)
  expect(first).not.toMatch(/FRÄMMANDE|OSLÄPPT|SYNTETISK-102/)
  const href = first.match(/href="([^"]+)"[^>]*>Visa äldre fakturor<\/a>/)?.[1]
  expect(href).toBeDefined()
  const next = new URL(href!, 'https://portal-invoice-history.example.invalid')
  const second = renderToStaticMarkup(await PortalInvoicesPage({
    searchParams: Promise.resolve(Object.fromEntries(next.searchParams)),
  }))
  const ids = [...second.matchAll(/href="\/portal\/fakturor\/([a-f0-9-]+)"/g)].map(result => result[1])
  expect(ids).toEqual([id(102), id(101), id(100)])
  expect(second).toContain('Krediterad')
  // QB8-1: the credit is shown only on the invoice where it is deducted, never on the credited original;
  // one batched company-bound read per page.
  expect(first + second).not.toMatch(/Krediterat|Kvar att betala/)
  expect(first.match(/Avdrag kreditnota KR-000001 \(faktura KREDITERAD-ORIGINAL\): −200,00\s*kr/g) ?? []).toHaveLength(1)
  expect(first.match(/Avdragna kreditnotor: 200,00\s*kr · Att betala: 1\s?000,00\s*kr/g) ?? []).toHaveLength(1)
  expect(second).not.toContain('Avdrag')
  expect(creditCalls.map(call => [call.p_company_id, call.p_invoice_ids.length])).toEqual([[company, 100], [company, 3]])
  expect(second).toContain('Visa senaste fakturor')
  expect(second).not.toContain('Visa äldre fakturor')
  expect(second).not.toMatch(/synthetic-pdf-present|FRÄMMANDE|OSLÄPPT/)
  expect(reads.slice(0, 3).every(url => url.searchParams.get('order') === 'issued_at.desc.nullslast,created_at.desc,id.desc')).toBe(true)
  const dashboardPreview = await listPortalInvoices(context)
  expect(dashboardPreview).toHaveLength(100)
  expect(dashboardPreview[0].id).toBe(id(202))
  expect(reads.at(-1)?.searchParams.get('limit')).toBe('100')
})
