// OPS-1711-06 (port of #1218): the portal consumption detail only exposes a
// public meter number that belongs to the same tenant, customer and site as
// the reading. Runs the real view SQL in PGlite.
import { readdirSync, readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = uuid(1), otherCompany = uuid(2), customer = uuid(3), otherCustomer = uuid(4), foreignCustomer = uuid(5)
const ownSite = uuid(7), otherCustomerSite = uuid(8), foreignSite = uuid(9)
const modern = uuid(11), legacy = uuid(12), wrongSite = uuid(13), foreign = uuid(14), conflicting = uuid(15), internalId = uuid(16)

const VIEW_MIGRATIONS = readdirSync('supabase/migrations')
  .filter(name => name >= '20261124003200' && /^\d{14}_/.test(name))
  .filter(name => /gridex_portal_current_metering_values_v1/.test(readFileSync(`supabase/migrations/${name}`, 'utf8')))
  .filter(name => !/gridex_portal_consumption_page_v1/.test(readFileSync(`supabase/migrations/${name}`, 'utf8')))
  .sort()

let db: PGlite

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.customer_sites(id uuid primary key, company_id uuid not null, customer_id uuid not null);
    create table public.metering_points(id uuid primary key, company_id uuid not null, customer_id uuid,
      customer_site_id uuid, site_id uuid, meter_point_id text);
    create table public.metering_values(id uuid primary key, company_id uuid not null, customer_id uuid not null,
      site_id uuid, customer_site_id uuid, metering_point_id uuid, source_request_id uuid, grid_owner_id uuid,
      reading_type text, value_kwh numeric, quality_code text, read_at timestamptz, period_start timestamptz,
      period_end timestamptz, source_system text, created_at timestamptz default now(),
      is_current boolean not null default true, revision_status text not null default 'current');
  `)
  for (const name of VIEW_MIGRATIONS) await db.exec(readFileSync(`supabase/migrations/${name}`, 'utf8'))
  await db.exec(`
    insert into public.customer_sites values
      ('${ownSite}','${company}','${customer}'),('${otherCustomerSite}','${company}','${otherCustomer}'),
      ('${foreignSite}','${otherCompany}','${foreignCustomer}');
    insert into public.metering_points values
      ('${modern}','${company}','${customer}','${ownSite}',null,' 735999000000000111 '),
      ('${legacy}','${company}',null,null,'${ownSite}','735999000000000222'),
      ('${wrongSite}','${company}',null,'${otherCustomerSite}','${ownSite}','735999000000000333'),
      ('${foreign}','${otherCompany}','${foreignCustomer}','${foreignSite}','${foreignSite}','735999000000000444'),
      ('${conflicting}','${company}','${otherCustomer}','${ownSite}',null,'735999000000000555'),
      ('${internalId}','${company}','${customer}','${ownSite}','${ownSite}','${internalId.toUpperCase()}');
  `)
  const points = [modern, legacy, wrongSite, foreign, conflicting, internalId]
  await db.exec(`insert into public.metering_values(id,company_id,customer_id,metering_point_id,reading_type,value_kwh,period_start,period_end)
    values ${points.map((point, i) => `('${uuid(101 + i)}','${company}','${customer}','${point}','consumption',1,'2026-10-01T00:00:00Z','2026-10-01T01:00:00Z')`).join(',')}`)
}, 60_000)

afterAll(async () => { await db?.close() })

it('exposes only meter numbers verified through tenant, customer and site, never an internal id', async () => {
  const { rows } = await db.query<{ metering_point_id: string; meter_point_id: string | null }>(
    `select metering_point_id::text, meter_point_id from public.gridex_portal_current_metering_values_v1
     where company_id = $1 and customer_id = $2 order by id`, [company, customer])
  expect(Object.fromEntries(rows.map(row => [row.metering_point_id, row.meter_point_id]))).toEqual({
    [modern]: '735999000000000111',
    [legacy]: '735999000000000222',
    [wrongSite]: null,
    [foreign]: null,
    [conflicting]: null,
    [internalId]: null,
  })
})
