// OPS-1811C-08 / TERM02.08: price → stored lines/item → Nordfin export for the owner case.
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/billing/invoiceApprovedDispatch', () => ({
  approval: () => ({}), assertItemStillReady: vi.fn(), loadItemContext: vi.fn(), updateLegacyProjection: vi.fn(),
}))
import { buildInvoiceFileRow, renderInvoiceFile } from '@/lib/billing/invoiceFileExport'
import { finalizePricingPreview } from '@/lib/pricing/pricePreviewBuilder'
import { invoiceDecimal } from '@/lib/pricing/exactInvoiceDecimal'
import type { UnfinalizedPricingLine } from '@/lib/pricing/types'

function unrounded(amount: string, sortOrder: number): UnfinalizedPricingLine {
  const value = Number(amount)
  return {
    lineType: 'energy', description: `Rad ${sortOrder}`, quantity: 1, unit: 'st', unitPriceExVat: value,
    amountExVat: value, vatRate: 0.25, vatAmount: 0, amountIncVat: value, sortOrder,
    metadata: { vat_rate_explicit: true }, unroundedAmountExVat: invoiceDecimal(amount),
  }
}

function tag(xml: string, name: string) {
  return [...xml.matchAll(new RegExp(`<${name}>([^<]*)</${name}>`, 'g'))].map(match => match[1])
}

describe('owner case end to end: 100,015 + 0,015 kr at 25 %', () => {
  it('prices, stores line gross/VAT, and exports 100.04 / 25.01 / 125.05', () => {
    // 1. Pricing (same function for preview, invoicing and rebilling).
    const priced = finalizePricingPreview({ lines: [unrounded('100.015', 10), unrounded('0.015', 20)], rounding: 'invoice_decimal_v1' })
    expect(priced).toMatchObject({ totalExVat: 100.04, vatAmount: 25.01, totalIncVat: 125.05 })

    // 2. Stored rows, field for field as engine.persistPreview → gridex_persist_pricing_run
    //    writes pricing_preview_lines and the approved invoice_export_items amounts.
    const storedLines = priced.lines.map(line => ({
      line_type: line.lineType, description: line.description, quantity: line.quantity, unit: line.unit,
      unit_price_ex_vat: line.unitPriceExVat, amount_ex_vat: line.amountExVat, vat_rate: line.vatRate,
      vat_amount: line.vatAmount, amount_inc_vat: line.amountIncVat, sort_order: line.sortOrder,
    }))
    // Group VAT is allocated to rows as the change in the rounded running group total,
    // so row VAT and row gross reconcile exactly to the invoice.
    expect(storedLines.map(line => [line.amount_ex_vat, line.vat_amount, line.amount_inc_vat]))
      .toEqual([[100.02, 25.01, 125.03], [0.02, 0, 0.02]])
    const item = { id: '11111111-1111-1111-1111-111111111111', total_kwh: 2, amount_ex_vat: priced.totalExVat,
      vat_amount: priced.vatAmount, amount_inc_vat: priced.totalIncVat, period_start: '2026-10-01', period_end: '2026-10-31' }

    // 3. Approved export row → strict Nordfin render (no legacy replay).
    const row = buildInvoiceFileRow({
      item, invoice: { invoice_number: 'F1', price_area_code: 'SE3' },
      customer: { name: 'Kund', customer_type: 'private', personal_number: '19800101-1234', email: 'kund@example.invalid' },
      underlay: { settlement_type: 'invoice' }, lines: storedLines, legacyItem: null,
      billingMonth: '2026-10', now: new Date('2026-11-01T10:00:00Z'), nordfinClientId: '48',
    })
    const xml = renderInvoiceFile({ id: 'abcdef12-0000-0000-0000-000000000000', billing_month: '2026-10', rows: [row], rows_sha256: 'x', created_at: '2026-11-01T00:00:00Z' }, 'nordfin_xml').body as string

    expect(tag(xml, 'AmountExclVat')).toEqual(['100.04'])
    expect(tag(xml, 'InvoiceVATAmount')).toEqual(['25.01'])
    expect(tag(xml, 'InvoiceAmount')).toEqual(['125.05'])
    expect(tag(xml, 'Amount')).toEqual(['100.02', '0.02'])
    expect(tag(xml, 'Total')).toEqual(['125.03', '0.02'])
  })
})
