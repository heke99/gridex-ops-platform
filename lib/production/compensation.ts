import {
  addInvoiceDecimals, divideInvoiceDecimals, invoiceDecimal, invoiceMinorUnits, invoiceMinorUnitsToNumber, multiplyInvoiceDecimals, subtractInvoiceDecimals, type ExactInvoiceDecimal,
} from '@/lib/pricing/exactInvoiceDecimal'
import { addCalendarDays, stockholmDateForInstant } from '@/lib/time/stockholm'
import { kwhText, sharedQuarter, type QuarterSharing } from './sharedProduction'
import type { ProductionPriceModel } from './priceModel'
import { VAT_EXEMPTION_TEXT, vatStatusOn, type CustomerVatStatus, type VatStatusKind } from './vatStatus'

/** PF.07-PF.12, PF.14, NY.64: compensation for production, without side effects. Quantities stay
 * positive: production is a purchase of its own and is never deducted from the consumption. */
export type CompensationInput = {
  /** Swedish calendar days, both included, within one calendar month. */
  firstDay: string; lastDay: string
  /** Exact limits of the delivery, only when they are not at Swedish midnight. In the summer the market
   * day starts at 01:00 Swedish time, and its last hour belongs to lastDay. */
  deliveryFrom?: string; deliveryUntil?: string
  intervals: ReadonlyArray<{ start: string; end: string; kwh: string; sharing?: QuarterSharing | {hold:string} }>
  /** Öre per kWh excluding VAT, one price per quarter. Only used by a quarter hour model. */
  spotPrices: ReadonlyArray<{ start: string; orePerKwh: string }>
  /** sequence is the order in which the versions were saved. */
  models: ReadonlyArray<{ id: string; sequence: number; validFrom: string; model: ProductionPriceModel; spotPaymentAccepted?: boolean }>
  vatStatuses: readonly CustomerVatStatus[]
  /** VAT on the company's own fees. Null until the person responsible for the accounting confirms it. */
  confirmedFeeVatPercent: string | null
}
export type CompensationHold =
  | { code: 'sharing_review' | 'cancelled' | 'mandate_missing' | 'contract_price_unconfirmed' | 'production_values_invalid' | 'model_invalid'; day: string }
  | { code: 'values_incomplete' | 'values_invalid' | 'quarter_values_required' | 'spot_price_missing' | 'spot_price_conflict'; at: string }
  | { code: 'price_model_missing' | 'monthly_fee_undecided' | 'vat_status_missing' | 'vat_status_needs_decision'; day: string }
  | { code: 'fee_vat_unconfirmed' }
export type CompensationLine = {
  firstDay: string; lastDay: string; kwh: string; modelId: string; modelName: string; adjustmentOrePerKwh?: string
  totalKwh?: string; sharedKwh?: string; unusedSharedKwh?: string
  /** Weighted average excluding VAT. Null when nothing was produced. */
  averageOrePerKwh: string | null
  amountSekExVat: number; vatStatus: VatStatusKind | null; vatPercent: number | null; vatSek: number | null; vatText: string | null
}
export type CompensationFee = { description: string; firstDay: string; lastDay: string; amountSekExVat: number; vatPercent: string | null; vatSek: number | null }
export type CompensationResult = {
  lines: CompensationLine[]; fees: CompensationFee[]
  groups: Array<{ vatPercent: 25 | 0; amountSekExVat: number; vatSek: number; vatText: string | null }>
  amountSekExVat: number | null
  /** Null while the VAT is undecided. */
  amountSekIncVat: number | null
  feesSekIncVat: number | null
  invoiceable: boolean; holds: CompensationHold[]
}

const QUARTER = 900_000, zero = invoiceDecimal(0), quarterVat = invoiceDecimal('0.25')
const sek = (minor: bigint) => invoiceMinorUnitsToNumber(minor)
const vatOf = (minor: bigint, rate: ExactInvoiceDecimal) => invoiceMinorUnits(multiplyInvoiceDecimals(divideInvoiceDecimals({ numerator: minor, denominator: BigInt(1) }, invoiceDecimal(100)), rate))

