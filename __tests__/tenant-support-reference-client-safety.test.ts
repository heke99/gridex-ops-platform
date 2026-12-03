// API-189, API-190, API-191, API-192: the copyable support reference client must
// not default to production, must forward a fresh customer assertion per request,
// must keep one idempotency key across retries and must keep HTTP status/Retry-After
// when an error body is not JSON.
import { describe, expect, it } from 'vitest'
import { createSupportClient, openCaseWithRetry } from '../docs/examples/tenant-support-reference-client.mjs'

type Sent = { url: string; headers: Record<string, string>; body: string | undefined }

function recorder(responses: Array<() => Response>) {
  const sent: Sent[] = []
  const fetchImpl = async (url: string, init: { headers: Record<string, string>; body?: string }) => {
    sent.push({ url, headers: init.headers, body: init.body })
    const next = responses.shift()
    if (!next) throw new Error('unexpected request')
    return next()
  }
  return { sent, fetchImpl: fetchImpl as unknown as typeof fetch }
}
const created = () => Response.json({ data: { case_reference: 'support_case_synthetic', status: 'received' } }, { status: 201 })
const options = { apiKey: 'synthetic-key', portalUserId: 'synthetic-portal-user' }

describe('support reference client safety', () => {
  it('requires an explicit base URL instead of defaulting to production (API-189)', () => {
    const { fetchImpl } = recorder([])
    expect(() => createSupportClient({ ...options, fetchImpl } as unknown as Parameters<typeof createSupportClient>[0])).toThrow(/GRIDEX_API_BASE_URL/)
  })

  it('sends a fresh customer assertion on every request when configured (API-190)', async () => {
    const { sent, fetchImpl } = recorder([created, created])
    let issued = 0
    const client = createSupportClient({
      ...options, baseUrl: 'https://synthetic.example.test', fetchImpl,
      customerAssertion: async () => `assertion-${++issued}`,
    })
    await client.openCase({ title: 't', message: 'm' }, 'key-1')
    await client.openCase({ title: 't', message: 'm' }, 'key-1')
    expect(sent.map(request => request.headers['x-gridex-customer-assertion'])).toEqual(['assertion-1', 'assertion-2'])
  })

  it('retries a lost write with the same key and body (API-191)', async () => {
    const { sent, fetchImpl } = recorder([
      () => { throw new TypeError('synthetic network loss') },
      created,
    ])
    const client = createSupportClient({ ...options, baseUrl: 'https://synthetic.example.test', fetchImpl })
    const result = await openCaseWithRetry(client, { title: 't', message: 'm' }, { attempts: 2, delayMs: 0 })
    expect(result.data.case_reference).toBe('support_case_synthetic')
    expect(sent).toHaveLength(2)
    expect(sent[0].headers['idempotency-key']).toBeTruthy()
    expect(sent[1].headers['idempotency-key']).toBe(sent[0].headers['idempotency-key'])
    expect(sent[1].body).toBe(sent[0].body)
  })

  it('keeps HTTP status, request id and Retry-After for a non-JSON error (API-192)', async () => {
    const { fetchImpl } = recorder([() => new Response('Service Unavailable', {
      status: 503, headers: { 'retry-after': '15', 'x-request-id': 'synthetic-request', 'content-type': 'text/plain' },
    })])
    const client = createSupportClient({ ...options, baseUrl: 'https://synthetic.example.test', fetchImpl })
    await expect(client.listCases()).rejects.toMatchObject({
      status: 503, code: null, requestId: 'synthetic-request', retryAfterSeconds: 15, transport: true,
    })
  })
})
