// Documentation release 2026-12-10.1 (AUD-API-2026-12-02 O1/O2, F4/F5): the website quote retry
// outcomes of PR #1376 and the client x-request-id rule of lib/api/requestId.ts. Earlier
// immutable releases keep their bytes; only the new release documents the corrections. The
// x-request-id descriptions are checked against the real Customer Portal and POA routes:
// which request id the body, X-Request-ID and the request log actually carry.
import { readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const io = vi.hoisted(() => ({
  afterTasks: [] as Array<() => unknown>,
  logged: [] as Array<Record<string, unknown>>,
  client: { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', company_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', metadata: {} },
  customerId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  refuse: false,
}))
vi.mock('server-only', () => ({}))
vi.mock('next/server', async (original) => ({
  ...await original<typeof import('next/server')>(),
  after: (task: () => unknown) => { io.afterTasks.push(task) },
}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
// The real request log (logIntegrationApiRequest) writes through this port; capture its rows.
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from(table: string) {
    const chain: Record<string, unknown> = {}
    chain.insert = (value: Record<string, unknown>) => { if (table === 'integration_api_requests') io.logged.push(value); return chain }
    chain.update = () => chain; chain.eq = () => chain
    chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolve)
    return chain
  },
  rpc: async () => ({ data: null, error: null }),
} }))
// Authentication, identity binding and storage are declared ports; responses, request ids and
// the request log are the real code under test.
vi.mock('@/lib/integrations/apiAuth', async (original) => ({
  ...await original<typeof import('@/lib/integrations/apiAuth')>(),
  requireIntegrationApiAccess: async () => io.refuse
    ? { ok: false, status: 403, client: io.client, error: 'Forbidden', errorCode: 'scope_missing' }
    : { ok: true, client: io.client },
}))
vi.mock('@/lib/customer-portal/externalApi', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/externalApi')>(),
  requireCustomerPortalApiContext: async () => ({ ok: true, client: io.client, identity: { customer_id: io.customerId }, startedAt: Date.now() }),
}))
vi.mock('@/lib/customer-portal/customerResolver', () => ({
  resolvePortalCustomer: async () => ({ ok: true, binding: 'portal_account',
    customer: { company_id: io.client.company_id, customer_id: io.customerId, customer_portal_user_id: 'synthetic-subject', auth_user_id: null } }),
  portalIdentifiersFromRequest: () => ({}),
}))
vi.mock('@/lib/customer-portal/customerAssertion', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/customerAssertion')>(),
  gateCustomerAssertion: async () => ({ allowed: true, verified: true, enforcement: 'required' }),
}))
vi.mock('@/lib/customer-portal/poaArchiveRead', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/poaArchiveRead')>(),
  listCustomerPoaArchives: async () => ({ data: [], page: { limit: 50, offset: 0, returned: 0, has_more: false, next_cursor: null } }),
}))
vi.mock('@/lib/customer-service/supportConversation', async (original) => ({
  ...await original<typeof import('@/lib/customer-service/supportConversation')>(),
  listCustomerSupportCases: async () => ({ items: [], page: { limit: 50, offset: 0, returned: 0, has_more: false, next_cursor: null } }),
  findCustomerSupportCase: async () => ({ id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' }),
}))
vi.mock('@/lib/customer-service/supportAttachments', async (original) => ({
  ...await original<typeof import('@/lib/customer-service/supportAttachments')>(),
  downloadSupportAttachment: async () => ({ row: { detected_mime_type: 'application/pdf', file_name: 'synthetic.pdf', sha256: 'a'.repeat(64) }, bytes: Buffer.from('%PDF-1.4 synthetic') }),
}))

import { CLIENT_REQUEST_ID_PATTERN, clientOrServerRequestId, validClientRequestId } from '@/lib/api/requestId'
import { API_DOCUMENTATION_VERSION } from '@/lib/integrations/websiteIntegrationContract'
import { GET as websiteRelease } from '@/app/api/v1/openapi/2026-12-10.1/website-integration-v1.json/route'
import { GET as customerRelease } from '@/app/api/v1/openapi/2026-12-10.1/customer-portal-v1.json/route'
import { GET as staffRelease } from '@/app/api/v1/openapi/2026-12-10.1/staff-v1.json/route'
import { GET as poaRelease } from '@/app/api/v1/openapi/2026-12-10.1/poa-archive-v1.json/route'
import { GET as poaList } from '@/app/api/v1/customer/powers-of-attorney/evidence/route'
import { GET as supportCases } from '@/app/api/v1/customer/support/cases/route'
import { GET as supportAttachmentFile } from '@/app/api/v1/customer/support/cases/[reference]/attachments/[attachmentReference]/route'

const VERSION = '2026-12-10.1'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const CLIENT_ID = 'client.corr-42:A_b'
const read = (path: string) => readFileSync(path, 'utf8')
const release = (version: string, name: string) => JSON.parse(read(`docs/openapi/releases/${version}/${name}.json`)) as Json

async function served(get: (request: NextRequest) => Promise<Response>, name: string): Promise<Json> {
  const response = await get(new NextRequest(`https://synthetic.invalid/api/v1/openapi/${VERSION}/${name}.json`))
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
  expect(response.headers.get('X-Gridex-Contract-Version')).toBe(VERSION)
  return (await response.json()) as Json
}
async function requestIdDescription(name: 'customer-portal-v1' | 'poa-archive-v1'): Promise<string> {
  return (await served(name === 'poa-archive-v1' ? poaRelease : customerRelease, name)).components.parameters.RequestId.description as string
}
function customerRequest(path: string, requestId: string | null = CLIENT_ID) {
  return new NextRequest(`https://synthetic.invalid${path}`, { headers: {
    authorization: 'Bearer gx_live_test_synthetic', 'x-gridex-customer-assertion': 'synthetic.assertion.token',
    ...(requestId === null ? {} : { 'x-request-id': requestId }),
  } })
}
async function loggedRequestIds() {
  for (const task of io.afterTasks.splice(0)) await task()
  return io.logged.map(row => row.request_id)
}

beforeEach(() => { io.afterTasks = []; io.logged = []; io.refuse = false })

describe('documentation release 2026-12-10.1', () => {
  // 2026-12-19.1 superseded this release as the current documentation
  // (__tests__/openapi-2026-12-19-1-release.test.ts); its artifacts stay immutable.
  it('keeps every immutable artifact at its own version after the next release', () => {
    expect(API_DOCUMENTATION_VERSION).not.toBe(VERSION)
    for (const name of ['website-integration-v1', 'customer-portal-v1', 'staff-v1', 'poa-archive-v1']) {
      expect(release(VERSION, name).info.version).toBe(VERSION)
    }
  })

  it('serves the website quote retry outcomes from the pinned route', async () => {
    const quote = (await served(websiteRelease, 'website-integration-v1')).paths['/api/v1/website/quote'].post as Json
    const unavailable = quote.responses['503'].description as string
    expect(unavailable).toContain('idempotency_store_unavailable (retryable=true)')
    expect(unavailable).toMatch(/idempotency_completion_unavailable \(retryable=true\).*Either the quote was calculated and stored, or .*business rejection and no quote was stored/)
    expect(unavailable).toMatch(/within 60 seconds .* 409 idempotency_in_progress; after that the request is processed again/)
    expect(unavailable).toMatch(/api_contract_profile_unavailable \(retryable=false\).*before any quote execution/)
    const failed = quote.responses['500'].description as string
    expect(failed).toMatch(/website_quote_failed \(retryable=true\).*released.*same Idempotency-Key/)
    expect(failed).toContain('409 idempotency_previous_attempt_failed')
    expect(failed).toMatch(/marking it failed cannot be confirmed either.*409 idempotency_in_progress until 60 seconds .* calculated again/)
  })

  it('names each Staff versioned route after its own revision', async () => {
    const paths = (await served(staffRelease, 'staff-v1')).paths as Json
    const versioned = Object.keys(paths).filter(path => /^\/api\/v1\/openapi\/\d{4}-\d{2}-\d{2}\.\d+\/staff-v1\.json$/.test(path))
    expect(versioned).toContain(`/api/v1/openapi/${VERSION}/staff-v1.json`)
    for (const path of versioned) {
      const version = path.split('/')[4]
      expect(paths[path].get.summary).toBe(`Immutable Staff OpenAPI release ${version}`)
    }
  })

  it.each(['customer-portal-v1', 'poa-archive-v1'] as const)('%s documents the client x-request-id rule the helper applies', async (name) => {
    const parameter = (await served(name === 'poa-archive-v1' ? poaRelease : customerRelease, name)).components.parameters.RequestId as Json
    expect(parameter).toMatchObject({ name: 'x-request-id', in: 'header', required: false })
    expect(parameter.schema).toEqual({ type: 'string', minLength: 1, maxLength: 128, pattern: CLIENT_REQUEST_ID_PATTERN.source })
    expect(parameter.description).toMatch(/never replaces the server request id/)
    const documented = new RegExp(parameter.schema.pattern as string)
    for (const value of ['a', 'req-1', 'A.b_c:d-9', 'x'.repeat(128), 'x'.repeat(129), 'x'.repeat(200), 'has space', 'tab\tvalue', 'å', 'id/1', '<script>']) {
      const headers = new Headers({ 'x-request-id': value })
      expect(validClientRequestId(headers) !== null).toBe(documented.test(value))
      if (!documented.test(value)) expect(clientOrServerRequestId(headers)).toMatch(UUID)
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
      expect(release(version, 'staff-v1').paths[`/api/v1/openapi/${version}/staff-v1.json`].get.summary).toBe('Immutable Staff OpenAPI release 2026-10-04')
    }
  })
})

describe('the documented x-request-id matches the real routes', () => {
  it('Customer Portal JSON: body and X-Request-ID are server-issued; the log uses the same id and keeps the valid client value only as correlation', async () => {
    const description = await requestIdDescription('customer-portal-v1')
    expect(description).toContain('request_id in every JSON body (including errors) and X-Request-ID on JSON responses are always issued by the server')
    expect(description).toContain('only recorded for support correlation in the Gridex request log, where it can differ from the returned request_id')

    const response = await supportCases(customerRequest('/api/v1/customer/support/cases'))
    expect(response.status).toBe(200)
    const body = await response.json() as Json
    expect(body.request_id).toMatch(UUID)
    expect(response.headers.get('X-Request-ID')).toBe(body.request_id)
    expect(body.request_id).not.toBe(CLIENT_ID)
    // The log row carries the returned server id; the client value is kept for correlation only.
    expect(await loggedRequestIds()).toEqual([body.request_id])
    expect(io.logged.map(row => (row.metadata as Json).client_request_id)).toEqual([CLIENT_ID])
  })

  it('Customer Portal support attachment download: X-Request-ID echoes only a valid client value', async () => {
    expect(await requestIdDescription('customer-portal-v1')).toContain('returned only in X-Request-ID of the binary support attachment download (GET /api/v1/customer/support/cases/{reference}/attachments/{attachmentReference}), where a server-issued UUID is used when it is absent or invalid')
    const path = '/api/v1/customer/support/cases/SC-1/attachments/support_attachment_synthetic'
    const params = () => ({ params: Promise.resolve({ reference: 'SC-1', attachmentReference: 'support_attachment_synthetic' }) })
    const valid = await supportAttachmentFile(customerRequest(path), params())
    expect(valid.status).toBe(200)
    expect(valid.headers.get('X-Request-ID')).toBe(CLIENT_ID)
    expect(await loggedRequestIds()).toEqual([CLIENT_ID])
    for (const value of ['x'.repeat(129), '<script>', null]) {
      const response = await supportAttachmentFile(customerRequest(path, value), params())
      expect(response.status).toBe(200)
      expect(response.headers.get('X-Request-ID')).toMatch(UUID)
    }
  })

  it('POA archive: a successful read uses one server UUID for body, X-Request-ID and log', async () => {
    const description = await requestIdDescription('poa-archive-v1')
    expect(description).toContain('is never returned: request_id in the body, X-Request-ID (including on the PDF download) and the request log entry of a successful read use the same server-issued UUID')

    const response = await poaList(customerRequest('/api/v1/customer/powers-of-attorney/evidence'))
    expect(response.status).toBe(200)
    const body = await response.json() as Json
    expect(body.request_id).toMatch(UUID)
    expect(response.headers.get('X-Request-ID')).toBe(body.request_id)
    expect(await loggedRequestIds()).toEqual([body.request_id])
  })

  it('POA archive: a refused request returns a server UUID and logs the valid client value', async () => {
    expect(await requestIdDescription('poa-archive-v1')).toContain('only recorded for support correlation in the Gridex request log of a refused or failed request')
    io.refuse = true
    const response = await poaList(customerRequest('/api/v1/customer/powers-of-attorney/evidence'))
    expect(response.status).toBe(403)
    const body = await response.json() as Json
    const returned = body.error?.request_id ?? body.request_id
    expect(returned).toMatch(UUID)
    expect(returned).not.toBe(CLIENT_ID)
    expect(response.headers.get('X-Request-ID')).toBe(body.request_id ?? returned)
    expect(await loggedRequestIds()).toEqual([CLIENT_ID])
  })
})
