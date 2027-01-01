import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const { sdkFetch } = vi.hoisted(() => ({ sdkFetch: vi.fn<typeof fetch>() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('https://customer-detail.example.invalid', 'synthetic-service-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, global: { fetch: sdkFetch },
  }) }
})
vi.mock('@/lib/staff-api/context', () => ({ requireStaffApiContext: vi.fn() }))
vi.mock('@/lib/integrations/apiAuth', () => ({ logIntegrationApiRequest: vi.fn(), currentIntegrationApiResponseContext: () => null }))

import { GET as contacts } from '@/app/api/v2/staff/customers/[ref]/contacts/route'
import { GET as addresses } from '@/app/api/v2/staff/customers/[ref]/addresses/route'
import { GET as sites } from '@/app/api/v2/staff/customers/[ref]/sites/route'
import { GET } from '@/app/api/v1/staff/customers/[ref]/route'
import { requireStaffApiContext } from '@/lib/staff-api/context'
import { publicReference } from '@/lib/integrations/publicReferences'
import { STAFF_CUSTOMER_SELECT } from '@/lib/customers/getCustomerForCompany'

const company = '11111111-1111-4111-8111-111111111111'
const customer = '22222222-2222-4222-8222-222222222222'
const foreignCompany = '33333333-3333-4333-8333-333333333333'
const erasedAddress = '44444444-4444-4444-8444-444444444444'
const visibleAddress = '55555555-5555-4555-8555-555555555555'
const reference = publicReference('customer', company, customer)!
// API-117, API-118: the detail reads one visible address page through this read model.
const rpcName = 'gridex_staff_customer_visible_addresses_v1'
const pageRpc = 'gridex_staff_customer_visible_addresses_v2'
const source = readFileSync('supabase/schema.sql', 'utf8')
const migration = readFileSync('supabase/migrations/20261201180300_staff_customer_visible_addresses_page.sql', 'utf8')
const start = migration.indexOf(`create function public.${rpcName}(`)
const end = migration.indexOf('$$;', migration.indexOf('as $$', start) + 5)
if (start < 0 || end < 0) throw new Error('Visible address RPC declaration missing')
const actualRpc = migration.slice(start, end + '$$;'.length)
let db: PGlite
let restricted = false
let missingRpc = false
let rpcError: Record<string, unknown> | null = null
let rpcArguments: Record<string, unknown>[]

// Finite supporting columns retain their captured declarations; the RPC body
// runs verbatim. This is embedded reproduction, not full native qualification.
function capturedTable(table: string, columns: string[]) {
  const first = source.indexOf(`CREATE TABLE ${table} (`)
  const last = source.indexOf('\n);', first)
  if (first < 0 || last < 0) throw new Error(`Missing captured table: ${table}`)
  const wanted = new Set(columns)
  const declarations = source.slice(first, last).split('\n').filter(line => wanted.has(/^\s+(\w+) /.exec(line)?.[1] ?? ''))
  if (declarations.length !== wanted.size) throw new Error(`Missing captured supporting column: ${table}`)
  return `CREATE TABLE ${table} (${declarations.map(line => line.trim().replace(/,$/, '')).join(',')});`
}

const tables: Record<string, string[]> = {
  customers: [...STAFF_CUSTOMER_SELECT.split(','), 'company_id'],
  customer_contacts: ['id', 'company_id', 'customer_id', 'type', 'name', 'email', 'phone', 'title', 'is_primary', 'created_at'],
  customer_sites: ['id', 'company_id', 'customer_id', 'site_name', 'facility_id', 'site_type', 'status', 'price_area_code', 'street', 'postal_code', 'city', 'created_at'],
}
function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
}
function call() {
  return GET(new NextRequest(`https://app.example.invalid/api/v1/staff/customers/${reference}`), { params: Promise.resolve({ ref: reference }) })
}

