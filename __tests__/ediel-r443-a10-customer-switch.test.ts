// PROV.A10 / IN.17 / E20. Real customer GET, query construction, supply
// windows, DTO and authority migration. Synthetic authentication, a finite
// PostgREST adapter and reduced in-memory tables. No transport or real users.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { createClient } from '@supabase/supabase-js'
import { NextRequest } from 'next/server'
import { expect, it, vi } from 'vitest'

const uid = (n: number) => 'aa000000-0000-4000-8000-' + String(n).padStart(12, '0')
const company = uid(1), ALFA = uid(2), BETA = uid(3), point = uid(4), siteA = uid(5), siteB = uid(6)
const facility = '735999000000000017'
const start = '2027-06-30T22:00:00Z', split = '2027-06-30T23:00:00Z', stop = '2027-07-01T00:00:00Z'
let customer = ALFA
let db: PGlite
const scopes: unknown[] = []
const scanned: number[][] = []
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requirePortalRetentionAccess: vi.fn() }))
vi.mock('@/lib/integrations/apiAuth', async original => ({
  ...await original<typeof import('@/lib/integrations/apiAuth')>(),
  logIntegrationApiRequest: vi.fn(),
  currentIntegrationApiResponseContext: () => ({ requestId: uid(70) }),
}))
vi.mock('@/lib/customer-portal/externalApi', async original => ({
  ...await original<typeof import('@/lib/customer-portal/externalApi')>(),
  logCustomerPortalSuccess: vi.fn(),
  requireCustomerPortalApiContext: async () => ({
    ok: true, client: { id: uid(71), company_id: company },
    identity: { id: uid(72), customer_id: customer, external_customer_id: 'synthetic', customer_number: 'test',
      provider: 'test', customer: { id: customer, status: 'active', customer_type: 'private' } },
  }),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: createClient('http://127.0.0.1:54321', 'synthetic', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input))
      const q = url.searchParams
      if (url.pathname === '/rest/v1/rpc/gridex_portal_consumption_authority_v1') {
        const scope = JSON.parse(String(init?.body))
        scopes.push(scope)
        const result = await db.query<{ snapshot: unknown }>(
          'select public.gridex_portal_consumption_authority_v1($1,$2,$3) as snapshot',
          [scope.p_company_id, scope.p_customer_id, scope.p_site_ids])
        return Response.json(result.rows[0].snapshot)
      }
      const eq = (name: string) => {
        const op = q.get(name)
        if (!op?.startsWith('eq.')) throw Error('missing filter ' + name)
        return op.slice(3)
      }
      if (url.pathname === '/rest/v1/customer_sites') {
        return Response.json((await db.query('select * from customer_sites where company_id=$1 and customer_id=$2',
          [eq('company_id'), eq('customer_id')])).rows)
      }
      if (url.pathname !== '/rest/v1/normalized_metering_values') throw Error('unexpected path')
      const lower = q.getAll('period_start').filter(v => v.startsWith('gte.')).map(v => v.slice(4))
      const upper = q.get('period_end')
      if (!lower.length || !upper?.startsWith('lte.')) throw Error('missing range')
      const rows = (await db.query<{quantity_kwh:number}>(`
        select * from normalized_metering_values
        where company_id=$1 and customer_id=$2 and facility_id=$3 and revision_status=$4
          and period_start >= all($5::timestamptz[]) and period_end <= $6
        order by period_start desc, id desc limit $7`, [eq('company_id'),eq('customer_id'),eq('facility_id'),
        eq('revision_status'),lower,upper.slice(4),Number(q.get('limit'))])).rows
      scanned.push(rows.map(r => r.quantity_kwh))
      return Response.json(rows)
    } },
  }),
}))

