// The prices of the renewal and end notices as each customer type reads them. Stored prices are
// exclusive of VAT. A private customer gets every amount including VAT (prisinformationslagen
// (2004:347), samlad åtgärdsplan N13, as in the agreement); a company gets the stored amounts,
// each one marked "exkl. moms". Pure: billing compares the stored numbers, never these texts.

export type NoticePriceVat = { customer: 'private' | 'business'; rate: number | null }

/** private, business (and association), or null when the customer type is not known. */
export function noticeCustomerKind(customerType: string | null | undefined): NoticePriceVat['customer'] | null {
  if (customerType === 'private') return 'private'
  return customerType === 'business' || customerType === 'association' ? 'business' : null
}

export function vatPercentText(rate: number): string {
  return new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 2 }).format(rate * 100)
}

const EX_VAT = ' exkl. moms'
/** Every amount with its unit, and the stored price's own VAT mark after it: "49 kr/mån exkl. moms". */
const AMOUNT = /(?<![\p{L}\d,.])([−-]?(?:\d{1,3}(?:\s\d{3})+|\d+)(?:,\d+)?) ((?:kr|öre)(?:\/[^\s;]+| engångsavgift)?)(?![\p{L}\d])(?: exkl\. moms)?/gu

function amountIncludingVat(amount: string, unit: string, rate: number): string {
  const value = Number(amount.replace(/\s/g, '').replace('−', '-').replace(',', '.'))
  // Yearly, monthly and one-off amounts to the öre; energy prices with the decimals they need.
  const digits = unit.startsWith('öre') ? 4 : unit === 'kr/kWh' ? 6 : 2
  return new Intl.NumberFormat('sv-SE', { maximumFractionDigits: digits }).format(Number((value * (1 + rate)).toFixed(digits)))
}

/** One stored price line (exkl. moms, or marked momsfri) for the customer type. */
export function customerPriceLine(line: string, vat: NoticePriceVat): string {
  if (line.includes(' momsfri')) return line
  const label = vat.customer === 'private' ? 'inkl. moms' : 'exkl. moms'
  const shown = line.replace(AMOUNT, (_found, amount: string, unit: string) =>
    `${vat.customer === 'private' ? amountIncludingVat(amount, unit, vat.rate ?? 0) : amount} ${unit} ${label}`)
  // No amount of its own: the spot price by the contract's terms, a percentage or a count.
  return vat.customer === 'private' ? shown.replaceAll(EX_VAT, '') : shown
}

/** The sentence after the prices. */
export function customerVatSentence(vat: NoticePriceVat): string {
  if (vat.customer === 'private') return `Priserna anges inklusive moms (${vatPercentText(vat.rate ?? 0)} %).`
  return vat.rate === null ? 'Priserna anges exklusive moms. Moms tillkommer.'
    : `Priserna anges exklusive moms. Moms (${vatPercentText(vat.rate)} %) tillkommer.`
}

/**
 * Whether the company's own text about the price after the end says how VAT is included for this
 * customer. Text without amounts needs no statement; a private customer needs "inkl. moms".
 */
export function followOnPriceVatStated(text: string, customer: NoticePriceVat['customer']): boolean {
  if (!/\d\s*(?:kr|öre)/i.test(text)) return true
  const including = /\bink(?:l\.?|lusive)\s*moms/i.test(text)
  return customer === 'private' ? including : including || /\bexk(?:l\.?|lusive)\s*moms/i.test(text)
}
