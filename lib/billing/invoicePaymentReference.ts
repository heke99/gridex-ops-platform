/**
 * FK-10 N4 / N31: the reference the customer states when paying, from the company's own choice under
 * Fakturering → Inställningar as it was frozen on the invoice's underlay. Pure; nothing is assumed:
 * - the customer states the invoice number: the number as issued;
 * - OCR made from the invoice number: the digits of the number plus the check digit (modulus 10, 2-1 weights);
 * - OCR made by the invoice partner, no choice saved, or a number that cannot be an OCR: no reference.
 */
type Row = Record<string, unknown>

const OCR_MAX_DIGITS = 25

export function ocrFromInvoiceNumber(invoiceNumber: string): string | null {
  // Letters and separators only as a prefix or between groups ("F-2026-0001"); the series is one per company.
  const digits = invoiceNumber.replace(/[^0-9]/g, '')
  if (!digits || !Number(digits) || digits.length + 1 > OCR_MAX_DIGITS) return null
  let sum = 0
  for (let i = 0; i < digits.length; i += 1) {
    const value = Number(digits[digits.length - 1 - i]) * (i % 2 === 0 ? 2 : 1)
    sum += value > 9 ? value - 9 : value
  }
  return `${digits}${(10 - (sum % 10)) % 10}`
}

export function invoicePaymentReference(underlay: Row, invoiceNumber: string | null): string | null {
  const configuration = underlay.billing_configuration_snapshot as Row | null | undefined
  const profile = configuration?.invoice_profile as Row | null | undefined
  if (!invoiceNumber || !profile) return null
  if (profile.paymentReferencePolicy === 'invoice_number') return invoiceNumber
  if (profile.paymentReferencePolicy === 'ocr' && profile.ocrPolicy === 'invoice_number') return ocrFromInvoiceNumber(invoiceNumber)
  return null
}
