// A manual compensation at 0 % VAT and a fee at 25 % follow the invoice to its copy, its file, Nordfin and Capway, on the öre
import { describe, expect, it, vi } from 'vitest'
import { syntheticCapwaySeller } from './helpers/capwaySellerFixture'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/billing/invoiceApprovedDispatch', () => ({ approval: () => ({}), assertItemStillReady: vi.fn(), loadItemContext: vi.fn(), updateLegacyProjection: vi.fn() }))
import { buildInvoiceCopyLines } from '@/lib/billing/invoiceCopyPdf'
import { buildInvoiceFileRow, renderInvoiceFile } from '@/lib/billing/invoiceFileExport'
import { renderNordfinInvoiceXml } from '@/lib/billing/nordfinInvoiceXml'
import { buildCapwayInvoicePayload } from '@/lib/integrations/billing/capway/payloadBuilder'

const line = (line_type: string, description: string, amount: number, vat: number, rate: number) => ({ id: line_type, line_type, description, quantity: 1, unit: 'st', unit_price: amount,
  unit_price_ex_vat: amount, amount_ex_vat: amount, vat_rate: rate, vat_amount: vat, amount_inc_vat: Math.round((amount + vat) * 100) / 100 })
const lines = [line('base_price', 'Elhandel', 400, 100, 0.25), line('manual_fee', 'Extra avläsning', 80.4, 20.1, 0.25), line('manual_compensation', 'Avbrottsersättning', -150.55, 0, 0)]
const total = { amount_ex_vat: 329.85, vat_amount: 120.1, amount_inc_vat: 449.95 }
const customer = { id: 'k', customer_number: '1001', customer_type: 'private', full_name: 'Test Test', personal_number: '19800101-1234' }

describe('a manual line', () => {
  it('is a row of the invoice copy, with VAT per rate', () => {
    const text = buildInvoiceCopyLines({ invoice: { id: 'f', invoice_number: 'F-1', currency: 'SEK', issued_at: '2026-12-01T10:00:00Z', due_date: '2026-12-31', period_start: '2026-11-01', period_end: '2026-11-30', ...total, metadata: {} },
      lines, customer, seller: { legalName: 'Exempel Energi AB', orgNumber: '559999-9999', vatNumber: 'SE559999999901', addressLines: ['Vägen 1', '111 11 Ort'], fTaxApproved: true, supportEmail: 'hjalp@exempel.test' } } as never).map(entry => entry.text).join('\n')
    expect(text).toMatch(/Avbrottsersättning: -150,55 kr exkl\. moms \(.*moms 0 %\)/)
    expect(text).toMatch(/Extra avläsning: 80,40 kr exkl\. moms/)
    expect(text).toContain('Moms 25 % på 480,40 kr: 120,10 kr')
    expect(text).toMatch(/Moms 0 % på -150,55 kr: 0,00 kr/)
    expect(text).toContain('Att betala: 449,95 kr')
  })

  it('is a row of the neutral file and of the Nordfin file', () => {
    const row = buildInvoiceFileRow({ item: { id: 'i', currency: 'SEK', ...total }, underlay: {}, contract: null, customer, invoice: { invoice_number: 'F-1' }, lines, billingMonth: '2026-11',
      now: new Date('2026-12-01T08:00:00Z'), paymentDays: 30, provider: 'nordfin', nordfinClientId: '48' } as never)
    expect(row.lines.map(entry => [entry.line_type, entry.amount_ex_vat, entry.vat_rate, entry.vat_amount, entry.amount_inc_vat])).toEqual(
      lines.map(entry => [entry.line_type, entry.amount_ex_vat, entry.vat_rate, entry.vat_amount, entry.amount_inc_vat]))
    const complete = { ...row, email: 'test@example.invalid', street: 'Gatan 1', postal_code: '111 11', city: 'Ort', country: 'SE', period_start: '2026-11-01', period_end: '2026-11-30', price_area: 'SE3', kwh: 1, identity_number: '19800101-1234' }
    const xml = renderNordfinInvoiceXml([complete] as never)
    const compensation = xml.split('<InvoiceRowsSpecification>').find(part => part.includes('Avbrottsersättning'))!
    for (const tag of ['<Amount>-150.55</Amount>', '<Vat>0.000000</Vat>', '<Total>-150.55</Total>']) expect(compensation).toContain(tag)
    expect(xml).toContain('<InvoiceAmount>449.95</InvoiceAmount>')
    const file = { id: 'abcdef12-0000-0000-0000-000000000000', billing_month: '2026-11', rows: [complete], rows_sha256: 'x', created_at: '2026-12-01T00:00:00Z' }
    expect(renderInvoiceFile(file as never, 'nordfin_xml').body).toContain('Avbrottsersättning')
  })

  it('is a row of the Capway invoice with its own VAT code', () => {
    const debt = buildCapwayInvoicePayload({ config: { companyId: 'c', environment: 'test', provider: 'capway_aptic', baseUrl: 'http://127.0.0.1', authMode: 'apikey', defaultService: 's', defaultFinancingMode: 'invoice_service' },
      seller: syntheticCapwaySeller, customer, underlay: { price_area: 'SE3' }, pricingRun: { id: 'r', total_inc_vat: total.amount_inc_vat }, invoiceDate: '2026-12-01T00:00:00Z', dueDate: '2026-12-31T00:00:00Z', pricingLines: lines,
      delivery: { recipient: 'Kund', email: 'kund@example.invalid', reference: null, street: 'Kundgatan 1', postalCode: '11122', city: 'Ort', country: 'SE', channelCode: 'Email' } }).debts[0]
    expect(debt).toMatchObject({ originalPrincipal: total.amount_ex_vat, originalVat: total.vat_amount, rounding: 0 })
    expect(debt.debtRows?.map(row => [row.description, row.rowPrincipalAmount, row.vatAmount])).toEqual(lines.map(entry => [entry.description, entry.amount_ex_vat, entry.vat_amount]))
    expect(debt.debtRows?.[2].vatCode).not.toBe(debt.debtRows?.[0].vatCode)
  })
})
