import { parseBillingMonth } from '@/lib/time/stockholm'

export function readSubmittedBillingMonth(formData: FormData, { trimWhitespace = false } = {}) {
  const months = formData.getAll('billing_month')
  const [month] = months
  if (months.length !== 1 || typeof month !== 'string') return null
  try {
    return parseBillingMonth(trimWhitespace ? month.trim() : month).value
  } catch {
    return null
  }
}
