// API-08: owner decision 2026-12-02 — x-api-key is accepted only before
// 2027-04-01 00:00 Europe/Stockholm (2027-03-31T22:00:00Z); see legacy-api-key-cutoff.test.ts.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import { describe, expect, it, vi } from 'vitest'
import { integrationCredential } from '@/lib/integrations/apiAuth'
import { withApiContractRepresentation } from '@/lib/integrations/apiResponseProfile'
import { LEGACY_API_KEY_SUNSET_AT, legacyApiKeyDeprecationHeaders } from '@/lib/integrations/legacyCompatibilityStatus'
import { buildOpenApiReleaseManifest } from '@/lib/integrations/openApiReleaseManifest'
import { API_DOCUMENTATION_VERSION } from '@/lib/integrations/websiteIntegrationContract'

const documents = ['website-integration-v1', 'customer-portal-v1', 'poa-archive-v1']

describe('legacy x-api-key sunset', () => {
  it('uses the owner-decided cutoff instant', () => {
    expect(LEGACY_API_KEY_SUNSET_AT).toBe('2027-03-31T22:00:00.000Z')
  })

  it('still accepts the x-api-key credential before the cutoff', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(Date.parse(LEGACY_API_KEY_SUNSET_AT) - 1)
      expect(integrationCredential(new NextRequest('https://synthetic.example/', { headers: { 'x-api-key': 'gx_test_synthetic' } })))
        .toEqual({ ok: true, token: 'gx_test_synthetic', legacyApiKey: true })
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends Deprecation and Sunset only to x-api-key callers', async () => {
    const handler = withApiContractRepresentation('website', () => new Response(null, { status: 204 }))
    const legacy = await handler(new NextRequest('https://synthetic.example/api/v1/website/x', { headers: { 'x-api-key': 'k' } }))
    expect(legacy.headers.get('Deprecation')).toBe('true')
    expect(legacy.headers.get('Sunset')).toBe(new Date(LEGACY_API_KEY_SUNSET_AT).toUTCString())
    expect(legacyApiKeyDeprecationHeaders()).toEqual({ Deprecation: 'true', Sunset: legacy.headers.get('Sunset') })
    const bearer = await handler(new NextRequest('https://synthetic.example/api/v1/website/x', { headers: { authorization: 'Bearer k' } }))
    expect(bearer.headers.get('Sunset')).toBeNull()
  })

  // The cutoff is documented from 2026-12-01.2 on, in the current document and the latest release of each
  // document. The immutable 2026-12-01.1 release keeps its earlier announced instant byte for byte.
  it.each(documents)('publishes the cutoff in the current and every release since 2026-12-01.2 of %s', (name) => {
    const releases = readdirSync('docs/openapi/releases')
      .filter((version) => version >= '2026-12-01.2' && existsSync(`docs/openapi/releases/${version}/${name}.json`))
    expect(releases).toContain(API_DOCUMENTATION_VERSION)
    for (const file of [`docs/openapi/${name}.json`, ...releases.map((version) => `docs/openapi/releases/${version}/${name}.json`)]) {
      const document = JSON.parse(readFileSync(file, 'utf8'))
      const scheme = document.components.securitySchemes.legacyApiKeyAuth
      expect(scheme['x-sunset'], file).toBe(LEGACY_API_KEY_SUNSET_AT)
      expect(scheme.description).toContain(LEGACY_API_KEY_SUNSET_AT)
      expect(scheme.description).toContain('401 api_key_header_retired')
      expect(scheme.description).not.toContain('2026-10-31')
      if (document['x-error-codes']) expect(document['x-error-codes'], file).toContain('api_key_header_retired')
    }
    const historical = JSON.parse(readFileSync(`docs/openapi/releases/2026-12-01.1/${name}.json`, 'utf8'))
    expect(historical.components.securitySchemes.legacyApiKeyAuth['x-sunset']).toBe('2027-03-31T23:59:59.000Z')
  })

  it('reports the date in the release manifest and developer guides', () => {
    const entry = buildOpenApiReleaseManifest().deprecated_features.find((feature) => feature.feature === 'x-api-key request header')
    expect(entry?.sunset_at).toBe(LEGACY_API_KEY_SUNSET_AT)
    for (const guide of ['docs/external-website-api-integration-guide.md', 'docs/gridex-customer-portal-api.md']) {
      const text = readFileSync(guide, 'utf8')
      expect(text).toContain('2027-04-01 00:00 Europe/Stockholm')
      expect(text).toContain('2027-03-31T22:00:00Z')
      expect(text).toContain('api_key_header_retired')
    }
  })
})
