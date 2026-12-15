import { expect, it } from 'vitest'
import { NextRequest } from 'next/server'
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server'
import { proxy, config } from '@/proxy'
import { GET } from '@/app/api/v1/openapi/release-manifest.json/route'

const url = 'https://app.gridex.se/api/v1/openapi/release-manifest.json'

it('retains the manifest discovery link during conditional reads only', async () => {
  const first = await GET(new NextRequest(url))
  const headers = { 'if-none-match': first.headers.get('etag')! }
  expect(unstable_doesMiddlewareMatch({ config, url, headers })).toBe(true)
  expect(unstable_doesMiddlewareMatch({ config, url })).toBe(false)
  expect(unstable_doesMiddlewareMatch({ config, url: url.replace('release-manifest', 'legacy-compatibility'), headers })).toBe(false)
  const request = new NextRequest(url, { headers })
  const routing = await proxy(request)
  const response = await GET(request)
  expect(response.status).toBe(304)
  expect(routing.headers.get('link')).toBe('</api/v1/openapi/legacy-compatibility.json>; rel="related"; type="application/json"')
  expect(routing.headers.get('link')).toBe(first.headers.get('link'))
  expect(response.headers.get('link')).toBe(first.headers.get('link'))
  expect(response.headers.get('etag')).toBe(headers['if-none-match'])
  expect(routing.status).toBe(304)
  expect(routing.headers.get('etag')).toBe(headers['if-none-match'])
  expect(await routing.text()).toBe('')
  const changed = await proxy(new NextRequest(url, { headers: { 'if-none-match': '"different"' } }))
  expect(changed.status).toBe(200)
  expect(changed.headers.get('link')).toBe(first.headers.get('link'))
  expect(await changed.text()).toBe(await first.text())
})
