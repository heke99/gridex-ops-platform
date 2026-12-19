// Samlad åtgärdsplan 2026-12-19, avsnitt 13 delspår 4: the duplicate card on a
// website application links to the open case under "Kontrollera kund".
import { describe, expect, it } from 'vitest'
import { matchReviewCaseHref } from '@/lib/customers/matchReviewCaseLink'

const CASE_ID = '6f1c7a52-3b8e-4d7a-9c1e-2a5b8d0f4e31'

describe('matchReviewCaseHref', () => {
  it('points an open case at its own card on the match review page', () => {
    expect(matchReviewCaseHref({ id: CASE_ID, status: 'open' })).toBe(`/admin/customers/match-reviews#arende-${CASE_ID}`)
  })

  it('gives no link for a decided case, which the page no longer lists', () => {
    expect(matchReviewCaseHref({ id: CASE_ID, status: 'resolved' })).toBeNull()
    expect(matchReviewCaseHref({ id: CASE_ID, status: null })).toBeNull()
  })

  it('gives no link for a missing or malformed id', () => {
    expect(matchReviewCaseHref(null)).toBeNull()
    expect(matchReviewCaseHref({ id: 'arende"><script>', status: 'open' })).toBeNull()
    expect(matchReviewCaseHref({ id: undefined, status: 'open' })).toBeNull()
  })
})
