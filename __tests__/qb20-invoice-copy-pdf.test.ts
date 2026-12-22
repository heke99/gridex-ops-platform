// finding: FK-06 (fakturakedjan 2026-12-19, owner decision B8) — invoice copy from frozen data
import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { stableSnapshotJson } from '@/lib/billing/invoiceApprovalSnapshot'
import type { FrozenGroupInvoiceDocument } from '@/lib/billing/frozenGroupInvoiceDocument'
import { buildInvoiceCopyLines, formatCopyMoney, InvoiceCopyUnavailableError, renderInvoiceCopyPdf,
  type InvoiceCopyInput } from '@/lib/billing/invoiceCopyPdf'

vi.mock('server-only', () => ({}))

const seller = {
  legalName: 'Exempel Energi AB', orgNumber: '559999-9999', vatNumber: 'SE559999999901',
  addressLines: ['Exempelvägen 1', '111 11 Stockholm'], fTaxApproved: true, supportEmail: 'kundservice@exempel.test',
}

function snapshotMetadata(snapshot: Record<string, unknown>) {
  return { approval: { invoice_snapshot: snapshot,
    invoice_snapshot_sha256: createHash('sha256').update(stableSnapshotJson(snapshot)).digest('hex') } }
}

const snapshot = {
  schema: 'gridex_invoice_approval_snapshot_v1',
  customer: { id: 'customer-a', customer_number: 'K-1001', full_name: 'Anna Andersson' },
  site: { id: 'site-a', facility_id: '735999999999999999' },
  metering_point: null,
  contract: { id: 'contract-a', contract_type: 'variable_monthly', ends_at: '2027-12-31' },
  distribution: { id: 'dist', invoice_recipient: 'Anna Andersson', invoice_email: null, invoice_reference: null,
    invoice_address_snapshot: { street: 'Kundgatan 2', postal_code: '222 22', city: 'Lund', country: 'SE' } },
  payment_terms: { payment_days: 30, basis: 'company_settings' },
}

function input(extra: Partial<InvoiceCopyInput> = {}): InvoiceCopyInput {
  return {
    invoice: {
      id: 'invoice-a', invoice_number: 'F-1001', invoice_reference: 'REF-1001', currency: 'SEK',
      issued_at: '2026-12-01T10:00:00Z', due_date: '2026-12-31', period_start: '2026-11-01', period_end: '2026-11-30',
      price_area_code: 'SE3', total_kwh: 412.5, amount_ex_vat: 600, vat_amount: 150, amount_inc_vat: 750,
      metadata: snapshotMetadata(snapshot),
    },
    lines: [
      { description: 'Elenergi november', line_type: 'energy', quantity: 412.5, unit: 'kWh', unit_price: 1.2, amount_ex_vat: 495,
        vat_amount: 123.75, amount_inc_vat: 618.75, vat_rate: 0.25 },
      { description: 'Månadsavgift', line_type: 'monthly_fee', quantity: 1, unit: 'st', unit_price: 105, amount_ex_vat: 105,
        vat_amount: 26.25, amount_inc_vat: 131.25, vat_rate: 0.25 },
    ],
    seller,
    ...extra,
  }
}

const textOf = (copy: InvoiceCopyInput) => buildInvoiceCopyLines(copy).map(line => line.text)

