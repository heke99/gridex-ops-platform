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
