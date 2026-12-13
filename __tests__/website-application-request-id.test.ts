import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { tenantContextForIntegration } from '@/lib/tenant/context'

const ports = vi.hoisted(() => ({
  auth: vi.fn(),
  readiness: vi.fn(),
  application: vi.fn(),
  requestInsert: vi.fn(),
  usageInsert: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', async (original) => ({
  ...await original<typeof import('@/lib/integrations/apiAuth')>(),
  requireIntegrationApiAccess: ports.auth,
}))
vi.mock('@/lib/integrations/tenantWebsiteReadiness', () => ({
  loadTenantWebsiteFlowReadiness: ports.readiness,
}))
vi.mock('@/lib/website/customerApplications', () => ({
  processWebsiteCustomerApplication: ports.application,
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      if (table === 'integration_api_requests') return { insert: ports.requestInsert }
      if (table === 'platform_usage_events') return { insert: ports.usageInsert }
      throw new Error(`Unexpected telemetry table: ${table}`)
    },
  },
}))

import { POST } from '@/app/api/v1/website/customer-applications/route'

const client = {
  id: '00000000-0000-4000-8000-000000000011',
  company_id: '00000000-0000-4000-8000-000000000012',
}
const applicationId = '00000000-0000-4000-8000-000000000013'
const idempotencyKey = 'synthetic-application-attempt'
const readiness = {
  website_checkout_ready: true,
  customer_portal_ready: true,
  complete_tenant_website_ready: true,
  portal_identity_submission_mode: 'deferred',
  checks: {},
  blockers: [],
}
const applicationResult = {
  ok: true,
  status: 200,
  body: {
    data: {
      application_id: applicationId,
      application_number: 'SYNTHETIC-001',
      status: 'accepted',
    },
  },
}

function request(body = '{}', incomingRequestId?: string) {
  const headers = new Headers({
    'content-type': 'application/json',
    'idempotency-key': idempotencyKey,
  })
  if (incomingRequestId) headers.set('x-request-id', incomingRequestId)
  return new NextRequest('http://127.0.0.1/api/v1/website/customer-applications', {
    method: 'POST',
    body,
    headers,
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  ports.auth.mockResolvedValue({
    ok: true,
    client,
    context: tenantContextForIntegration({
      companyId: client.company_id,
      clientId: client.id,
      scopes: ['website_applications.write'],
    }),
  })
  ports.readiness.mockResolvedValue(readiness)
  ports.application.mockResolvedValue(applicationResult)
  ports.requestInsert.mockResolvedValue({ error: null })
  ports.usageInsert.mockResolvedValue({ error: null })
})

describe('website customer application request ID', () => {
  it('links the same HTTP attempt to business audit and both persisted telemetry rows', async () => {
    const incomingRequestId = '00000000-0000-4000-8000-000000000014'
    const response = await POST(request('{}', incomingRequestId))
    const body = await response.json()
    const requestId = body.request_id

    expect(response.status).toBe(200)
    expect(requestId).toMatch(/^[a-f0-9-]{36}$/)
    expect(requestId).not.toBe(incomingRequestId)
    expect(ports.application).toHaveBeenCalledWith(expect.objectContaining({
      requestAudit: expect.objectContaining({ requestId }),
      idempotencyKey,
    }))
    expect(ports.usageInsert).toHaveBeenCalledWith(expect.objectContaining({
      company_id: client.company_id,
      api_client_id: client.id,
      entity_id: applicationId,
      metadata: expect.objectContaining({ request_id: requestId, application_id: applicationId }),
    }))
    expect(ports.requestInsert).toHaveBeenCalledWith(expect.objectContaining({
      request_id: requestId,
      company_id: client.company_id,
      api_client_id: client.id,
      idempotency_key: idempotencyKey,
      metadata: expect.objectContaining({ application_id: applicationId }),
    }))
  })

  it('records separate request IDs and the same application identity when business processing replays', async () => {
    ports.application.mockResolvedValueOnce(applicationResult).mockResolvedValueOnce({
      ...applicationResult,
      body: { data: { ...applicationResult.body.data, idempotent: true } },
    })

    const responses = [await POST(request()), await POST(request())]
    const [first, replay] = await Promise.all(responses.map((response) => response.json()))

    expect(responses.map((response) => response.status)).toEqual([200, 200])
    expect(replay.request_id).not.toBe(first.request_id)
    expect(replay.data.application_number).toBe(first.data.application_number)
    expect(ports.requestInsert.mock.calls.map(([row]) => row.request_id)).toEqual([
      first.request_id,
      replay.request_id,
    ])
    expect(ports.usageInsert.mock.calls.map(([row]) => [row.entity_id, row.metadata.request_id])).toEqual([
      [applicationId, first.request_id],
      [applicationId, replay.request_id],
    ])
  })

  it.each([
    ['authorization', 403],
    ['readiness', 409],
    ['parse', 400],
    ['business', 422],
    ['internal', 500],
  ] as const)('correlates the %s denial row and response', async (stage, status) => {
    if (stage === 'authorization') ports.auth.mockResolvedValueOnce({
      ok: false, client, status, error: 'Denied by policy', errorCode: 'api_scope_missing',
    })
    if (stage === 'readiness') ports.readiness.mockResolvedValueOnce({
      ...readiness,
      website_checkout_ready: false,
      blockers: [{ code: 'integration_incomplete', component: 'configuration' }],
    })
    if (stage === 'business') ports.application.mockResolvedValueOnce({
      ok: false,
      status,
      body: { error: 'Missing value', code: 'required_field', error_stage: 'validation' },
    })

    if (stage === 'internal') ports.application.mockRejectedValueOnce(new Error('Synthetic application service failure'))

    const response = await POST(request(stage === 'parse' ? '{' : '{}'))
    const body = await response.json()

    expect(response.status).toBe(status)
    expect(body.request_id).toMatch(/^[a-f0-9-]{36}$/)
    expect(ports.requestInsert).toHaveBeenCalledOnce()
    expect(ports.requestInsert).toHaveBeenCalledWith(expect.objectContaining({
      request_id: body.request_id,
      status_code: status,
      company_id: client.company_id,
    }))
    if (stage === 'business') {
      expect(ports.usageInsert).toHaveBeenCalledWith(expect.objectContaining({
        is_billable: false,
        metadata: expect.objectContaining({ request_id: body.request_id }),
      }))
    } else {
      expect(ports.usageInsert).not.toHaveBeenCalled()
    }
  })

  it('keeps anonymous 401 traffic out of tenant telemetry', async () => {
    ports.auth.mockResolvedValueOnce({ ok: false, status: 401, error: 'Unauthorized', errorCode: 'unauthorized' })

    const response = await POST(request())
    expect(response.status).toBe(401)
    expect(ports.requestInsert).not.toHaveBeenCalled()
    expect(ports.usageInsert).not.toHaveBeenCalled()
  })
})
