// AUD-API-2026-12-02 (coordinator decision 3): GET /api/v1/website/switch-status sent any
// application_number text to the lookup. It now applies the same bounded reference format as the
// application status path (O5). The contract documents 400 "Invalid query or payload" for this
// query, so a malformed number answers 400 application_number_invalid without a database read.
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
vi.mock('@/lib/integrations/tenantContext', async (original) => ({
  ...await original<typeof import('@/lib/integrations/tenantContext')>(),
  loadExternalTenantContext: async () => ({ tenant_reference: 'synthetic-organization' }),
}))
vi.mock('@/lib/website/switchStatus', async (original) => {
  const actual = await original<typeof import('@/lib/website/switchStatus')>()
  return {
    ...actual,
    loadWebsiteSwitchStatus: async (input: { applicationNumber: string }) => {
      io.loads.push(input.applicationNumber)
      throw new actual.WebsiteSwitchStatusError({ message: 'not found', code: 'application_not_found', status: 404 })
    },
  }
})

import { GET } from '@/app/api/v1/website/switch-status/route'

const read = (value: string) => GET(new NextRequest(`https://api.example.invalid/api/v1/website/switch-status?application_number=${encodeURIComponent(value)}`))

beforeEach(() => { io.loads = []; vi.spyOn(console, 'error').mockImplementation(() => undefined) })

describe('switch-status application_number', () => {
  it.each(["APP-100001' OR '1'='1", 'APP 100001', 'A'.repeat(65), '../APP-100001', 'åäö-100001', '-APP-100001'])(
    'answers 400 application_number_invalid for %j without a lookup', async (value) => {
      const response = await read(value)
      expect(response.status).toBe(400)
      expect((await response.json()).error).toMatchObject({ code: 'application_number_invalid', field: 'application_number', retryable: false })
      expect(io.loads).toEqual([])
    })

  it.each(['APP-100001', 'GRIDEX2026-000123', ' APP-100001 '])('looks up a well-formed number %j', async (value) => {
    const response = await read(value)
    expect(response.status).toBe(404)
    expect(io.loads).toEqual([value.trim()])
  })
})
