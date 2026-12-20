// finding: QB8-2, owner decision 2026-12-19
// The customer card shows staff the credit that will be deducted from the customer's next invoice, read
// with one company- and customer-scoped call; nothing is read or shown without billing read permission.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ calls: [] as Array<{ name: string; args: Row }>, rows: new Map<string, Row[]>(),
  error: null as null | { code?: string; message?: string } }))
vi.mock('server-only', () => ({}))
// QB22: no note here awaits review, so the viewer's approval right is never read.
vi.mock('@/lib/admin/guards', () => ({
  requireAdminAccess: async () => { throw new Error('not expected') }, isPlatformAdminContext: () => false,
}))
vi.mock('@/app/admin/customers/[id]/credit-deduction-actions', () => ({
  approveCreditDeductionAction: async () => ({ status: 'idle', message: '' }),
  withdrawCreditDeductionAction: async () => ({ status: 'idle', message: '' }),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: async (name: string, args: Row) => {
      io.calls.push({ name, args })
      if (io.error) return { data: null, error: io.error }
      return { data: io.rows.get(`${args.p_company_id}/${args.p_customer_id}`) ?? [], error: null }
    },
  },
}))

import CustomerPendingCreditCard from '@/components/admin/customers/CustomerPendingCreditCard'
import { parseCustomerCreditBalanceRow, readCustomerCreditBalance } from '@/lib/billing/customerCreditBalance'

const companyA = '38300000-0000-4000-8000-00000000000a'
const companyB = '38300000-0000-4000-8000-00000000000b'
const customer = '38300000-0000-4000-8000-000000000010'
const note1 = '38300000-0000-4000-8000-000000000061'
const note2 = '38300000-0000-4000-8000-000000000062'
const original = '38300000-0000-4000-8000-000000000020'
const next = '38300000-0000-4000-8000-000000000021'
const later = '38300000-0000-4000-8000-000000000022'

const pending: Row = {
  credit_note_id: note2, credit_number: 'KR-000002', issued_at: '2026-12-02T10:00:00+00:00', original_invoice_id: original,
  original_invoice_number: 'F-1001', note_amount_inc_vat: '375.00', deducted_inc_vat: '355.00', remaining_inc_vat: '20.00',
  deductible: true, deduction_state: 'automatic', approval: null, allocations: [
    { targetInvoiceId: later, targetInvoiceNumber: 'F-1003', amountIncVat: '100.00', allocatedAt: '2026-12-10T09:00:00.123456+00:00',
      releasedAt: '2026-12-12T09:00:00+00:00' },
    { targetInvoiceId: next, targetInvoiceNumber: 'F-1002', amountIncVat: '355.00', allocatedAt: '2026-12-15T09:00:00+00:00', releasedAt: null },
  ],
}
const done: Row = {
  credit_note_id: note1, credit_number: 'KR-000001', issued_at: '2026-12-01T10:00:00+00:00', original_invoice_id: original,
  original_invoice_number: 'F-1001', note_amount_inc_vat: '145.00', deducted_inc_vat: '145.00', remaining_inc_vat: '0.00',
  deductible: true, deduction_state: 'automatic', approval: null, allocations: [
    { targetInvoiceId: next, targetInvoiceNumber: 'F-1002', amountIncVat: '145.00', allocatedAt: '2026-12-15T09:00:00+00:00', releasedAt: null },
  ],
}

const plain = (html: string) => html.replace(/\u00a0|\u202f/g, ' ')
async function render(props: { companyId: string | null; customerId?: string; canReadBilling?: boolean }) {
  const element = await CustomerPendingCreditCard({ customerId: customer, canReadBilling: true, ...props })
  return element ? plain(renderToStaticMarkup(element)) : null
}

beforeEach(() => {
  io.calls = []
  io.error = null
  io.rows = new Map([[`${companyA}/${customer}`, [pending, done]], [`${companyB}/${customer}`, []]])
})

