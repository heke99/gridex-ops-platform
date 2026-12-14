import { NextRequest } from 'next/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
import legacy from '@/lib/integrations/legacyApiCompatibility.json'
import { buildOpenApiReleaseManifest } from '@/lib/integrations/openApiReleaseManifest'
import { deprecatedLegacyFeature, legacyFeatureDeprecationHeaders } from '@/lib/integrations/legacyCompatibilityStatus'

const SUNSET = '2027-03-31T22:00:00.000Z'
const ANNOUNCED = ['contractsAlias', 'websiteSwitchStatus', 'websiteCustomerEvents', 'customerPortalBundleGet', 'customerMeteringValues',
  'customerSites', 'customerPowerOfAttorneyList', 'customerNotifications', 'partnerLegacyPaths', 'publicContractDiagnostics'] as const

describe('announced legacy features', () => {
  it.each(ANNOUNCED)('%s has the 2027-03-31 sunset and a replacement', (key) => {
    expect(legacy[key]).toMatchObject({ status: 'deprecated_supported', sunset_at: SUNSET })
    expect(legacy[key].replacement.length).toBeGreaterThan(3)
    expect(legacyFeatureDeprecationHeaders(key)).toEqual({
      Deprecation: 'true',
      Sunset: new Date(SUNSET).toUTCString(),
      Link: '</api/v1/openapi/legacy-compatibility.json>; rel="deprecation"; type="application/json"',
    })
  })

  it('lists every announced feature in the release manifest with a date', () => {
    const features = buildOpenApiReleaseManifest().deprecated_features
    for (const key of ANNOUNCED) {
      expect(features).toContainEqual({ feature: legacy[key].feature, replacement: legacy[key].replacement, sunset_at: SUNSET })
    }
    for (const feature of features) expect(Number.isNaN(Date.parse(feature.sunset_at))).toBe(false)
  })

  it('marks only the alias path when two paths share one handler', async () => {
    const handler = deprecatedLegacyFeature('contractsAlias', async (request: NextRequest) => Response.json({ path: request.nextUrl.pathname }), { onlyPath: '/api/v1/contracts' })
    const alias = await handler(new NextRequest('https://fixture.invalid/api/v1/contracts'))
    const canonical = await handler(new NextRequest('https://fixture.invalid/api/v1/public-contracts'))
    expect(alias.headers.get('Deprecation')).toBe('true')
    expect(canonical.headers.get('Deprecation')).toBeNull()
    expect(canonical.headers.get('Sunset')).toBeNull()
  })
})

describe('deprecated routes announce their sunset', () => {
  it.each([
    ['GET', '/api/v1/website/switch-status', () => import('@/app/api/v1/website/switch-status/route').then((m) => m.GET)],
    ['POST', '/api/v1/website/customer-events', () => import('@/app/api/v1/website/customer-events/route').then((m) => m.POST)],
    ['GET', '/api/v1/customer/portal-bundle', () => import('@/app/api/v1/customer/portal-bundle/route').then((m) => m.GET)],
    ['GET', '/api/v1/customer/metering-values', () => import('@/app/api/v1/customer/metering-values/route').then((m) => m.GET)],
    ['GET', '/api/v1/customer/sites', () => import('@/app/api/v1/customer/sites/route').then((m) => m.GET)],
    ['GET', '/api/v1/customer/powers-of-attorney', () => import('@/app/api/v1/customer/powers-of-attorney/route').then((m) => m.GET)],
    ['GET', '/api/v1/customer/notifications', () => import('@/app/api/v1/customer/notifications/route').then((m) => m.GET)],
    ['POST', '/api/v1/customer/notifications/read', () => import('@/app/api/v1/customer/notifications/read/route').then((m) => m.POST)],
    ['GET', '/api/v1/contracts', () => import('@/app/api/v1/contracts/route').then((m) => m.GET)],
  ] as const)('%s %s', async (method, path, load) => {
    const handler = await load() as (request: NextRequest) => Promise<Response>
    // Without a credential each route stops at validation or authentication; the headers still apply.
    const response = await handler(new NextRequest(`https://fixture.invalid${path}`, {
      method, ...(method === 'POST' && { body: '{}', headers: { 'content-type': 'application/json' } }),
    }))
    expect([400, 401]).toContain(response.status)
    expect(response.headers.get('Deprecation')).toBe('true')
    expect(response.headers.get('Sunset')).toBe(new Date(SUNSET).toUTCString())
  })

  it('leaves the canonical public-contracts route undeprecated', async () => {
    const { GET } = await import('@/app/api/v1/public-contracts/route')
    const response = await GET(new NextRequest('https://fixture.invalid/api/v1/public-contracts'))
    expect(response.headers.get('Deprecation')).toBeNull()
  })
})
