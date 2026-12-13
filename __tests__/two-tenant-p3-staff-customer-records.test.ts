// two-tenant matrix: CUS-04, CUS-06
// GET /api/v1/staff/customers/[ref] and PATCH /api/v1/staff/customers/[ref]/contact
// for a staff API client of company B naming company A's customer reference.
// The route handlers, findStaffCustomer, getCustomerRecordForCompany,
// getCustomerForCompany and applyCustomerContactChange are real;
// supabaseService is the real supabase-js client bridged to PGlite loaded with
// the captured schema: table reads run as SQL with the filters the app sends,
// and gridex_staff_customer_id_for_reference_v1,
// gridex_staff_customer_visible_addresses_v1 and gridex_customer_contact_change_v1
// run the real SQL functions (each call rolled back).
// Stubbed boundary only: withStaffApi authentication (the authenticated client
// belongs to io.companyId) and the idempotency ledger (executes in place).
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiInputError } from '@/lib/api/strictRequest'
import { publicReference } from '@/lib/integrations/publicReferences'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import type { BridgeRequest, NativeCall } from './helpers/twoTenantNativeSql'

const id = (n: number) => `3d000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb), customerA = id(0xa1), customerB = id(0xb1)
const actorB = id(0xb5)
const fixture = {
  a: { company: companyA, customer: customerA, name: 'Company A Customer', email: 'customer.a@example.test', number: 'SYN-A-1', site: 'Company A Site', contact: 'Company A Contact', street: 'Company A Street 1' },
  b: { company: companyB, customer: customerB, name: 'Company B Customer', email: 'customer.b@example.test', number: 'SYN-B-1', site: 'Company B Site', contact: 'Company B Contact', street: 'Company B Street 1' },
}
const updatedAt = '2026-11-01T08:00:00.000Z'

const io = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  companyId: '',
  reads: [] as BridgeRequest[],
  rpcs: [] as NativeCall[],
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
vi.mock('@/lib/staff-api/http', () => ({
  staffApiJson: (body: unknown, init: ResponseInit = {}) => Response.json(body, init),
  // Authentication boundary: the authenticated staff API client belongs to io.companyId.
  withStaffApi: async (_request: NextRequest, _options: unknown, handler: (context: Record<string, unknown>) => Promise<Response>) => {
    try {
      return await handler({ companyId: io.companyId, actorUserId: actorB, apiClientId: id(0xbc), permissions: ['customers.read', 'masterdata.write'], startedAt: Date.now() })
    } catch (error) {
      if (error instanceof ApiInputError) return Response.json({ error: { code: error.code } }, { status: error.status })
      throw error
    }
  },
}))
vi.mock('@/lib/api/strictRequest', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/api/strictRequest')>(),
  executeIdempotentPortalWrite: async (input: { execute: () => Promise<Record<string, unknown>> }) => ({ ...await input.execute(), replayed: false }),
}))

type Handler = (request: NextRequest, context: { params: Promise<{ ref: string }> }) => Promise<Response>
let getCustomer: Handler
let patchContact: Handler

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  const values = (fn: (row: typeof fixture.a) => string) => [fn(fixture.a), fn(fixture.b)].join(', ')
  // Supabase grants service_role use of the extensions schema (digest for the reference hash).
  await io.db.exec(`grant usage on schema extensions to service_role;
set session_replication_role = replica;
insert into public.companies(id, name, status) values ('${companyA}', 'Synthetic A', 'active'), ('${companyB}', 'Synthetic B', 'active');
insert into public.customers(id, company_id, full_name, customer_number, email, status, customer_type, updated_at)
  values ${values(r => `('${r.customer}', '${r.company}', '${r.name}', '${r.number}', '${r.email}', 'active', 'private', '${updatedAt}')`)};
insert into public.customer_contacts(company_id, customer_id, type, name, email, is_primary)
  values ${values(r => `('${r.company}', '${r.customer}', 'primary', '${r.contact}', '${r.email}', true)`)};
insert into public.customer_addresses(company_id, customer_id, type, street_1, postal_code, city, country, is_active)
  values ${values(r => `('${r.company}', '${r.customer}', 'billing', '${r.street}', '11111', 'Synthetic City', 'SE', true)`)};
alter table public.customer_sites disable trigger e035_process_after_write;
insert into public.customer_sites(company_id, customer_id, site_name, status)
  values ${values(r => `('${r.company}', '${r.customer}', '${r.site}', 'active')`)};
