// finding: QB21 (owner decision 2026-12-20) — Nordfin files deduct credit notes; plain decimals in Nordfin XML
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/billing/invoiceApprovedDispatch', () => ({
  approval: () => ({}),
  assertItemStillReady: vi.fn(),
  loadItemContext: vi.fn(),
  updateLegacyProjection: vi.fn(),
}))
import { invoiceFileCreditKey, invoiceFileCreditSection, renderInvoiceFile, type InvoiceFileRow } from '@/lib/billing/invoiceFileExport'
import { renderNordfinInvoiceXml } from '@/lib/billing/nordfinInvoiceXml'

function row(overrides: Partial<InvoiceFileRow> = {}): InvoiceFileRow {
  return {
    invoice_export_item_id: '11111111-1111-4111-8111-111111111111', invoice_number: '261000762', customer_number: '31882',
    customer_name: 'Test Testkund', customer_type: 'private', identity_number: null, recipient: null, email: null,
    reference: null, street: 'Testgatan 37', postal_code: '163 54', city: 'Spånga', country: 'SE', billing_month: '2026-12',
    period_start: '2026-11-01', period_end: '2026-11-30', price_area: 'SE3', kwh: 400, amount_ex_vat: 400, vat_amount: 100,
    amount_inc_vat: 500, currency: 'SEK', invoice_date: '2026-12-01', due_date: '2026-12-28',
    lines: [{ description: 'Elpris', quantity: 400, unit: 'kWh', unit_price_ex_vat: 1, amount_ex_vat: 400, vat_rate: 0.25,
      vat_amount: 100, amount_inc_vat: 500 }],
    electricity: null, nordfin_client_id: '48', ...overrides,
  }
}

// What gridex_invoice_file_credit_deductions_v2 derives for a 500 kr invoice: KR-000001 whole (two VAT rates),
// KR-000002 partly (355 of 375 kr), so 0 kr is left to pay and 20 kr waits for the next invoice.
const derived = [
  { creditNoteId: '33000000-0000-4000-8000-00000000003c', creditNumber: 'KR-000001', originalInvoiceId: '33000000-0000-4000-8000-000000000014',
    originalInvoiceNumber: 'F-0020', amountExVat: '-120.00', vatAmount: '-25.00', amountIncVat: '-145.00',
    rows: [{ rowReference: 'KR-000001-1', vatRate: '0', amountExVat: '-20.00', vatAmount: '0.00' },
      { rowReference: 'KR-000001-2', vatRate: '0.25', amountExVat: '-100.00', vatAmount: '-25.00' }] },
  { creditNoteId: '33000000-0000-4000-8000-00000000003d', creditNumber: 'KR-000002', originalInvoiceId: '33000000-0000-4000-8000-000000000014',
    originalInvoiceNumber: 'F-0020', amountExVat: '-284.00', vatAmount: '-71.00', amountIncVat: '-355.00',
    rows: [{ rowReference: 'KR-000002-1', vatRate: '0.25', amountExVat: '-284.00', vatAmount: '-71.00' }] },
]

function tag(xml: string, name: string) {
  return [...xml.matchAll(new RegExp(`<${name}>([^<]*)</${name}>`, 'g'))].map(match => match[1])
}

