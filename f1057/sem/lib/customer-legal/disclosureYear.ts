import { strictIsoDate } from '@/lib/time/stockholm'

export function validDisclosureDate(value: unknown): value is string {
  try { return strictIsoDate(value) === value } catch { return false }
}

export const E54_EFFECTIVE = '2026-02-01'

// A10 concerns the first invoice AFTER July 1 and subsequent invoices.
// Without the actual date, a two-year-old disclosure cannot be qualified.
export function disclosureYearMatches(year: number | null, invoiceYear: number, invoiceOn?: string) {
  if (!Number.isInteger(invoiceYear) || invoiceYear < 2026 || invoiceYear > 9999) return false
  if (invoiceYear === 2026 && invoiceOn === undefined) return false
  if (invoiceOn !== undefined && (!validDisclosureDate(invoiceOn) || invoiceOn < E54_EFFECTIVE || !invoiceOn.startsWith(invoiceYear + '-'))) return false
  return year === invoiceYear - 1
    || (year === invoiceYear - 2 && invoiceOn !== undefined && invoiceOn <= invoiceYear + '-07-01')
}
