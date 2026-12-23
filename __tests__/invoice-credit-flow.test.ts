// N8: credit note and correction of an issued single invoice, from preview to a clear end state
import { NextRequest } from 'next/server'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { savedInvoiceCopyFake } from './helpers/savedInvoiceCopyFake'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>, inserted: [] as Array<[string, Record<string, unknown>]>,
  rpc: vi.fn(), access: vi.fn(), company: vi.fn(), balance: vi.fn(), portal: vi.fn(), context: vi.fn(), seller: vi.fn(), scope: vi.fn(), guard: vi.fn(),
}))
function query(table: string) {
  let rows = io.tables[table] ?? []
  const read = (row: Row, column: string) => column === 'payload->>reconciliation_of' ? (row.payload as Row)?.reconciliation_of : row[column]
  const q = {
    select: () => q, order: () => q, limit: () => q,
    eq: (column: string, value: unknown) => { rows = rows.filter(row => read(row, column) === value); return q },
    in: (column: string, values: unknown[]) => { rows = rows.filter(row => values.includes(row[column])); return q },
    not: (column: string) => { rows = rows.filter(row => row[column] !== null && row[column] !== undefined); return q },
    contains: (column: string, value: Row) => { rows = rows.filter(row => Object.entries(value).every(([key, wanted]) => (row[column] as Row)?.[key] === wanted)); return q },
    insert: async (row: Row) => { io.inserted.push([table, row]); return { error: null } },
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
  }
  return q
}
vi.mock('server-only', () => ({}))
const guarded = vi.hoisted(() => ({ file: vi.fn(async () => 'none') }))
vi.mock('@/lib/customers/protectedIdentity', async original => ({ ...await original<object>(), protectedCustomerAccess: guarded.file }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: query, rpc: io.rpc } }))
vi.mock('@/lib/billing/customerCreditBalance', () => ({ readCustomerCreditBalance: io.balance }))
vi.mock('@/lib/admin/apiGuards', () => ({ requireAdminApiAccess: io.access, requireAdminOperationalCompany: io.company }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: io.guard, requireCompanyOperationalActionAccess: io.guard }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: io.scope }))
vi.mock('@/lib/customer-portal/db', () => ({ getCustomerPortalContext: io.context, getPortalInvoiceDetail: io.portal }))
vi.mock('@/lib/billing/invoiceCopyPdf', async original => ({ ...await original<object>(), loadInvoiceCopySeller: io.seller }))

import { createInvoiceCorrectionTaskAction } from '@/app/admin/billing/invoices/[id]/correction-task-actions'
import InvoiceCreditFlowPanel, { creditAmountInput } from '@/app/admin/billing/invoices/[id]/InvoiceCreditFlowPanel'
import { GET as staffPdf } from '@/app/api/internal/invoices/[id]/credit/[noteId]/route'
import { POST } from '@/app/api/internal/invoices/[id]/credit/route'
import { GET as portalPdf } from '@/app/portal/fakturor/[id]/kreditnota/[noteId]/route'
import { buildCreditNoteLines } from '@/lib/billing/creditNotePdf'
import type { IssuedCreditNote } from '@/lib/billing/creditNotes'
import { readInvoiceCreditFlow } from '@/lib/billing/invoiceCreditFlow'

