import {
  currentIntegrationApiResponseContext,
  type IntegrationApiResponseContext,
} from '@/lib/integrations/apiAuth'

const RESET_TIMESTAMP = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-]\d{2}:[0-5]\d)$/

/** A reset instant the client can rely on: zoned ISO timestamp on a real calendar day. */
function verifiedResetAt(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const day = RESET_TIMESTAMP.exec(value)?.[1]
  if (!day || !Number.isFinite(Date.parse(value))) return null
  // Date.parse may normalize impossible dates; check the supplied calendar day itself.
  const midnight = new Date(`${day}T00:00:00Z`)
  return Number.isFinite(midnight.getTime()) && midnight.toISOString().slice(0, 10) === day ? value : null
}

/**
 * Rate-limit headers from the shared integration authentication. Callers pass
 * the authentication result explicitly so the 429 headers never depend on
 * request-context propagation; the request context is only a fallback (API-19).
 */
export function partnerRateLimitHeaders(source?: IntegrationApiResponseContext | null): Record<string, string> {
  const context = source ?? currentIntegrationApiResponseContext()
  const headers: Record<string, string> = {}
  const rateLimit = context?.rateLimit
  if (rateLimit) {
    headers['X-RateLimit-Limit'] = String(rateLimit.limit)
    headers['X-RateLimit-Remaining'] = String(rateLimit.remaining)
  }
  // Unknown or malformed reset times leave both hints absent instead of inventing a delay.
  const resetAt = verifiedResetAt(rateLimit?.resetAt)
  if (resetAt) {
    headers['X-RateLimit-Reset'] = resetAt
    const delay = context?.retryAfterSeconds
    if (typeof delay === 'number' && Number.isSafeInteger(delay) && delay >= 1) headers['Retry-After'] = String(delay)
  }
  return headers
}