it('PROV.A10 BETA receives only its own complete intervals after ALFA at the same point', async () => {
  db = new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table customer_sites(id uuid primary key, company_id uuid, customer_id uuid);
      create table metering_points(id uuid primary key, company_id uuid, customer_id uuid,
        site_id uuid, customer_site_id uuid, metering_point_id text, site_facility_id text, status text);
      create table customer_supply_periods(id uuid primary key, company_id uuid, customer_id uuid, metering_point_id uuid,
        status text, actual_start_date date, actual_end_date date, end_date date,
        market_start_at timestamptz, market_end_at timestamptz, market_state_version bigint);
      create table normalized_metering_values(id uuid primary key, company_id uuid, customer_id uuid, metering_point_id uuid,
        facility_id text, period_start timestamptz, period_end timestamptz, quantity_kwh integer,
        resolution text default 'PT60M', direction text default 'consumption', revision_status text default 'current',
        status text default 'stored', created_at timestamptz default now());
      grant select on all tables in schema public to service_role;
    `)
    await db.exec(readFileSync('supabase/migrations/20261124030000_portal_consumption_authority_snapshot.sql', 'utf8'))
    await db.query('insert into customer_sites values ($1,$2,$3),($4,$2,$5)', [siteA,company,ALFA,siteB,BETA])
    await db.query("insert into metering_points values ($1,$2,$3,$4,$4,$5,$5,'active')", [point,company,ALFA,siteA,facility])
    await db.query(`insert into customer_supply_periods values
      ($1,$2,$3,$4,'active','2027-06-01',null,null,'2027-05-31T23:00:00Z',null,1)`, [uid(7),company,ALFA,point])
    const put = async (owner: string, from: string, to: string, amount: number) =>
      db.query(`insert into normalized_metering_values
        (id,company_id,customer_id,metering_point_id,facility_id,period_start,period_end,quantity_kwh)
        values ($1,$2,$3,$4,$5,$6,$7,$8)`, [uid(amount),company,owner,point,facility,from,to,amount])
    await put(ALFA,start,split,811)
    const { GET } = await import('@/app/api/v1/customer/metering-values/route')
    const read = async (until: string) => {
      const params = new URLSearchParams({ from:start, to:until, facility_id:facility, limit:'20' })
      const response = await GET(new NextRequest('https://example.invalid/api/v1/customer/metering-values?' + params))
      expect(response.status).toBe(200)
      return response.json()
    }
    await db.exec('set role service_role')
    expect((await read(split)).data.map((r:{quantity_kwh:number}) => r.quantity_kwh)).toEqual([811])
    await db.exec('reset role')
    await db.query("update customer_supply_periods set status='ended', actual_end_date='2027-06-30',market_end_at=$1 where id=$2", [split,uid(7)])
    await db.query('update metering_points set customer_id=$1,site_id=$2,customer_site_id=$2 where id=$3', [BETA,siteB,point])
    await db.query(`insert into customer_supply_periods values
      ($1,$2,$3,$4,'active','2027-07-01',null,null,$5,null,1)`, [uid(8),company,BETA,point,split])
    await put(BETA,start,split,812) // pre-switch, even though attributed to BETA
    await put(BETA,'2027-06-30T22:30:00Z','2027-06-30T23:30:00Z',813) // spans both
    await put(ALFA,split,stop,814) // wrong owner inside BETA's window
    await put(BETA,split,stop,42)
    customer = BETA
    await db.exec('set role service_role')
    expect((await read(split)).data).toEqual([])
    const result = await read(stop)
    expect(result.data).toHaveLength(1)
    expect(result.data[0].quantity_kwh).toBe(42)
    expect(Date.parse(result.data[0].period_start)).toBe(Date.parse(split))
    expect(Date.parse(result.data[0].period_end)).toBe(Date.parse(stop))
    expect(JSON.stringify(result)).not.toContain(ALFA)
    expect(scanned).toEqual([[811],[],[42]])
    const scope = (id:string, site:string) => ({ p_company_id:company,p_customer_id:id,p_site_ids:[site] })
    expect(scopes).toEqual([scope(ALFA,siteA), scope(BETA,siteB), scope(BETA,siteB)])
    await expect(db.query('select gridex_portal_consumption_authority_v1($1,$2,$3)', [company,BETA,[siteA]]))
      .rejects.toThrow('consumption_site_scope_changed')
  } finally { await db.close() }
}, 60_000)
