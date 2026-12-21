// Two-tenant matrix CUS-03: an admin of company B opens the admin customer
// registry (/admin/customers). The page component (AdminCustomersPage),
// resolveAdminWorkspaceReadScope and listCustomersPage are real;
// supabaseService is the real supabase-js client bridged to PGlite loaded
// with the captured schema, so every table read runs as SQL with the filters
// the app sends and gridex_customer_status_counts_v1 runs the real SQL
// function. Company A has a customer with a site, contract and switch request;
// none of A's rows may be returned to the page. Company A's admin sees A's
// customer (positive control).
// Bridge adapter (this file only): PostgREST "or=" filters (status / test-data
// visibility, never the tenant filter) are dropped and recorded, offset is
// ignored (fixture rows fit one page) and Prefer: count=exact is answered
// with a Content-Range header. Everything else fails loudly as before.
// Stubbed: the session guard (B's or A's admin context), the display-only
// operational company scope, and react's cache.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { seedTwoTenants, type BridgeRequest, type NativeCall } from './helpers/twoTenantNativeSql'

const id = (n: number) => `1d000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb), adminA = id(0xa1), adminB = id(0xb1)
const customerA = id(0xa2), siteA = id(0xa3), contractA = id(0xa4), switchA = id(0xa5), pointA = id(0xa6)
const customerB = id(0xb2)

type Returned = { table: string; query: string; rows: Array<Record<string, unknown>> }
const io = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  userId: '',
  companyId: '',
  reads: [] as BridgeRequest[],
  rpcs: [] as NativeCall[],
  returned: [] as Returned[],
  droppedOr: [] as string[],
}))

vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  const { postgrestBridgeFetch: bridge } = await import('./helpers/twoTenantNativeSql')
  const inner = bridge(() => io.db, io.reads, io.rpcs)
  const adapter = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    for (const value of url.searchParams.getAll('or')) io.droppedOr.push(value)
    url.searchParams.delete('or')
    url.searchParams.delete('offset')
    const response = await inner(url, init)
    const isRpc = url.pathname.includes('/rpc/')
    if (isRpc || !response.ok) return response
    const rows = await response.clone().json() as Array<Record<string, unknown>> | Record<string, unknown>
    const list = Array.isArray(rows) ? rows : [rows]
    io.returned.push({ table: url.pathname.replace(/^\/rest\/v1\//, ''), query: url.search, rows: list })
    const headers = new Headers(response.headers)
    if (new Headers(init?.headers).get('prefer')?.includes('count=exact')) headers.set('content-range', `0-${Math.max(list.length - 1, 0)}/${list.length}`)
    return new Response(JSON.stringify(rows), { status: response.status, headers })
  }
  return {
    supabaseService: createClient('https://synthetic.example.test', 'synthetic-service-key', {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
      global: { fetch: adapter },
    }),
  }
})
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: io.userId } }, error: null }) } }),
}))
const guard = () => ({
  userId: io.userId, email: null, companyId: io.companyId, roles: ['company_admin'], isAdmin: true, isPlatformAdmin: false,
  permissions: ['customers.read', 'contracts.read'],
})
vi.mock('@/lib/admin/guards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/guards')>(),
  requireAdminPageKeyAccess: async () => guard(),
}))
vi.mock('@/lib/tenant/scope', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/tenant/scope')>(),
  // Display-only (workspace name); the read scope comes from the guard's company.
  getOperationalCompanyScope: async () => ({ companyId: io.companyId, companyName: 'Synthetic', memberships: [], requiresCompany: false, message: null }),
}))

let AdminCustomersPage: typeof import('@/app/admin/customers/page.part-2').AdminCustomersPage

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await seedTwoTenants(io.db, { companyA, companyB, adminA, adminB }, [])
  await io.db.exec(`set session_replication_role = replica;