alter table public.customer_sites enable always trigger e035_process_after_write;
set session_replication_role = origin;`)
  getCustomer = (await import('@/app/api/v1/staff/customers/[ref]/route')).GET as unknown as Handler
  patchContact = (await import('@/app/api/v1/staff/customers/[ref]/contact/route')).PATCH as unknown as Handler
}, 300_000)

afterAll(async () => { await io.db?.close() })

beforeEach(() => {
  io.reads.length = 0
  io.rpcs.length = 0
  io.companyId = companyB
})

const ref = (row: typeof fixture.a) => publicReference('customer', row.company, row.customer) as string
// A hostile ?company_id naming company A rides on every request; the client's company must win.
const url = (reference: string, suffix = '') => `https://app.gridex.se/api/v1/staff/customers/${reference}${suffix}?company_id=${companyA}`
const leaks = (text: string) => [customerA, fixture.a.name, fixture.a.email, fixture.a.number, fixture.a.site, fixture.a.contact, fixture.a.street].filter(value => text.includes(value))

function read(row: typeof fixture.a) {
  const reference = ref(row)
  return getCustomer(new NextRequest(url(reference)), { params: Promise.resolve({ ref: reference }) })
}
function patch(row: typeof fixture.a) {
  const reference = ref(row)
  return patchContact(new NextRequest(url(reference, '/contact'), {
    method: 'PATCH', headers: { 'content-type': 'application/json', 'idempotency-key': 'two-tenant-p3-contact-0001' },
    body: JSON.stringify({ expectedUpdatedAt: updatedAt, phone: '+46701234567' }),
  }), { params: Promise.resolve({ ref: reference }) })
}

describe('CUS-04 staff customer detail for a company B API client', () => {
  it('returns 404 for company A\'s customer reference and discloses nothing of A', async () => {
    const response = await read(fixture.a)
    expect(response.status).toBe(404)
    const text = await response.text()
    expect(text).toContain('customer_not_found')
    expect(leaks(text)).toEqual([])
    // The native resolver ran bound to company B and found nothing.
    const resolver = io.rpcs.filter(call => call.name === 'gridex_staff_customer_id_for_reference_v1')
    expect(resolver).toHaveLength(1)
    expect(resolver[0].args).toMatchObject({ p_company_id: companyB, p_reference: ref(fixture.a) })
    expect(resolver[0].result).toEqual({ data: null, error: null })
    expect(io.reads.filter(entry => entry.table === 'customers')).toEqual([])
  })

  it('returns B\'s own customer with its children (positive control)', async () => {
    const response = await read(fixture.b)
    expect(response.status).toBe(200)
    const text = await response.text()
    for (const value of [fixture.b.name, fixture.b.site, fixture.b.contact, fixture.b.street]) expect(text).toContain(value)
    expect(leaks(text)).toEqual([])
    for (const entry of io.reads) expect(entry.query).toContain(`company_id=eq.${companyB}`)
  })
})

describe('CUS-06 staff customer contact patch for a company B API client', () => {
  it('returns 404 for company A\'s customer reference and changes nothing', async () => {
    const response = await patch(fixture.a)
    expect(response.status).toBe(404)
    const text = await response.text()
    expect(text).toContain('customer_not_found')
    expect(leaks(text)).toEqual([])
    expect(io.rpcs.map(call => call.name)).toEqual(['gridex_staff_customer_id_for_reference_v1'])
    expect(io.rpcs[0].args).toMatchObject({ p_company_id: companyB })
    expect(io.rpcs[0].result).toEqual({ data: null, error: null })
    expect(io.reads.filter(entry => entry.method !== 'GET')).toEqual([])
  })

  it('resolves B\'s own customer and sends the change to the native write in company B (positive control)', async () => {
    const response = await patch(fixture.b)
    const change = io.rpcs.find(call => call.name === 'gridex_customer_contact_change_v1')
    expect(change).toBeDefined()
    expect(change!.args).toMatchObject({ p_company_id: companyB, p_customer_id: customerB })
    expect(JSON.stringify(change!.args)).not.toContain(customerA)
    // The reference resolved (no 404); the native staff actor gate then refuses the
    // synthetic actor, which has no seeded membership/API client row in company B.
    expect(change!.result?.error?.message).toMatch(/^staff_api_actor_/)
    expect(response.status).toBe(403)
    expect(leaks(await response.text())).toEqual([])
  })
})
