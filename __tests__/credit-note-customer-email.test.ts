// The customer's mail when a credit note is issued, for single and consolidated invoices, and the production credit of a consolidated invoice
import { NextRequest } from 'next/server'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { savedInvoiceCopyFake } from './helpers/savedInvoiceCopyFake'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ tables: {} as Record<string, Array<Record<string, unknown>>>, rpc: vi.fn(), access: vi.fn(), company: vi.fn(), seller: vi.fn(), send: vi.fn(), contact: vi.fn() }))
function query(table: string) {
  let rows = io.tables[table] ?? []
  const q = {
    select: () => q, order: () => q, limit: () => q,
    eq: (column: string, value: unknown) => { rows = rows.filter(row => row[column] === value); return q },
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
  }
  return q
}
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: query, rpc: io.rpc } }))
vi.mock('@/lib/admin/apiGuards', () => ({ requireAdminApiAccess: io.access, requireAdminOperationalCompany: io.company }))
vi.mock('@/lib/billing/invoiceCopyPdf', async original => ({ ...await original<object>(), loadInvoiceCopySeller: io.seller }))
vi.mock('@/lib/email/sendCompanyEmail', () => ({ sendCompanyEmail: io.send }))
vi.mock('@/lib/email/withdrawalLateNotice', async original => ({ ...await original<object>(), readCustomerServiceContact: io.contact }))

import { CreditIssue } from '@/app/admin/billing/full-credit-reviews/FullCreditFinanceReview'
import { POST as creditGroup } from '@/app/api/internal/billing/full-credit-reviews/[id]/credit/route'
import { sendCreditNoteEmail, sendMissingCreditNoteEmails } from '@/lib/billing/creditNoteEmail'

