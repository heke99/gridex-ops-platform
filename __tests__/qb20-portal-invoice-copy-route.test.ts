// finding: FK-07 (fakturakedjan 2026-12-19) — the customer downloads the invoice copy in Mina sidor,
// company- and customer-bound: another customer's or another company's invoice is a 404.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { savedInvoiceCopyFake } from './helpers/savedInvoiceCopyFake'
import { stableSnapshotJson } from '@/lib/billing/invoiceApprovalSnapshot'
import type { CustomerPortalContext } from '@/lib/customer-portal/types'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  context: null as unknown as CustomerPortalContext,
  rpcs: [] as Array<{ name: string; args: Row }>,
  copies: null as unknown as { answer(name: string, args: Row): unknown },
  missing: [] as Row[],
  creditRows: [] as Row[],
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-portal/db', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/customer-portal/db')>()),
  // Only the signed-in session is supplied; the actual invoice reader filters company and customers.
  getCustomerPortalContext: async () => io.context,
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('http://127.0.0.1:54321', 'synthetic-unit-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = new URL(input instanceof Request ? input.url : String(input))
          const resource = url.pathname.split('/').at(-1)!
          const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
            status, headers: { 'content-type': 'application/json' },
          })
          if (url.pathname.includes('/storage/')) throw new Error(`Unexpected Storage read: ${url.pathname}`)
          if (url.pathname.includes('/rpc/')) {
            const args = JSON.parse(String(init?.body ?? '{}')) as Row
            io.rpcs.push({ name: resource, args })
            if (resource === 'ediel_require_invoice_file_copy_available_v1') return reply(null)
            if (resource === 'gridex_portal_invoice_document_availability_v1') return reply([])
            if (resource === 'gridex_invoice_credit_totals_v2') {
              return reply(io.creditRows.filter(row => (args.p_invoice_ids as string[]).includes(String(row.invoice_id))))
            }
            if (resource === 'gridex_list_missing_invoice_copies_v1') return reply(io.missing)
            const copy = io.copies.answer(resource, args)
            if (copy !== undefined) return reply(copy)
            throw new Error(`Unexpected RPC: ${resource}`)
          }
          if (init?.method && init.method !== 'GET') throw new Error(`Unexpected mutation: ${resource}`)
          if (!Object.hasOwn(io.tables, resource)) throw new Error(`Unexpected read: ${resource}`)
          let rows = [...io.tables[resource]]
          for (const [field, expression] of url.searchParams) {
            if (['select', 'order', 'limit', 'offset'].includes(field)) continue
            if (field === 'or') {
              const own = expression.match(/^\(customer_id\.eq\.([0-9a-f-]{36}),customer_id\.is\.null\)$/)
              if (!own) throw new Error(`Unexpected or filter: ${expression}`)
              rows = rows.filter(row => row.customer_id == null || row.customer_id === own[1])
              continue
            }
            const dot = expression.indexOf('.')
            const operator = expression.slice(0, dot), value = expression.slice(dot + 1)
            rows = rows.filter(row => {
              if (row[field] == null) return false
              if (operator === 'eq') return String(row[field]) === value
              if (operator === 'in') return value.slice(1, -1).split(',').map(item => item.replace(/^"|"$/g, '')).includes(String(row[field]))
              throw new Error(`Unexpected filter: ${operator}`)
            })
          }
          const select = url.searchParams.get('select')
          if (select && select !== '*') rows = rows.map(row => Object.fromEntries(select.split(',').map(field => [field, row[field] ?? null])))
          return reply(rows)
        },
      },
    }),
  }
})

import { GET } from '@/app/portal/fakturor/[id]/pdf/route'
import { saveMissingInvoiceCopies } from '@/lib/customer-portal/invoicePdfCopyResponse'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = uuid(1), companyB = uuid(2)
const customerA = uuid(11), otherCustomerA = uuid(12), customerB = uuid(21)
const invoiceA = uuid(101), invoiceOtherCustomer = uuid(102), invoiceB = uuid(201), invoiceDraft = uuid(103)

