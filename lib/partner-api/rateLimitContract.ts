const rateLimitedResponse = {
  description: 'Rate limit exceeded for the API credential. Retry after the number of seconds in Retry-After.',
  headers: {
    'Retry-After': { description: 'Seconds until a new request may be sent.', schema: { type: 'integer', minimum: 1 } },
    'X-RateLimit-Limit': { description: 'Requests allowed in the current window.', schema: { type: 'integer' } },
    'X-RateLimit-Remaining': { description: 'Requests remaining in the current window.', schema: { type: 'integer' } },
    'X-RateLimit-Reset': { description: 'Time when the current window resets.', schema: { type: 'string', format: 'date-time' } },
  },
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
}

const httpMethods = ['get', 'put', 'post', 'delete', 'patch'] as const

/** Declares the shared 429 response on every Partner operation. */
export function withPartnerRateLimitResponses<T extends { paths: object; components: object }>(document: T): T {
  const paths = Object.fromEntries(Object.entries(document.paths).map(([path, item]) => [
    path,
    Object.fromEntries(Object.entries(item as Record<string, unknown>).map(([key, operation]) => {
      if (!(httpMethods as readonly string[]).includes(key) || !operation || typeof operation !== 'object') return [key, operation]
      const responses = (operation as { responses?: Record<string, unknown> }).responses ?? {}
      return [key, { ...operation, responses: { ...responses, '429': { $ref: '#/components/responses/RateLimited' } } }]
    })),
  ]))
  const components = document.components as { responses?: Record<string, unknown> }
  return {
    ...document,
    paths,
    components: { ...components, responses: { ...components.responses, RateLimited: rateLimitedResponse } },
  } as T
}
