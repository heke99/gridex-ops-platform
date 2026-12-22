// "Registrera betalning": the staff form, what staff and the customer see of a partial payment, and the daily alarm before the last day.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const m = vi.hoisted(() => ({ admin: vi.fn(), company: vi.fn(), scope: vi.fn(), rpc: vi.fn(), tasks: [] as Array<Record<string, unknown>>, reads: [] as unknown[][] }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: m.admin, requireCompanyOperationalActionAccess: m.company }))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentOperationalAction: vi.fn() }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: m.scope }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: m.rpc } }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: (...source: unknown[]) => {
  const read: unknown[] = [...source]; m.reads.push(read)
  const q = { in: (...args: unknown[]) => { read.push(args); return q }, lte: (...args: unknown[]) => { read.push(args); return q }, limit: async () => ({ data: m.tasks, error: null }) }
  return q
} }))
import { invoicePaymentAction } from '@/app/admin/billing/invoice-payment-actions'
import { InvoicePayments } from '@/components/admin/billing/InvoicePayments'
import { alertRefundsNearLastDay } from '@/lib/billing/customerRefunds'
import { readInvoicePayments } from '@/lib/billing/invoicePayments'
import { registeredPaymentText, type InvoicePaymentStatus } from '@/lib/billing/invoicePaymentStatus'
import { withdrawalDecisionText } from '@/lib/customer-legal/withdrawalDecisionEmail'

