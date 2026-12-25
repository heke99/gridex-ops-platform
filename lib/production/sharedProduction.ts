import {
  addInvoiceDecimals, invoiceDecimal, multiplyInvoiceDecimals, subtractInvoiceDecimals, type ExactInvoiceDecimal,
} from '@/lib/pricing/exactInvoiceDecimal'

export type QuarterSharing = {
  caseId: string; share: string; hold: string | null
  outputs: Array<{ external: true; reviewId: string; pointId: string; share: string; kwh?: never; valueId?: never; sourceMessageId?: never } |
    { external?: false; reviewId: string; pointId: string; share: string; kwh: string; valueId: string; sourceMessageId?: string }>
}

const zero = invoiceDecimal(0)
const present = (v:unknown): v is string => typeof v === 'string' && v.trim().length > 0
const quantity = (v:unknown): v is string => present(v) && /^\d+(\.\d+)?$/.test(v)
const validShare = (v:unknown): v is string => quantity(v) && /^([01](\.\d{1,6})?)$/.test(v) &&
  invoiceDecimal(v).numerator > BigInt(0) && invoiceDecimal(v).numerator <= invoiceDecimal(v).denominator

// Only reviewed fractions of measured input are accepted here. No allocation between cases.
export function sharedQuarter(measured: ExactInvoiceDecimal, input: QuarterSharing | {hold:string}, compensateUnused:boolean) {
  if (!input || input.hold !== null || !('caseId' in input) || !present(input.caseId) || !validShare(input.share) ||
      !Array.isArray(input.outputs) || !input.outputs.length) return null
  let external = false
  let sum = zero, deducted = zero
  const points = new Set<string>(), values = new Set<string>(), reviews = new Set<string>()
  const deductions = []
  for (const out of input.outputs) {
    if (!present(out?.pointId) || !present(out.reviewId) || points.has(out.pointId) ||
        reviews.has(out.reviewId) || !validShare(out.share)) return null
    points.add(out.pointId)
    reviews.add(out.reviewId)
    const share = invoiceDecimal(out.share)
    sum = addInvoiceDecimals(sum,share)
    if (out.external === true) {
      if (compensateUnused || 'kwh' in out || 'valueId' in out || 'sourceMessageId' in out) return null
      external = true
      continue
    }
    if (!present(out.valueId) || values.has(out.valueId) || !quantity(out.kwh)) return null
    values.add(out.valueId)
    const consumption = invoiceDecimal(out.kwh)
    const allocated = multiplyInvoiceDecimals(measured,share)
    const used = subtractInvoiceDecimals(allocated,consumption).numerator > BigInt(0) ? consumption : allocated
    deducted = addInvoiceDecimals(deducted,used)
    deductions.push({pointId:out.pointId,valueId:out.valueId,kwh:used})
  }
  if (subtractInvoiceDecimals(sum,invoiceDecimal(input.share)).numerator !== BigInt(0)) return null
  const allocated = multiplyInvoiceDecimals(measured,sum)
  const unused = external ? null : subtractInvoiceDecimals(allocated,deducted)
  const shared = compensateUnused ? deducted : allocated
  return { deductions, unused, shared, purchased:subtractInvoiceDecimals(measured,shared) }
}

// Exact finite decimals from meter values and shares. No rounding of energy.
export function kwhText(value:ExactInvoiceDecimal):string {
  let n = value.numerator
  const d = value.denominator
  if (n < BigInt(0) || d <= BigInt(0)) throw new Error('production_quantity_invalid')
  let divisor = d
  for (const factor of [BigInt(2),BigInt(5)]) {
    while (divisor % factor === BigInt(0)) divisor /= factor
  }
  if (divisor !== BigInt(1)) throw new Error('production_quantity_invalid')
  let result = String(n/d)
  n %= d
  if (n) result += '.'
  while (n) {
    n *= BigInt(10)
    result += String(n/d)
    n %= d
  }
  return result
}