const id = (n: number) => `41000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [A, B, invoiceId, customerId, underlayId, chargeId, creditId, sourceId, noteId, lineId, actor] = Array.from({ length: 11 }, (_, n) => id(n + 1))
const note: IssuedCreditNote = { creditNoteId: noteId, creditNumber: 'KR-000007', originalInvoiceId: invoiceId, originalInvoiceNumber: 'F-1001', mode: 'amount', currency: 'SEK',
  amountExVat: '-100.00', vatAmount: '-25.00', amountIncVat: '-125.00', issuedAt: '2026-12-22T10:00:00+00:00', reason: 'Fel avgift', creditedAmountIncVat: '125.00', remainingAmountIncVat: '375.00',
  lines: [{ originalLineId: lineId, vatRate: '0.25', amountExVat: '-100.00', vatAmount: '-25.00', amountIncVat: '-125.00' }] }
const seller = { legalName: 'Testel AB', orgNumber: '556000-0000', vatNumber: 'SE556000000001', addressLines: [], fTaxApproved: null, supportEmail: null }
const invoice = { id: invoiceId, company_id: A, customer_id: customerId, invoice_number: 'F-1001', status: 'sent', issued_at: '2026-11-03T10:00:00Z' }
const reconciliation = (rowId: string, role: string, extra: Row = {}) => ({ id: rowId, company_id: A, source_system: 'consumption_estimate_reconciliation', payload: { reconciliation_of: underlayId, reconciliation_role: role },
  status: 'validated', readiness_status: 'ready', total_kwh: role === 'charge_final' ? 900 : 1000, underlay_year: 2026, underlay_month: 12, invoice_export_locked_at: null, ...extra })

beforeEach(() => {
  vi.resetAllMocks()
  io.inserted = []
  io.tables = { customer_invoices: [invoice], customer_invoice_lines: [{ id: lineId, company_id: A, invoice_id: invoiceId, description: 'Månadsavgift' }], customers: [{ id: customerId, company_id: A, full_name: 'Test Kund' }] }
  const copies = savedInvoiceCopyFake()
  io.rpc.mockImplementation(async (name: string, args: Row) => ({ data: copies.answer(name, args) !== undefined ? copies.answer(name, args) : args.p_company_id === A && args.p_original_invoice_id === invoiceId ? [note] : [], error: null }))
  io.balance.mockResolvedValue({ notes: [{ creditNoteId: noteId, remainingIncVat: 125, deductedIncVat: 0, deductible: true, deductionState: 'automatic', approval: null }], pendingIncVat: 125 })
  io.access.mockResolvedValue({ guard: { userId: actor } })
  io.company.mockResolvedValue(A)
  io.seller.mockResolvedValue(seller)
  io.guard.mockResolvedValue({ userId: actor })
  io.scope.mockResolvedValue({ companyId: A })
})
const flow = (provider = 'file_export') => readInvoiceCreditFlow({ companyId: A, invoice, provider, underlayId })
const html = async (provider?: string, rights = { canCredit: true, canCorrect: true, canRebill: true }) => renderToStaticMarkup(createElement(InvoiceCreditFlowPanel, { flow: await flow(provider), ...rights }))

describe('preview', () => {
  const { creditNoteId: _a, creditNumber: _b, issuedAt: _c, reason: _d, ...calculated } = note
  const preview = (body: unknown) => POST(new NextRequest(`http://x/api/internal/invoices/${invoiceId}/credit?mode=single_invoice_credit_preview`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: invoiceId }) })
  it('uses the preview function only and returns the calculated lines without a number', async () => {
    io.rpc.mockResolvedValue({ data: { ...calculated, originalStatus: 'sent' }, error: null })
    const response = await preview({ lines: [{ line_id: lineId, amount_ex_vat: '100.00' }] })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ amount_inc_vat: '-125.00', remaining_amount_inc_vat: '375.00', original_invoice_number: 'F-1001' })
    expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_preview_single_invoice_credit_v1', { p_company_id: A, p_original_invoice_id: invoiceId, p_actor_user_id: actor, p_lines: [{ line_id: lineId, amount_ex_vat: '100.00' }] })
  })
  it('refuses unknown fields and passes on the database refusal in words', async () => {
    expect((await preview({ idempotency_key: 'credit-key-1', reason: 'x' })).status).toBe(400)
    expect(io.rpc).not.toHaveBeenCalled()
    io.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'single_invoice_credit_forbidden' } })
    const refused = await preview({})
    expect(refused.status).toBe(403)
    expect((await refused.json()).error).toBe('Saknar behörighet att kreditera fakturor i bolaget.')
  })
  it('reads Swedish amounts and refuses anything that is not a positive amount', () => {
    expect(creditAmountInput('1 250,50')).toBe('1250.50')
    for (const bad of ['', ' ', '0', '-5', '1,234', 'tio']) expect(creditAmountInput(bad)).toBeNull()
  })
})

describe('the credit note as a document', () => {
  it('refers to the original invoice with number and date, and shows its own amounts and VAT', () => {
    const lines = buildCreditNoteLines({ note, originalIssuedAt: '2026-11-03T10:00:00Z', labels: new Map([[lineId, 'Månadsavgift']]), seller, customer: { full_name: 'Test Kund' } }).map(line => line.text)
    expect(lines).toContain('Kreditnota KR-000007')
    expect(lines).toContain('Kreditnotan ändrar faktura F-1001 av den 2026-11-03.')
    expect(lines).toContain('Månadsavgift: -100,00 kr exkl. moms (moms 25 %: -25,00 kr)')
    expect(lines).toContain('Summa inkl. moms: -125,00 kr')
    expect(lines).toContain('Momsregistreringsnummer: SE556000000001')
    expect(lines.join(' ')).not.toContain('Fel avgift')
    expect(() => buildCreditNoteLines({ note: { ...note, amountIncVat: '-126.00' }, originalIssuedAt: null, labels: new Map(), seller, customer: null })).toThrow()
  })
  it('is given to staff in the invoice company only, and to the customer who owns the invoice only', async () => {
    const staff = () => staffPdf(new NextRequest('http://x/'), { params: Promise.resolve({ id: invoiceId, noteId }) })
    const found = await staff()
    expect(found.headers.get('Content-Type')).toBe('application/pdf')
    expect(found.headers.get('Content-Disposition')).toContain('kreditnota-KR-000007.pdf')
    guarded.file.mockResolvedValueOnce('denied')
    expect((await staff()).status, 'skyddad kund').toBe(403)
    io.company.mockResolvedValue(B)
    expect((await staff()).status).toBe(404)

    const portal = (wanted = noteId) => portalPdf(new Request('http://x/'), { params: Promise.resolve({ id: invoiceId, noteId: wanted }) })
    io.context.mockResolvedValue({ companyId: A, customers: [{ id: customerId, full_name: 'Test Kund' }] })
    io.portal.mockResolvedValue({ invoice, lines: [{ id: lineId, description: 'Månadsavgift' }] })
    expect((await portal()).headers.get('Content-Type')).toBe('application/pdf')
    expect((await portal(id(99))).status).toBe(404)
    io.portal.mockResolvedValue({ invoice: null, lines: [] })
    expect((await portal()).status).toBe(404)
  })
})