/** Exact when the decimals end within the given places, otherwise rounded half away from zero. */
function decimalText(value: ExactInvoiceDecimal, places: number): string {
  const scale = BigInt(10) ** BigInt(places), units = value.numerator * scale, sign = units < BigInt(0) ? '-' : ''
  const absolute = sign ? -units : units
  const rounded = absolute / value.denominator + (absolute % value.denominator * BigInt(2) >= value.denominator ? BigInt(1) : BigInt(0))
  const fraction = (rounded % scale).toString().padStart(places, '0').replace(/0+$/, '')
  return `${rounded === BigInt(0) ? '' : sign}${rounded / scale}${fraction ? `.${fraction}` : ''}`
}

/** The same answer as current_terms_v1 in the database: the latest saved version that has started. A correction
 * therefore replaces what was saved before it, whatever order the list comes in. */
const modelOn = (day: string, models: CompensationInput['models']) => models.filter(row => row.validFrom <= day).sort((a, b) => b.sequence - a.sequence)[0] ?? null
const days = (first: string, last: string) => { const list: string[] = []; for (let day = first; day <= last; day = addCalendarDays(day, 1)) list.push(day); return list }
const daysInMonth = (day: string) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).getUTCDate()

const refused = (hold: CompensationHold): CompensationResult =>
  ({ lines: [], fees: [], groups: [], amountSekExVat: null, amountSekIncVat: null, feesSekIncVat: null, invoiceable: false, holds: [hold] })