describe('QB8-2 kredit till nästa faktura på kundkortet', () => {
  it('visar kvar att dra av, kreditnota, originalfaktura, datum och fakturan där delarna drogs', async () => {
    const html = await render({ companyId: companyA })
    expect(io.calls).toEqual([{ name: 'gridex_customer_credit_balance_v2', args: { p_company_id: companyA, p_customer_id: customer } }])
    expect(html).toContain('Kredit till nästa faktura')
    expect(html).toMatch(/data-testid="customer-pending-credit-total">20,00 kr</)
    expect(html).toContain('KR-000002')
    expect(html).toContain('<time dateTime="2026-12-02T10:00:00+00:00">2026-12-02</time>')
    expect(html).toContain('F-1001')
    expect(html).toContain('Delvis avdragen, resten dras på nästa faktura')
    expect(html).toContain('Avdragen 2026-12-15: 355,00 kr på faktura F-1002')
    expect(html).toContain('Frigjord 2026-12-12: 100,00 kr från faktura F-1003 (makulerad)')
    expect(html).toContain('Helt avdragen')
    expect(html).toContain('Avdragen 2026-12-15: 145,00 kr på faktura F-1002')
  })

  it('två bolag: samma kund-ID i bolag B läses bara i bolag B och visar inte bolag A:s kredit', async () => {
    const html = await render({ companyId: companyB })
    expect(io.calls.map(call => call.args)).toEqual([{ p_company_id: companyB, p_customer_id: customer }])
    expect(html).toContain('Kunden har inga kreditnotor.')
    expect(html).not.toContain('KR-000002')
    expect(html).toMatch(/customer-pending-credit-total">0,00 kr</)
  })

  it('utan läsbehörighet för fakturering eller utan bolag läses och visas ingenting', async () => {
    expect(await render({ companyId: companyA, canReadBilling: false })).toBeNull()
    expect(await render({ companyId: null })).toBeNull()
    expect(io.calls).toEqual([])
  })

  it('en kreditnota som inte dras automatiskt räknas inte in i det som dras på nästa faktura', async () => {
    io.rows.set(`${companyA}/${customer}`, [{ ...pending, deductible: false, deduction_state: 'not_sent' }, done])
    const html = await render({ companyId: companyA })
    expect(html).toMatch(/customer-pending-credit-total">0,00 kr</)
    // QB21: every delivery path deducts; only an original without a confirmed send (or credited by the provider) waits.
    expect(html).toContain('Väntar: originalfakturan har inget bekräftat utskick eller krediterades hos fakturaleverantören')
    expect(html).not.toMatch(/Capway eller i en fakturafil|Dras inte av/)
  })

  it('QB21: visar att en avräkning frigjordes för att Capway avvisade försäljningen', async () => {
    io.rows.set(`${companyA}/${customer}`, [{ ...pending, allocations: [{ targetInvoiceId: next, targetInvoiceNumber: 'F-1002',
      amountIncVat: '355.00', allocatedAt: '2026-12-15T09:00:00+00:00', releasedAt: '2026-12-15T10:00:00+00:00',
      releaseReason: 'capway_create_rejected' }] }])
    const html = await render({ companyId: companyA })
    expect(html).toContain('Frigjord 2026-12-15: 355,00 kr från faktura F-1002 (avvisad av Capway, inte skickad)')
  })

  it('visar ett läsfel eller en ej driftsatt läsfunktion i kortet utan att visa ett delvis saldo', async () => {
    io.error = { code: 'PGRST202', message: 'Could not find the function' }
    expect(await render({ companyId: companyA })).toContain('Kreditsaldot är inte tillgängligt ännu.')
    io.error = null
    io.rows.set(`${companyA}/${customer}`, [pending, { ...done, remaining_inc_vat: '1.00' }])
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const html = await render({ companyId: companyA })
    expect(html).toContain('Kreditsaldot kunde inte läsas just nu.')
    expect(html).not.toContain('KR-000002')
    expect(errors).toHaveBeenCalledOnce()
    errors.mockRestore()
  })

  it.each([
    ['fel kreditnummer', { credit_number: 'X-1' }],
    ['avdrag och kvar stämmer inte med beloppet', { remaining_inc_vat: '25.00' }],
    ['negativt kvar', { remaining_inc_vat: '-1.00' }],
    ['ogiltig avräkning', { allocations: [{ targetInvoiceId: 'x', amountIncVat: '1.00', allocatedAt: '2026-12-01T00:00:00Z', releasedAt: null }] }],
    ['saknad automatikflagga', { deductible: null }],
    ['okänt skäl till frigörelse', { allocations: [{ targetInvoiceId: next, amountIncVat: '1.00', allocatedAt: '2026-12-01T00:00:00Z',
      releasedAt: '2026-12-02T00:00:00Z', releaseReason: 'other' }] }],
  ])('läser inte en rad med %s', (_case, change) => {
    expect(parseCustomerCreditBalanceRow({ ...pending, ...change })).toBeNull()
  })

  it('kräver ett giltigt kund-ID innan något läses', async () => {
    await expect(readCustomerCreditBalance(companyA, 'inte-ett-id')).rejects.toThrow('customer_credit_balance_input_invalid')
    expect(io.calls).toEqual([])
  })
})
