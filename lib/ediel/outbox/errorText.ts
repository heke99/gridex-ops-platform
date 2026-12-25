import { isReviewDenialReason } from './reviewDenial'
/** Text i utkorgen för fel som handläggaren själv ska åtgärda. Null för andra fel. */
export function outboxErrorText(lastError: unknown): string | null {
  if (isReviewDenialReason(lastError)) return lastError
  if (typeof lastError !== 'string') return null
  if (lastError.includes('ediel_permission_termination_date_not_today')) return 'Uppsägningen skickades inte: den bär ett tidigare datum. Begär uppsägningen igen, så skapas en ny med dagens datum.'
  if (lastError.includes('ediel_permission_correction_date_not_today')) return 'Rättelsen skickades inte: den bär ett tidigare datum. Gör om rättelsen med dagens datum.'
  return null
}
