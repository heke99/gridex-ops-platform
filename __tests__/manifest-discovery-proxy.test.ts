import { expect, it } from 'vitest'
import { NextRequest } from 'next/server'
import { GET } from '@/app/api/v1/openapi/release-manifest.json/route'

// Exercise the origin contract independently of the deployed transport check.
const url = 'https://app.gridex.se/api/v1/openapi/release-manifest.json'
const link = '</api/v1/openapi/legacy-compatibility.json>; rel="related"; type="application/json"'

it('preserves one discovery link at the origin on 200 and 304 responses', async () => {
  const first = await GET(new NextRequest(url))
  expect(first.status).toBe(200)
  const etag = first.headers.get('etag')
  if (!etag) throw new Error('Missing manifest ETag')
  const conditional = (value: string) => GET(new NextRequest(url, { headers: { 'if-none-match': value } }))
  const match = await conditional(etag)
  const changed = await conditional('"different"')
  for (const response of [first, match, changed]) {
    expect(response.headers.get('link')).toBe(link)
    expect(response.headers.get('access-control-expose-headers')).toBe('Link')
    expect(response.headers.get('etag')).toBe(etag)
  }
  expect(match.status).toBe(304)
  expect(await match.text()).toBe('')
  expect(changed.status).toBe(200)
  expect(await changed.text()).toBe(await first.text())
})
