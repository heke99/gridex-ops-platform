import { describe, expect, it } from 'vitest'
import { syntheticCapwaySeller } from './helpers/capwaySellerFixture'
import { buildCapwayInvoicePayload } from '@/lib/integrations/billing/capway/payloadBuilder'
import { finalizePricingPreview } from '@/lib/pricing/pricePreviewBuilder'
import type { CapwayConnectionConfig } from '@/lib/integrations/billing/capway/types'

const config: CapwayConnectionConfig = {
  companyId: 'synthetic-company',
  environment: 'test',
  provider: 'capway_aptic',
  baseUrl: 'http://127.0.0.1',
  authMode: 'apikey',
  defaultService: 'synthetic-service',
  defaultFinancingMode: 'invoice_service',
}
const line = (description: string, net: number | string, vat: number | string, gross?: number | string) => ({
  description, amount_ex_vat: net, vat_rate: 0.25, vat_amount: vat, amount_inc_vat: gross,
})
function debt(pricingLines: Record<string, unknown>[], total?: number) {
  return buildCapwayInvoicePayload({
    config, seller: syntheticCapwaySeller, customer: { id: 'synthetic-customer' }, underlay: { price_area: 'SE3' },
    pricingRun: { id: 'synthetic-pricing-run', total_inc_vat: total },
    invoiceDate: '2026-01-01T00:00:00.000Z', dueDate: '2026-01-21T00:00:00.000Z',
    pricingLines,
    delivery: { recipient: 'Kund', email: 'kund@example.invalid', reference: null, street: 'Kundgatan 1', postalCode: '11122', city: 'Stockholm', country: 'SE', channelCode: 'Email' },
  }).debts[0]
}

describe('Capway invoice principal and VAT', () => {
  it.each([1, -1])('exports actual TERM02.08 finalized values without changing their tax allocation (%s)', (sign) => {
    const preview = finalizePricingPreview({
      lines: ['First fee', 'Second fee'].map((description, sortOrder) => ({
        lineType: 'fixed_monthly_fee', description, quantity: 1, unit: 'st',
        unitPriceExVat: sign * 0.015, amountExVat: sign * 0.015,
        vatRate: 0.25, vatAmount: 0, amountIncVat: 0, sortOrder,
      })),
      rounding: 'invoice_decimal_v1',
    })
    const actual = debt(preview.lines.map((row) =>
      line(row.description, row.amountExVat, row.vatAmount, row.amountIncVat)), preview.totalIncVat)
    expect(actual).toMatchObject({
      originalPrincipal: sign * 0.04, originalVat: sign * 0.01, rounding: 0,
      debtRows: [
        { itemNetAmount: sign * 0.02, vatAmount: sign * 0.01 },
        { itemNetAmount: sign * 0.02, vatAmount: 0 },
      ],
    })
  })

  it.each([1, -1])('preserves allocated one-öre VAT on signed ordinary pricing rows (%s)', (sign) => {
    // This is the shape emitted by the ordinary four-line pricing fixture.
    const rows = [
      line('Energy', sign * 0.01, 0, sign * 0.01),
      line('Percentage charge', 0, 0, 0),
      line('First fee', sign * 0.02, sign * 0.01, sign * 0.03),
      line('Second fee', sign * 0.02, 0, sign * 0.02),
    ]
    const actual = debt(rows, sign * 0.06)
    expect(actual).toMatchObject({ originalPrincipal: sign * 0.05, originalVat: sign * 0.01, rounding: 0, currencyCode: 'SEK' })
    expect(actual.debtRows?.map(({ rowPrincipalAmount, itemNetAmount, vatAmount, vatCode, includingVAT }) =>
      [rowPrincipalAmount, itemNetAmount, vatAmount, vatCode, includingVAT])).toEqual([
      [sign * 0.01, sign * 0.01, 0, 'SE25', false],
      [0, 0, 0, 'SE25', false],
      [sign * 0.02, sign * 0.02, sign * 0.01, 'SE25', false],
      [sign * 0.02, sign * 0.02, 0, 'SE25', false],
    ])
  })

  it.each([
    ['inconsistent gross', 49, 12.25, 62],
    ['explicit zero gross', 49, 12.25, 0],
    ['non-numeric gross', 49, 12.25, 'not-a-number'],
  ] as const)('rejects a row with %s', (label, net, vat, gross) => {
    const message = typeof gross === 'string' ? 'ogiltigt fakturabelopp' : 'matchar inte belopp exkl. moms plus moms'
    expect(() => debt([line(label, net, vat, gross)])).toThrow(message)
  })

  it.each([' ', ''])('rejects money on an undeliverable description %j', (description) => {
    expect(() => debt([line('Described fee', 4, 1, 5), line(description, 8, 2, 10)], 15)).toThrow('fakturarad med belopp saknar beskrivning')
  })

  it('aligns described rows after blank zero rows and preserves stable fallback row references', () => {
    const actual = debt([line(' ', 0, 0, 0), line('Monthly fee', '49,00', '12,25', '61,25')], 61.26)
    expect(actual).toMatchObject({
      originalPrincipal: 49, remainingPrincipal: 49, originalVat: 12.25, remainingVat: 12.25, rounding: 0.01,
      debtRows: [{ rowReference: 'ROW-1', description: 'Monthly fee', itemNetAmount: 49, rowPrincipalAmount: 49, includingVAT: false, vatAmount: 12.25, vatCode: 'SE25' }],
    })
  })

  it('preserves legacy gross omission and explicit invoice rounding', () => {
    expect(debt([line('Monthly fee', '49,00', '12,25')], 61.26)).toMatchObject({
      originalPrincipal: 49, originalVat: 12.25, rounding: 0.01,
      debtRows: [{ itemNetAmount: 49, rowPrincipalAmount: 49, includingVAT: false, vatAmount: 12.25, vatCode: 'SE25' }],
    })
  })

  it('totals the exact emitted principal and VAT even for legacy sub-öre source precision', () => {
    const actual = debt([line('First raw fee', 0.014, 0), line('Second raw fee', 0.014, 0)], 0.03)
    expect(actual.debtRows?.map(({ itemNetAmount }) => itemNetAmount)).toEqual([0.01, 0.01])
    expect(actual).toMatchObject({ originalPrincipal: 0.02, originalVat: 0, rounding: 0.01 })
  })
})
