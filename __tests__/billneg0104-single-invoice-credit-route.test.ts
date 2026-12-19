// finding: BILLNEG01.04
import { NextRequest, NextResponse } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/internal/invoices/[id]/credit/route'

const io = vi.hoisted(() => ({ access: vi.fn(), company: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/admin/apiGuards', () => ({
  requireAdminApiAccess: io.access,
  requireAdminOperationalCompany: io.company,
}))
// QB8-3: the route first reads the invoice's stored amount to pay in the same company (none here).
const invoiceRead = () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) })
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: () => ({ select: invoiceRead }) } }))

const invoiceId = '40000000-0000-4000-8000-000000000001'
const companyId = '40000000-0000-4000-8000-000000000002'
const actorId = '40000000-0000-4000-8000-000000000003'
const lineId = '40000000-0000-4000-8000-000000000004'
const noteId = '40000000-0000-4000-8000-000000000005'
const receipt = {
  creditNoteId: noteId, creditNumber: 'KR-000001', originalInvoiceId: invoiceId, originalInvoiceNumber: 'F-100',
  mode: 'amount', currency: 'SEK', amountExVat: '-33.33', vatAmount: '-8.33', amountIncVat: '-41.66',
  issuedBy: actorId, issuedAt: '2026-12-05T10:00:00.000000+00:00', existing: false,
  originalStatus: 'overdue', creditedAmountIncVat: '41.66', remainingAmountIncVat: '333.34',
  lines: [{ originalLineId: lineId, vatRate: '0.25', amountExVat: '-33.33', vatAmount: '-8.33', amountIncVat: '-41.66' }],
}
const body = { idempotency_key: 'credit-key-0001', reason: 'Fel pris', lines: [{ line_id: lineId, amount_ex_vat: '33.33' }] }

beforeEach(() => {
  vi.resetAllMocks()
  io.access.mockResolvedValue({ guard: { userId: actorId } })
  io.company.mockResolvedValue(companyId)
  io.rpc.mockResolvedValue({ data: receipt, error: null })
})

function submit(json: unknown = body, query = '?mode=single_invoice_credit', pathId = invoiceId) {
  return POST(new NextRequest(`http://localhost/api/internal/invoices/${pathId}/credit${query}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(json),
  }), { params: Promise.resolve({ id: pathId }) })
}

it('utfärdar delkredit i den aktiva tenantens bolag med aktören och idempotensnyckeln', async () => {
  const response = await submit()
  expect(response.status).toBe(201)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toMatchObject({ credit_number: 'KR-000001', amount_inc_vat: '-41.66', replayed: false,
    original_status: 'overdue', credited_amount_inc_vat: '41.66', remaining_amount_inc_vat: '333.34' })
  expect(io.access).toHaveBeenCalledExactlyOnceWith(['billing_underlay.export'])
  expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_issue_single_invoice_credit_v1', {
    p_company_id: companyId, p_original_invoice_id: invoiceId, p_actor_user_id: actorId,
    p_idempotency_key: 'credit-key-0001', p_reason: 'Fel pris', p_lines: [{ line_id: lineId, amount_ex_vat: '33.33' }],
  })
})

it('helkredit skickar tom radlista och en upprepning svarar 200', async () => {
  io.rpc.mockResolvedValue({ data: { ...receipt, mode: 'full', existing: true, originalStatus: 'credited',
    creditedAmountIncVat: '375.00', remainingAmountIncVat: '0.00' }, error: null })
  const response = await submit({ idempotency_key: 'credit-key-0002', reason: 'Fel kund' })
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ original_status: 'credited', remaining_amount_inc_vat: '0.00', replayed: true })
  expect(io.rpc.mock.calls[0][1]).toMatchObject({ p_lines: [] })
})

it.each([
  ['42501', 'single_invoice_credit_forbidden', 403],
  ['P0002', 'single_invoice_credit_original_missing', 404],
  ['23514', 'single_invoice_credit_exceeds_remaining', 409],
  ['23505', 'single_invoice_credit_idempotency_conflict', 409],
  ['55000', 'single_invoice_credit_original_not_creditable', 409],
  // Övriga kontrollbrott i kreditflödet är ett tillståndsfel, inte ett serverfel.
  ['23514', 'new row for relation "single_credit_notes" violates check constraint "single_credit_notes_amount_inc_vat_check"', 409],
])('översätter databasens nekande %s %s', async (code, message, status) => {
  io.rpc.mockResolvedValue({ data: null, error: { code, message } })
  expect((await submit()).status).toBe(status)
})

it.each([
  [{ ...body, idempotency_key: 'kort' }],
  [{ ...body, lines: [{ line_id: lineId, amount_ex_vat: '-1' }] }],
  [{ ...body, lines: [{ line_id: lineId, amount_ex_vat: '1.005' }] }],
  [{ ...body, company_id: companyId }],
])('nekar ogiltig indata utan att anropa databasen', async json => {
  expect((await submit(json)).status).toBe(400)
  expect(io.rpc).not.toHaveBeenCalled()
})

it('kvitto utan originalets status och belopp förkastas', async () => {
  const withoutStatus: Record<string, unknown> = { ...receipt }
  delete withoutStatus.originalStatus
  io.rpc.mockResolvedValue({ data: withoutStatus, error: null })
  expect((await submit()).status).toBe(500)
  io.rpc.mockResolvedValue({ data: { ...receipt, remainingAmountIncVat: '1.0' }, error: null })
  expect((await submit()).status).toBe(500)
})

it('nekar utan behörighet och förkastar kvitto för annan faktura', async () => {
  io.access.mockResolvedValue({ response: NextResponse.json({ error: 'Nekad' }, { status: 403 }) })
  expect((await submit()).status).toBe(403)
  expect(io.rpc).not.toHaveBeenCalled()
  io.access.mockResolvedValue({ guard: { userId: actorId } })
  io.rpc.mockResolvedValue({ data: { ...receipt, originalInvoiceId: lineId }, error: null })
  expect((await submit()).status).toBe(500)
})
