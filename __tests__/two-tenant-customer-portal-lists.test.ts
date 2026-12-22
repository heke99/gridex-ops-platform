// Two-tenant matrix CON-02 / INV-02 / DOC-03 / COM-05: a portal customer of
// company B (identity resolved through B's integration client) lists
// contracts, invoices, documents and notifications. The route handlers and
// lib/customer-portal/apiData are real; supabaseService is the real supabase-js
// client whose fetch is bridged to PGlite loaded with the captured schema:
// table reads run as SQL with the filters the app sends, and RPCs
// (portal_customer_documents_page_v2, portal_customer_document_reference_v2,
// ediel_require_portal_retention_access_v1, gridex_invoice_credit_totals_v1)
// run the real SQL functions. Company A owns its customer's rows and also a
// trap row that names B's customer id; neither may reach B.
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import type { BridgeRequest, NativeCall } from './helpers/twoTenantNativeSql'

const id = (n: number) => `17000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb), customerA = id(0xa1), customerB = id(0xb1)
// Per table: A's own row, A's trap row naming B's customer, and B's row.
const rowIds = { ownA: id(0xa2), trapA: id(0xa3), ownB: id(0xb2) }

const io = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  reads: [] as BridgeRequest[],
  rpcs: [] as NativeCall[],
  client: { companyId: '', customerId: '' },
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  const { postgrestBridgeFetch: bridge } = await import('./helpers/twoTenantNativeSql')
  return {
    supabaseService: createClient('https://synthetic.example.test', 'synthetic-service-key', {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
      global: { fetch: bridge(() => io.db, io.reads, io.rpcs) },
    }),
  }
})
vi.mock('@/lib/integrations/apiAuth', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/integrations/apiAuth')>(),
  logIntegrationApiRequest: vi.fn(),
  currentIntegrationApiResponseContext: () => null,
}))
// Session boundary: the integration key and the linked portal identity resolve to company B's customer.
vi.mock('@/lib/customer-portal/externalApi', async importOriginal => {
  const context = async () => ({
    ok: true, startedAt: Date.now(),
    client: { id: 'synthetic-client-b', company_id: io.client.companyId },
    identity: {
      customer_id: io.client.customerId, customer_number: '1', external_customer_id: 'synthetic-b', provider: 'synthetic',
      match_strength: 'strong', customer: { id: io.client.customerId, customer_type: 'private', status: 'active' },
    },
  })
  return {
    ...await importOriginal<typeof import('@/lib/customer-portal/externalApi')>(),
    requireCustomerPortalApiContext: context,
    requireCustomerPortalApiContextForIdentifiers: context,
  }
})

type Handler = (request: NextRequest) => Promise<Response>
const routes: Record<string, { path: string; load: () => Promise<{ GET: Handler }> }> = {
  'CON-02 contracts': { path: 'contracts', load: () => import('@/app/api/v1/customer/contracts/route') },
  'INV-02 invoices': { path: 'invoices', load: () => import('@/app/api/v1/customer/invoices/route') },
  'DOC-03 documents': { path: 'documents', load: () => import('@/app/api/v1/customer/documents/route') },
  'COM-05 notifications': { path: 'notifications', load: () => import('@/app/api/v1/customer/notifications/route') },
}
const handlers: Record<string, Handler> = {}
let publicReference: typeof import('@/lib/integrations/publicReferences').publicReference

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  const rows = (fn: (row: { id: string; company: string; customer: string; label: string; at: string }) => string) => [
    fn({ id: rowIds.ownA, company: companyA, customer: customerA, label: 'company-a-own', at: '2026-11-03T00:00:00Z' }),
    fn({ id: rowIds.trapA, company: companyA, customer: customerB, label: 'company-a-trap', at: '2026-11-02T00:00:00Z' }),
    fn({ id: rowIds.ownB, company: companyB, customer: customerB, label: 'company-b-own', at: '2026-11-01T00:00:00Z' }),
  ].join(', ')
  await io.db.exec(`set session_replication_role = replica;
