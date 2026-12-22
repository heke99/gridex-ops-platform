// two-tenant matrix: CUS-09, CUS-11, INV-01
// Customer API for a portal customer of company B (identity resolved through
// company B's integration client):
// - CUS-11 GET /api/v1/customer/sites lists only B's own sites and metering points;
// - CUS-09 GET /api/v1/customer/portal-bundle returns a bundle with no company A row;
// - INV-01 GET /api/v1/customer/invoices/[id] answers 404 for company A's invoice.
// The route handlers and lib/customer-portal/apiData are real; supabaseService
// is the real supabase-js client whose fetch evaluates every PostgREST filter
// over in-memory tables (helpers/twoTenantP3Rest). Company A owns its own
// customer's rows and also trap rows that name company B's customer id, so a
// missing company filter would hand A's rows to B.
// Stubbed boundary only: the integration-key/identity resolution
// (requireCustomerPortalApiContext), request logging, and the native retention /
// credit-total / document-availability / consumption-authority RPCs (answered
// as "allowed / none").
import { NextRequest } from 'next/server'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRestHarness, type RestHarness, type Row } from './helpers/twoTenantP3Rest'

const io = vi.hoisted(() => ({
  rest: null as unknown as RestHarness,
  client: { companyId: '', customerId: '' },
}))

