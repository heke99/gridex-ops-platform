// OPS-1811C-08 / TERM02.08: one exact invoice rounding rule for every path.
// Policy: docs/billing/rounding-policy.md
import { describe, expect, it } from 'vitest'
import { finalizePricingPreview } from '@/lib/pricing/pricePreviewBuilder'
import { buildProductionSettlement } from '@/lib/pricing/productionSettlement'
import { invoiceDecimal, roundInvoiceMoney, scaleInvoiceMoney } from '@/lib/pricing/exactInvoiceDecimal'
import type { PricingPreviewLine } from '@/lib/pricing/types'

function lines(cohort: Array<[vatRate: number, amountExVat: number]>): PricingPreviewLine[] {
  return cohort.map(([vatRate, amountExVat], sortOrder) => ({
    lineType: 'test', description: String(sortOrder), quantity: 1, unit: 'st',
    unitPriceExVat: amountExVat, amountExVat, vatRate, vatAmount: 0,
    amountIncVat: amountExVat, sortOrder, metadata: { vat_rate_explicit: true },
  }))
}

const policies = [undefined, 'invoice_decimal_v1'] as const

describe('OPS-1811C-08 invoice rounding policy', () => {
  it.each(policies)('owner case: 100,015 + 0,015 at 25 %% gives 100,04 + 25,01 = 125,05 (%s)', (rounding) => {
    const result = finalizePricingPreview({ lines: lines([[0.25, 100.015], [0.25, 0.015]]), rounding })
    expect(result.lines.map(line => line.amountExVat)).toEqual([100.02, 0.02])
    expect(result).toMatchObject({ totalExVat: 100.04, vatAmount: 25.01, totalIncVat: 125.05 })
  })

  it.each(policies)('exact ±0,005 rounds half away from zero (%s)', (rounding) => {
    const positive = finalizePricingPreview({ lines: lines([[0, 0.005]]), rounding })
    const negative = finalizePricingPreview({ lines: lines([[0, -0.005]]), rounding })
    expect(positive.totalExVat).toBe(0.01)
    expect(negative.totalExVat).toBe(-0.01)
    expect(negative.lines[0].amountExVat).toBe(-0.01)
  })

  it('roundInvoiceMoney is exact decimal, half away from zero', () => {
    expect([1.005, -1.005, 100.015, -100.015, 0.005, -0.005, 2.675, -0].map(roundInvoiceMoney))
      .toEqual([1.01, -1.01, 100.02, -100.02, 0.01, -0.01, 2.68, 0])
    expect(Object.is(roundInvoiceMoney(-0.004), -0)).toBe(false)
  })

  it.each(policies)('VAT per rate group 25/12/6/0 on summed rounded nets, negative rows included (%s)', (rounding) => {
    const result = finalizePricingPreview({
      lines: lines([
        [0.25, 10.015], [0.25, -0.015], [0.25, 0.03],
        [0.12, 0.04], [0.12, 0.04],
        [0.06, 0.09], [0.06, -0.005],
        [0, 1.005],
      ]),
      rounding,
    })
    // Nets: 10.02, -0.02, 0.03 | 0.04, 0.04 | 0.09, -0.01 | 1.01
    // VAT: 25 % × 10.03 = 2.5075 → 2.51; 12 % × 0.08 = 0.0096 → 0.01;
    //      6 % × 0.08 = 0.0048 → 0.00; 0 % → 0.
    expect(result).toMatchObject({ totalExVat: 11.2, vatAmount: 2.52, totalIncVat: 13.72 })
    const byRate = new Map<number, number>()
    for (const line of result.lines) byRate.set(line.vatRate, roundInvoiceMoney((byRate.get(line.vatRate) ?? 0) + line.vatAmount))
    expect(Object.fromEntries(byRate)).toEqual({ 0.25: 2.51, 0.12: 0.01, 0.06: 0, 0: 0 })
  })

  it('preview, billing and rebilling share one result: policy tag does not change amounts', () => {
    const cohort = lines([[0.25, 100.015], [0.25, 0.015], [0.12, -3.335], [0, 0.005]])
    const [legacy, exact] = policies.map(rounding => finalizePricingPreview({ lines: cohort, rounding }))
    const { roundingPolicy, ...exactAmounts } = exact
    expect(roundingPolicy).toBe('invoice_decimal_v1')
    expect(legacy).toEqual(exactAmounts)
  })

  it('production settlement credit row rounds -1,005 to -1,01 exactly', () => {
    const settlement = buildProductionSettlement({
      quantityKwh: 1.005,
      pricingSnapshot: { production: {
        enabled: true, compensation_sek_per_kwh: 1, vat_rate: 0.25, settlement_mode: 'credit_invoice',
      } },
    })
    expect(settlement.line).toMatchObject({ amountExVat: -1.01, vatAmount: -0.25, amountIncVat: -1.26 })
    const preview = finalizePricingPreview({ lines: [settlement.line], vatRate: settlement.vatRate })
    expect(preview).toMatchObject({ totalExVat: -1.01, vatAmount: -0.25, totalIncVat: -1.26 })
  })

  it.each([
    ['TERM02.01', [[0.25, 4.4]], 4.4, 1.1, 5.5],
    ['TERM02.02', [[0.25, -1]], -1, -0.25, -1.25],
    ['TERM02.03', [[0.25, 49]], 49, 12.25, 61.25],
  ] as const)('%s facit still holds under the rule', (_id, cohort, net, vat, gross) => {
    for (const rounding of policies) {
      expect(finalizePricingPreview({ lines: lines(cohort.map(r => [...r])), rounding }))
        .toMatchObject({ totalExVat: net, vatAmount: vat, totalIncVat: gross })
    }
  })

  it('offer annual estimate scales the exact amount and rounds once', () => {
    expect(scaleInvoiceMoney(1.005, invoiceDecimal(1))).toBe(1.01)
    expect(scaleInvoiceMoney(-0.33375, invoiceDecimal(12))).toBe(-4.01)
    expect(scaleInvoiceMoney(0.0004, invoiceDecimal(12))).toBe(0)
    expect(Object.is(scaleInvoiceMoney(-0.0004, invoiceDecimal(12)), -0)).toBe(false)
  })
})
