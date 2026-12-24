// r4456: PM.14
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { functionDdl, readMigration, tableDdl } from './helpers/canonicalPgliteSchema'

const db = new PGlite()
const id = (n: number) => '7d1a0000-0000-4000-8000-' + String(n).padStart(12, '0')
const tenants = [1, 2, 3].map(n => ({
  company: id(n), customer: id(n+10), production: id(n+20), consumption: id(n+30), message: id(n+40),
}))
type Tenant = typeof tenants[number]
const [own, client1, client2] = tenants
const start = '2027-06-03 00:00+01'
const due = '2027-06-04 09:00+02'
const control = async (tenant: Tenant, now = due) => (await db.query<{result: Record<string,number>}>(
  "select gridex_metering_daily_control_v1($1,'2027-06-03',null,$2) as result", [tenant.company, now])).rows[0].result
const state = async (tenant: Tenant) => (await db.query(
  `select coverage_seconds::int, final_seconds::int from gridex_metering_day_state_v1(
    $1,$2,$3,$4::timestamptz,$4::timestamptz+interval '24 hours')`,
  [tenant.company, tenant.production, tenant.customer, start])).rows[0]

beforeAll(async () => {
  await db.exec(`
    CREATE TABLE metering_points (id uuid primary key, company_id uuid, product_direction text, measurement_type text);
    CREATE TABLE customer_supply_periods (id uuid primary key default gen_random_uuid(), company_id uuid,
      metering_point_id uuid, customer_id uuid, status text, start_date date, end_date date,
      actual_start_date date, actual_end_date date, market_start_at timestamptz, market_end_at timestamptz,
      contract_id uuid, customer_contract_id uuid);
    CREATE TABLE customer_contracts (id uuid, company_id uuid, customer_id uuid, metering_point_id uuid,
      energy_direction text, status text, actual_start_date date, actual_start_at date, confirmed_start_date date,
      confirmed_start_at date, grid_owner_confirmed_start_at date, ediel_confirmed_start_at date, ends_at date);
    CREATE TABLE ediel_messages (id uuid primary key, company_id uuid, message_received_at timestamptz);
    CREATE TABLE data_attribution_anomalies (company_id uuid, resolved_at timestamptz);
    ${tableDdl('public.normalized_metering_values')}
    ${tableDdl('public.metering_series_watch')}
    ${['supply_period_match','value_is_final','day_direction','day_values','day_state','day_reception','daily_control']
      .map(name => functionDdl('public.gridex_metering_'+name+'_v1')).join('\n')}
  `)
  for (const t of tenants) {
    await db.query("insert into ediel_messages values($1,$2,'2027-06-04 09:02+02')",[t.message,t.company])
    await db.query("insert into metering_points values($1,$3,'production','production'),($2,$3,'consumption','consumption')",
      [t.production,t.consumption,t.company])
    await db.query(`insert into customer_supply_periods(company_id,metering_point_id,customer_id,status,start_date)
      select company_id,id,$2,'active','2027-01-01' from metering_points where company_id=$1`,[t.company,t.customer])
    // Full consumption day and first 95 quarters of production, same customer.
    await db.query(`insert into normalized_metering_values(company_id,customer_id,metering_point_id,supply_period_id,
      period_start,period_end,quantity_kwh,source_type,direction,created_at)
      select p.company_id,sp.customer_id,p.id,sp.id,h,h+interval '15 minutes',0,'ediel_utilts',p.product_direction,'2027-06-04 08:00+02'
      from metering_points p join customer_supply_periods sp on sp.metering_point_id=p.id and sp.company_id=p.company_id
      cross join generate_series($2::timestamptz,$2::timestamptz+interval '23 hours 45 minutes',interval '15 minutes') h
      where p.company_id=$1 and (p.product_direction='consumption' or h<$2::timestamptz+interval '23 hours 45 minutes')`,[t.company,start])
  }
  // Exercise both supported upstream definitions. The simulated read view
  // withholds one point independently of the direction and interval checks.
  await db.exec(`
    CREATE VIEW public.normalized_metering_values_readable_v1 AS
      SELECT * FROM public.normalized_metering_values WHERE metering_point_id <> '${client2.production}';
    ${functionDdl('public.gridex_metering_day_values_v1')
      .replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION')
      .replace('public.normalized_metering_values ', 'public.normalized_metering_values_readable_v1 ')}
  `)
  await db.exec(readMigration('20270120312000_production_daily_watch.sql'))
  expect(await state(client2)).toEqual({coverage_seconds:0,final_seconds:0})
  expect(await state(own)).toEqual({coverage_seconds:85500,final_seconds:85500})
  await db.exec(functionDdl('public.gridex_metering_day_values_v1').replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION'))
  await db.exec(readMigration('20270120312000_production_daily_watch.sql'))
}, 30_000)
beforeEach(async () => {
  await db.exec('BEGIN')
})
afterEach(async () => { await db.exec('ROLLBACK') })
afterAll(async () => { await db.close() })

async function lastQuarter(t: Tenant, options: {revision?:string; quality?:string; source?:string; direction?:string;
  quantity?:number; duration?:number; offset?:number; status?:string} = {}) {
  await db.query(`insert into normalized_metering_values(company_id,customer_id,metering_point_id,source_message_id,
    period_start,period_end,quantity_kwh,source_type,direction,revision_status,quality_status,status)
    select $1,$2,$3,$4,stop-make_interval(mins=>$6),stop,$7,$8,$9,$10,$11,$12
    from (select $5::timestamptz+interval '24 hours'+make_interval(mins=>$13) as stop) x`,
    [t.company,t.customer,t.production,t.message,start,options.duration??15,options.quantity??1,options.source??'ediel_utilts',
      options.direction??'production',options.revision??'current',options.quality??null,options.status??'stored',options.offset??0])
}

it('keeps three companies and both directions separate at the local deadline on a fixed measurement day', async () => {
  await lastQuarter(client1)
  expect(await control(own,'2027-06-04 08:59:59+02')).toMatchObject({created:1,open:1,requested:0})
  expect(await control(own)).toMatchObject({created:0,open:1,requested:1})
  expect(await control(client1)).toMatchObject({created:0,open:0})
  expect(await control(client2)).toMatchObject({created:1,open:1,requested:1})
  expect((await db.query('select company_id,metering_point_id,status from metering_series_watch order by company_id')).rows)
    .toEqual([own,client2].map(t=>({company_id:t.company,metering_point_id:t.production,status:'efterlys'})))
  await lastQuarter(own,{quality:'56'})
  expect(await control(own,'2027-06-04 09:05+02')).toMatchObject({received:1,open:0})
  expect((await db.query("select received_message_id,received_basis from metering_series_watch where status='mottagen'")).rows)
    .toEqual([{received_message_id:own.message,received_basis:'ediel_message'}])
  expect(await state(client2)).toEqual({coverage_seconds:85500,final_seconds:85500})
})

it.each([
  {revision:'superseded'}, {revision:'void'}, {status:'quarantined'}, {direction:'consumption'},
  {quality:'46'}, {quantity:-1}, {duration:60}, {duration:16}, {offset:1},
])('does not close the missing quarter for %j', async options => {
  await lastQuarter(own,options)
  expect(await state(own)).toEqual({coverage_seconds:85500,final_seconds:85500})
  expect(await control(own)).toMatchObject({requested:1,open:1})
})

it('keeps a temporary value open, requests a withdrawn one and closes on correction', async () => {
  await lastQuarter(own,{quality:'21'})
  expect(await control(own)).toMatchObject({preliminary:1,open:1})
  await db.query("update normalized_metering_values set revision_status='superseded' where source_message_id=$1",[own.message])
  expect(await control(own,'2027-06-04 09:01+02')).toMatchObject({requested:1,open:1})
  await lastQuarter(own)
  expect(await control(own,'2027-06-04 09:03+02')).toMatchObject({received:1,open:0})
})

it('preserves established import coverage and zero generation',async()=>{
  await lastQuarter(own,{source:'import',quantity:0,duration:60})
  expect(await control(own)).toMatchObject({created:0,open:0})
})

it('alerts on a completely empty production day despite complete consumption', async () => {
  await db.query('delete from normalized_metering_values where metering_point_id=$1',[own.production])
  expect(await state(own)).toEqual({coverage_seconds:0,final_seconds:0})
  expect(await control(own)).toMatchObject({requested:1,open:1})
})
