// r4456: PM.14
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { platformAdminCheckDdl } from './helpers/platformAdminCheck'
import { canonicalSchema, functionDdl, tableIndexes, tableDdl } from './helpers/canonicalPgliteSchema'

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

async function restrict(tenant: Tenant) {
  await db.query("update ediel_messages set application_reference='23-DGI-E66-T' where company_id=$1 and id=$2",[tenant.company,tenant.message])
  await db.query("update normalized_metering_values set source_message_id=$1 where company_id=$2 and metering_point_id=$3",
    [tenant.message,tenant.company,tenant.production])
}

beforeAll(async () => {
  await db.exec(`
    CREATE TABLE metering_points (id uuid primary key, company_id uuid, product_direction text, measurement_type text, customer_id uuid);
    CREATE TABLE customer_supply_periods (id uuid primary key default gen_random_uuid(), company_id uuid,
      metering_point_id uuid, customer_id uuid, status text, start_date date, end_date date,
      actual_start_date date, actual_end_date date, market_start_at timestamptz, market_end_at timestamptz,
      contract_id uuid, customer_contract_id uuid, source text, source_process text, source_message_id uuid, source_end_message_id uuid, metadata jsonb);
    CREATE TABLE customer_contracts (id uuid, company_id uuid, customer_id uuid, metering_point_id uuid,
      energy_direction text, status text, actual_start_date date, actual_start_at date, confirmed_start_date date,
      confirmed_start_at date, grid_owner_confirmed_start_at date, ediel_confirmed_start_at date, ends_at date);
    CREATE TABLE ediel_messages (id uuid primary key, company_id uuid, message_received_at timestamptz, environment text default 'test',
      message_family text default 'UTILTS', message_code text default 'E66', direction text default 'inbound',
      grid_owner_data_request_id uuid, customer_id uuid, metering_point_id uuid, site_id uuid, message_standard text default 'edifact', application_reference text);
    -- 20270120312003 and 20270120312004 also check partial E73 replies.
    CREATE SCHEMA gridex_utilts_binding;
    CREATE SCHEMA gridex_e66_intake;
    ${tableDdl('public.grid_owner_data_requests')}
    ${tableDdl('public.metering_values')}
    ${tableDdl('public.ediel_ack_transaction_results')}
    ${tableDdl('gridex_utilts_binding.metering_application_receipts')}
    ${tableDdl('gridex_e66_intake.mixed_e73_request_basis')}
    ${['e73_sent_request_range_v1','e66_business_coverage_v1','verify_sealed_e73_v1','review_partial_production_v1']
      .map(name => functionDdl('gridex_utilts_binding.'+name)).join('\n')}
    ${tableDdl('public.ediel_rule_reviews')}
    ${tableDdl('public.ediel_rule_review_events')}
    ${platformAdminCheckDdl()}
    ${functionDdl('public.gridex_ediel_rule_review_record_v1')}
    CREATE TABLE data_attribution_anomalies (company_id uuid, resolved_at timestamptz);
    ${tableDdl('public.normalized_metering_values')}
    CREATE SCHEMA gridex_ediel_ack_replay;
    CREATE SCHEMA gridex_metering_method_changes;
    ${functionDdl('gridex_metering_method_changes.canonical_tuple_projection_v1')}
    ${functionDdl('gridex_metering_method_changes.requested_method_supported_v1')}
    ${['public.metering_value_sources','public.ediel_data_access_grants','public.ediel_service_assignments','public.ediel_service_evidence',
      'gridex_ediel_ack_replay.metering_value_permission_links','gridex_ediel_ack_replay.metering_permission_series_scopes',
      'gridex_ediel_ack_replay.metering_permission_limits','gridex_ediel_ack_replay.metering_permission_data_locks'].map(tableDdl).join('\n')}
    ${functionDdl('gridex_ediel_ack_replay.permission_site_locked_v1')}
    ${functionDdl('gridex_ediel_ack_replay.metering_value_readable_v1')}
    ${canonicalSchema.match(/^CREATE VIEW public\.normalized_metering_values_readable_v1 [^;]*;/m)![0]}
    ${tableIndexes('public.normalized_metering_values').find(sql => sql.startsWith('CREATE INDEX normalized_production_withdrawals_idx '))}
    ${tableDdl('public.metering_series_watch')}
    ${['supply_period_match','value_is_final','day_direction','day_values','day_state','day_reception','daily_control']
      .map(name => functionDdl('public.gridex_metering_'+name+'_v1')).join('\n')}
  `)
  for (const t of tenants) {
    await db.query("insert into ediel_messages values($1,$2,'2027-06-04 09:02+02')",[t.message,t.company])
    await db.query("insert into metering_points values($1,$3,'production','production',$4),($2,$3,'consumption','consumption',$4)",
      [t.production,t.consumption,t.company,t.customer])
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
  // A DGI source without a permission is hidden by the canonical view.
  await applyForwardMigration(db,'20270120312000_production_daily_watch.sql')
  await applyForwardMigration(db,'20270120312002_production_withdrawal_review.sql')
  await db.exec('begin')
  await restrict(client2)
  expect(await state(client2)).toEqual({coverage_seconds:0,final_seconds:0})
  expect(await state(own)).toEqual({coverage_seconds:85500,final_seconds:85500})
  // Before the permission view was installed the same PM.14 filter read the table.
  await db.exec(functionDdl('public.gridex_metering_day_values_v1').replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION')
    .replace('public.normalized_metering_values_readable_v1 ', 'public.normalized_metering_values '))
  expect(await state(client2)).toEqual({coverage_seconds:85500,final_seconds:85500})
  await db.exec('rollback')
}, 30_000)
beforeEach(async () => {
  await db.exec('BEGIN')
})
afterEach(async () => { await db.exec('ROLLBACK') })
afterAll(async () => { await db.close() })

async function lastQuarter(t: Tenant, options: {revision?:string; quality?:string; source?:string; direction?:string;
  quantity?:number; duration?:number; offset?:number; status?:string} = {}) {
  await db.query(`insert into normalized_metering_values(company_id,customer_id,metering_point_id,source_message_id,
    period_start,period_end,quantity_kwh,source_type,direction,revision_status,quality_status,status,created_at,updated_at)
    select $1,$2,$3,$4,stop-make_interval(mins=>$6),stop,$7,$8,$9,$10,$11,$12,'2027-06-04 09:02+02','2027-06-04 09:02+02'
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
  await db.exec('rollback')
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

async function receive(t: Tenant) {
  expect(await control(t)).toMatchObject({requested:1})
  await lastQuarter(t,{quantity:47.625})
  expect(await control(t,'2027-06-04 09:05+02')).toMatchObject({received:1,open:0})
  const [watch]=(await db.query<{id:string;supply_period_id:string}>(
    "select id,supply_period_id from metering_series_watch where company_id=$1 and metering_point_id=$2 and status='mottagen'",
    [t.company,t.production])).rows
  return watch
}

async function withdraw(t: Tenant, revision='void') {
  await db.query(`update normalized_metering_values set revision_status=$2,updated_at='2027-06-05 08:00+02'
    where company_id=$1 and metering_point_id=$3 and source_message_id=$4 and revision_status='current'`,
    [t.company,revision,t.production,t.message])
}

async function nextControl(t: Tenant) {
  await db.query("select gridex_metering_daily_control_v1($1,'2027-06-04',null,'2027-06-05 09:00+02')",[t.company])
}

const reviews=async()=>(await db.query(`select company_id,environment,rule_id,status,metering_point_id,input_refs,outcome
  from ediel_rule_reviews order by company_id`)).rows

it('reviews only the affected days on the next run and never reopens a received watch',async()=>{
  const completed=await Promise.all(tenants.map(async t=>({t,watch:await receive(t)})))
  const snapshot=async()=>(await db.query("select * from metering_series_watch where status='mottagen' order by company_id")).rows
  const before=await snapshot()
  for (const t of tenants) await withdraw(t)
  expect(await reviews()).toEqual([])
  await nextControl(client1)
  expect(await reviews()).toHaveLength(1)
  for(const t of tenants) {
    await nextControl(t)
    await nextControl(t)
  }
  expect(await reviews()).toEqual(completed.map(({t,watch})=>({
    company_id:t.company,environment:'test',rule_id:'PM.14',status:'action_required',metering_point_id:t.production,
    input_refs:{customerId:t.customer,watchId:watch.id,supplyPeriodId:watch.supply_period_id,measurementDay:'2027-06-03'},
    outcome:{result:'production_day_withdrawn'},
  })))
  expect((await db.query('select event_type from ediel_rule_review_events')).rows).toEqual(tenants.map(()=>({event_type:'created'})))
  expect(await snapshot()).toEqual(before)
})

it('does not report a transient gap in a correction or an unrelated missing interval', async()=>{
  await receive(own)
  await withdraw(own,'replaced')
  await lastQuarter(own,{quantity:0})
  await nextControl(own)
  expect(await reviews()).toEqual([])
  await db.query("delete from normalized_metering_values where company_id=$1 and metering_point_id=$2 and period_start=$3",[own.company,own.production,start])
  await nextControl(own)
  expect(await reviews()).toEqual([])
})

it('does not report a withdrawal on inaccessible rows or another customer’s period',async()=>{
  await receive(own)
  await receive(client1)
  await withdraw(own)
  await withdraw(client1)
  await restrict(own)
  expect(await state(own)).toEqual({coverage_seconds:0,final_seconds:0})
  await db.query('update customer_supply_periods set customer_id=$2 where company_id=$1',[client1.company,client2.customer])
  for(const t of [own,client1]) await nextControl(t)
  expect(await reviews()).toEqual([])
})

it('detects replacement with a withdrawn reading and keeps the original environment',async()=>{
  await db.query("update ediel_messages set environment='production' where company_id=$1",[own.company])
  await receive(own)
  await withdraw(own,'replaced')
  await lastQuarter(own,{quality:'46'})
  await nextControl(own)
  expect(await reviews()).toMatchObject([{company_id:own.company,environment:'production',status:'action_required'}])
})

it('separates a different source environment and ignores a withdrawal from before acceptance',async()=>{
  await receive(own)
  await receive(client1)
  await db.query("insert into ediel_messages values($1,$2,'2027-06-04 08:00+02','production')",[id(99),own.company])
  await db.query(`update normalized_metering_values set revision_status='void',source_message_id=$1,updated_at='2027-06-05 08:00+02'
    where metering_point_id=$2 and period_start=$3`,[id(99),own.production,start])
  await db.query("update normalized_metering_values set revision_status='void',updated_at='2027-06-04 09:03+02' where source_message_id=$1",[client1.message])
  for(const t of [own,client1]) {
    expect(await state(t)).toMatchObject({final_seconds:85500})
    await nextControl(t)
  }
  expect(await reviews()).toEqual([])
})

it('detects a later withdrawal even after an intervening valid correction',async()=>{
  await receive(own)
  await withdraw(own,'replaced')
  await lastQuarter(own,{quantity:0})
  await db.query(`update normalized_metering_values set created_at='2027-06-05 08:00+02',updated_at='2027-06-05 08:00+02'
    where source_message_id=$1 and revision_status='current'`,[own.message])
  await nextControl(own)
  expect(await reviews()).toEqual([])
  await db.query(`update normalized_metering_values set revision_status='void',updated_at='2027-06-05 10:00+02'
    where source_message_id=$1 and revision_status='current'`,[own.message])
  await db.query("select gridex_metering_daily_control_v1($1,'2027-06-05',null,'2027-06-06 09:00+02')",[own.company])
  expect(await reviews()).toMatchObject([{company_id:own.company,environment:'test',status:'action_required'}])
})