const id = (n: number) => `43000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [A, B, invoiceId, customerId, noteId, itemId, actor, intent, decision] = Array.from({ length: 9 }, (_, n) => id(n + 1))
const hash = 'c'.repeat(64)
const note = { creditNoteId: noteId, creditNumber: 'KR-000007', originalInvoiceId: invoiceId, originalInvoiceNumber: 'G-1', mode: 'full', currency: 'SEK', amountExVat: '-100.00', vatAmount: '-25.00', amountIncVat: '-125.00',
  issuedAt: '2026-12-22T23:30:00+00:00', reason: 'Fel pris', creditedAmountIncVat: '125.00', remainingAmountIncVat: '0.00',
  lines: [{ originalLineId: null, label: 'Elhandel (anläggning 735999100000000001)', vatRate: '0.25', amountExVat: '-100.00', vatAmount: '-25.00', amountIncVat: '-125.00' }] }
const group = { creditNoteId: noteId, creditNumber: 'KR-000007', originalInvoiceId: invoiceId, originalStatus: 'credited', amountIncVat: '-125.00', issuedAt: note.issuedAt, existing: false }
const invoice: Row = { id: invoiceId, company_id: A, customer_id: customerId, issued_at: '2026-11-03T10:00:00Z', invoice_export_item_id: null }
const customer: Row = { id: customerId, company_id: A, full_name: 'Test Kund', email: 'Kund@example.test', invoice_email: null }
const contact = { companyName: 'Testel', email: 'hjalp@example.test', phone: null, url: null, portalUrl: null }

beforeEach(() => {
  vi.resetAllMocks()
  io.tables = { customer_invoices: [invoice], customers: [customer], invoice_export_items: [], customer_invoice_lines: [] }
  const copies = savedInvoiceCopyFake()
  io.rpc.mockImplementation(async (name: string, args: Row) => {
    const copy = copies.answer(name, args)
    if (copy !== undefined) return { data: copy, error: null }
    if (name === 'gridex_issue_group_invoice_credit_v1') return { data: group, error: null }
    if (name === 'gridex_list_credit_notes_without_customer_email_v1') return { data: [{ creditNoteId: noteId, invoiceId }], error: null }
    return { data: args.p_company_id === A ? [note] : [], error: null }
  })
  io.access.mockResolvedValue({ guard: { userId: actor } })
  io.company.mockResolvedValue(A)
  io.seller.mockResolvedValue({ legalName: 'Testel AB', orgNumber: '556000-0000', vatNumber: 'SE556000000001', addressLines: [], fTaxApproved: null, supportEmail: null })
  io.contact.mockResolvedValue(contact)
  io.send.mockResolvedValue({ ok: true })
})
const send = (companyId = A) => sendCreditNoteEmail({ companyId, invoiceId, creditNoteId: noteId, actorUserId: actor })

describe('the mail', () => {
  it('is one per credit note, with the note attached and the original invoice named', async () => {
    expect(await send()).toBe('sent')
    const [mail] = io.send.mock.calls[0]
    expect(mail).toMatchObject({ companyId: A, customerId, eventKey: 'invoice.credit_note_issued', to: 'kund@example.test', idempotencyKey: `credit_note_issued:${noteId}`,
      variables: { customer_name: 'Test Kund', credit_note_number: 'KR-000007', credit_note_date: '2026-12-23', credited_invoice_number: 'G-1', customer_service_contact: expect.stringContaining('hjalp@example.test') },
      metadata: { credit_note_id: noteId } })
    expect(mail.variables.credit_amount).toMatch(/^125,00\s?kr$/)
    expect(mail.attachments).toMatchObject([{ filename: 'kreditnota-KR-000007.pdf', contentType: 'application/pdf' }])
    expect(Buffer.from(mail.attachments[0].content, 'base64').subarray(0, 5).toString()).toBe('%PDF-')
    await send()
    expect(io.send.mock.calls[1][0].idempotencyKey).toBe(mail.idempotencyKey)
  })
  it('goes to the invoice address when there is one', async () => {
    io.tables.customers = [{ ...customer, invoice_email: 'faktura@example.test' }]
    await send()
    expect(io.send.mock.calls[0][0].to).toBe('faktura@example.test')
  })
  it.each([
    ['held', { ok: false, held: true }], ['disabled', { ok: false, skipped: true }], ['failed', { ok: false }],
  ])('says %s when the sender answers so', async (state, result) => {
    io.send.mockResolvedValue(result)
    expect(await send()).toBe(state)
  })
  it('is never sent to another company, without an address or contact, or from the test environment', async () => {
    expect(await send(B)).toBe('failed')
    // No document can be made before the company's legal name is known, and none is saved.
    io.seller.mockResolvedValueOnce(null)
    expect(await send()).toBe('missing_information')
    io.tables.customers = [{ ...customer, email: null }]
    expect(await send()).toBe('no_email')
    io.tables.customers = [customer]
    io.contact.mockResolvedValue({ ...contact, email: null })
    expect(await send()).toBe('missing_information')
    io.contact.mockResolvedValue(contact)
    io.tables.customer_invoices = [{ ...invoice, invoice_export_item_id: itemId }]
    io.tables.invoice_export_items = [{ id: itemId, company_id: A, environment: 'test' }]
    expect(await send()).toBe('test')
    expect(io.send).not.toHaveBeenCalled()
  })
  it('never makes the issued credit note fail', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    io.send.mockRejectedValue(new Error('down'))
    expect(await send()).toBe('failed')
    warn.mockRestore()
  })
  it('is picked up by the daily job when it was never queued', async () => {
    expect(await sendMissingCreditNoteEmails(A, new Date('2026-12-23T12:00:00Z'))).toBe(1)
    expect(io.rpc).toHaveBeenCalledWith('gridex_list_credit_notes_without_customer_email_v1', { p_company_id: A, p_issued_after: '2026-12-21T12:00:00.000Z', p_issued_before: '2026-12-23T11:50:00.000Z' })
  })
})

describe('the credit of a consolidated invoice in production', () => {
  const submit = (body: unknown = { decision_id: decision, intent_sha256: hash }) => creditGroup(new NextRequest('http://x/', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: intent }) })
  it('binds the company, the actor and the finance decision, and tells staff about the mail', async () => {
    const response = await submit()
    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({ credit_number: 'KR-000007', credit_note_id: noteId, original_invoice_id: invoiceId, amount_inc_vat: '-125.00', customer_notice: 'Kunden får kreditnotan med e-post.' })
    expect(io.rpc).toHaveBeenCalledWith('gridex_issue_group_invoice_credit_v1', { p_company_id: A, p_intent_id: intent, p_finance_decision_id: decision, p_intent_sha256: hash, p_actor_user_id: actor })
    expect(io.send).toHaveBeenCalledOnce()
  })
  it.each([['42501', 'invoice_group_credit_forbidden', 403], ['P0002', 'invoice_group_credit_request_missing', 404], ['23514', 'invoice_group_credit_approval_required', 409],
    ['23505', 'invoice_group_credit_already_issued', 409], ['23514', 'invoice_group_credit_nothing_charged', 409], ['XX000', 'unexpected', 500]])('answers %s %s with %s and sends nothing', async (code, message, status) => {
    io.rpc.mockResolvedValue({ data: null, error: { code, message } })
    const response = await submit()
    expect(response.status).toBe(status)
    expect((await response.json()).error).not.toContain(message)
    expect(io.send).not.toHaveBeenCalled()
  })
  it('refuses other input', async () => {
    expect((await submit({ decision_id: decision, intent_sha256: hash, company_id: B })).status).toBe(400)
    expect(io.rpc).not.toHaveBeenCalled()
  })
  it('has its own button after the approval, apart from the test credit', () => {
    const html = (test: boolean) => renderToStaticMarkup(createElement(CreditIssue, { test, url: '/x', decisionId: decision, intentSha256: hash, invoiceId, invoiceNumber: 'G-1' }))
    expect(html(false)).toContain('>Utfärda kreditnota<')
    expect(html(false)).toContain('skickas till kunden')
    expect(html(true)).toContain('Utfärda testkreditnota')
  })
})
