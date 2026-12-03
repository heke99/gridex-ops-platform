// scenario: P05
// A corrected quarter-hour: the portal read model gridex_portal_current_metering_values_v1
// (applied migrations, run in PGlite on column ports) returns only the current revision
// (11 kWh), never the superseded 9 kWh for the same interval.
import { readdirSync, readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const uuid = (n: number) => `5c3e0005-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = uuid(1), customer = uuid(2), site = uuid(3), point = uuid(4)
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
    insert into public.customer_sites values ('${site}','${company}','${customer}');
    insert into public.metering_points values ('${point}','${company}','${customer}','${site}',null,'735999000000000010');
    insert into public.metering_values(id,company_id,customer_id,metering_point_id,reading_type,value_kwh,quality_code,period_start,period_end,is_current,revision_status) values
      ('${uuid(10)}','${company}','${customer}','${point}','consumption',9,'E01','2027-01-10T10:00:00Z','2027-01-10T10:15:00Z',false,'superseded'),
      ('${uuid(11)}','${company}','${customer}','${point}','consumption',11,'E01','2027-01-10T10:00:00Z','2027-01-10T10:15:00Z',true,'current');
  `)
}, 60_000)
afterAll(async () => { await db?.close() })

it('shows only the current revision of a corrected quarter', async () => {
  const { rows } = await db.query<{ value_kwh: string }>(
    `select value_kwh::text from public.gridex_portal_current_metering_values_v1
     where company_id = $1 and customer_id = $2 and period_start = '2027-01-10T10:00:00Z'`, [company, customer])
  expect(rows.map(row => Number(row.value_kwh))).toEqual([11])
})
