// finding: QB6-4, owner decision 2026-12-19
// The customer portal and staff invoice views show the credit notes deducted on an invoice and the
// amount to pay, read from the company-scoped v2 read function; the invoice's own total is unchanged.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const rpc = vi.hoisted(() => ({ calls: [] as Array<{ name: string; args: Row }>, v2Missing: false, rows: [] as Row[] }))

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: async (name: string, args: Row) => {
      rpc.calls.push({ name, args })
      if (name === 'gridex_invoice_credit_totals_v2' && rpc.v2Missing) {
        return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }
      }
      return { data: rpc.rows.filter(row => (args.p_invoice_ids as string[]).includes(row.invoice_id as string)), error: null }
    },
  },
}))

import { invoiceAmountToPay, parseDeductedCreditNotes } from '@/lib/billing/invoiceCreditDeduction'
import { readInvoiceReviewCreditDeduction } from '@/lib/billing/invoiceReviewData'
import { withInvoiceCreditTotals } from '@/lib/customer-portal/invoiceCreditTotals'
import { portalInvoiceDeductionLines, portalInvoiceDeductionSummary } from '@/lib/customer-portal/format'

// Intl uses non-breaking spaces in money; compare the readable text.
const plain = (value: string | null) => value?.replace(/\u00a0|\u202f/g, ' ') ?? null

const COMPANY = '35000000-0000-4000-8000-000000000001'
const INVOICE = '35000000-0000-4000-8000-000000000021'
const notes = [
  { creditNumber: 'KR-000001', originalInvoiceNumber: 'F-1001', amountIncVat: '145.00', released: false },
  { creditNumber: 'KR-000002', originalInvoiceNumber: 'F-1001', amountIncVat: '210.00', released: false },
]

beforeEach(() => {
  rpc.calls = []
  rpc.v2Missing = false
  rpc.rows = [{ invoice_id: INVOICE, credited_amount_inc_vat: '0.00', remaining_amount_inc_vat: '500.00',
    credit_deducted_inc_vat: '355.00', amount_to_pay_inc_vat: '145.00', deducted_credit_notes: notes }]
})

describe('QB6-4 avdragna kreditnotor och belopp att betala visas', () => {
  it('kundportalen får avdragen och beloppet att betala med en bolagsavgränsad läsning', async () => {
    const [invoice] = await withInvoiceCreditTotals(COMPANY, [{ id: INVOICE, amount_inc_vat: 500, currency: 'SEK' }])
    expect(rpc.calls).toEqual(['gridex_invoice_credit_totals_v2', 'gridex_invoice_rebill_links_v1'].map(name => ({ name, args: { p_company_id: COMPANY, p_invoice_ids: [INVOICE] } })))
    // QB8-1: remaining_amount is what this invoice asks the customer to pay, after the deduction.
    expect(invoice).toMatchObject({ amount_inc_vat: 500, credited_amount: 0, remaining_amount: 145,
      credit_deducted_amount: 355, amount_to_pay: 145 })
    expect(plain(portalInvoiceDeductionSummary(invoice))).toBe('Avdragna kreditnotor: 355,00 kr · Att betala: 145,00 kr')
    expect(portalInvoiceDeductionLines(invoice).map(plain)).toEqual([
      'Avdrag kreditnota KR-000001 (faktura F-1001): −145,00 kr',
      'Avdrag kreditnota KR-000002 (faktura F-1001): −210,00 kr',
    ])
  })

  it('visar 0 kr att betala när avdraget tog hela beloppet, och markerar frigjorda avdrag', async () => {
    rpc.rows[0] = { ...rpc.rows[0], credit_deducted_inc_vat: '500.00', amount_to_pay_inc_vat: '0.00',
      deducted_credit_notes: [{ ...notes[0], released: true }] }
    const [invoice] = await withInvoiceCreditTotals(COMPANY, [{ id: INVOICE, currency: 'SEK' }])
    expect(plain(portalInvoiceDeductionSummary(invoice))).toBe('Avdragna kreditnotor: 500,00 kr · Att betala: 0,00 kr')
    expect(portalInvoiceDeductionLines(invoice).map(plain)).toEqual([
      'Avdrag kreditnota KR-000001 (faktura F-1001): −145,00 kr · frigjord, dras på en senare faktura',
    ])
  })

  it('utan avdrag visas ingen avdragsrad, och före v2 används v1 utan avdrag', async () => {
    rpc.rows[0] = { ...rpc.rows[0], credit_deducted_inc_vat: null, amount_to_pay_inc_vat: null, deducted_credit_notes: [] }
    const [withoutDeduction] = await withInvoiceCreditTotals(COMPANY, [{ id: INVOICE, currency: 'SEK' }])
    expect(withoutDeduction).toEqual({ id: INVOICE, currency: 'SEK', credited_amount: 0, remaining_amount: 500 })
    expect(portalInvoiceDeductionSummary(withoutDeduction)).toBeNull()
    rpc.v2Missing = true
    rpc.calls = []
    const [legacy] = await withInvoiceCreditTotals(COMPANY, [{ id: INVOICE, currency: 'SEK' }])
    expect(rpc.calls.map(call => call.name)).toEqual(['gridex_invoice_credit_totals_v2', 'gridex_invoice_credit_totals_v1', 'gridex_invoice_rebill_links_v1'])
    expect(legacy).toEqual({ id: INVOICE, currency: 'SEK', credited_amount: 0, remaining_amount: 500 })
  })

  it('personalens fakturavy läser avdragen bara när fakturan har ett sparat avdrag', async () => {
    expect(await readInvoiceReviewCreditDeduction(COMPANY, { id: INVOICE, amount_inc_vat: 500 })).toBeNull()
    expect(rpc.calls).toEqual([])
    expect(await readInvoiceReviewCreditDeduction(COMPANY, { id: INVOICE, amount_inc_vat: 500,
      credit_deducted_inc_vat: '355.00', amount_to_pay_inc_vat: '145.00' })).toEqual({
      deducted: 355, amountToPay: 145, notes: [
        { creditNumber: 'KR-000001', originalInvoiceNumber: 'F-1001', amountIncVat: 145, released: false },
        { creditNumber: 'KR-000002', originalInvoiceNumber: 'F-1001', amountIncVat: 210, released: false },
      ], credited: 0, maxCreditable: 500 })
    expect(rpc.calls[0].args).toEqual({ p_company_id: COMPANY, p_invoice_ids: [INVOICE] })
  })

  it('beloppet att betala är det sparade beloppet, annars fakturans eget belopp', () => {
    expect(invoiceAmountToPay({ amount_inc_vat: 500, amount_to_pay_inc_vat: '0.00' })).toBe(0)
    expect(invoiceAmountToPay({ amount_inc_vat: 500, amount_to_pay_inc_vat: null })).toBe(500)
  })

  it.each([
    ['fel kreditnummer', [{ ...notes[0], creditNumber: 'X-1' }]],
    ['negativt belopp', [{ ...notes[0], amountIncVat: '-145.00' }]],
    ['saknad frigörandeflagga', [{ ...notes[0], released: undefined }]],
  ])('läser inte en avdragslista med %s', (_case, value) => {
    expect(parseDeductedCreditNotes(value)).toEqual([])
  })
})
