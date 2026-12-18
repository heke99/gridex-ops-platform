import { instant, stockholmDatum } from '@/lib/ediel/rules/tid'

// The legal party is the one responsible in this case, not necessarily
// the technical sender. Bind evidence before interpreting its timestamp.
export type ReviewScope = {
  companyId: string
  environment: 'test' | 'production'
  caseId: string
  legalPartyId: string
  objectId: string
}
export type ReviewEvent = ReviewScope & { at: string, reference: string }

const keys = ['companyId', 'environment', 'caseId', 'legalPartyId', 'objectId'] as const
export function present(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value
}
export function validScope(scope: ReviewScope): boolean {
  return (scope?.environment === 'test' || scope?.environment === 'production') && keys.every(k => present(scope[k]))
}

export function boundTime(scope: ReviewScope, event: ReviewEvent): bigint {
  if (!validScope(scope) || !keys.every(k => scope[k] === event?.[k]) || !present(event.reference) || !present(event.at)) {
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
