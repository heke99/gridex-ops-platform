import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { encodePortalCursor } from '@/lib/customer-portal/keysetPagination'

type Row = Record<string, unknown>
type QueryReply = { data: unknown; error: { code: string; message: string } | null }
const COMPANY = 'd0000000-0000-4000-8000-000000000001'
const CUSTOMER = 'c0000000-0000-4000-8000-000000000001'
const SITE = 'a0000000-0000-4000-8000-000000000001'
const ITEM = 'e0000000-0000-4000-8000-000000000001'
const WHEN = '2026-11-26T13:14:15.123456+00:00'
const DOCS = '/api/v1/customer/documents'
const SITES = '/api/v1/customer/sites'
const m = vi.hoisted(() => ({
  timeline: [] as string[],
  audits: [] as Row[],
  apiAudit: vi.fn(),
  rpc: vi.fn(),
  auth: vi.fn(),
  documentReply: null as QueryReply | null,
  fileReply: null as QueryReply | null,
  meterReplies: [] as QueryReply[],
  siteRows: [] as Row[],
  retentionError: null as QueryReply['error'],
  rejectOutcomeAudit: false,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/integrations/apiAuth')>(),
  logIntegrationApiRequest: m.apiAudit,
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
      if (table === 'customer_portal_api_access_logs') {
        return {
          async insert(audit: Row) {
            m.timeline.push(String(audit.action))
            m.audits.push(audit)
            if (m.rejectOutcomeAudit && audit.action === 'read_documents_page') throw new Error('synthetic audit transport error')
            return { data: null, error: null }
          },
        }
      }
      const filters: Row = {}
      let relationship: unknown
      const query = {
        select: () => query,
        eq(key: string, value: unknown) { filters[key] = value; return query },
        or(expression: string) {
          // The customer-ownership fence is a separate filter from the site relationship.
          if (expression === `customer_id.eq.${CUSTOMER},customer_id.is.null`) filters.owner_fence = true
          else relationship = expression
          return query
        },
        in(key: string, values: unknown[]) { relationship = { [key]: values }; return query },
        order: () => query,
        limit: () => query,
        range: () => query,
        gt: () => query,
        then(resolve: (result: QueryReply) => void) {
          m.timeline.push(table)
          expect(filters.company_id).toBe(COMPANY)
          if (table === 'customer_sites') {
            expect(filters.customer_id).toBe(CUSTOMER)
            return resolve({ data: m.siteRows, error: null })
          }
          if (table === 'customer_documents') {
            expect(filters.customer_id).toBe(CUSTOMER)
            expect(relationship).toEqual({ id: [ITEM] })
            return resolve(m.fileReply ?? { data: [{ id: ITEM, company_id: COMPANY, customer_id: CUSTOMER,
              status: 'uploaded', document_type: 'customer_document', file_path: null, public_url: null }], error: null })
          }
          expect(table).toBe('metering_points')
          expect(filters.owner_fence).toBe(true)
          expect(relationship).toEqual(
            typeof relationship === 'string'
              ? `customer_site_id.in.(${SITE}),and(customer_site_id.is.null,site_id.in.(${SITE}))`
              : { site_id: [SITE] },
          )
          const reply = m.meterReplies.shift()
          // The complete site read pages with an exact count (API-154).
          return resolve(reply ?? { data: [{ id: ITEM, customer_site_id: SITE, status: 'active' }], error: null, count: 1 } as QueryReply)
        },
      }
      return query
    },
  },
}))

import { GET as documents } from '@/app/api/v1/customer/documents/route'
import { GET as sites } from '@/app/api/v1/customer/sites/route'

function request(path: string, query = '') {
  return new NextRequest('https://portal-fixture.invalid' + path + query)
}

function docsV1Cursor() {
  return '?cursor=' + encodeURIComponent(encodePortalCursor({
    companyId: COMPANY, customerId: CUSTOMER, resource: 'documents',
    tuple: { id: ITEM, orderValue: WHEN, sourceRank: 2 },
  }))
}

function expectAudit(route: string, action: string, outcome: 'succeeded' | 'failed') {
  expect(m.audits.filter((row) => row.action === action)).toEqual([{
    company_id: COMPANY, customer_id: CUSTOMER,
    external_customer_id: 'scoped-customer-reference', route, action,
    metadata: { customer_number: 'synthetic-account-number', outcome },
  }])
}

beforeEach(() => {
  vi.clearAllMocks()
  m.timeline = []
  m.audits = []
  m.documentReply = null
  m.fileReply = null
  m.meterReplies = []
  m.siteRows = [{ id: SITE, status: 'active', created_at: WHEN }]
  m.retentionError = null
  m.rejectOutcomeAudit = false
  m.apiAudit.mockResolvedValue(undefined)
  m.auth.mockImplementation(async (_request, scopes) => {
    expect(scopes).toEqual([_request.nextUrl.pathname === DOCS ? 'customer_documents.read' : 'customer_sites.read'])
    return {
      ok: true, client: { id: 'synthetic-portal-client', company_id: COMPANY }, startedAt: 100,
      identity: { customer_id: CUSTOMER, external_customer_id: 'scoped-customer-reference', customer_number: 'synthetic-account-number' },
    }
  })
  m.rpc.mockImplementation(async (name: string, args: Row) => {
    expect(args).toMatchObject({ p_company_id: COMPANY, p_customer_id: CUSTOMER })
    if (name === 'ediel_require_portal_retention_access_v1') {
      m.timeline.push('retention')
      return { data: null, error: m.retentionError }
    }
    expect(name).toMatch(/^portal_customer_documents_page_v[12]$/)
    m.timeline.push(name)
    if (name.endsWith('_v1')) {
      expect(args).toMatchObject({ p_cursor_id: ITEM, p_cursor_created_at: WHEN, p_cursor_source_rank: 2 })
    }
    const base = { id: ITEM, document_type: 'customer_document', status: 'uploaded', title: 'Stored fixture', created_at: WHEN }
    return m.documentReply ?? { data: name.endsWith('_v2') ? [{
      ...base, public_reference_source: ITEM, cursor_id: ITEM, cursor_created_at: WHEN, cursor_source_rank: 2,
    }] : [{ ...base, source_rank: 2 }], error: null }
  })
})