function contextFor(companyId: string, customerId: string, name: string): CustomerPortalContext {
  return {
    companyId, customerIds: [customerId], userEmail: 'kund@example.test',
    customers: [{ id: customerId, company_id: companyId, customer_number: `K-${name}`, full_name: name } as never],
    branding: { companyId, brandName: name, portalName: 'Mina sidor', supportEmail: null, websiteUrl: null, logoUrl: null, primaryColor: '#047857' },
  }
}

function invoiceRow(id: string, companyId: string, customerId: string, number: string, extra: Row = {}): Row {
  const snapshot = {
    schema: 'gridex_invoice_approval_snapshot_v1',
    customer: { id: customerId, customer_number: `K-${number}`, full_name: `Kund ${number}` },
    distribution: { invoice_recipient: `Kund ${number}`, invoice_address_snapshot: { street: 'Kundgatan 2', postal_code: '222 22', city: 'Lund' } },
  }
  return {
    id, company_id: companyId, customer_id: customerId, invoice_number: number, invoice_reference: `REF-${number}`,
    status: 'sent', source_system: 'gridex_billing', currency: 'SEK', issued_at: '2026-12-01T10:00:00Z', due_date: '2026-12-31',
    period_start: '2026-11-01', period_end: '2026-11-30', total_kwh: 100, amount_ex_vat: '100.00', vat_amount: '25.00',
    amount_inc_vat: '125.00', pdf_url: null, pdf_path: null,
    metadata: { approval: { invoice_snapshot: snapshot, invoice_snapshot_sha256: createHash('sha256').update(stableSnapshotJson(snapshot)).digest('hex') } },
    ...extra,
  }
}

function lineRow(companyId: string, invoiceId: string): Row {
  return { id: `${invoiceId}-line`, company_id: companyId, invoice_id: invoiceId, sort_order: 1, created_at: '2026-12-01T10:00:00Z',
    description: 'Elenergi', line_type: 'energy', quantity: 100, unit: 'kWh', unit_price: 1, amount_ex_vat: '100.00',
    vat_amount: '25.00', amount_inc_vat: '125.00', vat_rate: 0.25 }
}

const company = (id: string, name: string, org: string): Row => ({ id, name, legal_name: name, org_number: org,
  normalized_org_number: org.replace('-', ''), vat_number: `SE${org.replace('-', '')}01`, address_line_1: 'Säljargatan 1',
  postal_code: '111 11', city: 'Stockholm', f_tax_approved: true, support_email: null, legal_company_id: null })

async function download(id: string) {
  return GET(new Request(`https://portal.example.test/portal/fakturor/${id}/pdf`), { params: Promise.resolve({ id }) })
}

beforeEach(() => {
  io.rpcs = []
  io.missing = []
  io.copies = savedInvoiceCopyFake()
  io.creditRows = []
  io.tables = {
    companies: [company(companyA, 'Elbolaget A AB', '556000-0001'), company(companyB, 'Elbolaget B AB', '556000-0002')],
    customer_invoices: [
      invoiceRow(invoiceA, companyA, customerA, 'A-1'),
      invoiceRow(invoiceOtherCustomer, companyA, otherCustomerA, 'A-2'),
      invoiceRow(invoiceDraft, companyA, customerA, 'A-3', { status: 'draft' }),
      invoiceRow(invoiceB, companyB, customerB, 'B-1'),
    ],
    customer_invoice_lines: [lineRow(companyA, invoiceA), lineRow(companyA, invoiceOtherCustomer), lineRow(companyB, invoiceB)],
    customer_invoice_documents: [],
    invoice_export_items: [],
  }
  io.context = contextFor(companyA, customerA, 'Kund A')
})

