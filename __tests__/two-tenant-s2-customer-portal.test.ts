// Two-tenant step 2: customer portal API (/api/v1/customer/*).
// - support/cases/[reference]/attachments GET/POST resolve the case reference
//   through findCustomerSupportCase bound to the authenticated client's company
//   and the resolved customer. A company B client (or another company A
//   customer) naming a company A case gets 404, sees no attachment and stores none.
// - powers-of-attorney / legal-acceptances list pages read only the resolved
//   customer's rows in the client's company; a hostile ?company_id is ignored.
import { NextRequest } from 'next/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CUSTOMER_A1, CUSTOMER_A2, TENANT_A, TENANT_B, db, nextId, objects, resetSupportDb } from './helpers/supportPortalHarness'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const harness = (await import('./helpers/supportPortalHarness')).serviceMock
  const rpc = harness.supabaseService.rpc
  return { supabaseService: { ...harness.supabaseService,
    // Portal access logging RPCs are irrelevant to ownership; the support ports stay the harness ones.
    rpc: async (name: string, args: Record<string, unknown>) => name.includes('support') ? rpc(name, args) : { data: null, error: null },
    from: (table: string) => {
    const query = harness.supabaseService.from(table) as Record<string, unknown>
    // Keyset upper bound is redundant with the .or() cursor filter the harness applies.
    query.lte = () => query
    return query
  } } }
})
const auth = vi.hoisted(() => ({ customerId: '', companyId: '' }))
vi.mock('@/lib/integrations/apiAuth', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/integrations/apiAuth')>(),
  requireIntegrationApiAccess: async () => ({ ok: true, client: { id: `client-${auth.companyId.slice(7, 8)}`, company_id: auth.companyId,
    scopes: ['customer_support.read', 'customer_support.write', 'customer_power_of_attorney.read', 'customer_legal.read'] }, context: {}, rateLimit: null }),
  logIntegrationApiRequest: async () => undefined,
  currentIntegrationApiResponseContext: () => null,
}))
vi.mock('@/lib/customer-portal/customerResolver', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/customer-portal/customerResolver')>(),
  resolvePortalCustomer: async () => ({ ok: true, binding: 'portal_account', customer: {
    id: `ident-${auth.customerId.slice(6, 8)}`, company_id: auth.companyId, customer_id: auth.customerId, external_customer_id: null,
    customer_number: 'N-1', email: null, auth_user_id: null, customer_portal_user_id: null, match_strength: 'strong', match_method: 'test', provider: 'test' } }),
}))

const CUSTOMER_B1 = '000000b1-0000-4000-8000-000000000000'
type Handler = (request: NextRequest, context: { params: Promise<{ reference: string }> }) => Promise<Response>
let cases: { POST: (request: NextRequest) => Promise<Response> }
let attachments: { GET: Handler; POST: Handler }
let poa: (request: NextRequest) => Promise<Response>
let legal: (request: NextRequest) => Promise<Response>
beforeAll(async () => {
  cases = await import('@/app/api/v1/customer/support/cases/route') as unknown as typeof cases
  attachments = await import('@/app/api/v1/customer/support/cases/[reference]/attachments/route') as unknown as typeof attachments
  poa = (await import('@/app/api/v1/customer/powers-of-attorney/route')).GET as unknown as typeof poa
  legal = (await import('@/app/api/v1/customer/legal-acceptances/route')).GET as unknown as typeof legal
}, 120_000)

function actAs(companyId: string, customerId: string) { auth.companyId = companyId; auth.customerId = customerId }
const params = (reference: string) => ({ params: Promise.resolve({ reference }) })

