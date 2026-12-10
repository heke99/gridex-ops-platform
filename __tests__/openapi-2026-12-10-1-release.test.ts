// Documentation release 2026-12-10.1 (AUD-API-2026-12-02 O1/O2, F4/F5): the website quote retry
// outcomes of PR #1376 and the client x-request-id rule of lib/api/requestId.ts. Earlier
// immutable releases keep their bytes; only the new release documents the corrections.
import { readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import { describe, expect, it } from 'vitest'
import { CLIENT_REQUEST_ID_PATTERN, clientOrServerRequestId, validClientRequestId } from '@/lib/api/requestId'
import { API_DOCUMENTATION_VERSION } from '@/lib/integrations/websiteIntegrationContract'
import { GET as websiteRelease } from '@/app/api/v1/openapi/2026-12-10.1/website-integration-v1.json/route'
import { GET as customerRelease } from '@/app/api/v1/openapi/2026-12-10.1/customer-portal-v1.json/route'
import { GET as poaRelease } from '@/app/api/v1/openapi/2026-12-10.1/poa-archive-v1.json/route'

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const VERSION = '2026-12-10.1'
const read = (path: string) => readFileSync(path, 'utf8')
const release = (version: string, name: string) => JSON.parse(read(`docs/openapi/releases/${version}/${name}.json`)) as Json

async function served(get: (request: NextRequest) => Promise<Response>, name: string): Promise<Json> {
  const response = await get(new NextRequest(`https://synthetic.invalid/api/v1/openapi/${VERSION}/${name}.json`))
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
  expect(response.headers.get('X-Gridex-Contract-Version')).toBe(VERSION)
  return (await response.json()) as Json
}

describe('documentation release 2026-12-10.1', () => {
  it('is the current documentation and every current document equals its immutable artifact', () => {
    expect(API_DOCUMENTATION_VERSION).toBe(VERSION)
    for (const name of ['website-integration-v1', 'customer-portal-v1', 'staff-v1', 'poa-archive-v1']) {
      expect(read(`docs/openapi/${name}.json`)).toBe(read(`docs/openapi/releases/${VERSION}/${name}.json`))
      expect(release(VERSION, name).info.version).toBe(VERSION)
    }
  })

  it('serves the website quote retry outcomes from the pinned route', async () => {
    const quote = (await served(websiteRelease, 'website-integration-v1')).paths['/api/v1/website/quote'].post as Json
    const unavailable = quote.responses['503'].description as string
    expect(unavailable).toContain('idempotency_store_unavailable')
    expect(unavailable).toMatch(/idempotency_completion_unavailable: the quote was calculated and stored/)
    expect(unavailable).toMatch(/within 60 seconds .* 409 idempotency_in_progress; after that the quote is calculated again/)
    const failed = quote.responses['500'].description as string
    expect(failed).toMatch(/website_quote_failed \(retryable=true\).*released.*same Idempotency-Key/)
    expect(failed).toContain('409 idempotency_previous_attempt_failed')
  })

  it.each([
    [customerRelease, 'customer-portal-v1'],
    [poaRelease, 'poa-archive-v1'],
  ] as const)('documents the client x-request-id the server keeps (%#: %s)', async (get, name) => {
    const parameter = (await served(get, name)).components.parameters.RequestId as Json
    expect(parameter).toMatchObject({ name: 'x-request-id', in: 'header', required: false })
    expect(parameter.schema).toEqual({ type: 'string', minLength: 1, maxLength: 128, pattern: CLIENT_REQUEST_ID_PATTERN.source })
    const documented = new RegExp(parameter.schema.pattern as string)
    // The documented rule is the rule the shared helper applies.
    const samples = ['a', 'req-1', 'A.b_c:d-9', 'x'.repeat(128), 'x'.repeat(129), 'x'.repeat(200), 'has space', 'tab\tvalue', 'å', 'id/1', '<script>']
    for (const value of samples) {
      const headers = new Headers({ 'x-request-id': value })
      const kept = validClientRequestId(headers)
      expect(kept !== null).toBe(documented.test(value) && value.length <= parameter.schema.maxLength)
      if (kept === null) {
        // Invalid values are not rejected; a server UUID replaces them.
        expect(clientOrServerRequestId(headers)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
      } else {
        expect(clientOrServerRequestId(headers)).toBe(value)
      }
    }
  })

  it('leaves the earlier immutable releases unchanged', () => {
    for (const version of ['2026-12-01.2', '2026-12-07.1']) {
      const quote = release(version, 'website-integration-v1').paths['/api/v1/website/quote'].post as Json
      expect(quote.responses['503'].description).toBe('organization-scoped idempotency store unavailable. No new quote execution was started.')
      expect(quote.responses['500'].description).toBe('Quote creation failed')
      for (const name of ['customer-portal-v1', 'poa-archive-v1']) {
        expect(release(version, name).components.parameters.RequestId.schema).toEqual({ type: 'string', maxLength: 200 })
      }
    }
  })
})
