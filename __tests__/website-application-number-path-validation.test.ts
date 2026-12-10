// AUD-API-2026-12-02 O5: GET /api/v1/website/customer-applications/{application_number} sent
// any path text (any length and characters) to the application lookup. Application numbers are
// generated as PREFIX-NNNNNN (prefix [A-Z0-9]{2,16}, zero-padded sequence); the contract documents
// only 404 for an unknown number. A value that cannot be an application number now answers the
// documented 404 application_not_found before any read.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ loads: [] as string[] }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', () => ({
  currentIntegrationApiResponseContext: () => null,
  logIntegrationApiRequest: vi.fn(async () => undefined),
  requireIntegrationApiAccess: async () => ({
    ok: true, client: { id: 'client_synthetic', company_id: 'company_synthetic', metadata: {} },
    context: { companyId: 'company_synthetic' },
  }),
}))
vi.mock('@/lib/website/customerApplicationStatus', async (original) => {
  const actual = await original<typeof import('@/lib/website/customerApplicationStatus')>()
  return {
    ...actual,
    loadWebsiteCustomerApplicationStatus: async (input: { applicationNumber: string }) => {
      io.loads.push(input.applicationNumber)
      throw new actual.WebsiteCustomerApplicationStatusError('application_not_found', 404, 'Kundansökan hittades inte.')
    },
  }
})

import { GET } from '@/app/api/v1/website/customer-applications/[applicationId]/route'

const read = (applicationId: string) => GET(
  new NextRequest(`https://api.example.invalid/api/v1/website/customer-applications/${encodeURIComponent(applicationId)}`),
  { params: Promise.resolve({ applicationId }) },
)

beforeEach(() => { io.loads = [] })

describe('application number path parameter', () => {
  it.each(["APP-100001' OR '1'='1", 'APP 100001', 'A'.repeat(65), '../APP-100001', 'APP-100001%00', 'åäö-100001', ''])(
    'answers 404 application_not_found for %j without a lookup', async (applicationId) => {
      const response = await read(applicationId)
      expect(response.status).toBe(404)
      expect((await response.json()).error).toMatchObject({ code: 'application_not_found', retryable: false })
      expect(io.loads).toEqual([])
    })

  it.each(['APP-100001', 'GRIDEX2026-000123', 'ab_legacy-1'])('looks up a well-formed number %j', async (applicationId) => {
    const response = await read(applicationId)
    expect(response.status).toBe(404)
    expect(io.loads).toEqual([applicationId])
  })
})
