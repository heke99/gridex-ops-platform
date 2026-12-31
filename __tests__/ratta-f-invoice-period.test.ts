// SIM-27: databasens slutdatum är dagen efter sista dagen. Kund, dokument och fil ska visa sista dagen.
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
import { renderInvoiceFile } from '@/lib/billing/invoiceFileExport'
import { invoicePeriodLastDay } from '@/lib/billing/invoicePeriodDisplay'
import { renderSettledInvoice } from '@/lib/billing/settledInvoiceDocument'
import { formatInvoicePeriod, formatPeriod } from '@/lib/customer-portal/format'

type File = Parameters<typeof renderInvoiceFile>[0]
const row = { invoice_export_item_id: 'i', invoice_number: '1', customer_number: '2', customer_name: 'Kund', customer_type: 'private', country: 'SE', billing_month: '2026-11',
  period_start: '2026-11-01', period_end: '2026-12-01', price_area: 'SE3', kwh: 10, amount_ex_vat: 8, vat_amount: 2, amount_inc_vat: 10, currency: 'SEK', invoice_date: '2026-12-10', due_date: '2027-01-10', lines: [] } as unknown as File['rows'][number]
const file: File = { id: '11111111-2222-3333-4444-555555555555', billing_month: '2026-11', rows: [row], rows_sha256: 'a'.repeat(64), created_at: '2026-12-10T00:00:00Z' }

describe('fakturans period', () => {
  it('hel månad, avslut mitt i månaden, årsskifte och skottår', () => {
    expect(invoicePeriodLastDay('2026-12-01')).toBe('2026-11-30')
    expect(invoicePeriodLastDay('2026-11-16')).toBe('2026-11-15')
    expect(invoicePeriodLastDay('2027-01-01')).toBe('2026-12-31')
    expect(invoicePeriodLastDay('2028-03-01')).toBe('2028-02-29')
    expect(invoicePeriodLastDay('2026-11-30T23:00:00+00:00')).toBe('2026-11-30')
    expect(invoicePeriodLastDay(null)).toBeNull()
  })
  it('Mina sidor', () => {
    expect(formatInvoicePeriod('2026-11-01', '2026-12-01')).toBe('2026-11-01 – 2026-11-30')
    expect(formatInvoicePeriod(null, null)).toBe('—')
    // Andra perioder än fakturans ändras inte.
    expect(formatPeriod('2026-11-01', '2026-12-01')).toBe('2026-11-01 – 2026-12-01')
  })
  it('CSV och Nordfin-fil visar sista dagen, den sparade raden i JSON är oförändrad', () => {
    expect(String(renderInvoiceFile(file, 'csv').body)).toContain('2026-11-01;2026-11-30')
    expect(String(renderInvoiceFile(file, 'nordfin_xml').body)).toContain('<Period>2026-11-01-2026-11-30</Period>')
    expect(JSON.parse(String(renderInvoiceFile(file, 'json').body)).invoices[0].period_end).toBe('2026-12-01')
  })
  it('en redan lämnad fil återskapas oförändrad', () => {
    expect(String(renderInvoiceFile(file, 'csv', undefined, { legacyReplay: true }).body)).toContain('2026-11-01;2026-12-01')
    expect(String(renderInvoiceFile(file, 'nordfin_xml', undefined, { legacyReplay: true }).body)).toContain('<Period>2026-11-01-2026-12-01</Period>')
  })
  it('fakturan som är reglerad med produktion', () => {
    const settled = { ...row, production: { amount_to_pay: 0, lines: [], parts: [], self_invoice_numbers: [], carried_in: 0, carried_out: 0, applied: 0 } } as unknown as typeof row
    const { text } = renderSettledInvoice(settled, { name: 'Bolag', orgNumber: null, vatNumber: null, address: [], email: null, phone: null }, '2026-12-10')
    expect(text).toContain('2026-11-01 – 2026-11-30')
  })
})
