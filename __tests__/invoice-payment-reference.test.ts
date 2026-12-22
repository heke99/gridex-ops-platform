// FK-10 N4 / N31: the payment reference in the invoice file follows the company's own saved choice.
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/billing/invoiceApprovedDispatch', () => ({ approval: () => ({}), assertItemStillReady: vi.fn(), loadItemContext: vi.fn() }))
import { buildInvoiceFileRow, renderInvoiceFile } from '@/lib/billing/invoiceFileExport'
import { ocrFromInvoiceNumber } from '@/lib/billing/invoicePaymentReference'
import { renderNordfinInvoiceXml } from '@/lib/billing/nordfinInvoiceXml'

const row = (profile: Record<string, unknown> | null, options: { source?: string; number?: string | null; provider?: 'nordfin' | 'file_export'; settlement?: string } = {}) => buildInvoiceFileRow({
  item: { id: '11111111-1111-4111-8111-111111111111', amount_ex_vat: 100, vat_amount: 25, amount_inc_vat: 125, total_kwh: 10 },
  invoice: { invoice_number: options.number === undefined ? 'F-7992739871' : options.number, invoice_reference: 'REF-1' },
  customer: { full_name: 'Test Testkund', customer_type: 'private' },
  underlay: { settlement_type: options.settlement ?? null, source_system: options.source ?? 'normalized_metering_values', ...(profile ? { billing_configuration_snapshot: { invoice_profile: profile } } : {}) },
  lines: [{ description: 'Elhandel', amount_ex_vat: 100, vat_amount: 25, amount_inc_vat: 125, vat_rate: 0.25 }],
  legacyItem: null, billingMonth: '2026-10', now: new Date('2026-11-02T10:00:00Z'), provider: options.provider ?? 'nordfin', nordfinClientId: '48',
})
const ocr = { ocrPolicy: 'invoice_number', paymentReferencePolicy: 'ocr' }

describe('the payment reference', () => {
  it('is an OCR number with check digit when the company makes it from the invoice number', () => {
    // 79927398713 is the textbook modulus 10 number.
    expect(ocrFromInvoiceNumber('7992739871')).toBe('79927398713')
    expect(renderNordfinInvoiceXml([row(ocr)])).toContain('<PaymentReference>79927398713</PaymentReference>')
    for (const useless of ['ABC', '000', '1'.repeat(25)]) expect(ocrFromInvoiceNumber(useless)).toBeNull()
  })
  it('is the invoice number itself when the customer states it', () => {
    expect(renderNordfinInvoiceXml([row({ ocrPolicy: 'provider', paymentReferencePolicy: 'invoice_number' })])).toContain('<PaymentReference>F-7992739871</PaymentReference>')
  })
  it('stays empty when the partner makes the OCR, when nothing is saved, without a number and on a credit', () => {
    for (const value of [row({ ocrPolicy: 'provider', paymentReferencePolicy: 'ocr' }), row(null), row(ocr, { number: null, provider: 'file_export' }), row(ocr, { settlement: 'credit_invoice' })]) {
      expect(value).not.toHaveProperty('payment_reference')
      expect(renderNordfinInvoiceXml([value])).toContain('<PaymentReference />')
    }
  })
  it('is in the neutral file and its table formats, which are unchanged without one', () => {
    const file = (value: ReturnType<typeof row>) => String(renderInvoiceFile({ id: 'a'.repeat(8), billing_month: '2026-10', rows: [value], rows_sha256: '', created_at: '' }, 'csv').body)
    expect(file(row(ocr, { provider: 'file_export' }))).toMatch(/;Betalningsreferens\r\n.*;79927398713\r\n/)
    expect(file(row(null, { provider: 'file_export' }))).not.toContain('Betalningsreferens')
  })
})

describe('N26: estimated consumption in the export', () => {
  const csv = (...rows: ReturnType<typeof row>[]) => String(renderInvoiceFile({ id: 'a'.repeat(8), billing_month: '2026-10', rows, rows_sha256: '', created_at: '' }, 'csv').body)
  it('is a column of its own when the file has an estimated invoice, and named in the XML', () => {
    const estimated = row(null, { source: 'consumption_estimate' }), partly = row(null, { source: 'normalized_metering_values+consumption_estimate' })
    expect(csv(estimated, partly, row(null))).toMatch(/;Uppskattad förbrukning\r\n.*;Ja, preliminär faktura\r\n.*;Delvis, preliminär faktura\r\n.*;Nej\r\n/)
    expect(csv(row(null))).not.toContain('Uppskattad')
    expect(renderNordfinInvoiceXml([estimated, partly])).toMatch(/<ConsumptionBasis>ESTIMATED<[\s\S]*<ConsumptionBasis>MEASURED_WITH_ESTIMATE</)
  })
})
