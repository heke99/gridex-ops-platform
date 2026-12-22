// Slutgranskning 2026-12-22: a credit that no later invoice can carry is paid back; staff see and register it.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  calls: [] as Array<{ name: string; args: Row }>, rpc: null as null | { data: unknown; error: { code?: string; message?: string } | null },
  reads: [] as string[], rows: [] as Row[], readError: null as null | { code: string }, may: true,
}))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (name: string, args: Row) => { io.calls.push({ name, args }); return io.rpc } } }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: (company: string, table: string) => ({ eq: (column: string, value: string) => ({ order: async () => {
  io.reads.push(`${company}/${table}/${column}=${value}`); return { data: io.rows, error: io.readError } } }) }) }))
const viewer = { userId: '99520000-0000-4000-8000-000000000003', companyId: '99520000-0000-4000-8000-000000000001', roles: [], isPlatformAdmin: false }
vi.mock('@/lib/admin/guards', () => ({
  requireAdminAccess: async () => ({ ...viewer, permissions: io.may ? ['billing_adjustment.full_credit_decide'] : [] }),
  isPlatformAdminContext: () => false,
  requireAdminActionAccess: async () => { if (!io.may) throw new Error('Forbidden'); return viewer },
  requireCompanyOperationalActionAccess: async () => viewer,
}))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: async () => ({ isPlatformAdmin: false, companyId: viewer.companyId, companyName: null }) }))

import CustomerRefundsCard from '@/components/admin/customers/CustomerRefundsCard'
import { decideCustomerRefundAction } from '@/app/admin/customers/[id]/customer-refund-actions'
import { pendingCreditStatusText } from '@/lib/billing/creditDisplay'
import { parseCustomerCreditBalanceRow } from '@/lib/billing/customerCreditBalance'
import { customerRefundsPath } from '@/lib/customer-contracts/withdrawalDecision'
import { openCreditRefundTasks } from '@/lib/billing/customerRefunds'
import { createManualInvoiceLine, ManualInvoiceLineError } from '@/lib/billing/manualInvoiceLines'

const company = viewer.companyId, other = '99520000-0000-4000-8000-000000000009', customer = '99520000-0000-4000-8000-000000000002', refundId = '99520000-0000-4000-8000-000000000004'
const open: Row = { id: refundId, source_type: 'credit_note', amount_inc_vat: '500.00', reason: 'Kreditnota KR-000001. Kunden får ingen fler faktura.', due_on: null, status: 'open',
  created_at: '2026-12-22T08:00:00Z', paid_on: null, decided_by_label: null, decided_at: null, decision_note: null }
const paid: Row = { ...open, id: '99520000-0000-4000-8000-000000000005', status: 'paid', paid_on: '2026-12-21', decided_by_label: 'Anna Andersson', decided_at: '2026-12-22T09:00:00Z', decision_note: 'Bankreferens 123' }
const render = async () => { const card = await CustomerRefundsCard({ companyId: company, customerId: customer, canReadBilling: true }); return card ? renderToStaticMarkup(card) : null }
const submit = (over: Record<string, string> = {}) => {
  const form = new FormData()
  for (const [key, value] of Object.entries({ company_id: company, customer_id: customer, refund_id: refundId, decision: 'paid', note: ' Bankreferens 123 ', paid_on: '2026-12-21', paid_amount: '500,00', ...over })) form.set(key, value)
  return decideCustomerRefundAction({ status: 'idle', message: '' }, form)
}
beforeEach(() => { Object.assign(io, { calls: [], reads: [], rows: [open], rpc: null, readError: null, may: true }) })

describe('credit states on the customer card', () => {
  const row: Row = { credit_note_id: refundId, credit_number: 'KR-000001', issued_at: '2026-12-01T10:00:00Z', original_invoice_id: other, original_invoice_number: 'F-1', note_amount_inc_vat: '500.00',
    deducted_inc_vat: '0.00', remaining_inc_vat: '500.00', deductible: false, approval: null, allocations: [] }
  it.each([['no_upcoming_invoice', 'Kunden får ingen fler faktura: beloppet ska betalas tillbaka'], ['refund_open', 'Betalas tillbaka till kunden, dras inte av'], ['refund_paid', 'Återbetald till kunden']])('%s', (state, text) => {
    expect(pendingCreditStatusText(parseCustomerCreditBalanceRow({ ...row, deduction_state: state })!)).toBe(text)
    expect(parseCustomerCreditBalanceRow({ ...row, deduction_state: state, deductible: true })).toBeNull()
  })
})

