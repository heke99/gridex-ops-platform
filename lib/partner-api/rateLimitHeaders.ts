import {
  currentIntegrationApiResponseContext,
  type IntegrationApiResponseContext,
} from '@/lib/integrations/apiAuth'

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
    if (rateLimit.resetAt) headers['X-RateLimit-Reset'] = rateLimit.resetAt
  }
  if (context?.retryAfterSeconds) headers['Retry-After'] = String(context.retryAfterSeconds)
  return headers
}
