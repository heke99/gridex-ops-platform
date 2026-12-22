// two-tenant matrix: STP-24
// GET /portal/fakturor/[id]/pdf and /portal/fakturor/[id]/underlag for a portal
// customer whose session context is company B / B's customer, naming company
// A's invoice id (and a company A trap invoice that names B's customer).
// - pdf: getPortalInvoiceDetail is real; supabaseService.from is the real
//   supabase-js client whose fetch evaluates every PostgREST filter over
//   in-memory tables (helpers/twoTenantP3Rest).
// - underlag: readIssuedInvoiceUnderlay is real and
//   gridex_read_consolidated_invoice_customer_document_v1 runs as the REAL SQL
//   function from the captured schema in PGlite (service_role, rolled back),
//   so the native (company, customer, invoice) predicate decides.
// Stubbed boundary only: getCustomerPortalContext (the session), the storage
// client, and the retention/credit-total RPCs on the pdf path.
import type { PGlite } from '@electric-sql/pglite'
import { createHash } from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { createRestHarness, type RestHarness } from './helpers/twoTenantP3Rest'
import type { NativeCall } from './helpers/twoTenantNativeSql'

const id = (n: number) => `3f000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb), customerA = id(0xa1), customerB = id(0xb1)
const invoiceA = id(0xa2), trapA = id(0xa3), invoiceB = id(0xb2)
const actor = id(0xc1)
const pdfHost = 'pdf.example.test'

const io = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  rest: null as unknown as RestHarness,
  native: [] as NativeCall[],
  storage: [] as string[],
  portal: { companyId: '', customerIds: [] as string[] },
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  const { restFetch } = await import('./helpers/twoTenantP3Rest')
  const { nativeClient } = await import('./helpers/twoTenantNativeSql')
  const rest = createClient('https://synthetic.example.test', 'synthetic-service-key', {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: restFetch(() => io.rest) },
  })
  const native = nativeClient(() => io.db, () => ({ role: 'service_role' }), io.native)
  return { supabaseService: {
    from: rest.from.bind(rest),
    rpc: (name: string, args: Record<string, unknown>) => name === 'gridex_read_consolidated_invoice_customer_document_v1'
      ? native.rpc(name, args) : rest.rpc(name, args),
    storage: { from: (bucket: string) => ({ download: (path: string) => {
      io.storage.push(`${bucket}/${path}`)
      return { asStream: async () => ({ data: null, error: { statusCode: '404' } }) }
    } }) },
  } }
})
vi.mock('@/lib/customer-portal/db', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/customer-portal/db')>(),
  // Session boundary: the signed-in portal user is a customer of io.portal.companyId.
  getCustomerPortalContext: async () => ({ ...io.portal, userId: 'portal-user', customerId: io.portal.customerIds[0] }),
}))

type Handler = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>
let pdf: Handler
let underlag: Handler

const body = (label: string) => Buffer.from(JSON.stringify({ secret: `${label} underlay` }))
const invoices = [
  { id: invoiceA, company: companyA, customer: customerA, label: 'company-a-own' },
  // Trap: a company A invoice that names company B's customer.
  { id: trapA, company: companyA, customer: customerB, label: 'company-a-trap' },
  { id: invoiceB, company: companyB, customer: customerB, label: 'company-b-own' },
]

beforeAll(async () => {
  vi.stubEnv('PORTAL_INVOICE_PDF_ALLOWED_HOSTS', pdfHost)
  io.db = await createFullCanonicalDatabase()
  await io.db.exec(`set session_replication_role = replica;