describe('QB21 Nordfin XML with deducted credit notes', () => {
  it('keeps the invoice amount, sets the remaining amount to pay and lists one negative row per credit row', () => {
    const xml = renderNordfinInvoiceXml([row(invoiceFileCreditSection(derived, 500))])
    expect(tag(xml, 'InvoiceAmount')).toEqual(['500.00'])
    expect(tag(xml, 'AmountExclVat')).toEqual(['400.00'])
    expect(tag(xml, 'InvoiceVATAmount')).toEqual(['100.00'])
    expect(tag(xml, 'RemainingAmount')).toEqual(['0.00'])
    expect(tag(xml, 'Description')).toEqual(['Elpris', 'Avdrag kreditnota KR-000001 för faktura F-0020',
      'Avdrag kreditnota KR-000001 för faktura F-0020', 'Avdrag kreditnota KR-000002 för faktura F-0020'])
    expect(tag(xml, 'LineType')).toEqual(['CREDIT_NOTE', 'CREDIT_NOTE', 'CREDIT_NOTE'])
    expect(tag(xml, 'Amount')).toEqual(['400.00', '-20.00', '-100.00', '-284.00'])
    expect(tag(xml, 'Vat')).toEqual(['25.000000', '0.000000', '25.000000', '25.000000'])
    expect(tag(xml, 'Total')).toEqual(['500.00', '-20.00', '-125.00', '-355.00'])
    // The invoice's own rows plus the credit rows give exactly the amount to pay.
    const totalOre = tag(xml, 'Total').reduce((sum, value) => sum + Math.round(Number(value) * 100), 0)
    expect(totalOre).toBe(0)
  })

  it('carries a partial deduction: the rest is to pay and the original amounts are unchanged', () => {
    const partial = [{ ...derived[1], amountExVat: '-16.00', vatAmount: '-4.00', amountIncVat: '-20.00',
      rows: [{ rowReference: 'KR-000002-1', vatRate: '0.25', amountExVat: '-16.00', vatAmount: '-4.00' }] }]
    const section = invoiceFileCreditSection(partial, 500)
    expect(section).toMatchObject({ credit_deducted_inc_vat: 20, amount_to_pay_inc_vat: 480 })
    const xml = renderNordfinInvoiceXml([row(section)])
    expect(tag(xml, 'InvoiceAmount')).toEqual(['500.00'])
    expect(tag(xml, 'RemainingAmount')).toEqual(['480.00'])
    expect(tag(xml, 'Total')).toEqual(['500.00', '-20.00'])
  })

  it('renders an invoice without a deduction as before', () => {
    const plainXml = renderNordfinInvoiceXml([row()])
    expect(renderNordfinInvoiceXml([row({ credit_deductions: [] })])).toBe(plainXml)
    expect(tag(plainXml, 'RemainingAmount')).toEqual(['500.00'])
    expect(plainXml).not.toContain('CREDIT_NOTE')
  })

  it('shows the deduction in the Nordfin file\'s review CSV too', () => {
    const csv = renderInvoiceFile({ id: '00000000-0000-4000-8000-000000000001', billing_month: '2026-12',
      rows: [row(invoiceFileCreditSection(derived, 500))], rows_sha256: 'a'.repeat(64), created_at: '2026-12-01T00:00:00Z' }, 'csv').body as string
    const [header, line] = csv.replace('\ufeff', '').trim().split('\r\n')
    expect(header.endsWith(';Avdragna kreditnotor;Kreditnotor;Att betala')).toBe(true)
    expect(line.endsWith(';500;KR-000001 (faktura F-0020) -145.00, KR-000002 (faktura F-0020) -355.00;0')).toBe(true)
  })
})

describe('QB21 plain decimals in Nordfin XML', () => {
  const tiny = row({
    lines: [{ description: 'Liten rad', quantity: 0.0000001, unit: 'kWh', unit_price_ex_vat: 0.00000025, amount_ex_vat: 0,
      vat_rate: 0.25, vat_amount: 0, amount_inc_vat: 0 }],
    electricity: { invoice_type: 'debit', consumption_basis: 'measured', reconciliation: null, facility_count: 0, facilities: [],
      average_price_ore_per_kwh: null, contract: { name: 'A', number: 'K-1', type: 'fixed', start_date: '2026-01-01', binding_months: 12,
        binding_end_date: '2026-12-31', binding_months_remaining: 1, notice_months: 1, auto_renew: false,
        fixed_price_ore_per_kwh: 0.0000003, spot_markup_ore_per_kwh: 1e21, monthly_fee_sek: null } },
  })

  it('never writes a number in exponent form', () => {
    const xml = renderNordfinInvoiceXml([tiny])
    expect(tag(xml, 'Quantity')).toEqual(['0.0000001'])
    expect(tag(xml, 'UnitPrice')).toEqual(['0.00000025'])
    expect(tag(xml, 'FixedPriceOrePerKwh')).toEqual(['0.0000003'])
    expect(tag(xml, 'SpotMarkupOrePerKwh')).toEqual(['1000000000000000000000'])
    expect(xml).not.toMatch(/\de[-+]?\d/i)
  })

  it('keeps the historical form when replaying an already exported legacy file', () => {
    const xml = renderNordfinInvoiceXml([tiny], { legacyReplay: true })
    expect(tag(xml, 'Quantity')).toEqual(['1e-7'])
    expect(tag(xml, 'UnitPrice')).toEqual(['2.5e-7'])
  })
})

describe('QB21 one deduction per customer and contract in a file', () => {
  it('keys the deduction by customer and contract, falling back to the older contract column', () => {
    expect(invoiceFileCreditKey({ customer_id: 'c1', customer_contract_id: 'k1', contract_id: 'k0' })).toBe('c1:k1')
    expect(invoiceFileCreditKey({ customer_id: 'c1', customer_contract_id: null, contract_id: 'k0' })).toBe('c1:k0')
    expect(invoiceFileCreditKey({ customer_id: 'c1' })).toBeNull()
  })
})