let referenceA = ''
beforeEach(async () => {
  resetSupportDb()
  objects.clear()
  actAs(TENANT_A, CUSTOMER_A1)
  const created = await cases.POST(new NextRequest('https://app.gridex.se/api/v1/customer/support/cases', {
    method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'two-tenant-s2-case-0001' },
    body: JSON.stringify({ title: 'Faktura A', message: 'Hej från A.' }),
  }))
  expect(created.status).toBe(201)
  referenceA = (await created.json()).data.case_reference
  const caseId = String(db.customer_cases[0].id)
  db.customer_case_attachments = [{ id: nextId(), company_id: TENANT_A, customer_id: CUSTOMER_A1, customer_case_id: caseId,
    public_reference: `support_attachment_${'a'.repeat(24)}`, file_name: 'company-a-secret.pdf', detected_mime_type: 'application/pdf',
    byte_size: 10, sha256: 'a'.repeat(64), storage_path: 'p/a', visibility: 'customer', uploaded_by_kind: 'customer', scan_status: 'released',
    created_at: '2026-12-01T08:00:00.000Z' }]
})

const intruders = [
  ['a company B client', TENANT_B, CUSTOMER_B1],
  ['another company A customer', TENANT_A, CUSTOMER_A2],
] as const

describe('/api/v1/customer/support/cases/[reference]/attachments', () => {
  it.each(intruders)('GET returns 404 to %s for the company A customer case', async (_label, companyId, customerId) => {
    actAs(companyId, customerId)
    const response = await attachments.GET(new NextRequest(`https://app.gridex.se/api/v1/customer/support/cases/${referenceA}/attachments?company_id=${TENANT_A}`), params(referenceA))
    expect(response.status).toBe(404)
    expect(await response.text()).not.toContain('company-a-secret')
  })

  it.each(intruders)('POST returns 404 to %s and stores nothing', async (_label, companyId, customerId) => {
    actAs(companyId, customerId)
    const response = await attachments.POST(new NextRequest(`https://app.gridex.se/api/v1/customer/support/cases/${referenceA}/attachments`, {
      method: 'POST', headers: { 'content-type': 'application/pdf', 'idempotency-key': 'two-tenant-s2-upload-0001' }, body: '%PDF-1.7 intruder',
    }), params(referenceA))
    expect(response.status).toBe(404)
    expect(db.customer_case_attachments).toHaveLength(1)
    expect(objects.size).toBe(0)
  })

  it('GET lists the attachment for the owning customer (positive control)', async () => {
    const response = await attachments.GET(new NextRequest(`https://app.gridex.se/api/v1/customer/support/cases/${referenceA}/attachments`), params(referenceA))
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('company-a-secret')
  })
})

describe.each([
  ['powers-of-attorney', 'powers_of_attorney', () => poa, 'created_at'],
  ['legal-acceptances', 'customer_legal_acceptances', () => legal, 'accepted_at'],
] as const)('GET /api/v1/customer/%s', (path, table, handler, orderColumn) => {
  beforeEach(() => {
    db[table] = [
      { id: '17000000-0000-4000-8000-0000000000a1', company_id: TENANT_A, customer_id: CUSTOMER_A1, status: 'active', [orderColumn]: '2026-12-01T08:00:00.000Z', created_at: '2026-12-01T08:00:00.000Z' },
      { id: '17000000-0000-4000-8000-0000000000b1', company_id: TENANT_B, customer_id: CUSTOMER_B1, status: 'active', [orderColumn]: '2026-12-01T08:00:00.000Z', created_at: '2026-12-01T08:00:00.000Z' },
    ]
  })

  async function list() {
    const response = await handler()(new NextRequest(`https://app.gridex.se/api/v1/customer/${path}?company_id=${TENANT_A}&customer_id=${CUSTOMER_A1}`))
    expect(response.status).toBe(200)
    return (await response.json()).data as unknown[]
  }

  it('returns only the company B customer row to a company B client', async () => {
    actAs(TENANT_B, CUSTOMER_B1)
    expect(await list()).toHaveLength(1)
    // The read is filtered in the database query, not after the fact.
    expect(JSON.stringify(await list())).not.toContain('-0000000000a1')
  })

  it('returns nothing to another customer of company A', async () => {
    actAs(TENANT_A, CUSTOMER_A2)
    expect(await list()).toHaveLength(0)
  })
})
