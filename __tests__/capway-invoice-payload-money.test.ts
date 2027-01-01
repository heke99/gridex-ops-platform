import { describe, expect, it } from 'vitest'
import { buildCapwayInvoicePayload } from '@/lib/integrations/billing/capway/payloadBuilder'
import { finalizePricingPreview } from '@/lib/pricing/pricePreviewBuilder'
import type { CapwayConnectionConfig } from '@/lib/integrations/billing/capway/types'

const config: CapwayConnectionConfig = {
  companyId: 'synthetic-company',
  environment: 'test',
  provider: 'capway_aptic',
  baseUrl: 'http://127.0.0.1',
  authMode: 'apikey',
  defaultPreferredChannel: 'Email', defaultPaymentProductCode: 'INVOICE', defaultPaymentCode: null, defaultPrintCode: null, defaultFormCode: null, defaultService: 'synthetic-service',
  defaultFinancingMode: 'invoice_service',
}
const line = (description: string, net: number | string, vat: number | string, gross?: number | string) => ({
  description, amount_ex_vat: net, vat_rate: 0.25, vat_amount: vat, amount_inc_vat: gross,
})
function debt(pricingLines: Record<string, unknown>[], total?: number) {
  return buildCapwayInvoicePayload({
    config, company: null, customer: { id: 'synthetic-customer' }, underlay: { price_area: 'SE3' },
    pricingRun: { id: 'synthetic-pricing-run', total_inc_vat: total },
    invoiceDate: '2026-01-01T00:00:00.000Z', dueDate: '2026-01-21T00:00:00.000Z',
    pricingLines,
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

describe('Capway kräver en känd momssats och uttryckliga koder', () => {
  it.each([undefined, null, false, NaN, '', '  ', '0x00', '1e-500', '0.25000000000000001', 'fel', -1, 7, 24.9, '0,249'])('stoppar %j utan att gissa noll', rate => {
    expect(() => debt([{ ...line('El', 100, 0), vat_rate: rate }])).toThrow('moms')
  })
  it.each([[0, 0], ['0,0000', 0], ['0,06', 6], [0.12, 12], ['25.00', 25], [6, 6], [12, 12], [0.25, 25]] as const)('godtar %s', (rate, vat) => {
    expect(debt([{ ...line('El', 100, vat), vat_rate: rate }]).debtRows?.[0].vatCode).toBe('SE' + vat)
  })
  it.each([[0, 1], [6, 5], [25, 0], [25, 24.98]])('stoppar fel momsbelopp för %s procent', (rate, vat) => {
    expect(() => debt([{ ...line('El', 100, vat), vat_rate: rate }])).toThrow('moms')
  })
  it.each(['defaultService','defaultPreferredChannel','defaultPaymentProductCode','defaultPaymentCode','defaultPrintCode','defaultFormCode'])('stoppar en saknad eller tom inställning för %s', key => {
    for (const value of [undefined, '  ']) expect(() => buildCapwayInvoicePayload({
      config: { ...config, [key]: value }, company: null, customer: { invoice_channel: 'Email' }, underlay: { price_area: 'SE3' },
      pricingRun: { id: 'run' }, pricingLines: [line('El', 100, 25)],
    })).toThrow('koder')
  })
})
