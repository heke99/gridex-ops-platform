// N18 / FK-07 (6): regulated price terms, order and öre/kWh for consumers (EIFS 2024:2 4 kap. 1 §), without changing amounts
import { describe, expect, it, vi } from 'vitest'
import { consumerPriceLines, describedWithTerm, orePerKwh } from '@/lib/billing/consumerPriceDisplay'
import { invoiceApprovalSnapshotSha256, type InvoiceApprovalSnapshot } from '@/lib/billing/invoiceApprovalSnapshot'
import { buildInvoiceCopyLines } from '@/lib/billing/invoiceCopyPdf'
import { portalInvoiceIsConsumer } from '@/lib/billing/portalInvoiceLegalInformation'

vi.mock('server-only', () => ({}))
const line = (line_type: string, description: string, unit_price: number, unit = 'kWh', metadata = {}) =>
  ({ line_type, description, unit, unit_price, quantity: 100, amount_ex_vat: 40, vat_amount: 10, amount_inc_vat: 50, vat_rate: 0.25, metadata })
const lines = [
  line('campaign_discount', 'Välkomstrabatt', -0.01), line('fixed_monthly_fee', 'Månadsavgift', 39, 'st'), line('markup_ore_per_kwh', 'Påslag', 0.0525),
  line('elcertificate_fee', 'Elcertifikat', 0.004), line('base_price', 'Medelspotpris (100 %)', 0.47251, 'kWh', { source_type: 'spot', invoice_price_label: 'Medelspotpris' }),
]

describe('consumer price display', () => {
  it('uses the regulated terms and order; unnamed lines keep their text and come last', () => {
    expect(consumerPriceLines(lines).map(row => describedWithTerm(row.term, row.line.description)))
      .toEqual(['Medelspotpris (100 %)', 'Rörliga kostnader: Elcertifikat', 'Fasta påslag: Påslag', 'Fast avgift: Månadsavgift', 'Välkomstrabatt'])
    expect(consumerPriceLines([line('fixed_monthly_fee', 'x', 1), line('base_price', 'Fast', 1, 'kWh', { source_type: 'fixed' })]).map(row => row.term)).toEqual(['Fast elpris', 'Fast avgift'])
  })
  it.each([[0.47251, 'kWh', 'SEK', '47,251 öre/kWh'], [-0.01, 'kWh', 'SEK', '-1 öre/kWh'], [39, 'st', 'SEK', null], [0.4, 'kWh', 'EUR', null], [null, 'kWh', 'SEK', null]] as const)(
    'shows %s %s %s as %s', (unit_price, unit, currency, expected) => { expect(orePerKwh({ unit_price, unit }, currency)).toBe(expected) })

  const copy = (customerType: string, legal: boolean) => {
    const snapshot = { schema: 'gridex_invoice_approval_snapshot_v1', customer: { id: 'k', customer_type: customerType }, site: null, metering_point: null, contract: null, distribution: null,
      payment_terms: { payment_days: 30, basis: 'company_settings' },
      ...(legal ? { legal_information: { schema: 'gridex_invoice_legal_information_v1', regulation: 'ellagen_2023_242', page_url: 'https://x.invalid/fakturainformation/a', lines: [{ label: 'A', text: 'B' }] } } : {}) } as unknown as InvoiceApprovalSnapshot
    const metadata = { approval: { invoice_snapshot: snapshot, invoice_snapshot_sha256: invoiceApprovalSnapshotSha256(snapshot) } }
    const text = buildInvoiceCopyLines({ invoice: { invoice_number: 'F', currency: 'SEK', issued_at: '2026-12-22', due_date: '2027-01-28', amount_ex_vat: 200, vat_amount: 50, amount_inc_vat: 250, metadata }, lines,
      seller: { legalName: 'T AB', orgNumber: null, vatNumber: null, addressLines: [], fTaxApproved: null, supportEmail: null } }).map(row => row.text)
    return { text: text.filter(row => row.includes('exkl. moms (')), metadata }
  }
  it('prints them on a new consumer invoice only', () => {
    expect(copy('private', true).text[0]).toBe('Medelspotpris (100 %): 40,00 kr exkl. moms (100 kWh, à 47,251 öre/kWh, moms 25 %)')
    for (const unchanged of [copy('business', true), copy('private', false)]) {
      expect(unchanged.text[0]).toMatch(/^Välkomstrabatt/)
      expect(unchanged.text.join()).not.toContain('öre/kWh')
    }
  })
  it('reads the customer kind from the frozen invoice', () => {
    expect([copy('private', true).metadata, copy('business', true).metadata, {}].map(metadata => portalInvoiceIsConsumer({ metadata }))).toEqual([true, false, false])
  })
})