const id = (n: number) => `99970000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [A, staff, bill, key, payment] = [1, 2, 3, 4, 5].map(id)
const RIGHT = ['billing_adjustment.full_credit_decide']
const act = (values: Record<string, string>) => {
  const data = new FormData()
  for (const [name, value] of Object.entries({ invoice_id: bill, ...values })) data.set(name, value)
  return invoicePaymentAction({ status: 'idle', message: '' }, data)
}
const plain = (value: string) => value.replace(/[\u00a0\u202f]/g, ' ')
const receipt = (over: Row = {}) => ({ data: { paymentId: payment, existing: false, paidIncVat: '400.00', toPayIncVat: '1000.00', overpaidIncVat: '0.00', refundIncVat: '0.00', ...over }, error: null })
const entry = { id: payment, paidOn: '2026-12-10', amount: 400, reference: 'BG 1', reversesId: null, reason: null, reversed: false, registeredByLabel: 'Anna', registeredAt: '2026-12-11T08:00:00Z' }
const status = (over: Partial<InvoicePaymentStatus> = {}): InvoicePaymentStatus => ({ takesPayments: true, toPay: 1000, registered: 400, paid: 400, known: true, payments: [entry], ...over })

beforeEach(() => {
  vi.resetAllMocks()
  m.scope.mockResolvedValue({ companyId: A }); m.company.mockResolvedValue({ userId: staff }); m.rpc.mockResolvedValue(receipt())
  m.tasks = []; m.reads = []
})

describe('the action', () => {
  const values = { request_key: key, paid_on: '2026-12-10', amount: '400,00', reference: ' BG 1 ' }
  it('registers part of the amount in the selected company, with the right, the actor and one key', async () => {
    const state = await act(values)
    expect(plain(state.message)).toBe('Betalningen är registrerad. Betalt 400,00 kr av 1 000,00 kr. Kvar att betala: 600,00 kr.')
    expect(m.admin).toHaveBeenCalledWith(RIGHT)
    expect(m.company).toHaveBeenCalledWith(A, RIGHT)
    expect(m.rpc.mock.calls).toEqual([['gridex_register_invoice_payment_v1', { p_company_id: A, p_invoice_id: bill, p_actor_user_id: staff, p_request_key: key, p_paid_on: '2026-12-10', p_amount: '400.00', p_reference: 'BG 1', p_allow_overpayment: false }]])
  })
  it('asks before more than the amount is registered, and tells what is paid back', async () => {
    m.rpc.mockResolvedValueOnce({ data: null, error: { code: '23514', message: 'invoice_payment_over_amount' } })
    expect(await act({ ...values, amount: '1200' })).toMatchObject({ status: 'error', over: true, message: expect.stringContaining('högre än det som är kvar') })
    m.rpc.mockResolvedValueOnce(receipt({ paidIncVat: '1000.00', overpaidIncVat: '200.00', refundIncVat: '200.00' }))
    const state = await act({ ...values, amount: '1200', allow_overpayment: 'on' })
    expect(m.rpc.mock.calls.at(-1)![1]).toMatchObject({ p_allow_overpayment: true })
    expect(plain(state.message)).toContain('Fakturan är betald. 200,00 kr ska betalas tillbaka till kunden.')
  })
  it('takes back a wrong payment with a reason, and warns when the money is already out', async () => {
    expect(await act({ payment_id: payment, reason: ' ' })).toMatchObject({ status: 'error' })
    expect(m.rpc).not.toHaveBeenCalled()
    m.rpc.mockResolvedValueOnce(receipt({ paidIncVat: '0.00', alreadyRefunded: true }))
    expect((await act({ payment_id: payment, reason: 'Fel faktura' })).message).toMatch(/motpost.*redan fått pengar tillbaka/)
    expect(m.rpc.mock.calls).toEqual([['gridex_reverse_invoice_payment_v1', { p_company_id: A, p_invoice_id: bill, p_payment_id: payment, p_actor_user_id: staff, p_reason: 'Fel faktura' }]])
  })
  it('refuses without the right, without a valid key or amount, and never shows a technical error', async () => {
    for (const wrong of <Array<Record<string, string>>>[{ request_key: 'x' }, { invoice_id: 'x' }, { amount: 'tusen' }, { paid_on: '' }]) expect((await act({ ...values, ...wrong })).status).toBe('error')
    m.company.mockRejectedValueOnce(new Error('Forbidden'))
    expect((await act(values)).message).toContain('saknar behörighet')
    expect(m.rpc).not.toHaveBeenCalled()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.rpc.mockResolvedValueOnce({ data: null, error: { code: 'XX000', message: 'relation x' } })
    expect((await act(values)).message).not.toContain('relation')
  })
})

describe('what staff see', () => {
  const html = (value: InvoicePaymentStatus | null, canRegister = true) => plain(renderToStaticMarkup(createElement(InvoicePayments, { invoiceId: bill, status: value, canRegister, today: '2026-12-22' })))
  it('the payments with their correction, and the form only for staff with the right where the provider does not report', () => {
    expect(html(status())).toMatch(/2026-12-10: 400,00 kr, BG 1[\s\S]*Rätta[\s\S]*Registrera betalning[\s\S]*Kvar att betala: 600,00 kr/)
    expect(html(status(), false)).not.toMatch(/Rätta|Registrera betalning</)
    expect(html(status({ takesPayments: false, payments: [] }))).toBe('')
    expect(html(status({ registered: 0, paid: 0, payments: [{ ...entry, reversed: true }, { ...entry, id: id(6), amount: -400, reversesId: payment, reason: 'Fel faktura' }] }))).toMatch(/Rättad[\s\S]*Motpost [−-]400,00 kr: Fel faktura/)
    expect(html(null)).toBe('')
  })
  it('a partial payment as such, and an unknown one as not registered', () => {
    expect(plain(registeredPaymentText(status())!)).toBe('Delvis betald: 400,00 kr av 1 000,00 kr')
    expect(registeredPaymentText(status({ known: false, payments: [], paid: 0, registered: 0 }))).toBe('Ingen betalning registrerad')
    expect(registeredPaymentText(status({ paid: 1000, registered: 1000 }))).toBeNull()
    expect(registeredPaymentText(status({ takesPayments: false }))).toBeNull()
  })
  it('reads them for the own company, and nothing before the migration is in place', async () => {
    m.rpc.mockResolvedValueOnce({ data: [{ invoice_id: bill, takes_payments: true, to_pay_inc_vat: '1000.00', registered_inc_vat: '400.00', paid_inc_vat: '400.00', known: true, payments: [{ ...entry, amountIncVat: '400.00' }] }], error: null })
    expect((await readInvoicePayments(A, [bill])).get(bill)).toEqual(status())
    expect(m.rpc).toHaveBeenCalledWith('gridex_invoice_payments_v1', { p_company_id: A, p_invoice_ids: [bill] })
    m.rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202' } })
    expect((await readInvoicePayments(A, [bill])).size).toBe(0)
  })
})

describe('the last day of the law', () => {
  const now = new Date('2026-12-26T08:00:00Z')
  it('gives one alarm per company when it is near or has passed', async () => {
    expect(await alertRefundsNearLastDay(A, now)).toBe(0)
    expect(m.rpc).not.toHaveBeenCalled()
    m.tasks = [{ due_at: '2026-12-29T23:00:00Z' }, { due_at: '2026-12-25T23:00:00Z' }]
    m.rpc.mockResolvedValue({ data: null, error: null })
    expect(await alertRefundsNearLastDay(A, now)).toBe(2)
    expect(m.reads[1]).toEqual([A, 'customer_operation_tasks', 'id,due_at', ['task_type', ['customer_refund', 'invoice_payment_check']], ['status', ['open', 'in_progress', 'blocked']], ['due_at', '2026-12-30T08:00:00.000Z']])
    expect(m.rpc).toHaveBeenCalledWith('gridex_upsert_dashboard_alert_v1', expect.objectContaining({ p_company: A, p_severity: 'critical', p_message: expect.stringMatching(/^2 uppgifter .*\(1 har passerat\)/) }))
  })
  it('the e-mail promises only what happens: a refund that is registered, or a check when nobody knows if the customer paid', () => {
    const base = { caseId: id(7), receivedOn: '2026-12-15', open: false, withinDeadline: true, decision: { id: id(8), decision: 'valid' as const, reason: '', decidedOn: '2026-12-16' }, refunds: [], paymentChecks: [] }
    const contract = (state: string) => ({ status: state, contract_name: 'Elavtal', actual_start_at: null, actual_start_date: null })
    const mail = (over: object, state = 'cancelled') => withdrawalDecisionText(contract(state), { ...base, ...over }, false, '2026-12-16').paragraphs.join('\n')
    expect(mail({})).not.toMatch(/tillbaka/)
    const check = { paymentChecks: [{ title: 'x', dueOn: '2026-12-29' }] }
    expect(mail(check)).toContain('Vi kontrollerar om du har betalat någon faktura enligt avtalet. Har du det betalar vi tillbaka det du har betalat enligt avtalet senast 2026-12-29.')
    expect(mail(check)).not.toContain('Det du har betalat enligt avtalet betalar vi tillbaka')
    expect(mail(check, 'active')).toContain('Har du betalat för mycket betalar vi tillbaka det senast 2026-12-29.')
    expect(mail({ refunds: [{ amountIncVat: '1', dueOn: '2026-12-29', status: 'open' }] })).toContain('Det du har betalat enligt avtalet betalar vi tillbaka senast 2026-12-29.')
  })
})