beforeAll(async () => {
  db = new PGlite()
  for (const [table, columns] of Object.entries(tables)) await db.exec(capturedTable(`public.${table}`, columns))
  await db.exec(capturedTable('public.customer_addresses', ['id', 'company_id', 'customer_id', 'type', 'street_1', 'street_2', 'postal_code', 'city', 'country', 'is_active', 'created_at']))
  await db.exec(`CREATE SCHEMA gridex_ediel_retention;${capturedTable('gridex_ediel_retention.record_tombstones', ['retention_class', 'target_id', 'company_id', 'customer_id', 'source_hash', 'journal_retain_until'])}`)
  await db.query('INSERT INTO customers(id,company_id,full_name,personal_number) VALUES($1,$2,$3,$4)', [customer, company, 'Synthetic customer', '19121212-1212'])
  // The erased address is the newest; 101 visible addresses follow, plus unrelated journal rows.
  await db.query(`INSERT INTO customer_addresses(id,company_id,customer_id,street_1,created_at) VALUES($1,$2,$3,'Synthetic address','2026-12-01T00:00:00Z')`, [erasedAddress, company, customer])
  await db.query(`INSERT INTO customer_addresses(id,company_id,customer_id,street_1,created_at) VALUES($1,$2,$3,'Synthetic address','2026-11-30T23:59:00Z')`, [visibleAddress, company, customer])
  await db.query(`INSERT INTO customer_addresses(id,company_id,customer_id,street_1,created_at)
    SELECT ('66666666-6666-4666-8666-' || lpad(g::text, 12, '0'))::uuid, $1, $2, 'Older address', timestamptz '2026-11-01' - g * interval '1 minute' FROM generate_series(1, 100) g`, [company, customer])
  await db.query('INSERT INTO gridex_ediel_retention.record_tombstones VALUES($1,$2,$3,$4,$5,$6)', ['customer_address_history', erasedAddress, company, customer, 'a'.repeat(64), '2030-01-01T00:00:00Z'])
  await db.query(`INSERT INTO gridex_ediel_retention.record_tombstones
    SELECT 'customer_contract_acceptance', ('77777777-7777-4777-8777-' || lpad(g::text, 12, '0'))::uuid, $1, $2, $3, '2030-01-01T00:00:00Z' FROM generate_series(1, 600) g`, [company, customer, 'b'.repeat(64)])
  // Production-like ownership: the retention owner owns the journal; the whole migration runs.
  await db.exec(`CREATE ROLE gridex_ediel_retention_owner NOLOGIN NOINHERIT BYPASSRLS;
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    ALTER SCHEMA gridex_ediel_retention OWNER TO gridex_ediel_retention_owner;
    ALTER TABLE gridex_ediel_retention.record_tombstones OWNER TO gridex_ediel_retention_owner;
    ALTER TABLE gridex_ediel_retention.record_tombstones ENABLE ROW LEVEL SECURITY;
    ALTER TABLE gridex_ediel_retention.record_tombstones FORCE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA public TO gridex_ediel_retention_owner;
    GRANT SELECT, UPDATE ON public.customers TO gridex_ediel_retention_owner;`)
  if (!actualRpc) throw new Error('Visible address RPC declaration missing')
  await db.exec(migration)
})
afterAll(async () => { await db.close() })
afterEach(() => { vi.restoreAllMocks() })
beforeEach(() => {
  restricted = false
  missingRpc = process.env.GRIDEX_STAFF_CUSTOMER_RETENTION_SOURCE === 'absent'
  rpcError = null
  rpcArguments = []
  vi.mocked(requireStaffApiContext).mockResolvedValue({ companyId: company, actorUserId: foreignCompany, apiClientId: 'synthetic-client', permissions: ['customers.read'], startedAt: 0,
    client: { id: 'synthetic-client', company_id: company, name: 'Synthetic client', status: 'active', key_prefix: 'synthetic', secret_hash: 'synthetic', scopes: ['staff_customers.read'], allowed_ips: [], rate_limit_per_minute: 60, expires_at: null } })
  sdkFetch.mockReset()
  sdkFetch.mockImplementation(async (input, init) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    const endpoint = url.pathname.split('/').at(-1)!
    if (url.pathname === '/rest/v1/rpc/gridex_staff_customer_id_for_reference_v1') {
      expect(await request.json()).toEqual({ p_company_id: company, p_reference: reference })
      return json(customer)
    }
    if (endpoint === pageRpc) {
      const args = await request.json() as Record<string, unknown>
      rpcArguments.push(args)
      if (rpcError) return json(rpcError, 503)
      const result = await db.query<{ result: unknown }>(`select public.${pageRpc}($1,$2,$3,$4) as result`,
        [args.p_company_id, args.p_customer_id, args.p_offset, args.p_limit])
      return json(result.rows[0].result)
    }
    if (url.pathname === `/rest/v1/rpc/${rpcName}`) {
      const args = await request.json() as Record<string, unknown>
      rpcArguments.push(args)
      if (missingRpc) return json({ code: 'PGRST202', message: `Could not find the function public.${rpcName} in the schema cache`, details: null, hint: null }, 404)
      if (rpcError) return json(rpcError, 503)
      const result = await db.query<{ result: unknown }>(`SELECT public.${rpcName}($1::uuid,$2::uuid,$3::int) AS result`, [args.p_company_id, args.p_customer_id, args.p_limit])
      return json(result.rows[0].result)
    }
    // R19: the company's own register of restricted customers, read before the customer row.
    if (endpoint === 'customer_protected_identities') {
      expect(url.searchParams.get('company_id')).toBe(`eq.${company}`)
      expect(url.searchParams.get('select')).toBe('customer_id')
      return json(restricted ? [{ customer_id: customer }] : [])
    }
    if (endpoint === 'gridex_protected_customer_ids_v1') {
      expect(await request.json()).toEqual({ p_company_id: company })
      return json([customer])
    }
    if (endpoint === 'gridex_staff_protected_customer_denied_v1') {
      expect(await request.json()).toMatchObject({ p_company_id: company, p_customer_id: customer, p_subject: 'card' })
      return json(true)
    }
    const columns = tables[endpoint]
    if (request.method !== 'GET' || !columns) throw new Error(`Unexpected SDK request: ${request.method} ${url.pathname}`)
    const projection = url.searchParams.get('select')!.split(',')
    if (projection.some(column => !columns.includes(column))) throw new Error('Unknown captured projection')
    const values: string[] = []
    const filters = [...url.searchParams.entries()].filter(([key]) => ['id', 'company_id', 'customer_id'].includes(key)).map(([key, value]) => {
      if (!value.startsWith('eq.')) throw new Error('Unexpected tenant predicate')
      values.push(value.slice(3))
      return `${key}=$${values.length}::uuid`
    })
    expect(url.searchParams.get('company_id')).toBe(`eq.${company}`)
    if (endpoint !== 'customers') {
      expect(url.searchParams.get('customer_id')).toBe(`eq.${customer}`)
      if (url.searchParams.has('offset')) {
        const primary = endpoint === 'customer_contacts'
        expect(url.searchParams.get('order')).toBe((primary ? 'is_primary.desc,' : '') + 'created_at.desc,id.desc')
        const order = primary ? 'is_primary desc, created_at desc, id desc' : 'created_at desc, id desc'
        expect(Number(url.searchParams.get('limit'))).toBeLessThanOrEqual(101)
        return json((await db.query(`select ${projection.join(',')} from public.${endpoint}
          where ${filters.join(' AND ')} order by ${order} limit $3 offset $4`,
          [...values, url.searchParams.get('limit'), url.searchParams.get('offset')])).rows)
      }
      expect(url.searchParams.get('limit')).toBe('101')
    }
    return json((await db.query(`SELECT ${projection.join(',')} FROM public.${endpoint} WHERE ${filters.join(' AND ')}`, values)).rows)
  })
})