describe('the invoice page', () => {
  it('shows issued notes with reason, deduction and document, and offers a new note only with the finance right', async () => {
    const shown = await html()
    expect(shown).toContain('KR-000007')
    expect(shown).toContain('Fel avgift')
    expect(shown).toContain('Dras på nästa faktura')
    expect(shown).toContain('Skapa kreditnota')
    const reader = await html(undefined, { canCredit: false, canCorrect: false, canRebill: false })
    expect(reader).toContain('Kreditnotor utfärdas av ekonomi')
    expect(reader).not.toContain('<form')
  })
  it('offers to register a prepared correction of a file invoice and warns against a double credit', async () => {
    io.tables.billing_underlays = [reconciliation(chargeId, 'charge_final'), reconciliation(creditId, 'credit_preliminary'), { ...reconciliation(id(50), 'charge_final'), company_id: B }]
    io.tables.billing_underlay_items = [{ company_id: A, billing_underlay_id: chargeId, source_table: 'normalized_metering_values', source_normalized_metering_value_id: sourceId }]
    expect((await flow()).correction).toMatchObject({ kind: 'prepared', registration: { underlayId: chargeId, sourceValueId: sourceId }, charge: { quantityKwh: '900', month: '2026-12', invoiceNumber: null } })
    const shown = await html()
    expect(shown).toContain('Registrera rättelsen')
    expect(shown).toContain('Kreditera inte samma belopp en gång till')
  })
  it('gives a Capway invoice a clear state and a task instead of a registration it cannot complete', async () => {
    io.tables.billing_underlays = [reconciliation(chargeId, 'charge_final')]
    io.tables.billing_underlay_items = [{ company_id: A, billing_underlay_id: chargeId, source_table: 'normalized_metering_values', source_normalized_metering_value_id: sourceId }]
    const shown = await html('capway_aptic')
    expect(shown).not.toContain('Registrera rättelsen')
    expect(shown).toContain('Capway-fakturor kan inte knytas till rättelsen här')
    expect(shown).toContain('Skapa uppgift om rättelse')
  })
  it('says when a registered correction is finished, with the new invoice number', async () => {
    io.tables.billing_underlays = [reconciliation(chargeId, 'charge_final')]
    io.tables.billing_adjustment_cases = [{ id: id(60), company_id: A, original_invoice_id: invoiceId, original_billing_underlay_id: underlayId, reason: 'Nytt mätvärde', created_at: '2026-12-20T10:00:00Z' }]
    expect(await html()).toContain('Rättelsen är klar när den nya fakturan är godkänd och skickad')
    io.tables.customer_invoices = [invoice, { id: id(61), company_id: A, billing_underlay_id: chargeId, invoice_number: 'F-1002', status: 'issued' }]
    const done = await html()
    expect(done).toContain('Rättelsen är klar: det rätta beloppet är fakturerat.')
    expect(done).toContain('på faktura F-1002')
    expect(done).toContain('Nytt mätvärde')
  })
})

describe('the task', () => {
  const run = (values: Record<string, string>) => {
    const data = new FormData()
    for (const [key, value] of Object.entries(values)) data.set(key, value)
    return createInvoiceCorrectionTaskAction({ status: 'idle', message: '' }, data)
  }
  it('is created once for the invoice in the selected company, with the invoice number', async () => {
    expect((await run({ invoice_id: invoiceId, reason: ' ' })).status).toBe('error')
    expect((await run({ invoice_id: invoiceId, reason: 'Fel mätare' })).status).toBe('success')
    expect(io.inserted).toEqual([['customer_operation_tasks', expect.objectContaining({ company_id: A, customer_id: customerId, title: 'Rätta faktura F-1001', status: 'open', created_by: actor })]])
    io.tables.customer_operation_tasks = [{ ...io.inserted[0][1], id: id(70) }]
    expect((await run({ invoice_id: invoiceId, reason: 'Fel mätare' })).message).toContain('finns redan')
    expect(io.inserted).toHaveLength(1)
    io.scope.mockResolvedValue({ companyId: B })
    expect((await run({ invoice_id: invoiceId, reason: 'Fel mätare' })).status).toBe('error')
    io.guard.mockRejectedValue(new Error('Forbidden'))
    expect((await run({ invoice_id: invoiceId, reason: 'Fel mätare' })).message).toContain('saknar behörighet')
  })
})