describe('invoice copy PDF (FK-06)', () => {
  it('shows seller, buyer, frozen lines, VAT per rate, due date and the full amount', () => {
    const lines = textOf(input())
    expect(lines).toEqual(expect.arrayContaining([
      'Faktura F-1001', 'Kopia av utfärdad faktura',
      'Exempel Energi AB', 'Organisationsnummer: 559999-9999', 'Momsregistreringsnummer: SE559999999901', 'Godkänd för F-skatt',
      'Anna Andersson', 'Kundnummer: K-1001', 'Kundgatan 2', '222 22 Lund',
      'Fakturanummer: F-1001', 'Fakturareferens: REF-1001', 'Fakturadatum: 2026-12-01', 'Förfallodag: 2026-12-31',
      'Period: 2026-11-01 - 2026-11-30', 'Anläggnings-ID: 735999999999999999', 'Elområde: SE3', 'Avtalstyp: Månadsrörligt',
      'Avtalet gäller till: 2027-12-31', 'Förbrukning: 412,5 kWh',
      'Elenergi november: 495,00 kr exkl. moms (412,5 kWh, à 1,2 kr/kWh, moms 25 %)',
      'Månadsavgift: 105,00 kr exkl. moms (1 st, à 105 kr/st, moms 25 %)',
      'Belopp exkl. moms: 600,00 kr', 'Moms 25 % på 600,00 kr: 150,00 kr', 'Moms totalt: 150,00 kr',
      'Fakturabelopp inkl. moms: 750,00 kr', 'Att betala: 750,00 kr',
    ]))
    // No invoice fee is added and nothing outside the frozen lines appears.
    expect(lines.join('\n')).not.toMatch(/[Ff]akturaavgift/)
  })

  it('N26: says at the top that the consumption is estimated, only when a stored line does', () => {
    const lines = input().lines.map((line, i) => i === 0 ? { ...line, description: 'Preliminär – uppskattad förbrukning 2026-11-01 – 2026-11-30 – Elenergi' } : line)
    const marked = textOf(input({ lines }))
    expect(marked.indexOf('PRELIMINÄR FAKTURA – UPPSKATTAD FÖRBRUKNING')).toBeGreaterThan(0)
    expect(marked.indexOf('PRELIMINÄR FAKTURA – UPPSKATTAD FÖRBRUKNING')).toBeLessThan(marked.indexOf('SÄLJARE'))
    expect(marked.join(' ')).toContain('krediterar vi den här fakturan och fakturerar den uppmätta förbrukningen')
    expect(textOf(input()).join(' ')).not.toMatch(/uppskattad/i)
  })

  it('shows credit notes deducted on this invoice with the stored amount to pay', () => {
    const lines = textOf(input({
      deductions: [{ creditNumber: 'KR-000001', originalInvoiceNumber: 'F-0900', amountIncVat: 200, released: false }],
      creditDeductedIncVat: 200, amountToPayIncVat: 550,
    }))
    expect(lines).toEqual(expect.arrayContaining(['Fakturabelopp inkl. moms: 750,00 kr',
      'Kreditnota KR-000001 (faktura F-0900): -200,00 kr', 'Avdragna kreditnotor: -200,00 kr', 'Att betala: 550,00 kr']))
  })

  it('refuses rather than recalculates when the frozen lines do not make up the frozen totals', () => {
    const broken = input()
    broken.lines = [{ ...broken.lines[0], amount_ex_vat: 494.99, amount_inc_vat: 618.74 }, broken.lines[1]]
    expect(() => buildInvoiceCopyLines(broken)).toThrow(InvoiceCopyUnavailableError)
    expect(() => buildInvoiceCopyLines(input({ lines: [] }))).toThrow(InvoiceCopyUnavailableError)
    expect(() => buildInvoiceCopyLines(input({ creditDeductedIncVat: 200, amountToPayIncVat: 600 }))).toThrow(InvoiceCopyUnavailableError)
  })

  it('refuses a tampered approval snapshot', () => {
    const tampered = input()
    const metadata = snapshotMetadata(snapshot)
    ;(metadata.approval.invoice_snapshot as Record<string, unknown>).customer = { id: 'customer-b', full_name: 'Annan Kund' }
    tampered.invoice = { ...tampered.invoice, metadata }
    expect(() => buildInvoiceCopyLines(tampered)).toThrow(InvoiceCopyUnavailableError)
  })

  it('shows a consolidated invoice from its frozen document', () => {
    const document: FrozenGroupInvoiceDocument = {
      format: 'gridex_customer_group_invoice_v1', invoiceReference: 'REF-2', invoiceNumber: 'F-2002', issuedDate: '2026-12-01',
      dueDate: '2026-12-31', currency: 'SEK', quantityKwh: '30', amountExVat: '80.00', vatAmount: '20.00', amountIncVat: '100.00',
      sites: ['A', 'B'].map(site => ({ facilityReference: `ANL-${site}`, sourceReference: `invoice_source_${site.repeat(32)}`,
        periodStart: '2026-11-01', periodEnd: '2026-12-01', priceArea: 'SE3', quantityKwh: '15', amountExVat: '40.00',
        vatAmount: '10.00', amountIncVat: '50.00', pricing: [{ description: 'Elenergi', quantity: '15', unit: 'kWh',
          unitPriceExVat: '2.666667', exVat: '40.000005', vat: '10.00', total: '50.00' }] })),
    }
    const lines = textOf(input({ lines: [], groupDocument: document, invoice: { invoice_number: 'F-2002', currency: 'SEK',
      issued_at: '2026-12-01', due_date: '2026-12-31', amount_ex_vat: '80.00', vat_amount: '20.00', amount_inc_vat: '100.00' },
    customer: { customer_number: 'K-2', company_name: 'Företaget AB' } }))
    expect(lines).toEqual(expect.arrayContaining(['Företaget AB', 'Kundnummer: K-2',
      'Anläggning ANL-A (SE3), 2026-11-01 - 2026-12-01', '  Elenergi 15 kWh: 40,000005 kr exkl. moms',
      '  Summa anläggning inkl. moms: 50,00 kr', 'Fakturabelopp inkl. moms: 100,00 kr']))
    expect(() => buildInvoiceCopyLines(input({ lines: [], groupDocument: { ...document, amountIncVat: '101.00' } })))
      .toThrow(InvoiceCopyUnavailableError)
  })

  it('renders a deterministic PDF whose text carries the invoice', async () => {
    const first = await renderInvoiceCopyPdf(input())
    const second = await renderInvoiceCopyPdf(input())
    expect(first.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    expect(first.equals(second)).toBe(true)
    const latin1 = first.toString('latin1')
    expect(latin1).toContain('Faktura F-1001')
    expect(latin1).toContain('Fakturabelopp inkl. moms: 750,00 kr')
    expect(latin1).toContain('F\\366rfallodag: 2026-12-31')
    expect(latin1).toContain('Exempel Energi AB')
  })

  it('draws names outside Latin-1 with the embedded font instead of replacing them', async () => {
    const pdf = await renderInvoiceCopyPdf(input({ customer: null, invoice: { ...input().invoice,
      metadata: snapshotMetadata({ ...snapshot, distribution: { ...snapshot.distribution, invoice_recipient: 'Łukasz Żółć',
        invoice_address_snapshot: { ...snapshot.distribution.invoice_address_snapshot, recipient: 'Łukasz Żółć' } } }) } }))
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    expect(pdf.toString('latin1')).toContain('NotoSans')
  })

  it('formats öre amounts in Swedish with a plain minus', () => {
    expect(formatCopyMoney(123456789)).toBe('1 234 567,89 kr')
    expect(formatCopyMoney(-5)).toBe('-0,05 kr')
  })
})
