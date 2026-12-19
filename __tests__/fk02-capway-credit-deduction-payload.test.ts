// masterplan: FK-02 (C3), owner decision B1d 2026-12-19
// finding: QB6-5 (zero amount to pay is sent)
import { describe, expect, it } from 'vitest'
import { syntheticCapwaySeller } from './helpers/capwaySellerFixture'
import { buildCapwayInvoicePayload } from '@/lib/integrations/billing/capway/payloadBuilder'
import { parseCapwayCreditDeductions, type CapwayCreditDeduction } from '@/lib/integrations/billing/capway/creditDeductions'
import type { CapwayConnectionConfig } from '@/lib/integrations/billing/capway/types'

const config: CapwayConnectionConfig = {
  companyId: 'synthetic-company', environment: 'test', provider: 'capway_aptic', baseUrl: 'http://127.0.0.1',
  authMode: 'apikey', defaultService: 'synthetic-service', defaultFinancingMode: 'invoice_service',
}
const noteId = 'a2000000-0000-4000-8000-000000000001'
const originalId = 'a2000000-0000-4000-8000-000000000002'
const rawNote = {
  creditNoteId: noteId, creditNumber: 'KR-000007', originalInvoiceId: originalId, originalInvoiceNumber: 'F-1001',
  amountExVat: '-120.00', vatAmount: '-25.00', amountIncVat: '-145.00',
  rows: [
    { rowReference: 'KR-000007-1', vatRate: '0', amountExVat: '-20.00', vatAmount: '0.00' },
    { rowReference: 'KR-000007-2', vatRate: '0.25', amountExVat: '-100.00', vatAmount: '-25.00' },
  ],
}

function build(creditDeductions: CapwayCreditDeduction[], total = 500.01, net = 400, vat = 100) {
  return buildCapwayInvoicePayload({
    config, seller: syntheticCapwaySeller, customer: { id: 'synthetic-customer' }, underlay: { price_area: 'SE3' },
    pricingRun: { id: 'synthetic-pricing-run', total_inc_vat: total },
    invoiceDate: '2026-12-19T12:00:00.000Z', dueDate: '2027-01-28T12:00:00.000Z',
    pricingLines: [{ id: 'line-1', description: 'Energi', amount_ex_vat: net, vat_rate: 0.25, vat_amount: vat, amount_inc_vat: net + vat }],
    delivery: { recipient: 'Kund', email: 'kund@example.invalid', reference: null, street: 'Kundgatan 1', postalCode: '11122',
      city: 'Stockholm', country: 'SE', channelCode: 'Email' },
    creditDeductions,
  }).debts[0]
}

describe('FK-02 kreditnotans avdrag i Capway-fakturan', () => {
  it('lägger en negativ rad per kreditnota och momssats och räknar in avdraget i skuldens summor', () => {
    const debt = build(parseCapwayCreditDeductions([rawNote]))
    expect(debt.debtRows?.slice(1)).toEqual([
      expect.objectContaining({ rowReference: 'KR-000007-1', itemReference: 'credit_note', itemCount: 1, itemNetAmount: -20,
        rowPrincipalAmount: -20, includingVAT: false, vatAmount: 0, vatCode: 'SE0',
        description: 'Avdrag kreditnota KR-000007 för faktura F-1001' }),
      expect.objectContaining({ rowReference: 'KR-000007-2', itemNetAmount: -100, rowPrincipalAmount: -100, vatAmount: -25, vatCode: 'SE25' }),
    ])
    // Skulden är fakturans 400 + 100 minus avdraget 120 + 25; fakturans egen öresavrundning består.
    expect(debt).toMatchObject({ originalPrincipal: 280, originalVat: 75, rounding: 0.01, debtPrincipalType: 1 })
    const rows = debt.debtRows ?? []
    expect(rows.reduce((sum, row) => sum + Number(row.rowPrincipalAmount), 0)).toBe(debt.originalPrincipal)
  })

  it('utan avdrag är skulden oförändrad', () => {
    expect(build([])).toMatchObject({ originalPrincipal: 400, originalVat: 100, rounding: 0.01 })
    expect(build([]).debtRows).toHaveLength(1)
  })

  // QB6-5 (ägarbeslut 2026-12-19): en faktura som blir 0 kr skickas som besked; ett avdrag större än fakturan stoppas.
  it('skickar en faktura med 0 kr att betala som en fordran, men stoppar ett avdrag större än fakturan', () => {
    const debt = build(parseCapwayCreditDeductions([rawNote]), 145, 116, 29)
    expect(debt).toMatchObject({ originalPrincipal: -4, originalVat: 4, rounding: 0, debtPrincipalType: 1 })
    expect(() => build(parseCapwayCreditDeductions([rawNote]), 144.99, 116, 28.99)).toThrow(/avdrag är större än fakturans belopp/)
  })

  it.each([
    ['radsumman stämmer inte med kreditnotan', { ...rawNote, amountIncVat: '-144.00' }],
    ['positivt belopp', { ...rawNote, amountIncVat: '145.00' }],
    ['radreferens från en annan kreditnota', { ...rawNote, rows: [{ ...rawNote.rows[0], rowReference: 'KR-000008-1' }] }],
    ['saknade rader', { ...rawNote, rows: [] }],
    ['belopp med fler än två decimaler', { ...rawNote, rows: [{ ...rawNote.rows[0], amountExVat: '-20.001' }] }],
  ])('läser inte en avdragslista med %s', (_case, note) => {
    expect(() => parseCapwayCreditDeductions([note])).toThrow(/kreditnotornas avdrag kunde inte läsas/)
  })

  it('läser inte samma kreditnota två gånger', () => {
    expect(() => parseCapwayCreditDeductions([rawNote, rawNote])).toThrow(/kreditnotornas avdrag kunde inte läsas/)
  })
})
