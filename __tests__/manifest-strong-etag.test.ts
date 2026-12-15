import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { expect, it } from 'vitest'
import { GET as manifest } from '@/app/api/v1/openapi/release-manifest.json/route'
import { GET as compatibility } from '@/app/api/v1/openapi/legacy-compatibility.json/route'

it.each([
  ['release-manifest', manifest],
  ['legacy-compatibility', compatibility],
] as const)('protects the strong body validator for %s on both responses', async (name, get) => {
  const url = `https://gridex.test/api/v1/openapi/${name}.json`
  const headers = { 'accept-encoding': 'br, gzip, deflate' }
  const response = await get(new NextRequest(url, { headers }))
  expect(response.status).toBe(200)
  const digest = createHash('sha256').update(new Uint8Array(await response.arrayBuffer())).digest('base64url')
  const etag = `"${digest}"`
  const match = await get(new NextRequest(url, { headers: { ...headers, 'if-none-match': etag } }))
  expect(match.status).toBe(304)
  for (const result of [response, match]) {
    expect(result.headers.get('etag')).toBe(etag)
    expect(result.headers.get('content-encoding')).toBe('identity')
    expect(result.headers.get('cache-control')).toBe('no-store, max-age=0, must-revalidate')
  }
})
