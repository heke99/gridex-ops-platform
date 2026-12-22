// N18 / FK-07 (6): regulated price terms, order and öre/kWh for consumers (EIFS 2024:2 4 kap. 1 §), without changing amounts
import { describe, expect, it, vi } from 'vitest'
import { consumerPriceLines, describedWithTerm, orePerKwh } from '@/lib/billing/consumerPriceDisplay'
import { invoiceApprovalSnapshotSha256, type InvoiceApprovalSnapshot } from '@/lib/billing/invoiceApprovalSnapshot'
import { buildInvoiceCopyLines } from '@/lib/billing/invoiceCopyPdf'
import { buildInvoiceFileRow } from '@/lib/billing/invoiceFileExport'
import { portalInvoiceIsConsumer } from '@/lib/billing/portalInvoiceLegalInformation'
import { buildCapwayInvoicePayload } from '@/lib/integrations/billing/capway/payloadBuilder'
import { syntheticCapwaySeller } from './helpers/capwaySellerFixture'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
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
  it('keeps an energy price without a term before the fees', () => {
    expect(consumerPriceLines([line('fixed_monthly_fee', 'Avgift', 1), line('base_price', 'Portföljpris', 1, 'kWh', { source_type: 'portfolio' })]).map(row => row.line.description)).toEqual(['Portföljpris', 'Avgift'])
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

  describe('rows printed by another party', () => {
    const wanted = ['Medelspotpris (100 %)', 'Rörliga kostnader: Elcertifikat', 'Fasta påslag: Påslag', 'Fast avgift: Månadsavgift', 'Välkomstrabatt']
    const stored = lines.map(row => row.description)
    const capway = (customer_type: string) => buildCapwayInvoicePayload({
      config: { companyId: 'c', environment: 'test', provider: 'capway_aptic', baseUrl: 'http://127.0.0.1', authMode: 'apikey', defaultService: 's', defaultFinancingMode: 'invoice_service' },
      seller: syntheticCapwaySeller, customer: { id: 'k', customer_type }, underlay: { price_area: 'SE3' }, pricingRun: { id: 'r', total_inc_vat: 250 },
      invoiceDate: '2026-12-01T00:00:00.000Z', dueDate: '2026-12-28T00:00:00.000Z', pricingLines: lines,
      delivery: { recipient: 'Kund', email: 'kund@example.invalid', reference: null, street: 'Gatan 1', postalCode: '11122', city: 'Ort', country: 'SE', channelCode: 'Email' },
    }).debts[0]
    const file = (customer_type: string) => buildInvoiceFileRow({
      item: { id: 'i', amount_ex_vat: 200, vat_amount: 50, amount_inc_vat: 250, invoice_number: 'F-1' }, invoice: { customer_id: 'k', invoice_reference: 'R-1', invoice_number: 'F-1' },
      customer: { customer_type, full_name: 'Kund' }, underlay: {}, lines, site: null, meteringPoint: null, contract: null, legacyItem: null, billingMonth: '2026-11', now: new Date('2026-12-01T08:00:00Z'),
    } as never).lines

    it('use the regulated terms and order for a consumer, in Capway and in the invoice file', () => {
      expect(capway('private').debtRows?.map(row => row.description?.split(' · ')[0])).toEqual(wanted)
      expect(file('private').map(row => row.description)).toEqual(wanted)
    })
    it('keep the stored text for a business, and the amounts for everyone', () => {
      expect(capway('business').debtRows?.map(row => row.description?.split(' · ')[0])).toEqual(stored)
      expect(file('business').map(row => row.description)).toEqual(stored)
      expect(capway('private')).toMatchObject({ originalPrincipal: 200, originalVat: 50 })
      expect(file('private').reduce((sum, row) => sum + row.amount_ex_vat, 0)).toBe(200)
    })
  })
})