describe('API-155 document page outcomes through the public GET', () => {
  it.each(['v1', 'v2'] as const)('logs actual successful %s document reads after the scoped RPC', async (version) => {
    const response = await documents(request(DOCS, version === 'v1' ? docsV1Cursor() : ''))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ data: [expect.objectContaining({ title: 'Stored fixture' })] })
    expect(m.timeline).toEqual(['retention', `portal_customer_documents_page_${version}`, 'customer_documents', 'read_documents_page'])
    expectAudit(DOCS, 'read_documents_page', 'succeeded')
    expect(m.apiAudit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ statusCode: 200 }))
  })

  it.each(['v1', 'v2'] as const)('logs one failed %s read without changing the public database error', async (version) => {
    m.documentReply = { data: null, error: { code: 'PGRST202', message: 'synthetic missing RPC' } }
    const response = await documents(request(DOCS, version === 'v1' ? docsV1Cursor() : ''))
    expect(response.status).toBe(500)
    expect((await response.json()).error.code).toBe('customer_portal_internal_error')
    expect(m.timeline).toEqual(['retention', `portal_customer_documents_page_${version}`, 'read_documents_page'])
    expectAudit(DOCS, 'read_documents_page', 'failed')
    expect(m.apiAudit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ statusCode: 500 }))
  })

  it('keeps invalid cursors and retention denial out of the data-read audit', async () => {
    const invalid = await documents(request(DOCS, '?cursor=invalid-fixture-format'))
    expect(invalid.status).toBe(400)
    expect((await invalid.json()).error.code).toBe('invalid_cursor')
    expect(m.timeline).toEqual(['retention'])
    expect(m.audits).toEqual([])

    m.retentionError = { code: '42501', message: 'portal_customer_retention_access_revoked' }
    const denied = await documents(request(DOCS))
    expect(denied.status).toBe(500)
    expect(m.timeline).toEqual(['retention', 'retention'])
    expect(m.audits).toEqual([])
  })

  it('preserves the scoped read response if the audit transport rejects', async () => {
    m.rejectOutcomeAudit = true
    const response = await documents(request(DOCS))
    expect(response.status).toBe(200)
    expect(m.timeline).toEqual(['retention', 'portal_customer_documents_page_v2', 'customer_documents', 'read_documents_page'])
    expectAudit(DOCS, 'read_documents_page', 'succeeded')
  })

  it.each(['v1', 'v2'] as const)('shows the %s document list without links when the file lookup fails', async (version) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    m.fileReply = { data: null, error: { code: '57014', message: 'synthetic private text' } }
    const response = await documents(request(DOCS, version === 'v1' ? docsV1Cursor() : ''))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ data: [{ title: 'Stored fixture', secure_url: null }] })
    expectAudit(DOCS, 'read_documents_page', 'succeeded')
    expect(log.mock.calls).toEqual([['[portal-file-links] file lookup failed', { table: 'customer_documents', code: '57014' }]])
    log.mockRestore()
  })
})

describe('API-155 Sites metering-read outcome through the public GET', () => {
  it('logs one success after a supported legacy fallback', async () => {
    m.meterReplies = [{ data: null, error: { code: '42703', message: 'synthetic optional column unavailable' } }]
    const response = await sites(request(SITES))
    expect(response.status).toBe(200)
    expect((await response.json()).data.metering_points).toHaveLength(1)
    expect(m.timeline).toEqual(['retention', 'read_sites_page', 'customer_sites', 'retention',
      'metering_points', 'metering_points', 'read_metering_points_for_site_page'])
    expectAudit(SITES, 'read_metering_points_for_site_page', 'succeeded')
  })

  it('logs one failed actual metering read without schema fallback for a real database error', async () => {
    m.meterReplies = [{ data: null, error: { code: '57014', message: 'synthetic timeout' } }]
    const response = await sites(request(SITES))
    expect(response.status).toBe(500)
    expect((await response.json()).error.code).toBe('customer_portal_internal_error')
    expect(m.timeline).toEqual(['retention', 'read_sites_page', 'customer_sites', 'retention',
      'metering_points', 'read_metering_points_for_site_page'])
    expectAudit(SITES, 'read_metering_points_for_site_page', 'failed')
  })

  it('keeps the retention gate when no site can trigger a metering query or metering audit', async () => {
    m.siteRows = []
    const response = await sites(request(SITES))
    expect(response.status).toBe(200)
    expect((await response.json()).data).toEqual({ sites: [], metering_points: [] })
    expect(m.timeline).toEqual(['retention', 'read_sites_page', 'customer_sites', 'retention'])
    expect(m.audits.map((row) => row.action)).toEqual(['read_sites_page'])
  })
})
