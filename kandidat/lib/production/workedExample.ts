import { invoiceDecimal, invoiceMinorUnits } from '@/lib/pricing/exactInvoiceDecimal'
import { calculateCompensation } from './compensation'
import { productionInvoiceSummary, type ProductionInvoiceSummary } from './invoiceSection'
import type { ProductionPriceModel } from './priceModel'

/** Räkneexemplet på inställningssidan. Det använder samma beräkning och samma fakturarader som en riktig faktura. */
export type ExampleInput = {
  kwh: string; /** Elpriset i exemplet, öre per kWh före moms. */ priceOrePerKwh: string
  /** Positivt är påslag till kunden, negativt är avdrag. */ adjustmentOrePerKwh: string
  monthlyFeeSekExVat: string; feeVatPercent: string; taxable: boolean; electricitySek: string
  mode: 'deduct' | 'pay_out'; surplus: 'next_invoice' | 'pay_out'; invoiceHeading: string | null; negativePrice?: ProductionPriceModel['negativePrice']; spotPaymentAccepted?: boolean
}
export type Example = { summary: ProductionInvoiceSummary; electricityOre: string; surplusOre: string }

const FIRST = '2026-06-01', LAST = '2026-06-30'
export function workedExample(input: ExampleInput): Example | null {
  const clean = (value: string) => value.trim().replace(',', '.'), valid = (value: string, sign = false) => (sign ? /^-?\d{1,7}(\.\d{1,6})?$/ : /^\d{1,7}(\.\d{1,6})?$/).test(value)
  const kwh = clean(input.kwh), price = clean(input.priceOrePerKwh), adjustment = clean(input.adjustmentOrePerKwh), fee = clean(input.monthlyFeeSekExVat), electricity = clean(input.electricitySek), feeVat = clean(input.feeVatPercent)
  if (![kwh, fee, electricity, feeVat].every(value => valid(value)) || !valid(price, true) || !valid(adjustment, true)) return null
  const day = '2026-01-01'
  const spotOnly = input.negativePrice === 'pay_negative_spot_only'
  if (spotOnly && (Number(adjustment) !== -2 || Number(fee) !== 0)) return null
  // Use one complete summer day, with all example production in its first quarter.
  const at = (index: number) => new Date(Date.parse('2026-05-31T22:00:00Z') + index * 900000).toISOString()
  const result = calculateCompensation({
    firstDay: FIRST, lastDay: spotOnly ? FIRST : LAST, spotPrices: spotOnly ? Array.from({ length: 96 }, (_, i) => ({ start: at(i), orePerKwh: price })) : [], confirmedFeeVatPercent: feeVat,
    intervals: spotOnly ? Array.from({ length: 96 }, (_, i) => ({ start: at(i), end: at(i + 1), kwh: i ? '0' : kwh })) : [{ start: '2026-05-31T22:00:00Z', end: '2026-06-30T22:00:00Z', kwh }],
    models: [{ id: 'exempel', sequence: 1, validFrom: day, spotPaymentAccepted: input.spotPaymentAccepted === true,
      model: { ...(spotOnly ? { kind: 'quarter_hour' as const } : { kind: 'fixed' as const, fixedOrePerKwh: price }), name: 'Exempel', adjustmentOrePerKwh: adjustment, monthlyFeeSekExVat: fee,
      ...(Number(fee) > 0 ? { monthlyFeePartialMonth: 'full' as const } : {}), negativePrice: input.negativePrice ?? 'floor_zero', sharedUnusedCompensated: false } }],
    vatStatuses: [{ id: 'exempel', sequence: 1, status: input.taxable ? 'taxable' : 'exempt', validFrom: day, vatNumber: null, registeredForOtherBusiness: false, decisionDate: null, decisionRef: null, statedBy: 'exempel', statedAt: day, createdAt: day }],
  })
  if (result.amountSekIncVat === null || result.feesSekIncVat === null || result.amountSekExVat === null) return null
  const ore = (value: number | string) => invoiceMinorUnits(invoiceDecimal(value))
  const production = ore(result.amountSekIncVat), charged = ore(result.feesSekIncVat), bill = ore(electricity), net = production - charged
  const limit = input.mode === 'pay_out' ? BigInt(0) : bill, applied = net < limit ? net : limit
  const amount = ore(result.amountSekExVat)
  const summary = productionInvoiceSummary({ mode: input.mode, electricityOre: String(bill), carryInOre: '0', appliedOre: String(applied), carryOutOre: String(net - applied), amountToPayOre: String(bill - applied),
    section: { heading: input.invoiceHeading || 'Produktion', parts: [{ statementId: 'exempel', supplyPeriodId: 'exempel', periodMonth: '2026-06', form: 'deduction_only', correction: false,
      productionOre: String(production), feeOre: String(charged), amountOre: String(amount), vatOre: String(production - amount), kwh, firstDay: FIRST, lastDay: spotOnly ? FIRST : LAST, facilityId: null,
      lines: result.lines, fees: result.fees, groups: result.groups, documents: [] }] } })
  return { summary, electricityOre: String(bill), surplusOre: String(net - applied) }
}
