/**
 * Link from a website application's duplicate card to its case under
 * "Kontrollera kund" (app/admin/customers/match-reviews), which gives each open
 * case the anchor `arende-<id>`. Decided cases are no longer listed there, so
 * they get no link.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const MATCH_REVIEWS_PATH = '/admin/customers/match-reviews'

export function matchReviewCaseHref(reviewCase: { id?: unknown; status?: unknown } | null | undefined): string | null {
  if (!reviewCase || reviewCase.status !== 'open') return null
  const id = typeof reviewCase.id === 'string' ? reviewCase.id.trim() : ''
  return UUID.test(id) ? `${MATCH_REVIEWS_PATH}#arende-${id.toLowerCase()}` : null
}
