import { describe, expect, it } from 'vitest'
import { finalizePricingPreview } from '@/lib/pricing/pricePreviewBuilder'
import type { PricingPreviewLine } from '@/lib/pricing/types'

function rows(cohort: Array<[number, number]>): PricingPreviewLine[] {
  return cohort.map(([vatRate, amountExVat], sortOrder) => ({
    lineType: 'test', description: String(sortOrder), quantity: 1, unit: 'st',
    unitPriceExVat: amountExVat, amountExVat, vatRate, vatAmount: Math.round(amountExVat * vatRate * 100) / 100,
    amountIncVat: amountExVat, sortOrder, metadata: { vat_rate_explicit: true },
  }))
}

describe('TERM02.08 invoice decimal rounding', () => {
  it.each([
    [1, 1.01, 0.01, 1.13, 0.02, 1.15],
    [-1, -1.01, -0.01, -1.13, -0.02, -1.15],
  ])('rounds signed row halfway values and groups VAT on rounded nets (%s)', (sign, expectedRow, vatCents, totalExVat, vatAmount, totalIncVat) => {
    const result = finalizePricingPreview({
      lines: rows([[0.25, 0.02 * sign], [0.25, 0.02 * sign], [0.12, 0.04 * sign], [0.12, 0.04 * sign], [0, 1.005 * sign]]),
      rounding: 'invoice_decimal_v1',
    })
    expect(result).toMatchObject({ totalExVat, vatAmount, totalIncVat })
    expect(result.lines.map(line => line.vatAmount)).toEqual([vatCents, 0, 0, vatCents, 0])
    expect(result.lines.at(-1)?.amountExVat).toBe(expectedRow)
    expect(result.lines.every(line => !Object.is(line.amountExVat, -0) && !Object.is(line.vatAmount, -0))).toBe(true)
  })
})