const id = (n: number) => `3e000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb), customerA = id(0xa1), customerB = id(0xb1)
const site = { ownA: id(0xa2), trapA: id(0xa3), ownB: id(0xb2) }
const point = { ownA: id(0xa4), trapA: id(0xa5), ownB: id(0xb4) }
const invoice = { ownA: id(0xa6), trapA: id(0xa7), ownB: id(0xb6) }

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  const { restFetch } = await import('./helpers/twoTenantP3Rest')
  return {
    supabaseService: createClient('https://synthetic.example.test', 'synthetic-service-key', {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
      global: { fetch: restFetch(() => io.rest) },
    }),
  }
})
vi.mock('@/lib/integrations/apiAuth', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/integrations/apiAuth')>(),
  logIntegrationApiRequest: vi.fn(),
  currentIntegrationApiResponseContext: () => null,
}))
// Session boundary: the integration key and linked portal identity resolve to io.client.
vi.mock('@/lib/customer-portal/externalApi', async importOriginal => {
  const context = async () => ({
    ok: true, startedAt: Date.now(),
    client: { id: 'synthetic-client', company_id: io.client.companyId, name: 'Synthetic', status: 'active', scopes: [] },
    identity: {
      id: null, company_id: io.client.companyId, customer_id: io.client.customerId, customer_number: 'SYN-1', external_customer_id: 'synthetic',
      email: 'synthetic@example.test', provider: 'synthetic', match_strength: 'strong',
      customer: { id: io.client.customerId, company_id: io.client.companyId, customer_type: 'private', status: 'active', full_name: 'Synthetic Portal Customer' },
    },
  })
  return {
    ...await importOriginal<typeof import('@/lib/customer-portal/externalApi')>(),
    requireCustomerPortalApiContext: context,
    requireCustomerPortalApiContextForIdentifiers: context,
  }
})

type Handler = (request: NextRequest, context?: { params: Promise<{ id: string }> }) => Promise<Response>
let sitesGET: Handler
let bundleGET: Handler
let invoiceGET: Handler
beforeAll(async () => {
  sitesGET = (await import('@/app/api/v1/customer/sites/route')).GET as unknown as Handler
  bundleGET = (await import('@/app/api/v1/customer/portal-bundle/route')).GET as unknown as Handler
  invoiceGET = (await import('@/app/api/v1/customer/invoices/[id]/route')).GET as unknown as Handler
}, 120_000)

type Owner = { id: string; company: string; customer: string; label: string; at: string }
const owners = (ids: { ownA: string; trapA: string; ownB: string }): Owner[] => [
  { id: ids.ownA, company: companyA, customer: customerA, label: 'company-a-own', at: '2026-11-03T00:00:00.000Z' },
  // Trap: a company A row naming company B's customer id.
  { id: ids.trapA, company: companyA, customer: customerB, label: 'company-a-trap', at: '2026-11-02T00:00:00.000Z' },
  { id: ids.ownB, company: companyB, customer: customerB, label: 'company-b-own', at: '2026-11-01T00:00:00.000Z' },
]

beforeEach(() => {
  io.client = { companyId: companyB, customerId: customerB }
  io.rest = createRestHarness()
  io.rest.rpc = (name: string, args: Row) => {
    if (name === 'ediel_require_portal_retention_access_v1') return null
    if (name === 'gridex_invoice_credit_totals_v1' || name === 'gridex_invoice_credit_totals_v2') return []
    if (name === 'gridex_invoice_rebill_links_v1') return {}
    // No confirmed supply window: the metering-values section is empty for either tenant.
    if (name === 'gridex_portal_consumption_authority_v1') return { points: [], point_count: 0, periods: [], period_count: 0 }
    if (name === 'gridex_portal_invoice_document_availability_v1') return (args.p_document_ids as string[]).map(documentId => ({ document_id: documentId, retired: false }))
    throw new Error(`Unexpected rpc ${name}`)
  }
  io.rest.tables = {
    customer_sites: owners(site).map(row => ({ id: row.id, company_id: row.company, customer_id: row.customer, status: 'active',
      site_name: `${row.label}-site`, facility_id: `735999${row.label}`, street: `${row.label} street`, country: 'SE', metadata: {}, created_at: row.at })),
    metering_points: owners(site).map((row, index) => ({ id: Object.values(point)[index], company_id: row.company, customer_id: row.customer,
      customer_site_id: row.id, site_id: row.id, metering_point_id: `${row.label}-meter`, status: 'active', created_at: row.at })),
    customer_invoices: owners(invoice).map(row => ({ id: row.id, company_id: row.company, customer_id: row.customer, invoice_reference: `ref-${row.label}`,
      invoice_number: `${row.label}-invoice`, status: 'issued', amount_inc_vat: 100, currency: 'SEK', source_system: 'gridex', created_at: row.at })),
    customer_invoice_lines: owners(invoice).map((row, index) => ({ id: id(0xc1 + index),
      company_id: row.company, invoice_id: row.id, description: `${row.label}-line`, amount_inc_vat: 100, sort_order: 1, created_at: row.at })),
    customer_invoice_documents: [],
    customer_contracts: owners({ ownA: id(0xa8), trapA: id(0xa9), ownB: id(0xb8) }).map(row => ({ id: row.id, company_id: row.company, customer_id: row.customer,
      status: 'active', contract_name: `${row.label}-contract`, created_at: row.at })),
  }
})
afterEach(() => { expect(io.rest.unsupported).toEqual([]) })

const tenantAValues = ['company-a-own', 'company-a-trap', ...Object.values(site).slice(0, 2), ...Object.values(point).slice(0, 2), invoice.ownA, invoice.trapA, customerA]
const leaks = (text: string) => tenantAValues.filter(value => text.includes(value))
/** Every read of a tenant table carried company B's filter. */
function expectReadsBoundTo(company: string) {
  const reads = io.rest.calls.filter(call => call.method === 'GET')
  expect(reads.length).toBeGreaterThan(0)
  for (const call of reads) expect(call.params, call.table).toContainEqual(['company_id', `eq.${company}`])
  for (const call of io.rest.rpcs) expect(call.args.p_company_id, call.name).toBe(company)
}

async function get(handler: Handler, path: string, params?: Record<string, string>) {
  const response = await handler(new NextRequest(`https://ops.example.test/api/v1/customer/${path}`), params ? { params: Promise.resolve(params) as Promise<{ id: string }> } : undefined)
  const text = await response.text()
  return { status: response.status, text }
}

