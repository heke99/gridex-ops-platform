// finding: FK-10 N3 (fakturakedjan 2026-12-19) — the neutral invoice file names the seller
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { invoiceFileSeller, renderInvoiceFile, type InvoiceFileRow } from '@/lib/billing/invoiceFileExport'

const row = (extra: Partial<InvoiceFileRow>): InvoiceFileRow => ({
  invoice_export_item_id: 'item-1', invoice_number: 'F-1', invoice_reference: 'REF-1', customer_number: 'K1',
  customer_name: 'Kund', customer_type: 'private', identity_number: null, recipient: null, email: null, reference: null,
  street: null, postal_code: null, city: null, country: null, billing_month: '2026-12', period_start: '2026-11-01',
  period_end: '2026-11-30', price_area: 'SE3', kwh: 10, amount_ex_vat: 400, vat_amount: 100, amount_inc_vat: 500,
  currency: 'SEK', invoice_date: '2026-12-19', due_date: '2027-01-28', lines: [], ...extra,
})
const file = (rows: InvoiceFileRow[]) => ({ id: '00000000-0000-4000-8000-000000000001', billing_month: '2026-12', rows,
  rows_sha256: 'a'.repeat(64), created_at: '2026-12-19T12:00:00.000Z' })

const sellerA = invoiceFileSeller({ legalName: 'Elbolaget A AB', orgNumber: '556000-0001', vatNumber: 'SE556000000101',
  addressLines: ['Säljargatan 1', '111 11 Stockholm'], fTaxApproved: true, supportEmail: null })
const sellerB = invoiceFileSeller({ legalName: 'Elbolaget B AB', orgNumber: '556000-0002', vatNumber: null,
  addressLines: [], fTaxApproved: false, supportEmail: null })

describe('seller in the neutral invoice file (FK-10 N3)', () => {
  it("maps each company's own registration, never assuming F-tax", () => {
    expect(sellerA).toEqual({ name: 'Elbolaget A AB', org_number: '556000-0001', vat_number: 'SE556000000101',
      address: 'Säljargatan 1, 111 11 Stockholm', f_tax: 'Godkänd för F-skatt' })
    expect(sellerB).toEqual({ name: 'Elbolaget B AB', org_number: '556000-0002', vat_number: null, address: null, f_tax: null })
    expect(invoiceFileSeller(null)).toBeNull()
  })

  it('adds the seller columns to the neutral CSV', () => {
    const csv = renderInvoiceFile(file([row({ seller: sellerA })]), 'csv', 'gridex_neutral_invoice_file_bytes_v2').body as string
    const [header, line] = csv.replace('\ufeff', '').trim().split('\r\n')
    expect(header.endsWith(';Säljare;Säljarens organisationsnummer;Säljarens momsregistreringsnummer;Säljarens adress;F-skatt')).toBe(true)
    expect(line.endsWith(';Elbolaget A AB;556000-0001;SE556000000101;Säljargatan 1, 111 11 Stockholm;Godkänd för F-skatt')).toBe(true)
    const other = renderInvoiceFile(file([row({ seller: sellerB })]), 'csv', 'gridex_neutral_invoice_file_bytes_v2').body as string
    expect(other).toContain(';Elbolaget B AB;556000-0002;;;')
    expect(other).not.toContain('Elbolaget A AB')
  })

  it('carries the seller in the JSON file and renders older files unchanged', () => {
    const json = JSON.parse(renderInvoiceFile(file([row({ seller: sellerA })]), 'json', 'gridex_neutral_invoice_file_bytes_v2').body as string)
    expect(json.invoices[0].seller.name).toBe('Elbolaget A AB')
    const old = renderInvoiceFile(file([row({})]), 'csv', 'gridex_neutral_invoice_file_bytes_v2').body as string
    expect(old).not.toContain('Säljare')
    const legacy = renderInvoiceFile(file([row({ seller: sellerA })]), 'csv').body as string
    expect(legacy).not.toContain('Säljare')
  })
})