describe('staff customer detail retention prerequisite', () => {
  it('serves the real detail handler with the captured RPC and excludes tombstoned address history', async () => {
    const response = await call()
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.customer.personal_number_masked).toBe('••••1212')
    const addresses = body.data.customer.addresses.map((row: { address_reference: string }) => row.address_reference)
    // The erased newest address does not take a place on the page.
    expect(addresses).toHaveLength(100)
    expect(addresses[0]).toBe(publicReference('address', company, visibleAddress))
    expect(addresses).not.toContain(publicReference('address', company, erasedAddress))
    expect(body.data.customer.addresses_page).toEqual({ limit: 100, returned: 100, has_more: true })
    expect(JSON.stringify(body)).not.toContain('19121212-1212')
    expect(rpcArguments).toEqual([{ p_company_id: company, p_customer_id: customer, p_limit: 101 }])
  })

  // API-116: the company-bound reference read is reused; child reads keep both scopes.
  it('reads the customer row once per detail request', async () => {
    const response = await call()
    expect(response.status).toBe(200)
    const customerReads = sdkFetch.mock.calls.filter(([input, init]) => new URL(new Request(input, init).url).pathname === '/rest/v1/customers')
    expect(customerReads).toHaveLength(1)
  })

  it('fails closed with a safe 500 when the retention RPC is absent', async () => {
    missingRpc = true
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await call()
    expect(response.status).toBe(500)
    const body = await response.json()
    expect(body.error.code).toBe('internal_error')
    expect(body.data).toBeUndefined()
    expect(JSON.stringify(body)).not.toContain('tombstones')
    expect(log).toHaveBeenCalledWith('[staff-api] request_failed', { code: 'PGRST202' })
  })

  it('fails closed when the address read model fails instead of serving unfiltered addresses', async () => {
    rpcError = { code: 'XX000', message: 'Synthetic retention failure', details: null, hint: null }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await call()
    expect(response.status).toBe(500)
    expect((await response.json()).data).toBeUndefined()
  })

  it('keeps the customer/company scope check and the page bound in SQL', async () => {
    await expect(db.query(`SELECT public.${rpcName}($1::uuid,$2::uuid,101)`, [foreignCompany, customer])).rejects.toThrow('customer_record_customer_scope_required')
    await expect(db.query(`SELECT public.${rpcName}($1::uuid,$2::uuid,102)`, [company, customer])).rejects.toThrow('staff_customer_address_page_invalid')
    const owner = await db.query<{ owner: string; service: boolean; anon: boolean }>(`SELECT pg_get_userbyid(proowner) AS owner,
      has_function_privilege('service_role', oid, 'EXECUTE') AS service, has_function_privilege('anon', oid, 'EXECUTE') AS anon
      FROM pg_proc WHERE proname = $1`, [rpcName])
    expect(owner.rows).toEqual([{ owner: 'gridex_ediel_retention_owner', service: true, anon: false }])
  })
})