insert into public.companies(id, name, status) values ('${companyA}', 'Synthetic A', 'active'), ('${companyB}', 'Synthetic B', 'active');
insert into public.customers(id, company_id, status) values ('${customerA}', '${companyA}', 'active'), ('${customerB}', '${companyB}', 'active');
set session_replication_role = origin;`)
  for (const row of invoices) {
    const bytes = body(row.label)
    await io.db.exec('set session_replication_role = replica')
    await io.db.query(`insert into public.customer_invoices(id, company_id, customer_id, status, invoice_number, invoice_reference, source_system, issued_at)
      values ($1, $2, $3, 'issued', $4, $4, 'invoice_group_v1', '2026-11-01T00:00:00Z')`, [row.id, row.company, row.customer, `${row.label}-1`])
    await io.db.query(`insert into gridex_invoice_groups.issue_outcomes(company_id, invoice_id, review_hash, outcome, number, series_key, actor_user_id, effective_at, due_date, result)
      values ($1, $2, $3, 'issued', $4, 'synthetic', $5, '2026-11-01T00:00:00Z', '2026-11-30', '{}')`, [row.company, row.id, 'c'.repeat(64), `${row.label}-1`, actor])
    await io.db.query(`insert into gridex_invoice_groups.customer_documents(company_id, invoice_id, customer_id, body, body_sha256) values ($1, $2, $3, $4, $5)`,
      [row.company, row.id, row.customer, bytes, createHash('sha256').update(bytes).digest('hex')])
    await io.db.exec('set session_replication_role = origin')
  }
  pdf = (await import('@/app/portal/fakturor/[id]/pdf/route')).GET as unknown as Handler
  underlag = (await import('@/app/portal/fakturor/[id]/underlag/route')).GET as unknown as Handler
}, 300_000)

afterAll(async () => {
  vi.unstubAllEnvs()
  await io.db?.close()
})

beforeEach(() => {
  io.portal = { companyId: companyB, customerIds: [customerB] }
  io.native.length = 0
  io.storage = []
  io.rest = createRestHarness()
  io.rest.rpc = (name: string) => {
    if (name === 'ediel_require_invoice_file_copy_available_v1') return null
    if (name === 'gridex_invoice_credit_totals_v1' || name === 'gridex_invoice_credit_totals_v2') return []
    if (name === 'gridex_invoice_rebill_links_v1') return {}
    throw new Error(`Unexpected rpc ${name}`)
  }
  io.rest.tables = {
    customer_invoices: invoices.map(row => ({ id: row.id, company_id: row.company, customer_id: row.customer, status: 'issued',
      invoice_number: `${row.label}-1`, pdf_url: `https://${pdfHost}/${row.label}.pdf`, pdf_path: null, metadata: {}, source_system: 'gridex', created_at: '2026-11-01T00:00:00Z' })),
    customer_invoice_documents: [],
    customer_invoice_lines: [],
  }
})
afterEach(() => { expect(io.rest.unsupported).toEqual([]) })

const call = (handler: Handler, invoiceId: string) => handler(new Request(`https://portal.example.test/portal/fakturor/${invoiceId}`), { params: Promise.resolve({ id: invoiceId }) })
const leaks = (text: string, response: Response) => ['company-a', `${pdfHost}/company-a`].filter(value => text.includes(value) || (response.headers.get('location') ?? '').includes(value))

describe('STP-24 GET /portal/fakturor/[id]/pdf for a company B portal customer', () => {
  it.each([['company A\'s invoice', invoiceA], ['company A\'s trap invoice naming B\'s customer', trapA]])('returns 404 for %s, no redirect and no file read', async (_label, invoiceId) => {
    const response = await call(pdf, invoiceId)
    expect(response.status).toBe(404)
    const text = await response.text()
    expect(response.headers.get('location')).toBeNull()
    expect(leaks(text, response)).toEqual([])
    expect(io.storage).toEqual([])
    const reads = io.rest.calls.filter(entry => entry.method === 'GET')
    expect(reads.map(entry => entry.table)).toEqual(['customer_invoices'])
    expect(reads[0].params).toContainEqual(['company_id', `eq.${companyB}`])
    expect(reads[0].params).toContainEqual(['customer_id', `in.(${customerB})`])
  })

  it('redirects B\'s own invoice to its partner PDF (positive control)', async () => {
    const response = await call(pdf, invoiceB)
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe(`https://${pdfHost}/company-b-own.pdf`)
  })
})

describe('STP-24 GET /portal/fakturor/[id]/underlag for a company B portal customer', () => {
  it.each([['company A\'s invoice', invoiceA], ['company A\'s trap invoice naming B\'s customer', trapA]])('returns 404 for %s and the native read finds nothing', async (_label, invoiceId) => {
    const response = await call(underlag, invoiceId)
    expect(response.status).toBe(404)
    expect(await response.text()).not.toContain('company-a')
    expect(io.native).toHaveLength(1)
    expect(io.native[0].args).toMatchObject({ p_company_id: companyB, p_customer_ids: [customerB], p_invoice_id: invoiceId })
    expect(io.native[0].result).toEqual({ data: null, error: null })
  })

  it('reads B\'s own frozen document natively (positive control)', async () => {
    const response = await call(underlag, invoiceB)
    expect(response.status).not.toBe(404)
    const result = io.native[0].result as { data: { kind: string; bodyBase64: string } }
    expect(result.data.kind).toBe('ready')
    expect(Buffer.from(result.data.bodyBase64, 'base64').toString()).toContain('company-b-own underlay')
  })

  it('reads A\'s own frozen document natively for company A\'s customer (positive control)', async () => {
    io.portal = { companyId: companyA, customerIds: [customerA] }
    await call(underlag, invoiceA)
    const result = io.native[0].result as { data: { kind: string; bodyBase64: string } }
    expect(result.data.kind).toBe('ready')
    expect(Buffer.from(result.data.bodyBase64, 'base64').toString()).toContain('company-a-own underlay')
  })
})
