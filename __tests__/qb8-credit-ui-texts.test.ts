// finding: QB8-1, QB8-2, QB8-3, owner decisions 2026-12-19
// Every view that shows credit notes, deductions and amounts to pay words them through one shared helper
// (lib/billing/creditDisplay): the portal list/detail, the staff invoice view, the customer card's credit
// view and the credit route's refusal when the cap applies.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import InvoiceCreditDeductionRows from '@/components/admin/billing/InvoiceCreditDeductionRows'
import { CustomerPendingCreditView } from '@/components/admin/customers/CustomerPendingCreditCard'
import PortalInvoiceCreditDeduction from '@/app/portal/fakturor/_components/PortalInvoiceCreditDeduction'
import {
  creditCapExceededMessage,
  creditDeductionLineText,
  creditDeductionSummaryText,
  creditableRemainingText,
  invoiceAmountDue,
  pendingCreditStatusText,
} from '@/lib/billing/creditDisplay'
import { portalInvoiceCreditLine, portalInvoiceDeductionLines } from '@/lib/customer-portal/format'

const plain = (value: string | null) => value?.replace(/\u00a0|\u202f/g, ' ') ?? null
const notes = [
  { creditNumber: 'KR-000001', originalInvoiceNumber: 'F-1001', amountIncVat: 145, released: false },
  { creditNumber: 'KR-000002', originalInvoiceNumber: 'F-1001', amountIncVat: 55, released: true },
]
const original = { amount_inc_vat: 1000, remaining_amount: 1000, credited_amount: 200, currency: 'SEK' }
const next = { amount_inc_vat: 500, remaining_amount: 300, credited_amount: 0, credit_deducted_amount: 200, amount_to_pay: 300,
  deducted_credit_notes: notes, currency: 'SEK' }

describe('QB8 gemensamma texter för kredit, avdrag och att betala', () => {
  it('ordar avdrag, att betala och taket likadant överallt', () => {
    expect(plain(creditDeductionLineText(notes[0]))).toBe('Avdrag kreditnota KR-000001 (faktura F-1001): −145,00 kr')
    expect(plain(creditDeductionLineText(notes[1]))).toBe(
      'Avdrag kreditnota KR-000002 (faktura F-1001): −55,00 kr · frigjord, dras på en senare faktura')
    expect(plain(creditDeductionSummaryText(200, 300))).toBe('Avdragna kreditnotor: 200,00 kr · Att betala: 300,00 kr')
    expect(creditDeductionSummaryText(0, 300)).toBeNull()
    expect(creditDeductionSummaryText(null, null)).toBeNull()
    expect(plain(creditCapExceededMessage(250))).toBe(
      'Krediten överstiger beloppet kunden debiterades på fakturan efter avdragna kreditnotor. Högst 250,00 kr kan krediteras.')
    expect(creditCapExceededMessage(0)).toMatch(/Inget mer kan krediteras på fakturan\.$/)
    expect(creditCapExceededMessage(null)).toBe('Krediten överstiger beloppet kunden debiterades på fakturan efter avdragna kreditnotor.')
    expect(plain(creditableRemainingText(250))).toBe(
      'Högst 250,00 kr kan krediteras (beloppet att betala efter avdragna kreditnotor, minus redan krediterat).')
    expect(pendingCreditStatusText({ remainingIncVat: 20, deductedIncVat: 355, deductible: true }))
      .toBe('Delvis avdragen, resten dras på nästa faktura')
  })

  it('att betala är originalets hela belopp och nästa fakturas belopp efter avdrag', () => {
    expect(invoiceAmountDue(original)).toBe(1000)
    expect(invoiceAmountDue(next)).toBe(300)
    expect(invoiceAmountDue({ amount_inc_vat: 500 })).toBe(500)
    expect(invoiceAmountDue({ amount_inc_vat: 500, amount_to_pay: 0 })).toBe(0)
  })

  it('portalens fakturalista och detaljsida visar krediten bara på fakturan där den dras av', () => {
    expect(PortalInvoiceCreditDeduction({ invoice: original })).toBeNull()
    expect(portalInvoiceCreditLine(original)).toBeNull()
    const html = plain(renderToStaticMarkup(createElement(PortalInvoiceCreditDeduction, { invoice: next })))
    expect(html).toContain('<div>Avdrag kreditnota KR-000001 (faktura F-1001): −145,00 kr</div>')
    expect(html).toContain('<div>Avdragna kreditnotor: 200,00 kr · Att betala: 300,00 kr</div>')
    expect(html).not.toMatch(/Krediterat|Kvar att betala/)
    // Detaljsidans kreditrad (portalInvoiceCreditLine) är samma sammanfattning.
    expect(plain(portalInvoiceCreditLine(next))).toBe('Avdragna kreditnotor: 200,00 kr · Att betala: 300,00 kr')
    expect(portalInvoiceDeductionLines(next)).toEqual(notes.map(note => creditDeductionLineText(note, 'SEK')))
  })

  it('personalens fakturavy visar samma avdrag, beloppet att betala och det som högst kan krediteras', () => {
    const table = (rows: ReturnType<typeof createElement>) => plain(renderToStaticMarkup(
      createElement('table', null, createElement('tfoot', null, rows))))
    const html = table(createElement(InvoiceCreditDeductionRows, { deduction: {
      deducted: 200, amountToPay: 300, notes, credited: 50, maxCreditable: 250 } }))
    expect(html).toContain('<td class="px-5 py-2" colSpan="5">Avdrag kreditnota KR-000001 (faktura F-1001)</td>')
    expect(html).toContain('−145,00 kr')
    expect(html).toContain('Avdrag kreditnota KR-000002 (faktura F-1001) · frigjord, dras på en senare faktura')
    expect(html).toMatch(/data-testid="invoice-amount-to-pay"><td[^>]*>Att betala \(avdragna kreditnotor 200,00 kr\)<\/td><td[^>]*>300,00 kr</)
    expect(html).toContain('Högst 250,00 kr kan krediteras (beloppet att betala efter avdragna kreditnotor, minus redan krediterat).')
    // Utan känd kredit visas inget tak, och utan avdrag inga rader alls.
    expect(table(createElement(InvoiceCreditDeductionRows, { deduction: { deducted: 200, amountToPay: 300, notes, maxCreditable: null } })))
      .not.toContain('invoice-max-creditable')
    expect(InvoiceCreditDeductionRows({ deduction: null })).toBeNull()
  })

  it('kundkortets kreditvy använder samma rubriker och statusar', () => {
    const html = plain(renderToStaticMarkup(createElement(CustomerPendingCreditView, { state: { kind: 'ready', balance: {
      pendingIncVat: 20, notes: [{ creditNoteId: 'n', creditNumber: 'KR-000002', issuedAt: '2026-12-02T10:00:00Z',
        originalInvoiceId: 'o', originalInvoiceNumber: 'F-1001', noteAmountIncVat: 375, deductedIncVat: 355, remainingIncVat: 20,
        deductible: true, deductionState: 'automatic', approval: null, approvalWithdrawable: true, allocations: [] }] } } })))
    expect(html).toContain('Kredit till nästa faktura')
    expect(html).toContain('>Kvarstående att dra av</th>')
    expect(html).toContain(pendingCreditStatusText({ remainingIncVat: 20, deductedIncVat: 355, deductible: true }))
  })
})