describe('PROD-88 staff V2 customer pages', () => {
  const handlers = { contacts, addresses, sites }
  function page(list: keyof typeof handlers, query = '') {
    return handlers[list](new NextRequest(`https://app.example.invalid/api/v2/staff/customers/${reference}/${list}${query}`),
      { params: Promise.resolve({ ref: reference }) })
  }
  beforeAll(async () => {
    await db.exec(readFileSync('supabase/migrations/20270120680659_staff_address_page.sql', 'utf8'))
    await db.query(`insert into customer_addresses(company_id,customer_id,street_1,created_at)
      select $1,$2,'Äldre adress','2026-01-01' from generate_series(1,104)`, [company, customer])
    await db.query(`insert into customer_contacts(company_id,customer_id,name,is_primary)
      select $1,$2,'Kontakt ' || n,n=1 from generate_series(1,205) n`, [company, customer])
    await db.query(`insert into customer_sites(company_id,customer_id,site_name)
      select $1,$2,'Plats ' || n from generate_series(1,205) n`, [company, customer])
  })
  it.each([['contacts', 'contact'], ['addresses', 'address'], ['sites', 'facility']] as const)(
    'reads 205 distinct visible %s in three pages', async (list, kind) => {
      const refs = new Set<string>()
      for (const n of [1, 2, 3]) {
        const response = await page(list, n === 1 ? '' : '?page=' + n)
        expect(response.status).toBe(200)
        const { data } = await response.json()
        expect(Object.keys(data).sort()).toEqual([list, 'pagination'].sort())
        expect(data.pagination).toEqual({ page: n, page_size: 100, has_more: n < 3 })
        expect(data[list]).toHaveLength(n === 3 ? 5 : 100)
        expect(JSON.stringify(data)).not.toContain(customer)
        for (const item of data[list]) {
          expect(item.id).toBeUndefined()
          refs.add(item[kind + '_reference'])
        }
      }
      expect(refs.size).toBe(205)
      expect(refs.has(publicReference('address', company, erasedAddress)!)).toBe(false)
      expect(rpcArguments).toEqual(list === 'addresses' ? [0, 100, 200].map(p_offset =>
        ({ p_company_id: company, p_customer_id: customer, p_offset, p_limit: 101 })) : [])
    })
  it.each(['contacts', 'addresses', 'sites'] as const)('rejects protected %s before reading the list', async list => {
    restricted = true
    expect((await page(list)).status).toBe(403)
    expect(sdkFetch.mock.calls.map(([url, init]) => new URL(new Request(url, init).url).pathname))
      .toEqual(['/rest/v1/rpc/gridex_staff_customer_id_for_reference_v1', '/rest/v1/customer_protected_identities',
        '/rest/v1/rpc/gridex_protected_customer_ids_v1', '/rest/v1/rpc/gridex_staff_protected_customer_denied_v1'])
  })
  it('accepts a smaller page and an empty final page', async () => {
    expect((await (await page('contacts', '?page_size=2')).json()).data.contacts[0].name).toBe('Kontakt 1')
    expect((await (await page('sites', '?page_size=5&page=42')).json()).data)
      .toEqual({ sites: [], pagination: { page: 42, page_size: 5, has_more: false } })
  })
  it.each(['page=0', 'page=1&page=2', 'page_size=101', 'page_size=-1', 'page=1e2', 'company_id=other'])(
    'rejects %s before reading', async query => {
      expect((await page('sites', '?' + query)).status).toBe(422)
      expect(sdkFetch).not.toHaveBeenCalled()
    })
  it('stops on a retention failure and enforces the database owner, scope and bounds', async () => {
    rpcError = { code: 'XX000', message: 'Synthetic retention failure' }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await page('addresses', '?page=2')
    expect(response.status).toBe(500)
    expect((await response.json()).data).toBeUndefined()
    const sql = `select public.${pageRpc}($1,$2,$3,$4)`
    await expect(db.query(sql, [foreignCompany, customer, 0, 101])).rejects.toThrow('customer_record_customer_scope_required')
    await expect(db.query(sql, [company, customer, -1, 101])).rejects.toThrow('staff_customer_address_page_invalid')
    await expect(db.query(sql, [company, customer, 0, 102])).rejects.toThrow('staff_customer_address_page_invalid')
    expect((await db.query(`select pg_get_userbyid(proowner) as owner,
      has_function_privilege('service_role',oid,'EXECUTE') as service, has_function_privilege('anon',oid,'EXECUTE') as anon,
      has_function_privilege('authenticated',oid,'EXECUTE') as authenticated from pg_proc where proname=$1`, [pageRpc])).rows)
      .toEqual([{ owner: 'gridex_ediel_retention_owner', service: true, anon: false, authenticated: false }])
  })
})