describe('CUS-11 customer sites for a company B portal customer', () => {
  it('lists only B\'s own site and metering point, no company A row and no A row naming B\'s customer', async () => {
    const { status, text } = await get(sitesGET, `sites?company_id=${companyA}&customer_id=${customerA}`)
    expect(status).toBe(200)
    const body = JSON.parse(text) as { data: { sites: unknown[]; metering_points: unknown[] } }
    expect(body.data.sites).toHaveLength(1)
    expect(body.data.metering_points).toHaveLength(1)
    expect(text).toContain('company-b-own-site')
    expect(text).toContain('company-b-own-meter')
    expect(leaks(text)).toEqual([])
    expectReadsBoundTo(companyB)
  })

  it('lists company A\'s own site to company A\'s customer (positive control)', async () => {
    io.client = { companyId: companyA, customerId: customerA }
    const { status, text } = await get(sitesGET, 'sites')
    expect(status).toBe(200)
    expect(text).toContain('company-a-own-site')
    expect(text).not.toContain('company-a-trap')
    expect(text).not.toContain('company-b-own')
  })
})

describe('CUS-09 customer portal bundle for a company B portal customer', () => {
  it('returns a bundle holding only B\'s own rows, none of company A', async () => {
    const { status, text } = await get(bundleGET, `portal-bundle?company_id=${companyA}&customer_id=${customerA}`)
    expect(status, text).toBe(200)
    const body = JSON.parse(text) as { data: { sites: unknown[]; metering_points: unknown[]; contracts: unknown[]; invoices: unknown[]; bundle_status: { complete: boolean; warnings: unknown[] } } }
    expect(body.data.bundle_status).toMatchObject({ complete: true, warnings: [] })
    expect(body.data.sites).toHaveLength(1)
    expect(body.data.metering_points).toHaveLength(1)
    expect(body.data.contracts).toHaveLength(1)
    expect(body.data.invoices).toHaveLength(1)
    for (const value of ['company-b-own-site', 'company-b-own-meter', 'company-b-own-contract', 'company-b-own-invoice']) expect(text).toContain(value)
    expect(leaks(text)).toEqual([])
    expectReadsBoundTo(companyB)
  })

  it('returns company A\'s own rows to company A\'s customer (positive control)', async () => {
    io.client = { companyId: companyA, customerId: customerA }
    const { status, text } = await get(bundleGET, 'portal-bundle')
    expect(status, text).toBe(200)
    expect(text).toContain('company-a-own-site')
    expect(text).not.toContain('company-a-trap')
    expect(text).not.toContain('company-b-own')
  })
})

describe('INV-01 customer invoice detail for a company B portal customer', () => {
  it.each([
    ['company A\'s own invoice', 'ref-company-a-own'],
    ['company A\'s trap invoice naming B\'s customer', 'ref-company-a-trap'],
  ])('returns 404 for %s and discloses nothing of A', async (_label, reference) => {
    const { status, text } = await get(invoiceGET, `invoices/${reference}`, { id: reference })
    expect(status).toBe(404)
    expect(text).toContain('invoice_not_found')
    expect(leaks(text)).toEqual([])
    expect(text).not.toContain('-invoice')
    expect(text).not.toContain('-line')
    // Only the B-scoped invoice lookup ran; no line or document of any invoice was read.
    expect(io.rest.calls.filter(call => call.method === 'GET').map(call => call.table)).toEqual(['customer_invoices'])
    expectReadsBoundTo(companyB)
  })

  it('serves B\'s own invoice with its lines (positive control)', async () => {
    const { status, text } = await get(invoiceGET, 'invoices/ref-company-b-own', { id: 'ref-company-b-own' })
    expect(status, text).toBe(200)
    expect(text).toContain('company-b-own-invoice')
    expect(text).toContain('company-b-own-line')
    expect(leaks(text)).toEqual([])
    expectReadsBoundTo(companyB)
  })
})