describe('portal invoice PDF copy (FK-07)', () => {
  it('is saved by the daily job and stays the same when the company changes its details (FK-06, 24v)', async () => {
    io.tables.customers = [{ id: customerA, company_id: companyA, customer_number: 'K-1', full_name: 'Kund A' }]
    io.missing = [{ kind: 'invoice', documentId: invoiceA, invoiceId: invoiceA, customerId: customerA }]
    expect(await saveMissingInvoiceCopies(companyA, new Date('2026-12-22T08:00:00Z'))).toEqual({ saved: 1, failed: 0 })
    for (const company of io.tables.companies) if (company.id === companyA) Object.assign(company, { legal_name: 'Nytt Namn AB', vat_number: 'SE999999999901' })
    const pdf = Buffer.from(await (await download(invoiceA)).arrayBuffer()).toString('latin1')
    expect(pdf).toContain('Elbolaget A AB')
    expect(pdf).not.toContain('Nytt Namn AB')
  })

  it('gives the signed-in customer a copy built from the frozen invoice', async () => {
    const response = await download(invoiceA)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/pdf')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="faktura-A-1.pdf"')
    const pdf = Buffer.from(await response.arrayBuffer()).toString('latin1')
    expect(pdf.startsWith('%PDF-')).toBe(true)
    expect(pdf).toContain('Faktura A-1')
    expect(pdf).toContain('Elbolaget A AB')
    expect(pdf).not.toContain('Elbolaget B AB')
    expect(pdf).toContain('Att betala: 125,00 kr')
    // Every company-bound call carried the signed-in company only.
    for (const call of io.rpcs) expect(call.args.p_company_id).toBe(companyA)
  })

  it("is a 404 for another customer's invoice in the same company", async () => {
    const response = await download(invoiceOtherCustomer)
    expect(response.status).toBe(404)
    expect(response.headers.get('content-type')).toContain('text/plain')
  })

  it("is a 404 for another company's invoice, and that company's own customer gets it", async () => {
    expect((await download(invoiceB)).status).toBe(404)
    io.context = contextFor(companyB, customerB, 'Kund B')
    const response = await download(invoiceB)
    expect(response.status).toBe(200)
    const pdf = Buffer.from(await response.arrayBuffer()).toString('latin1')
    expect(pdf).toContain('Elbolaget B AB')
    expect(pdf).not.toContain('Elbolaget A AB')
    expect((await download(invoiceA)).status).toBe(404)
  })

  it('is a 404 for an unpublished invoice or a malformed id', async () => {
    expect((await download(invoiceDraft)).status).toBe(404)
    expect((await download('not-a-uuid')).status).toBe(404)
  })

  it('shows deducted credit notes and the stored amount to pay, never a new calculation', async () => {
    Object.assign(io.tables.customer_invoices[0], { credit_deducted_inc_vat: '25.00', amount_to_pay_inc_vat: '100.00' })
    io.creditRows = [{ invoice_id: invoiceA, credited_amount_inc_vat: 0, remaining_amount_inc_vat: 100, credit_deducted_inc_vat: 25,
      amount_to_pay_inc_vat: 100, deducted_credit_notes: [{ creditNumber: 'KR-000007', originalInvoiceNumber: 'A-0', amountIncVat: '25.00', released: false }] }]
    const pdf = Buffer.from(await (await download(invoiceA)).arrayBuffer()).toString('latin1')
    expect(pdf).toContain('Fakturabelopp inkl. moms: 125,00 kr')
    expect(pdf).toContain('Kreditnota KR-000007 \\(faktura A-0\\): -25,00 kr') // PDF string escapes parentheses
    expect(pdf).toContain('Att betala: 100,00 kr')
  })

  it('refuses a copy whose frozen lines do not make up the invoice', async () => {
    io.tables.customer_invoice_lines[0].amount_inc_vat = '124.99'
    expect((await download(invoiceA)).status).toBe(404)
  })
})
