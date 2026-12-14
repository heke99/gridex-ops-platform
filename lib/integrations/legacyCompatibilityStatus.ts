import legacyCompatibility from './legacyApiCompatibility.json'

export const LEGACY_COMPATIBILITY_PATH = '/api/v1/openapi/legacy-compatibility.json'
export const LEGACY_COMPATIBILITY = legacyCompatibility

export function publicContractDiagnosticsDeprecationHeaders(): Record<string, string> {
  const { sunset_at } = LEGACY_COMPATIBILITY.publicContractDiagnostics
  return { Deprecation: 'true', ...(sunset_at ? { Sunset: new Date(sunset_at).toUTCString() } : {}) }
}

/**
 * Single source for the x-api-key cutoff (owner decision 2026-12-02): the header is
 * accepted strictly before 2027-04-01 00:00 Europe/Stockholm (2027-03-31T22:00:00Z)
 * and rejected from that instant on. Runtime, release manifest, OpenAPI and the
 * Sunset response header all read this value.
 */
export const LEGACY_API_KEY_SUNSET_AT: string = LEGACY_COMPATIBILITY.legacyApiKeyHeader.sunset_at
const LEGACY_API_KEY_CUTOFF_MS = Date.parse(LEGACY_API_KEY_SUNSET_AT)
if (!Number.isFinite(LEGACY_API_KEY_CUTOFF_MS)) throw new Error('legacyApiKeyHeader.sunset_at must be an ISO instant')

export const LEGACY_API_KEY_RETIRED_ERROR_CODE = 'api_key_header_retired' as const
export const LEGACY_API_KEY_RETIRED_MESSAGE =
  'The x-api-key header is no longer accepted. Send the API key as Authorization: Bearer <GRIDEX_API_KEY>.'

/** True from the cutoff instant on (inclusive). */
export function legacyApiKeyHeaderRetired(nowMs: number = Date.now()): boolean {
  return nowMs >= LEGACY_API_KEY_CUTOFF_MS
}

export function legacyApiKeyDeprecationHeaders(): Record<string, string> {
  return { Deprecation: 'true', Sunset: new Date(LEGACY_API_KEY_SUNSET_AT).toUTCString() }
}

/** Same precedence as integrationCredential: x-api-key counts only without Authorization. */
export function isLegacyApiKeyRequest(request: { headers: Headers }): boolean {
  return request.headers.get('authorization') === null && Boolean(request.headers.get('x-api-key')?.trim())
}

/** Adds the x-api-key Deprecation/Sunset headers to a response for legacy-key requests only. */
export function withLegacyApiKeyDeprecation<T extends Response>(request: { headers: Headers }, response: T): T {
  if (isLegacyApiKeyRequest(request)) {
    for (const [name, value] of Object.entries(legacyApiKeyDeprecationHeaders())) response.headers.set(name, value)
  }
  return response
}

export type LegacyFeatureKey = keyof typeof LEGACY_COMPATIBILITY

/** Deprecation, Sunset and a link to the compatibility status for one catalogued legacy feature. */
export function legacyFeatureDeprecationHeaders(key: LegacyFeatureKey): Record<string, string> {
  const { sunset_at } = LEGACY_COMPATIBILITY[key]
  return {
    Deprecation: 'true',
    ...(sunset_at ? { Sunset: new Date(sunset_at).toUTCString() } : {}),
    Link: `<${LEGACY_COMPATIBILITY_PATH}>; rel="deprecation"; type="application/json"`,
  }
}

/** Marks a response as a deprecated legacy feature; an existing Link header is kept. */
export function markLegacyFeature<T extends Response>(key: LegacyFeatureKey, response: T): T {
  for (const [name, value] of Object.entries(legacyFeatureDeprecationHeaders(key))) {
    if (name === 'Link') response.headers.append(name, value)
    else response.headers.set(name, value)
  }
  return response
}

/** Wraps a route handler so every response carries the feature's deprecation headers. */
export function deprecatedLegacyFeature<Req extends { nextUrl: { pathname: string } }, Args extends unknown[], R extends Response>(
  key: LegacyFeatureKey,
  handler: (request: Req, ...args: Args) => Promise<R>,
  options: { onlyPath?: string } = {},
) {
  return async (request: Req, ...args: Args): Promise<R> => {
    const response = await handler(request, ...args)
    if (options.onlyPath && request.nextUrl.pathname.replace(/\/$/, '') !== options.onlyPath) return response
    return markLegacyFeature(key, response)
  }
}
