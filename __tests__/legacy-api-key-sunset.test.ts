// API-08: owner decision 2026-12-01 — x-api-key stays supported until 2027-03-31.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import { describe, expect, it } from 'vitest'
import { integrationCredential } from '@/lib/integrations/apiAuth'
import { withApiContractRepresentation } from '@/lib/integrations/apiResponseProfile'
import { LEGACY_API_KEY_SUNSET_AT, legacyApiKeyDeprecationHeaders } from '@/lib/integrations/legacyCompatibilityStatus'
import { buildOpenApiReleaseManifest } from '@/lib/integrations/openApiReleaseManifest'
import { API_DOCUMENTATION_VERSION } from '@/lib/integrations/websiteIntegrationContract'

const documents = ['website-integration-v1', 'customer-portal-v1', 'poa-archive-v1']

describe('legacy x-api-key sunset', () => {
  it('uses the owner-decided date, which has not passed', () => {
    expect(LEGACY_API_KEY_SUNSET_AT).toBe('2027-03-31T23:59:59.000Z')
    expect(Date.parse(LEGACY_API_KEY_SUNSET_AT)).toBeGreaterThan(Date.now())
  })

  it('still accepts the x-api-key credential before the sunset', () => {
    expect(integrationCredential(new NextRequest('https://synthetic.example/', { headers: { 'x-api-key': 'gx_test_synthetic' } })))
      .toEqual({ ok: true, token: 'gx_test_synthetic', legacyApiKey: true })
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

  // Every release from 2026-12-01.1 on carries the sunset, including the latest release of each document.
  it.each(documents)('publishes the same date in the current and every release since 2026-12-01.1 of %s', (name) => {
    const releases = readdirSync('docs/openapi/releases')
      .filter((version) => version >= '2026-12-01.1' && existsSync(`docs/openapi/releases/${version}/${name}.json`))
    expect(releases).toContain('2026-12-01.1')
    if (name !== 'poa-archive-v1') expect(releases).toContain(API_DOCUMENTATION_VERSION)
    for (const file of [`docs/openapi/${name}.json`, ...releases.map((version) => `docs/openapi/releases/${version}/${name}.json`)]) {
      const scheme = JSON.parse(readFileSync(file, 'utf8')).components.securitySchemes.legacyApiKeyAuth
      expect(scheme['x-sunset'], file).toBe(LEGACY_API_KEY_SUNSET_AT)
      expect(scheme.description).toContain(LEGACY_API_KEY_SUNSET_AT)
      expect(scheme.description).not.toContain('2026-10-31')
    }
  })

  it('reports the date in the release manifest and developer guides', () => {
    const entry = buildOpenApiReleaseManifest().deprecated_features.find((feature) => feature.feature === 'x-api-key request header')
    expect(entry?.sunset_at).toBe(LEGACY_API_KEY_SUNSET_AT)
    for (const guide of ['docs/external-website-api-integration-guide.md', 'docs/gridex-customer-portal-api.md']) {
      expect(readFileSync(guide, 'utf8')).toContain('2027-03-31')
    }
  })
})
