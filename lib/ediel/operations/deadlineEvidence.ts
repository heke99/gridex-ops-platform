import { instant, stockholmDatum } from '@/lib/ediel/rules/tid'
import { present, validScope, type ReviewScope } from './statutoryReview'

export { present, validScope, type ReviewScope }
export type ReviewEvent = ReviewScope & { at: string, reference: string }

export function boundTime(scope: ReviewScope, event: ReviewEvent): bigint {
  if (!validScope(scope) || !validScope(event) || scope.companyId !== event.companyId ||
      scope.environment !== event.environment || scope.caseId !== event.caseId ||
      scope.legalPartyId !== event.legalPartyId || scope.objectId !== event.objectId ||
      !present(event.reference) || !present(event.at)) {
    throw new Error('Händelsen saknar styrkt koppling till ärendet.')
  }
  const ms = instant(event.at).epochMs
  // The shared parser validates at most six fractional digits, while Date
  // stores the first three. Preserve the rest for ordering within a millisecond.
  const fraction = event.at.match(/\.(\d{1,6})/)?.[1] ?? ''
  return BigInt(ms) * BigInt(1000) + BigInt(fraction.padEnd(6, '0').slice(3))
}

export function boundDay(scope: ReviewScope, event: ReviewEvent): string {
  boundTime(scope, event)
  return stockholmDatum(event.at)
}

// Internal observations only. No authorization, dispatch or automatic holiday
// adjustment follows from this result. A date is the nominal calendar boundary.
export type Observation = {
  rule: string
  status: 'held' | 'outside' | 'watch' | 'observed' | 'late'
  date: string | null
  reason: string
}

export function observation(rule: string, status: Observation['status'], reason: string, date: string | null = null): Observation {
  return { rule, status, reason, date }
}
