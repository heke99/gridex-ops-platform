// OPS-1811C-08: Nordfin export reproduces stored invoice amounts, never recomputes them.
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/billing/invoiceApprovedDispatch', () => ({
  approval: () => ({}), assertItemStillReady: vi.fn(), loadItemContext: vi.fn(), updateLegacyProjection: vi.fn(),
}))
import { renderInvoiceFile, type InvoiceFileRow } from '@/lib/billing/invoiceFileExport'
import { renderNordfinInvoiceXml } from '@/lib/billing/nordfinInvoiceXml'

function row(lines: InvoiceFileRow['lines'], overrides: Partial<InvoiceFileRow> = {}): InvoiceFileRow {
  return {
    invoice_export_item_id: '11111111-1111-1111-1111-111111111111', invoice_number: '261000761',
    customer_number: '31882', customer_name: 'Test', customer_type: 'private', identity_number: '19800101-1234',
    recipient: null, email: 'test@example.invalid', reference: null, street: 'Gatan 1', postal_code: '111 11',
    city: 'Stad', country: 'SE', billing_month: '2026-10', period_start: '2026-10-01', period_end: '2026-11-01',
    price_area: 'SE3', kwh: 1, amount_ex_vat: 47.2, vat_amount: 11.8, amount_inc_vat: 59, currency: 'SEK',
    invoice_date: '2026-11-01', due_date: '2026-11-21', lines, nordfin_client_id: '48', ...overrides,
  } as InvoiceFileRow
}

const missingTotal = [{ description: 'Avgift', quantity: 1, unit: 'st', unit_price_ex_vat: 47.2, amount_ex_vat: 47.2 }]
const storedTotal = [{ ...missingTotal[0], vat_rate: 0.25, vat_amount: 11.8, amount_inc_vat: 59 }]
const file = (rows: InvoiceFileRow[]) => ({ id: 'abcdef12-0000-0000-0000-000000000000', billing_month: '2026-10', rows, rows_sha256: 'x', created_at: '2026-11-01T00:00:00Z' })

describe('Nordfin XML renders stored amounts only', () => {
  it('stops a new export when a line has no stored gross amount', () => {
    expect(() => renderNordfinInvoiceXml([row(missingTotal)])).toThrow('nordfin_line_amount_inc_vat_missing')
    expect(() => renderInvoiceFile(file([row(missingTotal)]), 'nordfin_xml')).toThrow('nordfin_line_amount_inc_vat_missing')
  })

  it('renders the stored line gross amount', () => {
    expect(renderNordfinInvoiceXml([row(storedTotal)])).toContain('<Total>59.00</Total>')
  })

  it('formats stored decimals exactly, half away from zero, without -0', () => {
    const out = renderNordfinInvoiceXml([row(
      [{ ...storedTotal[0], amount_ex_vat: 1.005, amount_inc_vat: -1.005 }],
      { amount_ex_vat: 0.1 + 0.2, vat_amount: -0, amount_inc_vat: 2.675 },
    )])
    for (const tag of ['<Amount>1.01</Amount>', '<Total>-1.01</Total>', '<AmountExclVat>0.30</AmountExclVat>',
      '<InvoiceVATAmount>0.00</InvoiceVATAmount>', '<InvoiceAmount>2.68</InvoiceAmount>']) expect(out).toContain(tag)
  })

  it('legacy replay of an already exported file keeps its original bytes', () => {
    const replay = renderInvoiceFile(file([row(missingTotal)]), 'nordfin_xml', undefined, { legacyReplay: true }).body
    expect(replay).toContain('<Total>59.00</Total>')
    // Same bytes as a stored-total row for two-decimal data.
    // Only the period's last day differs: the replay keeps the exclusive end that was printed originally.
    expect(replay).toContain('<Period>2026-10-01-2026-11-01</Period>')
    expect(String(replay).replaceAll('2026-10-01-2026-11-01', '2026-10-01-2026-10-31')).toBe(renderInvoiceFile(file([row(storedTotal)]), 'nordfin_xml').body)
    // The historical formatter (binary float) is preserved for replay only.
    const legacyTie = renderNordfinInvoiceXml([row([{ ...storedTotal[0], amount_ex_vat: 1.005 }])], { legacyReplay: true })
    expect(legacyTie).toContain('<Amount>1.00</Amount>')
  })
})
