// Two-tenant matrix INV-03: a customer-portal API client of company B cannot
// reach an invoice attachment of company A: not via A's invoice reference,
// not via a crossed document row on B's invoice id, and not via A's public
// document reference. Each case is a 404 that discloses no document.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from '@/app/api/v1/customer/invoices/[id]/route'
import type { LinkedPortalIdentity } from '@/lib/customer-portal/externalApi'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import { publicReference } from '@/lib/integrations/publicReferences'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, client: null as unknown, identity: null as unknown }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-portal/externalApi', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/customer-portal/externalApi')>(),
  requireCustomerPortalApiContext: async () => ({ ok: true, client: io.client, identity: io.identity, startedAt: Date.now() }),
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('https://synthetic.example.test', 'synthetic-unit-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: transport },
    }),
  }
})

const uuid = (n: number) => `03000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = uuid(1), customerA = uuid(2), invoiceA = uuid(3), documentA = uuid(4)
const companyB = uuid(11), customerB = uuid(12), invoiceB = uuid(13), documentB = uuid(14), crossedA = uuid(15)
const url = 'https://synthetic.example.test/attachment'

function json(value: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...headers } })
}

async function transport(input: RequestInfo | URL, init?: RequestInit) {
  const target = new URL(input instanceof Request ? input.url : String(input))
  const resource = target.pathname.split('/').at(-1)!
  if (resource === 'gridex_invoice_credit_totals_v1') return json([])
  if (resource === 'gridex_portal_invoice_document_availability_v1') {
    const args = JSON.parse(String(init?.body)) as { p_document_ids: string[] }
    return json(args.p_document_ids.map(id => ({ document_id: id, retired: false })))
  }
  if (init?.method === 'POST') return json([], 201)
  if (init?.method !== 'GET' || !Object.hasOwn(io.tables, resource)) throw new Error(`Unexpected read: ${resource}`)
  const rows = io.tables[resource].filter(row => [...target.searchParams].every(([column, expression]) => {
    if (['select', 'order', 'offset', 'limit'].includes(column)) return true
    if (column === 'or') {
      const owner = /^\(customer_id\.eq\.([0-9a-f-]{36}),customer_id\.is\.null\)$/u.exec(expression)?.[1]
      if (!owner) throw new Error('Unexpected or filter')
      return row.customer_id === owner || row.customer_id == null
    }
    if (expression.startsWith('eq.')) return String(row[column]) === expression.slice(3)
    if (expression.startsWith('in.(')) return expression.slice(4, -1).split(',').includes(String(row[column]))
    throw new Error(`Unexpected filter ${column}=${expression}`)
  }))
  return json(rows, 200, { 'content-range': `${rows.length ? `0-${rows.length - 1}` : '*'}/${rows.length}` })
}

function actAsPortalClientOf(company: string, customer: string) {
  io.client = {
    id: uuid(90), company_id: company, name: 'Synthetic client', status: 'active', key_prefix: 'synthetic',
    secret_hash: 'synthetic-not-a-secret', scopes: ['customer_invoices.read'], allowed_ips: [],
    rate_limit_per_minute: 30, expires_at: null,
  } satisfies IntegrationApiClient
  io.identity = {
    id: null, company_id: company, customer_id: customer, external_customer_id: null, email: 'synthetic@example.test',
    customer_number: 'TEST-1', auth_user_id: null, customer_portal_user_id: null, match_strength: 'exact',
    match_method: 'resolved-account', provider: null, customer: { id: customer, company_id: company, status: 'active' },
  } satisfies LinkedPortalIdentity
}

const invoice = (id: string, company: string, customer: string, reference: string): Row => ({
  id, company_id: company, customer_id: customer, invoice_reference: reference, status: 'paid',
  amount_inc_vat: 100, currency: 'SEK', created_at: '2026-11-01T00:00:00.000Z',
})
const attachment = (id: string, company: string, customer: string | null, invoiceId: string): Row => ({
  id, company_id: company, customer_id: customer, invoice_id: invoiceId, document_type: 'payment_note',
  title: `Attachment ${id.slice(-2)}`, public_url: `${url}/${id}`, created_at: '2026-11-01T00:00:00.000Z',
})

async function read(reference: string, documentReference?: string | null) {
  const query = documentReference ? `?document_reference=${documentReference}` : ''
  return GET(new NextRequest(`https://synthetic.example.test/api/v1/customer/invoices/${reference}${query}`), {
    params: Promise.resolve({ id: reference }),
  })
}

beforeEach(() => {
  io.tables = {
    customer_invoices: [invoice(invoiceA, companyA, customerA, 'ref-a'), invoice(invoiceB, companyB, customerB, 'ref-b')],
    customer_invoice_lines: [],
    customer_invoice_documents: [
      attachment(documentA, companyA, customerA, invoiceA),
      attachment(documentB, companyB, customerB, invoiceB),
      // Crossed legacy row: company A, no customer, pointing at B's invoice id.
      attachment(crossedA, companyA, null, invoiceB),
    ],
    integration_api_requests: [],
  }
})

describe('INV-03 portal invoice attachment', () => {
  it('returns 404 to company B for the invoice reference of company A', async () => {
    actAsPortalClientOf(companyB, customerB)
    const response = await read('ref-a')
    expect(response.status).toBe(404)
    const body = await response.json()
    expect(body).toMatchObject({ error: { code: 'invoice_not_found' } })
    expect(JSON.stringify(body)).not.toContain(documentA)
  })

  it('returns 404 to company B for a company-A attachment reference on its own invoice', async () => {
    actAsPortalClientOf(companyB, customerB)
    for (const [scope, id] of [[companyA, documentA], [companyA, crossedA], [companyB, crossedA]] as const) {
      const response = await read('ref-b', publicReference('document', scope, id))
      expect(response.status).toBe(404)
      expect(await response.json()).toMatchObject({ error: { code: 'invoice_document_not_found' } })
    }
  })

  it('lists only company-B attachments on its own invoice', async () => {
    actAsPortalClientOf(companyB, customerB)
    const response = await read('ref-b')
    expect(response.status).toBe(200)
    const body = JSON.stringify(await response.json())
    expect(body).toContain(`${url}/${documentB}`)
    expect(body).not.toContain(crossedA)
    expect(body).not.toContain(documentA)
  })

  it('serves company A its own attachment by reference', async () => {
    actAsPortalClientOf(companyA, customerA)
    const response = await read('ref-a', publicReference('document', companyA, documentA))
    expect(response.status).toBe(200)
    const { data } = await response.json()
    expect(data.documents).toMatchObject([{ secure_url: `${url}/${documentA}` }])
  })
})
