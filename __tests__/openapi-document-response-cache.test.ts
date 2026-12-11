import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET as latest } from '@/app/api/v1/openapi/customer-portal-v1.json/route'
import { GET as archived } from '@/app/api/v1/openapi/2026-12-01.1/customer-portal-v1.json/route'
import { GET as immutableLatest } from '@/app/api/v1/openapi/2026-12-01.2/customer-portal-v1.json/route'
import { GET as releaseManifest } from '@/app/api/v1/openapi/release-manifest.json/route'
import { GET as legacyCompatibilityStatus } from '@/app/api/v1/openapi/legacy-compatibility.json/route'
import legacyCompatibilitySpec from '@/docs/openapi/legacy-compatibility-status-v1.json'
import { publicRouteContract } from '@/lib/api/publicRouteRegistry'
import latestDocument from '@/docs/openapi/customer-portal-v1.json'
import archivedDocument from '@/docs/openapi/releases/2026-12-01.1/customer-portal-v1.json'
import immutableLatestDocument from '@/docs/openapi/releases/2026-12-01.2/customer-portal-v1.json'
import { openApiDocumentResponse, serializeOpenApiDocument } from '@/lib/integrations/openApiResponse'

import { GET as getPortal0802_1 } from '@/app/api/v1/openapi/2026-08-02.1/customer-portal-v1.json/route'
import documentPortal0802_1 from '@/docs/openapi/releases/2026-08-02.1/customer-portal-v1.json'
import { GET as getWebsite0802_1 } from '@/app/api/v1/openapi/2026-08-02.1/website-integration-v1.json/route'
import documentWebsite0802_1 from '@/docs/openapi/releases/2026-08-02.1/website-integration-v1.json'
import { GET as getPortal0803_1 } from '@/app/api/v1/openapi/2026-08-03.1/customer-portal-v1.json/route'
import documentPortal0803_1 from '@/docs/openapi/releases/2026-08-03.1/customer-portal-v1.json'
import { GET as getWebsite0803_1 } from '@/app/api/v1/openapi/2026-08-03.1/website-integration-v1.json/route'
import documentWebsite0803_1 from '@/docs/openapi/releases/2026-08-03.1/website-integration-v1.json'
import { GET as getPortal0804_1 } from '@/app/api/v1/openapi/2026-08-04.1/customer-portal-v1.json/route'
import documentPortal0804_1 from '@/docs/openapi/releases/2026-08-04.1/customer-portal-v1.json'
import { GET as getWebsite0804_1 } from '@/app/api/v1/openapi/2026-08-04.1/website-integration-v1.json/route'
import documentWebsite0804_1 from '@/docs/openapi/releases/2026-08-04.1/website-integration-v1.json'
import { GET as getPortal0804_2 } from '@/app/api/v1/openapi/2026-08-04.2/customer-portal-v1.json/route'
import documentPortal0804_2 from '@/docs/openapi/releases/2026-08-04.2/customer-portal-v1.json'
import { GET as getWebsite0804_2 } from '@/app/api/v1/openapi/2026-08-04.2/website-integration-v1.json/route'
import documentWebsite0804_2 from '@/docs/openapi/releases/2026-08-04.2/website-integration-v1.json'
import { GET as getPortal0804_3 } from '@/app/api/v1/openapi/2026-08-04.3/customer-portal-v1.json/route'
import documentPortal0804_3 from '@/docs/openapi/releases/2026-08-04.3/customer-portal-v1.json'
import { GET as getWebsite0804_3 } from '@/app/api/v1/openapi/2026-08-04.3/website-integration-v1.json/route'
import documentWebsite0804_3 from '@/docs/openapi/releases/2026-08-04.3/website-integration-v1.json'
import { GET as getPortal0805_1 } from '@/app/api/v1/openapi/2026-08-05.1/customer-portal-v1.json/route'
import documentPortal0805_1 from '@/docs/openapi/releases/2026-08-05.1/customer-portal-v1.json'
import { GET as getWebsite0805_1 } from '@/app/api/v1/openapi/2026-08-05.1/website-integration-v1.json/route'
import documentWebsite0805_1 from '@/docs/openapi/releases/2026-08-05.1/website-integration-v1.json'
import { GET as getPortal0805_2 } from '@/app/api/v1/openapi/2026-08-05.2/customer-portal-v1.json/route'
import documentPortal0805_2 from '@/docs/openapi/releases/2026-08-05.2/customer-portal-v1.json'
import { GET as getWebsite0805_2 } from '@/app/api/v1/openapi/2026-08-05.2/website-integration-v1.json/route'
import documentWebsite0805_2 from '@/docs/openapi/releases/2026-08-05.2/website-integration-v1.json'
import { GET as getPortal0810_1 } from '@/app/api/v1/openapi/2026-08-10.1/customer-portal-v1.json/route'
import documentPortal0810_1 from '@/docs/openapi/releases/2026-08-10.1/customer-portal-v1.json'
import { GET as getWebsite0810_1 } from '@/app/api/v1/openapi/2026-08-10.1/website-integration-v1.json/route'
import documentWebsite0810_1 from '@/docs/openapi/releases/2026-08-10.1/website-integration-v1.json'
import { GET as getPortal0814_1 } from '@/app/api/v1/openapi/2026-08-14.1/customer-portal-v1.json/route'
import documentPortal0814_1 from '@/docs/openapi/releases/2026-08-14.1/customer-portal-v1.json'
import { GET as getWebsite0814_1 } from '@/app/api/v1/openapi/2026-08-14.1/website-integration-v1.json/route'
import documentWebsite0814_1 from '@/docs/openapi/releases/2026-08-14.1/website-integration-v1.json'
import { GET as laterNormalized } from '@/app/api/v1/openapi/2026-08-19.1/customer-portal-v1.json/route'
import laterNormalizedDocument from '@/docs/openapi/releases/2026-08-19.1/customer-portal-v1.json'

