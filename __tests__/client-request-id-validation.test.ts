// AUD-API-2026-12-02 O3: the Partner API, the customer attachment download and the OpenAPI
// document routes echoed a client-chosen x-request-id (any characters; the download and the
// documents without a length limit) into the response body, the X-Request-ID header and the
// request log. They now apply the Staff rule (^[A-Za-z0-9._:-]{1,128}$); anything else gets a
// server-issued UUID.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', async (original) => ({
  ...await original<typeof import('@/lib/integrations/apiAuth')>(),
  logIntegrationApiRequest: vi.fn(async () => undefined),
  requireIntegrationApiAccess: vi.fn(async () => ({ ok: false, status: 401, error: 'Missing API token.', errorCode: 'missing_api_token', client: null })),
}))
vi.mock('@/lib/customer-portal/externalApi', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/externalApi')>(),
  requireCustomerPortalApiContext: async () => ({
    ok: true, startedAt: Date.now(),
    client: { id: 'client_synthetic', company_id: 'company_synthetic' },
    identity: { id: 'identity_synthetic', customer_id: 'customer_synthetic' },
  }),
  logCustomerPortalSuccess: async () => undefined,
}))
vi.mock('@/lib/customer-service/supportConversation', async (original) => ({
  ...await original<typeof import('@/lib/customer-service/supportConversation')>(),
  findCustomerSupportCase: async () => ({ id: 'case_synthetic', status: 'open' }),
}))
vi.mock('@/lib/customer-service/supportAttachments', async (original) => ({
  ...await original<typeof import('@/lib/customer-service/supportAttachments')>(),
  downloadSupportAttachment: async () => ({
    row: { detected_mime_type: 'application/pdf', file_name: 'a.pdf', sha256: 'f'.repeat(64) },
    bytes: Buffer.from('%PDF-1.4'),
  }),
}))

import { GET as partnerGET } from '@/app/api/partner/v1/[[...path]]/route'
import { getSupportAttachmentFile } from '@/lib/customer-service/supportApiHandlers'
import { openApiDocumentResponse } from '@/lib/integrations/openApiResponse'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const INVALID = ['<script>alert(1)</script>', 'id with spaces', 'x'.repeat(129), 'åäö-ref']
const VALID = 'client.req-42:A_b'

function partner(path: string[], requestId: string) {
  return partnerGET(new NextRequest(`https://api.example.invalid/api/partner/v1/${path.join('/')}`, { headers: { 'x-request-id': requestId } }),
    { params: Promise.resolve({ path }) })
}
function download(requestId: string) {
  return getSupportAttachmentFile(new NextRequest('https://portal.example.invalid/api/v1/customer/support/cases/x/attachments/y', { headers: { 'x-request-id': requestId } }),
    { params: Promise.resolve({ reference: 'support_case_x', attachmentReference: 'support_attachment_y' }) })
}

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined) })

describe('client x-request-id', () => {
  const routes: Array<[string, string[]]> = [['core 404', ['no-such-resource']], ['business', ['location']], ['simple', ['contract', 'c1', 'state']]]
  it.each(routes)('Partner %s replaces an invalid value with a UUID', async (_name, path) => {
    for (const value of INVALID) {
      const response = await partner(path, value)
      const id = response.headers.get('X-Request-ID') ?? ''
      expect(id).toMatch(UUID)
      expect((await response.json()).request_id).toBe(id)
    }
  })
  it.each(routes)('Partner %s keeps a valid client value', async (_name, path) => {
    const response = await partner(path, VALID)
    expect(response.headers.get('X-Request-ID')).toBe(VALID)
  })

  it('customer attachment download validates the echoed value', async () => {
    for (const value of INVALID) expect((await download(value)).headers.get('X-Request-ID')).toMatch(UUID)
    expect((await download(VALID)).headers.get('X-Request-ID')).toBe(VALID)
  })

  it('OpenAPI document responses never echo the client value and always issue a server id', async () => {
    const send = (value: string) => openApiDocumentResponse(new NextRequest('https://api.example.invalid/api/v1/openapi/x.json', { headers: { 'x-request-id': value } }),
      { openapi: '3.1.0', info: { title: 't', version: '2026-12-01.2' }, paths: {} }, 'x.json')
    for (const value of INVALID) expect(send(value).headers.get('X-Request-ID')).toMatch(UUID)
    const valid = send(VALID).headers.get('X-Request-ID')
    expect(valid).toMatch(UUID)
    expect(valid).not.toBe(VALID)
  })
})