describe('refunds on the customer card', () => {
  it('shows open and paid refunds of the customer in the company, with the form only for staff who may decide', async () => {
    io.rows = [paid, open]
    const html = (await render())!
    expect(io.reads).toEqual([`${company}/customer_refunds/customer_id=${customer}`])
    expect(html).toMatch(/500,00\s*kr/)
    expect(html.indexOf('Ska betalas ut')).toBeLessThan(html.indexOf('Utbetald 2026'))
    expect(html).toContain('Registrerad 2026-12-22 av Anna Andersson: Bankreferens 123')
    expect(html).toContain('Utbetald 2026-12-21')
    expect(html).toContain('id="aterbetalningar"')
    expect(html).toMatch(/type="date" name="paid_on"|name="paid_on"/)
    expect(customerRefundsPath(customer)).toBe(`/admin/customers/${customer}?tab=billing-metering#aterbetalningar`)
    expect(html.match(/<form/g)).toHaveLength(1)
    io.may = false
    expect(await render()).not.toContain('<form')
  })
  it('shows nothing without refunds or before the table exists, and says when reading failed', async () => {
    io.rows = []
    expect(await render()).toBeNull()
    io.readError = { code: 'PGRST205' }
    expect(await render()).toBeNull()
    io.readError = { code: 'XX000' }
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await render()).toContain('Återbetalningarna kunde inte läsas just nu.')
    errors.mockRestore()
  })
  it('registers the payment with the signed-in person, only in the selected company', async () => {
    io.rpc = { data: { refundId, status: 'paid', existing: false }, error: null }
    expect(await submit()).toEqual({ status: 'success', message: 'Återbetalningen är registrerad som betald.' })
    expect(io.calls).toEqual([{ name: 'gridex_decide_customer_refund_v2', args: { p_company_id: company, p_customer_id: customer, p_refund_id: refundId, p_actor_user_id: viewer.userId, p_decision: 'paid', p_note: 'Bankreferens 123', p_paid_on: '2026-12-21', p_paid_amount: '500.00' } }])
    io.calls = []
    expect((await submit({ company_id: other })).message).toBe('Välj kundens bolag först.')
    expect((await submit({ note: ' ' })).message).toBe('Skriv en kort anteckning (högst 1 000 tecken).')
    expect((await submit({ paid_on: '' })).message).toContain('Ange dagen då pengarna betalades ut')
    expect((await submit({ paid_amount: '5e2' })).message).toContain('Beloppet stämmer inte')
    expect((await submit({ decision: 'delete' })).status).toBe('error')
    io.may = false
    expect((await submit()).message).toBe('Du saknar behörighet att besluta om återbetalningar i bolaget.')
    expect(io.calls).toEqual([])
  })
  it('opens a cancelled refund again with the reason, and says what is left to pay', async () => {
    io.rows = [{ ...paid, status: 'cancelled', paid_on: null, decision_note: 'Fel kund' }]
    const html = (await render())!
    expect(html).toContain('Öppna igen')
    expect(html).not.toContain('name="paid_on"')
    io.rpc = { data: { refundId, status: 'open', amountIncVat: '300.00', existing: false }, error: null }
    const done = await submit({ decision: 'reopen', note: ' Kunden hörde av sig ' })
    expect(done.status).toBe('success')
    expect(done.message).toMatch(/öppen igen: 300,00\s*kr ska betalas ut/)
    expect(io.calls).toEqual([{ name: 'gridex_reopen_customer_refund_v1', args: { p_company_id: company, p_customer_id: customer, p_refund_id: refundId, p_actor_user_id: viewer.userId, p_note: 'Kunden hörde av sig' } }])
    expect((await submit({ decision: 'reopen', note: '' })).message).toBe('Skriv en kort anteckning (högst 1 000 tecken).')
    io.rpc = { data: null, error: { code: '23514', message: 'customer_refund_nothing_left' } }
    expect((await submit({ decision: 'reopen' })).message).toContain('Det finns inget kvar att betala tillbaka')
    io.may = false
    expect(await render()).not.toContain('Öppna igen')
    expect((await submit({ decision: 'reopen' })).message).toBe('Du saknar behörighet att besluta om återbetalningar i bolaget.')
  })
  it('explains the refusals of the database', async () => {
    io.rpc = { data: null, error: { code: '40001', message: 'customer_refund_state_changed' } }
    expect((await submit()).message).toBe('Återbetalningen har redan beslutats. Läs om kundkortet.')
    io.rpc = { data: null, error: { code: '23514', message: 'manual_invoice_line_no_upcoming_invoice' } }
    const refused = await createManualInvoiceLine({ companyId: company, customerId: customer, contractId: refundId, requestKey: other, kind: 'deduction', description: 'Goodwill', amountExVat: '100', vatRate: '0.25', feeType: null, supportReference: null,
      reason: 'Beslut', actorUserId: viewer.userId }).catch(error => error)
    expect(refused).toBeInstanceOf(ManualInvoiceLineError)
    expect(refused.message).toContain('Avtalet får ingen fler faktura')
  })
})

describe('the daily control', () => {
  it('opens refunds per company and waits for the migration', async () => {
    io.rpc = { data: 2, error: null }
    expect(await openCreditRefundTasks(company)).toBe(2)
    expect(io.calls).toEqual([{ name: 'gridex_open_credit_refund_tasks_v1', args: { p_company_id: company } }])
    io.rpc = { data: null, error: { code: 'PGRST202' } }
    expect(await openCreditRefundTasks(company)).toBe(0)
    io.rpc = { data: null, error: { code: '42501' } }
    await expect(openCreditRefundTasks(company)).rejects.toEqual({ code: '42501' })
  })
})