vi.mock('node:crypto', async original => {
  const native = await original<typeof import('node:crypto')>()
  return { ...native, createHash: vi.fn(native.createHash) }
})

beforeEach(() => { vi.mocked(createHash).mockClear() })
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('serialized OpenAPI response artifacts', () => {
  it.each([
    ['current alias', latest, latestDocument, '/api/v1/openapi/customer-portal-v1.json', 'no-store, max-age=0, must-revalidate'],
    ['versioned latest', immutableLatest, immutableLatestDocument, '/api/v1/openapi/2026-12-01.2/customer-portal-v1.json', 'public, max-age=31536000, immutable'],
    ['versioned archive', archived, archivedDocument, '/api/v1/openapi/2026-12-01.1/customer-portal-v1.json', 'public, max-age=31536000, immutable'],
  ] as const)('serializes and hashes the real %s once while preserving its wire representation', async (_scope, route, document, path, policy) => {
    const expectedBody = serializeOpenApiDocument(document)
    const native = await vi.importActual<typeof import('node:crypto')>('node:crypto')
    const expectedEtag = `"${native.createHash('sha256').update(expectedBody).digest('base64url')}"`
    const stringify = vi.spyOn(JSON, 'stringify')
    const url = `https://gridex.test${path}`

    const first = await route(new NextRequest(url, { headers: { 'x-request-id': 'fixture-1' } }))
    const matching = await route(new NextRequest(url, { headers: {
      'if-none-match': `"another-tag", ${expectedEtag}`, 'x-request-id': 'fixture-2',
    } }))
    const another = await route(new NextRequest(url, { headers: { 'if-none-match': '"different-tag"', 'x-request-id': 'fixture-3' } }))

    expect(first.status).toBe(200)
    expect(matching.status).toBe(304)
    expect(another.status).toBe(200)
    expect(await first.text()).toBe(expectedBody)
    expect(await matching.text()).toBe('')
    expect(await another.text()).toBe(expectedBody)
    const responses = [first, matching, another]
    const ids = responses.map((response) => response.headers.get('x-request-id'))
    for (const id of ids) expect(id).toMatch(/^[0-9a-f-]{36}$/)
    expect(ids).not.toContain('fixture-1')
    expect(ids).not.toContain('fixture-2')
    expect(ids).not.toContain('fixture-3')
    expect(new Set(ids).size).toBe(3)
    for (const response of responses) {
      expect(response.headers.get('etag')).toBe(expectedEtag)
      expect(response.headers.get('vary')).toBe('If-None-Match')
      expect(response.headers.get('cache-control')).toBe(policy)
      expect(response.headers.get('x-gridex-contract-version')).toBe(document.info.version)
      expect(response.headers.get('access-control-allow-origin')).toBe('*')
      expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8')
    }
    expect(stringify.mock.calls.filter(([object]) => object === document)).toHaveLength(1)
    expect(createHash).toHaveBeenCalledTimes(1)
  })


  it.each([
    ['2026-08-02.1', 'customer-portal', getPortal0802_1, documentPortal0802_1],
    ['2026-08-02.1', 'website-integration', getWebsite0802_1, documentWebsite0802_1],
    ['2026-08-03.1', 'customer-portal', getPortal0803_1, documentPortal0803_1],
    ['2026-08-03.1', 'website-integration', getWebsite0803_1, documentWebsite0803_1],
    ['2026-08-04.1', 'customer-portal', getPortal0804_1, documentPortal0804_1],
    ['2026-08-04.1', 'website-integration', getWebsite0804_1, documentWebsite0804_1],
    ['2026-08-04.2', 'customer-portal', getPortal0804_2, documentPortal0804_2],
    ['2026-08-04.2', 'website-integration', getWebsite0804_2, documentWebsite0804_2],
    ['2026-08-04.3', 'customer-portal', getPortal0804_3, documentPortal0804_3],
    ['2026-08-04.3', 'website-integration', getWebsite0804_3, documentWebsite0804_3],
    ['2026-08-05.1', 'customer-portal', getPortal0805_1, documentPortal0805_1],
    ['2026-08-05.1', 'website-integration', getWebsite0805_1, documentWebsite0805_1],
    ['2026-08-05.2', 'customer-portal', getPortal0805_2, documentPortal0805_2],
    ['2026-08-05.2', 'website-integration', getWebsite0805_2, documentWebsite0805_2],
    ['2026-08-10.1', 'customer-portal', getPortal0810_1, documentPortal0810_1],
    ['2026-08-10.1', 'website-integration', getWebsite0810_1, documentWebsite0810_1],
    ['2026-08-14.1', 'customer-portal', getPortal0814_1, documentPortal0814_1],
    ['2026-08-14.1', 'website-integration', getWebsite0814_1, documentWebsite0814_1],
  ] as const)('preserves the published %s %s body and ETag', async (version, name, route, document) => {
    const expectedBody = `${JSON.stringify(document, null, 2)}\n`
    const expectedEtag = `"${createHash('sha256').update(expectedBody).digest('base64url')}"`
    const url = `https://gridex.test/api/v1/openapi/${version}/${name}-v1.json`

    const response = await route(new NextRequest(url))
    const conditional = await route(new NextRequest(url, { headers: { 'if-none-match': expectedEtag } }))

    expect(response.status).toBe(200)
    expect(await response.text()).toBe(expectedBody)
    expect(conditional.status).toBe(304)
    expect(await conditional.text()).toBe('')
    for (const served of [response, conditional]) {
      expect(served.headers.get('etag')).toBe(expectedEtag)
      expect(served.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
      expect(served.headers.get('x-gridex-contract-version')).toBe(version)
    }
  })

  it('preserves the normalized representation for a later release with stale source metadata', async () => {
    const url = 'https://gridex.test/api/v1/openapi/2026-08-19.1/customer-portal-v1.json'
    const expectedBody = serializeOpenApiDocument(laterNormalizedDocument)
    const expectedEtag = `"${createHash('sha256').update(expectedBody).digest('base64url')}"`
    expect(expectedBody).not.toBe(`${JSON.stringify(laterNormalizedDocument, null, 2)}\n`)

    const response = await laterNormalized(new NextRequest(url))
    const conditional = await laterNormalized(
      new NextRequest(url, { headers: { 'if-none-match': expectedEtag } }),
    )

    expect(response.status).toBe(200)
    expect(await response.text()).toBe(expectedBody)
    expect(response.headers.get('etag')).toBe(expectedEtag)
    expect(conditional.status).toBe(304)
  })

  it('reuses bytes across per-request policy and filename changes', async () => {
    const document = { openapi: '3.1.0', info: { version: ' fixture-version ' }, paths: {} }
    const normal = openApiDocumentResponse(new NextRequest('https://gridex.test/spec', {
      headers: { 'x-request-id': 'first' },
    }), document, 'spec.json', { cacheControl: 'no-store' })
    const tag = normal.headers.get('etag')!
    const conditional = openApiDocumentResponse(new NextRequest('https://gridex.test/spec', {
      headers: { 'x-request-id': 'second', 'if-none-match': tag },
    }), document, 'named-spec.json', { cacheControl: 'public, max-age=60' })

    expect(await normal.json()).toMatchObject({ 'x-gridex-release-version': 'fixture-version' })
    expect(document).not.toHaveProperty('x-gridex-release-version')
    expect(conditional.status).toBe(304)
    expect(conditional.headers.get('etag')).toBe(tag)
    expect(conditional.headers.get('cache-control')).toBe('public, max-age=60')
    expect(conditional.headers.get('content-disposition')).toBe('inline; filename="named-spec.json"')
    expect(conditional.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/)
    expect(conditional.headers.get('x-request-id')).not.toBe('second')
    expect(conditional.headers.get('x-gridex-contract-version')).toBe('fixture-version')
    expect(createHash).toHaveBeenCalledTimes(1)
  })

  it('documents the unauthenticated build-current compatibility feed at its existing endpoint', async () => {
    const path = '/api/v1/openapi/legacy-compatibility.json'
    const operation = legacyCompatibilitySpec.paths[path].get
    const url = `https://gridex.test${path}`
    const manifest = await releaseManifest(new NextRequest('https://gridex.test/api/v1/openapi/release-manifest.json'))
    const first = await legacyCompatibilityStatus(new NextRequest(url))
    const etag = first.headers.get('etag')!
    const conditional = await legacyCompatibilityStatus(new NextRequest(url, { headers: { 'if-none-match': etag } }))
    const catalog = await first.json()

    expect(publicRouteContract('GET', path)).toMatchObject({
      operationId: operation.operationId,
      cachePolicy: operation['x-cache-policy'],
      scopes: operation['x-required-scopes'],
      publicIdPolicy: operation['x-public-id-policy'],
    })
    expect(operation.security).toEqual([])
    expect(manifest.headers.get('link')).toContain(`<${path}>; rel="related"`)
    expect(first.status).toBe(200)
    expect(first.headers.get('content-type')).toContain('application/json')
    expect(first.headers.get('cache-control')).toBe(legacyCompatibilitySpec.components.headers.CacheControl.schema.const)
    expect(conditional.status).toBe(304)
    expect(conditional.headers.get('etag')).toBe(etag)
    expect(await conditional.text()).toBe('')
    expect(etag).not.toBe(manifest.headers.get('etag'))
    expect(Object.keys(catalog).sort()).toEqual(legacyCompatibilitySpec.components.schemas.LegacyCompatibilityStatus.required.toSorted())
    const manifestData = await manifest.json()
    expect(catalog).toMatchObject({
      build_commit: manifestData.build_commit,
      release_version: manifestData.release_version,
      runtime_contract_version: manifestData.runtime_contract_version,
    })
    expect(catalog.legacy_compatibility).not.toHaveLength(0)
    for (const entry of catalog.legacy_compatibility) {
      expect(Object.keys(entry).sort()).toEqual(legacyCompatibilitySpec.components.schemas.LegacyFeatureStatus.required.toSorted())
    }
  })

  it('builds a fresh release manifest when the build commit changes', async () => {
    const url = 'https://gridex.test/api/v1/openapi/release-manifest.json'
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', 'synthetic-first')
    const first = await releaseManifest(new NextRequest(url))
    const data = await first.json()
    expect(data.build_commit).toBe('synthetic-first')
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', 'synthetic-second')
    const fresh = await releaseManifest(new NextRequest(url, { headers: { 'if-none-match': first.headers.get('etag')! } }))
    expect(fresh.status).toBe(200)
    expect(fresh.headers.get('etag')).not.toBe(first.headers.get('etag'))
    const freshData = await fresh.json()
    expect(freshData.build_commit).toBe('synthetic-second')
    expect(freshData.specifications).toEqual(data.specifications)
  })
})