insert into public.companies(id, name, status) values ('${companyA}', 'Synthetic A', 'active'), ('${companyB}', 'Synthetic B', 'active');
insert into public.customers(id, company_id, status) values ('${customerA}', '${companyA}', 'active'), ('${customerB}', '${companyB}', 'active');
alter table public.customer_contracts disable trigger e035_process_after_write;
insert into public.customer_contracts(id, company_id, customer_id, status, contract_name, created_at) values
  ${rows(r => `('${r.id}', '${r.company}', '${r.customer}', 'active', '${r.label}', '${r.at}')`)};
alter table public.customer_contracts enable always trigger e035_process_after_write;
insert into public.customer_invoices(id, company_id, customer_id, status, invoice_number, invoice_reference, created_at, partner_invoice_reference) values
  ${rows(r => `('${r.id}', '${r.company}', '${r.customer}', 'issued', '${r.label}', '${r.label}', '${r.at}', '${r.label}')`)};
insert into public.customer_documents(id, company_id, customer_id, document_type, status, title, file_name, created_at) values
  ${rows(r => `('${r.id}', '${r.company}', '${r.customer}', 'contract', 'active', '${r.label}', '${r.label}.pdf', '${r.at}')`)};
insert into public.customer_notifications(id, company_id, customer_id, type, title, message, status, created_at) values
  ${rows(r => `('${r.id}', '${r.company}', '${r.customer}', 'billing', '${r.label}', '${r.label}', 'unread', '${r.at}')`)};
set session_replication_role = origin;`)
  for (const [name, route] of Object.entries(routes)) handlers[name] = (await route.load()).GET
  ;({ publicReference } = await import('@/lib/integrations/publicReferences'))
}, 300_000)

afterAll(async () => { await io.db?.close() })

beforeEach(() => {
  io.reads.length = 0
  io.rpcs.length = 0
  io.client = { companyId: companyB, customerId: customerB }
})

async function list(name: string, query = '') {
  const response = await handlers[name](new NextRequest(`https://ops.example.test/api/v1/customer/${routes[name].path}${query}`))
  const text = await response.text()
  return { status: response.status, text, body: JSON.parse(text) as { data?: Array<Record<string, unknown>> } }
}

describe.each(Object.keys(routes))('%s list for a company B portal customer', name => {
  it('returns only company B rows: no company A row and no A row naming B\'s customer', async () => {
    const { status, text, body } = await list(name)
    expect(status).toBe(200)
    expect(body.data).toHaveLength(1)
    expect(text).toContain('company-b-own')
    expect(text).not.toContain('company-a-own')
    expect(text).not.toContain('company-a-trap')
    expect(text).not.toContain(rowIds.ownA)
    expect(text).not.toContain(rowIds.trapA)
  })

  it('lists company A rows to company A\'s own customer (positive control)', async () => {
    io.client = { companyId: companyA, customerId: customerA }
    const { status, text } = await list(name)
    expect(status).toBe(200)
    expect(text).toContain('company-a-own')
    expect(text).not.toContain('company-b-own')
  })
})

describe('DOC-03 documents by reference for a company B portal customer', () => {
  it('returns 404 for the document reference of a company A document', async () => {
    const referenceA = publicReference('document', companyA, rowIds.ownA)
    const { status, text } = await list('DOC-03 documents', `?document_reference=${referenceA}`)
    expect(status).toBe(404)
    expect(text).not.toContain('company-a-own')
    expect(io.rpcs.find(call => call.name === 'portal_customer_document_reference_v2')?.result?.data).toMatchObject({ kind: 'unmatched' })
  })

  it('returns 404 for the reference of the A trap document (A scope, B customer id)', async () => {
    const trap = publicReference('document', companyA, rowIds.trapA)
    const { status, text } = await list('DOC-03 documents', `?document_reference=${trap}`)
    expect(status).toBe(404)
    expect(text).not.toContain('company-a-trap')
  })

  it('resolves company B\'s own document reference (positive control)', async () => {
    const own = publicReference('document', companyB, rowIds.ownB)
    const { status, text } = await list('DOC-03 documents', `?document_reference=${own}`)
    expect(status).toBe(200)
    expect(text).toContain('company-b-own')
  })
})
