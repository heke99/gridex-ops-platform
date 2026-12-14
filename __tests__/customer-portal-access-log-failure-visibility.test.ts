import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A failed personal-data access-log write must be reported to operators
// (code only, no customer identifiers) without changing the customer read.

type Row = Record<string, unknown>
const COMPANY = 'd0000000-0000-4000-8000-000000000001'
const CUSTOMER = 'c0000000-0000-4000-8000-000000000001'
const ITEM = 'e0000000-0000-4000-8000-000000000001'
const WHEN = '2026-11-26T13:14:15.123456+00:00'
const DOCS = '/api/v1/customer/documents'
const m = vi.hoisted(() => ({
  audits: [] as Row[],
  insertMode: 'ok' as 'ok' | 'error' | 'throw',
  rpc: vi.fn(),
  auth: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/integrations/apiAuth')>(),
  logIntegrationApiRequest: vi.fn(async () => undefined),
  currentIntegrationApiResponseContext: () => null,
}))
vi.mock('@/lib/customer-portal/externalApi', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/customer-portal/externalApi')>(),
  requireCustomerPortalApiContext: m.auth,
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: m.rpc,
    from(table: string) {
      expect(table).toBe('customer_portal_api_access_logs')
      return {
        async insert(audit: Row) {
          m.audits.push(audit)
          if (m.insertMode === 'throw') throw new Error(`synthetic transport failure for ${CUSTOMER}`)
          if (m.insertMode === 'error') return { data: null, error: { code: '23514', message: `row (${CUSTOMER}) violates check` } }
          return { data: null, error: null }
        },
      }
    },
  },
}))

import { GET as documents } from '@/app/api/v1/customer/documents/route'
import { reportPortalAccessLogFailure } from '@/lib/customer-portal/apiData'

const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)

beforeEach(() => {
  vi.clearAllMocks()
  m.audits = []
  m.insertMode = 'ok'
  m.auth.mockResolvedValue({
    ok: true, client: { id: 'synthetic-portal-client', company_id: COMPANY }, startedAt: 100,
    identity: { customer_id: CUSTOMER, external_customer_id: 'scoped-customer-reference', customer_number: 'synthetic-account-number' },
  })
  m.rpc.mockImplementation(async (name: string) => {
    if (name === 'ediel_require_portal_retention_access_v1') return { data: null, error: null }
    return { data: [{
      id: ITEM, document_type: 'customer_document', status: 'uploaded', title: 'Stored fixture', created_at: WHEN,
      public_reference_source: ITEM, cursor_id: ITEM, cursor_created_at: WHEN, cursor_source_rank: 2,
    }], error: null }
  })
})

afterEach(() => consoleError.mockClear())

function failureReports() {
  return consoleError.mock.calls.filter(([label]) => label === '[portal-access-log] write failed')
}

describe('portal access-log write failures are visible', () => {
  it('reports nothing when the access log write succeeds', async () => {
    const response = await documents(new NextRequest('https://portal-fixture.invalid' + DOCS))
    expect(response.status).toBe(200)
    expect(m.audits).toHaveLength(1)
    expect(failureReports()).toEqual([])
  })

  it.each(['error', 'throw'] as const)('reports a %s write without changing the read response', async (mode) => {
    m.insertMode = mode
    const response = await documents(new NextRequest('https://portal-fixture.invalid' + DOCS))
    expect(response.status).toBe(200)
    expect((await response.json()).data).toEqual([expect.objectContaining({ title: 'Stored fixture' })])
    expect(m.audits).toHaveLength(1)
    expect(failureReports()).toEqual([['[portal-access-log] write failed', {
      route: DOCS, action: 'read_documents_page', code: mode === 'error' ? '23514' : 'transport_error',
    }]])
    expect(JSON.stringify(failureReports())).not.toContain(CUSTOMER)
    expect(JSON.stringify(failureReports())).not.toContain('synthetic-account-number')
  })

  it('reports only route, action and code', () => {
    reportPortalAccessLogFailure({ route: DOCS, action: 'read_documents_page' }, {})
    expect(failureReports()).toEqual([['[portal-access-log] write failed', { route: DOCS, action: 'read_documents_page', code: 'unknown' }]])
  })
})
