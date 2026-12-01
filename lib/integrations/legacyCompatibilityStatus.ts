import legacyCompatibility from './legacyApiCompatibility.json'

export const LEGACY_COMPATIBILITY_PATH = '/api/v1/openapi/legacy-compatibility.json'
export const LEGACY_COMPATIBILITY = legacyCompatibility

export function publicContractDiagnosticsDeprecationHeaders(): Record<string, string> {
  const { sunset_at } = LEGACY_COMPATIBILITY.publicContractDiagnostics
  return { Deprecation: 'true', ...(sunset_at ? { Sunset: new Date(sunset_at).toUTCString() } : {}) }
}

/** Single source for the x-api-key sunset (owner decision 2026-12-01). */
export const LEGACY_API_KEY_SUNSET_AT: string = LEGACY_COMPATIBILITY.legacyApiKeyHeader.sunset_at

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
