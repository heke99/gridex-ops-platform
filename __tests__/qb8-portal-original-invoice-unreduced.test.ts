// finding: QB8-1, owner decision 2026-12-19
// The original invoice always shows its full amount to pay in the portal and the customer API: a credit
// note issued against it never reduces it. The credit is shown only on the next invoice where it is
// deducted (deduction lines and amount to pay). Payment matching keeps using the stored amount to pay.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const rpc = vi.hoisted(() => ({ calls: [] as Array<{ name: string; args: Row }>, rows: [] as Row[], v2Missing: false }))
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

import { withInvoiceCreditTotals } from '@/lib/customer-portal/invoiceCreditTotals'
import { portalInvoiceCreditLine, portalInvoiceDeductionLines } from '@/lib/customer-portal/format'
import { publicPortalInvoice } from '@/lib/customer-portal/publicDto'

const plain = (value: string | null) => value?.replace(/\u00a0|\u202f/g, ' ') ?? null
const COMPANY = '38200000-0000-4000-8000-000000000001'
const ORIGINAL = '38200000-0000-4000-8000-000000000020'
const NEXT = '38200000-0000-4000-8000-000000000021'

beforeEach(() => {
  rpc.calls = []
  rpc.v2Missing = false
  // The original (1000 kr) has a 200 kr credit note; it is deducted on the next invoice (500 kr, 300 kr to pay).
  rpc.rows = [
    { invoice_id: ORIGINAL, credited_amount_inc_vat: '200.00', remaining_amount_inc_vat: '800.00',
      credit_deducted_inc_vat: null, amount_to_pay_inc_vat: null, deducted_credit_notes: [] },
    { invoice_id: NEXT, credited_amount_inc_vat: '0.00', remaining_amount_inc_vat: '500.00',
      credit_deducted_inc_vat: '200.00', amount_to_pay_inc_vat: '300.00',
      deducted_credit_notes: [{ creditNumber: 'KR-000001', originalInvoiceNumber: 'F-1001', amountIncVat: '200.00', released: false }] },
  ]
})

describe('QB8-1 originalfakturan visar alltid hela beloppet att betala', () => {
  it('originalets kvar att betala minskas inte av en kreditnota mot den, och ingen kreditrad visas där', async () => {
    const [original, next] = await withInvoiceCreditTotals(COMPANY, [
      { id: ORIGINAL, amount_inc_vat: 1000, currency: 'SEK' },
      { id: NEXT, amount_inc_vat: 500, currency: 'SEK' },
    ])
    expect(rpc.calls).toEqual(['gridex_invoice_credit_totals_v2', 'gridex_invoice_rebill_links_v1'].map(name => ({ name,
      args: { p_company_id: COMPANY, p_invoice_ids: [ORIGINAL, NEXT] } })))
    expect(original).toMatchObject({ amount_inc_vat: 1000, remaining_amount: 1000 })
    expect(original).not.toHaveProperty('amount_to_pay')
    expect(portalInvoiceCreditLine(original)).toBeNull()
    expect(portalInvoiceDeductionLines(original)).toEqual([])
    // Krediten visas bara på nästa faktura, där den dras av.
    expect(next).toMatchObject({ amount_inc_vat: 500, remaining_amount: 300, credit_deducted_amount: 200, amount_to_pay: 300 })
    expect(plain(portalInvoiceCreditLine(next))).toBe('Avdragna kreditnotor: 200,00 kr · Att betala: 300,00 kr')
    expect(portalInvoiceDeductionLines(next).map(plain)).toEqual(['Avdrag kreditnota KR-000001 (faktura F-1001): −200,00 kr'])
  })

  it('kund-API:t får samma värden: originalets remaining_amount är hela beloppet', async () => {
    const [original, next] = await withInvoiceCreditTotals(COMPANY, [
      { id: ORIGINAL, amount_inc_vat: 1000, currency: 'SEK', status: 'sent' },
      { id: NEXT, amount_inc_vat: 500, currency: 'SEK', status: 'sent' },
    ])
    expect(publicPortalInvoice(COMPANY, original)).toMatchObject({ amount_inc_vat: 1000, remaining_amount: 1000 })
    expect(publicPortalInvoice(COMPANY, next)).toMatchObject({ amount_inc_vat: 500, remaining_amount: 300 })
  })

  it('en helt krediterad originalfaktura visar fortfarande sitt belopp, även när raden läses utan totalbelopp', async () => {
    rpc.rows[0] = { ...rpc.rows[0], credited_amount_inc_vat: '1000.00', remaining_amount_inc_vat: '0.00' }
    const [original] = await withInvoiceCreditTotals(COMPANY, [{ id: ORIGINAL, currency: 'SEK' }])
    expect(original).toMatchObject({ credited_amount: 1000, remaining_amount: 1000 })
    expect(portalInvoiceCreditLine(original)).toBeNull()
  })

  it('före v2 (v1-läsningen) gäller samma regel, och okända fakturor får null', async () => {
    rpc.v2Missing = true
    rpc.rows = [{ invoice_id: ORIGINAL, credited_amount_inc_vat: '200.00', remaining_amount_inc_vat: '800.00' }]
    const [original, unknown] = await withInvoiceCreditTotals(COMPANY, [
      { id: ORIGINAL, amount_inc_vat: 1000 }, { id: NEXT, amount_inc_vat: 500 },
    ])
    expect(rpc.calls.map(call => call.name)).toEqual(['gridex_invoice_credit_totals_v2', 'gridex_invoice_credit_totals_v1', 'gridex_invoice_rebill_links_v1'])
    expect(original).toMatchObject({ credited_amount: 200, remaining_amount: 1000 })
    expect(unknown).toMatchObject({ credited_amount: null, remaining_amount: null })
  })
})
