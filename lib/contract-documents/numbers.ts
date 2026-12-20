/**
 * Exact decimal arithmetic and Swedish number formatting for contract
 * documents. Values are kept as rationals (bigint numerator / denominator) so
 * VAT is applied once and rounded once, half away from zero, at display.
 */

export type ContractDecimalInput = number | string

export type Rational = { readonly num: bigint; readonly den: bigint }

const NBSP = '\u00a0'
const MAX_DECIMALS = 6
// BigInt(…) rather than literals: tsconfig targets ES2017.
const ZERO = BigInt(0)
const ONE = BigInt(1)
const TWO = BigInt(2)
const TEN = BigInt(10)
const HUNDRED = BigInt(100)

export class ContractNumberError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ContractNumberError'
  }
}

/** Parses 2.5, "2,50" or "-12.5" exactly. At most six decimals. */
export function parseContractDecimal(value: ContractDecimalInput): Rational {
  let text: string
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new ContractNumberError('Talet är inte ändligt.')
    text = value.toFixed(MAX_DECIMALS)
  } else if (typeof value === 'string') {
    text = value.trim().replace(',', '.')
  } else {
    throw new ContractNumberError('Talet saknas eller har fel typ.')
  }
  const match = /^(-?)(\d+)(?:\.(\d{1,6}))?$/.exec(text)
  if (!match) throw new ContractNumberError(`"${String(value)}" är inte ett tal med högst ${MAX_DECIMALS} decimaler.`)
  const decimals = match[3] ?? ''
  const den = TEN ** BigInt(decimals.length)
  const magnitude = BigInt(match[2]) * den + (decimals ? BigInt(decimals) : ZERO)
  return { num: match[1] === '-' && magnitude !== ZERO ? -magnitude : magnitude, den }
}

export function rationalFromInteger(value: number): Rational {
  return { num: BigInt(value), den: ONE }
}

export function multiplyRational(a: Rational, b: Rational): Rational {
  return { num: a.num * b.num, den: a.den * b.den }
}

export function subtractRational(a: Rational, b: Rational): Rational {
  return { num: a.num * b.den - b.num * a.den, den: a.den * b.den }
}

export function compareRational(a: Rational, b: Rational): number {
  const left = a.num * b.den
  const right = b.num * a.den
  return left === right ? 0 : left < right ? -1 : 1
}

export function isIntegerRational(value: Rational): boolean {
  return value.num % value.den === ZERO
}

/** The value scaled by 10^decimals and rounded half away from zero. */
export function roundRational(value: Rational, decimals: number): bigint {
  const scaled = value.num * TEN ** BigInt(decimals)
  const negative = scaled < ZERO
  const magnitude = negative ? -scaled : scaled
  const quotient = magnitude / value.den
  const remainder = magnitude % value.den
  const rounded = remainder * TWO >= value.den ? quotient + ONE : quotient
  return negative ? -rounded : rounded
}

/** Gross price from a net price and a VAT rate in percent (25 means 25 %). */
export function addVat(net: Rational, vatRatePercent: Rational): Rational {
  return multiplyRational(net, { num: HUNDRED * vatRatePercent.den + vatRatePercent.num, den: HUNDRED * vatRatePercent.den })
}

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, NBSP)
}

/** Formats an integer that is already scaled by 10^decimals: 250, 2 → "2,50". */
export function formatScaledSwedish(scaled: bigint, decimals: number, options: { trimZeros?: boolean } = {}): string {
  const negative = scaled < ZERO
  const digits = (negative ? -scaled : scaled).toString().padStart(decimals + 1, '0')
  const integerPart = groupThousands(digits.slice(0, digits.length - decimals))
  let fraction = decimals > 0 ? digits.slice(digits.length - decimals) : ''
  if (options.trimZeros) fraction = fraction.replace(/0+$/, '')
  const body = fraction ? `${integerPart},${fraction}` : integerPart
  return negative && /[1-9]/.test(digits) ? `-${body}` : body
}

/** Swedish rendering with a fixed number of decimals: 2.5 → "2,50". */
export function formatFixedSwedish(value: Rational, decimals: number): string {
  return formatScaledSwedish(roundRational(value, decimals), decimals)
}

/** Up to `decimals` decimals, trailing zeros dropped: 12.5 → "12,5", 50 → "50". */
export function formatTrimmedSwedish(value: Rational, decimals: number): string {
  return formatScaledSwedish(roundRational(value, decimals), decimals, { trimZeros: true })
}

/** Kronor: whole kronor without decimals, otherwise two decimals: 40 → "40", 39.875 → "39,88". */
export function formatKronorSwedish(value: Rational): string {
  const cents = roundRational(value, 2)
  return cents % HUNDRED === ZERO ? formatScaledSwedish(cents / HUNDRED, 0) : formatScaledSwedish(cents, 2)
}