insert into public.customers(id, company_id, full_name, customer_number, status, customer_type, created_at)
  values ('${customerA}', '${companyA}', 'Synthetic Customer A', 'SYN-A-1', 'active', 'private', '2026-11-02T00:00:00Z'),
         ('${customerB}', '${companyB}', 'Synthetic Customer B', 'SYN-B-1', 'active', 'private', '2026-11-01T00:00:00Z');
-- The correction-process capture trigger fires even in replica mode; fixture rows are not process transitions.
alter table public.customer_sites disable trigger e035_process_after_write;
alter table public.supplier_switch_requests disable trigger e035_process_after_write;
insert into public.customer_sites(id, company_id, customer_id, site_name, status) values ('${siteA}', '${companyA}', '${customerA}', 'Site A', 'active');
alter table public.customer_contracts disable trigger e035_process_after_write;
insert into public.customer_contracts(id, company_id, customer_id, status) values ('${contractA}', '${companyA}', '${customerA}', 'active');
alter table public.customer_contracts enable always trigger e035_process_after_write;
alter table public.metering_points disable trigger e035_process_after_write;
insert into public.metering_points(id, company_id, customer_id, site_id, meter_point_id, metering_point_id)
  values ('${pointA}', '${companyA}', '${customerA}', '${siteA}', '735999999999990001', '735999999999990001');
alter table public.metering_points enable always trigger e035_process_after_write;
insert into public.supplier_switch_requests(id, company_id, customer_id, site_id, metering_point_id, incoming_supplier_name, request_type, status)
  values ('${switchA}', '${companyA}', '${customerA}', '${siteA}', '${pointA}', 'Synthetic Supplier A', 'switch', 'draft');
alter table public.customer_sites enable always trigger e035_process_after_write;
alter table public.supplier_switch_requests enable always trigger e035_process_after_write;
set session_replication_role = origin;`)
  ;({ AdminCustomersPage } = await import('@/app/admin/customers/page.part-2'))
}, 300_000)

afterAll(async () => { await io.db?.close() })

beforeEach(() => {
  io.reads.length = 0; io.rpcs.length = 0; io.returned.length = 0; io.droppedOr.length = 0
})
function actAs(userId: string, companyId: string) { io.userId = userId; io.companyId = companyId }
const returnedIds = () => io.returned.flatMap(read => read.rows.map(row => String(row.id ?? row.customer_id ?? '')))
const returnedCompanies = () => new Set(io.returned.flatMap(read => read.rows.map(row => row.company_id).filter(Boolean)))

describe('CUS-03 admin customer registry', () => {
  it('returns only company B rows to the admin of company B; nothing of company A is read', async () => {
    actAs(adminB, companyB)
    await AdminCustomersPage({ searchParams: Promise.resolve({}) })
    const customerReads = io.returned.filter(read => read.table === 'customers')
    expect(customerReads.length).toBeGreaterThan(0)
    for (const read of customerReads) expect(read.query).toContain(`company_id=eq.${companyB}`)
    expect(customerReads.flatMap(read => read.rows.map(row => row.id))).toContain(customerB)
    expect(returnedIds()).not.toContain(customerA)
    for (const rowId of [siteA, contractA, switchA]) expect(returnedIds()).not.toContain(rowId)
    expect([...returnedCompanies()]).toEqual([companyB])
    const counts = io.rpcs.find(call => call.name === 'gridex_customer_status_counts_v1')
    expect(counts?.args.p_company_id).toBe(companyB)
  })

  it('returns company A\'s customer and its rows to the admin of company A (positive control)', async () => {
    actAs(adminA, companyA)
    await AdminCustomersPage({ searchParams: Promise.resolve({}) })
    expect(returnedIds()).toContain(customerA)
    expect(returnedIds()).toEqual(expect.arrayContaining([siteA, contractA]))
    expect(returnedIds()).not.toContain(customerB)
    expect([...returnedCompanies()]).toEqual([companyA])
  })
})