export function calculateCompensation(input: CompensationInput, lockedModel?: ProductionPriceModel): CompensationResult {
  if (input.firstDay > input.lastDay || input.firstDay.slice(0, 7) !== input.lastDay.slice(0, 7)) throw new Error('compensation_period_invalid')
  const period = days(input.firstDay, input.lastDay)
  const withoutModel = period.find(day => !modelOn(day, input.models))
  if (withoutModel) return refused({ code: 'price_model_missing', day: withoutModel })

  const spot = new Map<number, string>()
  for (const price of input.spotPrices) {
    const at = Date.parse(price.start), known = spot.get(at)
    if (known !== undefined && subtractInvoiceDecimals(invoiceDecimal(known), invoiceDecimal(price.orePerKwh)).numerator !== BigInt(0)) return refused({ code: 'spot_price_conflict', at: price.start })
    spot.set(at, price.orePerKwh)
  }
  type Part = { day: string; lastDay: string; model: CompensationInput['models'][number]; status: CustomerVatStatus | null; kwh: ExactInvoiceDecimal; ore: ExactInvoiceDecimal; shared: ExactInvoiceDecimal; unused: ExactInvoiceDecimal | null; hasSharing: boolean }
  const parts: Part[] = []
  const intervals = [...input.intervals].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
  let expected: number | null = null
  const from = input.deliveryFrom === undefined ? null : Date.parse(input.deliveryFrom)
  const until = input.deliveryUntil === undefined ? null : Date.parse(input.deliveryUntil)
  const dayOf = (instant: string | Date) => {
    const day = stockholmDateForInstant(instant)
    return until !== null && day > input.lastDay ? input.lastDay : day
  }
  for (const interval of intervals) {
    const start = Date.parse(interval.start), end = Date.parse(interval.end)
    if (!(start < end) || !/^\d+(\.\d+)?$/.test(interval.kwh)) return refused({ code: 'values_invalid', at: interval.start })
    // A gap would pay too little and an overlap would pay twice.
    const previous = new Date(start - 1)
    if (expected !== null ? start !== expected : from !== null ? start !== from
      : stockholmDateForInstant(previous) >= input.firstDay || stockholmDateForInstant(interval.start) !== input.firstDay) return refused({ code: 'values_incomplete', at: interval.start })
    expected = end
    const day = dayOf(interval.start), lastDay = dayOf(new Date(end - 1))
    if (until !== null ? end > until : lastDay > input.lastDay) return refused({ code: 'values_invalid', at: interval.start })
    const model = modelOn(day, input.models)!, status = vatStatusOn(day, input.vatStatuses)
    // The amount of an interval over a change cannot be divided without guessing.
    if (lastDay !== day && (modelOn(lastDay, input.models) !== model || vatStatusOn(lastDay, input.vatStatuses) !== status)) return refused({ code: 'values_invalid', at: interval.start })
    let price: ExactInvoiceDecimal
    if (model.model.kind === 'fixed') price = invoiceDecimal(model.model.fixedOrePerKwh)
    else {
      if (end - start !== QUARTER || start % QUARTER !== 0) return refused({ code: 'quarter_values_required', at: interval.start })
      const quarter = spot.get(start)
      if (quarter === undefined) return refused({ code: 'spot_price_missing', at: interval.start })
      price = invoiceDecimal(quarter)
    }
    // Consent belongs to the verified supply and term version, never to the price model.
    // The deduction can consume a positive price but cannot create or increase a debt.
    const rule = model.model.negativePrice
    if (rule === 'pay_negative_spot_only' && price.numerator < BigInt(0)) {
      if (model.spotPaymentAccepted !== true) price = zero
    } else {
      price = addInvoiceDecimals(price, invoiceDecimal(model.model.adjustmentOrePerKwh))
      if (rule !== 'pay_negative' && price.numerator < BigInt(0)) price = zero
    }
    const measured = invoiceDecimal(interval.kwh)
    const split = interval.sharing === undefined ? null : sharedQuarter(measured,interval.sharing,model.model.sharedUnusedCompensated)
    if (interval.sharing !== undefined && (!split || day < '2027-01-01' || end-start !== QUARTER || start % QUARTER !== 0))
      return refused({ code:'sharing_review', day })
    const kwh = split?.purchased ?? measured, ore = multiplyInvoiceDecimals(kwh,price), last = parts.at(-1)
    if (last && last.model === model && last.status === status) {
      last.kwh = addInvoiceDecimals(last.kwh,kwh)
      last.ore = addInvoiceDecimals(last.ore,ore)
      last.lastDay = lastDay
      if (split) {
        last.hasSharing = true
        last.shared = addInvoiceDecimals(last.shared,split.shared)
        last.unused = last.unused && split.unused && addInvoiceDecimals(last.unused,split.unused)
      }
    } else parts.push({ day,lastDay,model,status,kwh,ore,shared:split?.shared ?? zero,unused:split ? split.unused : zero,hasSharing:!!split })
  }
  if (expected === null || (until !== null ? expected !== until
    : stockholmDateForInstant(new Date(expected - 1)) !== input.lastDay || stockholmDateForInstant(new Date(expected)) === input.lastDay))
    return refused({ code: 'values_incomplete', at: expected === null ? input.firstDay : new Date(expected).toISOString() })

  const holds: CompensationHold[] = []
  const totals = { 25: BigInt(0), 0: BigInt(0) }
  let total = BigInt(0)
  // A new default version still needs a line for reconciliation. For a single
  // signed price and VAT decision, round the running total just as before the split.
  let runningOre = zero, allocated = BigInt(0)
  const lines = parts.map((part, index): CompensationLine => {
    const previous = parts[index - 1]
    if (!lockedModel || part.model.model !== lockedModel || previous?.model.model !== lockedModel ||
        previous.status !== part.status) {
      runningOre = zero
      allocated = BigInt(0)
    }
    runningOre = addInvoiceDecimals(runningOre, part.ore)
    const rounded = invoiceMinorUnits(divideInvoiceDecimals(runningOre, invoiceDecimal(100)))
    const amount = rounded - allocated, kind = part.status?.status ?? null
    allocated = rounded
    total += amount
    let vatPercent: 25 | 0 | null = null, vat: bigint | null = null
    if (kind === 'taxable' || kind === 'exempt') {
      vatPercent = kind === 'taxable' ? 25 : 0
      const before = vatOf(totals[25], quarterVat)
      totals[vatPercent] += amount
      vat = vatPercent === 25 ? vatOf(totals[25], quarterVat) - before : BigInt(0)
    } else holds.push({ code: kind === null ? 'vat_status_missing' : 'vat_status_needs_decision', day: part.day })
    return {
      firstDay: part.day, lastDay: part.lastDay, kwh: kwhText(part.kwh), modelId: part.model.id, modelName: part.model.model.name,
      // The variable deduction is not a flat adjustment across the invoice line.
      ...(part.model.model.negativePrice === 'pay_negative_spot_only' || invoiceDecimal(part.model.model.adjustmentOrePerKwh).numerator === BigInt(0) ? {} : { adjustmentOrePerKwh: part.model.model.adjustmentOrePerKwh }),
      ...(part.hasSharing ? { totalKwh:kwhText(addInvoiceDecimals(part.kwh,part.shared)), sharedKwh:kwhText(part.shared), ...(part.unused && {unusedSharedKwh:kwhText(part.unused)}) } : {}),
      averageOrePerKwh: part.kwh.numerator === BigInt(0) ? null : decimalText(divideInvoiceDecimals(part.ore, part.kwh), 4),
      amountSekExVat: sek(amount), vatStatus: kind, vatPercent, vatSek: vat === null ? null : sek(vat), vatText: kind === 'exempt' ? VAT_EXEMPTION_TEXT : null,
    }
  })
  const groups: CompensationResult['groups'] = []
  if (lines.some(line => line.vatStatus === 'taxable')) groups.push({ vatPercent: 25, amountSekExVat: sek(totals[25]), vatSek: sek(vatOf(totals[25], quarterVat)), vatText: null })
  if (lines.some(line => line.vatStatus === 'exempt')) groups.push({ vatPercent: 0, amountSekExVat: sek(totals[0]), vatSek: 0, vatText: VAT_EXEMPTION_TEXT })

  // The company's fees are its own sale to the customer: own rows, own VAT, never part of the price.
  const spans: Array<{ row: CompensationInput['models'][number]; first: string; last: string; count: number }> = []
  for (const day of period) {
    const row = modelOn(day, input.models)!, last = spans.at(-1)
    // Keep daily version IDs for reconciliation, but one signed price has one fee period.
    if (last && (last.row === row || (lockedModel && last.row.model === lockedModel && row.model === lockedModel))) { last.last = day; last.count++ } else spans.push({ row, first: day, last: day, count: 1 })
  }
  const charged = spans.filter(span => Number(span.row.model.monthlyFeeSekExVat) > 0)
  // A full monthly fee together with another model in the same month is not decided by the company's setting.
  const undecided = spans.length > 1 && charged.find(span => span.row.model.monthlyFeePartialMonth === 'full')
  if (undecided) holds.push({ code: 'monthly_fee_undecided', day: undecided.first })
  if (charged.length > 0 && input.confirmedFeeVatPercent === null) holds.push({ code: 'fee_vat_unconfirmed' })
  let feeNet = BigInt(0)
  const feeRate = input.confirmedFeeVatPercent === null ? null : divideInvoiceDecimals(invoiceDecimal(input.confirmedFeeVatPercent), invoiceDecimal(100))
  const fees = undecided ? [] : charged.map((span): CompensationFee => {
    const fee = invoiceDecimal(span.row.model.monthlyFeeSekExVat)
    const amount = invoiceMinorUnits(span.row.model.monthlyFeePartialMonth === 'full' ? fee
      : divideInvoiceDecimals(multiplyInvoiceDecimals(fee, invoiceDecimal(span.count)), invoiceDecimal(daysInMonth(span.first))))
    const before = feeRate && vatOf(feeNet, feeRate)
    feeNet += amount
    return { description: `Månadsavgift ${span.row.model.name}`, firstDay: span.first, lastDay: span.last, amountSekExVat: sek(amount),
      vatPercent: input.confirmedFeeVatPercent, vatSek: feeRate === null || before === null ? null : sek(vatOf(feeNet, feeRate) - before) }
  })
  const vatDecided = lines.every(line => line.vatPercent !== null)
  return {
    lines, fees, groups, amountSekExVat: sek(total),
    amountSekIncVat: vatDecided ? sek(total + vatOf(totals[25], quarterVat)) : null,
    feesSekIncVat: undecided || charged.length > 0 && feeRate === null ? null : sek(feeNet + (feeRate ? vatOf(feeNet, feeRate) : BigInt(0))),
    invoiceable: holds.length === 0, holds,
  }
}

/** NY.64: consumption and compensation keep their own VAT. The compensation is deducted last. */
export function amountToPaySek(input: { consumptionIncVatSek: number; compensationIncVatSek: number }): number {
  return sek(invoiceMinorUnits(invoiceDecimal(input.consumptionIncVatSek)) - invoiceMinorUnits(invoiceDecimal(input.compensationIncVatSek)))
}
