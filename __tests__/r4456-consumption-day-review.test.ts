// r4456: 15.4, NY.29. Real migration, isolated tables. The file-to-invoice
// suite separately exercises native permissions and full schema constraints.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'

const db = new PGlite()
const id = (n: number) => 'aa154000-0000-4000-8000-' + String(n).padStart(12, '0')
const start = '2026-10-31T23:00Z'
const stop = '2026-11-01T23:00Z'
beforeAll(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema gridex_billing_source; create schema gridex_protected_customers; create schema auth;
    create function auth.role() returns text language sql as $$select 'service_role'$$;
    create function auth.uid() returns uuid language sql as $$select '${id(9)}'::uuid$$;
    create function gridex_can_read_company(uuid) returns boolean language sql as $$select true$$;
    create function gridex_can_write_company(uuid) returns boolean language sql as $$select true$$;
    create function gridex_actor_has_company_permission(uuid,uuid,text) returns boolean language sql as $$select true$$;
    create function gridex_protected_customers.hidden_links_from_caller_v1(boolean) returns setof uuid language sql as $$select null::uuid where false$$;
    create table metering_points(id uuid,company_id uuid,customer_id uuid,site_id uuid,estimated_annual_consumption_kwh numeric,
      measurement_type text default 'consumption',metering_type text default 'consumption',metering_point_id text,ediel_metering_point_id text,consumption_metering_point_id uuid,product_direction text);
    create table customer_contracts(id uuid,company_id uuid,customer_id uuid,metering_point_id uuid,energy_direction text,status text);
    create table customer_supply_periods(id uuid,company_id uuid,customer_id uuid,metering_point_id uuid,contract_id uuid);
    create table energy_sharing_case_points(company_id uuid,metering_point_id text);
    create table customer_operation_tasks(id uuid primary key,company_id uuid,customer_id uuid,site_id uuid,metering_point_id uuid,
      task_type text,priority text,title text,description text,metadata jsonb,status text default 'open',updated_at timestamptz,updated_by uuid,resolved_at timestamptz);
    create table normalized_metering_values(id uuid default gen_random_uuid(),company_id uuid,customer_id uuid,metering_point_id uuid,
      supply_period_id uuid,period_start timestamptz,period_end timestamptz,quantity_kwh numeric,revision_number integer default 1,
      source_message_id uuid default gen_random_uuid(),unit text default 'kWh',direction text default 'consumption',revision_status text default 'current',
      billing_gate_status text default 'eligible',billing_status text default 'billable');
  `)
  await db.exec(readFileSync('supabase/migrations/20270120578001_consumption_day_review.sql','utf8'))
  for (const n of [1,2,3]) {
    const c = id(n)
    await db.exec(`
      insert into metering_points(id,company_id,customer_id,site_id,metering_point_id) values('${id(4)}','${c}','${id(5)}','${id(6)}','P');
      insert into customer_contracts values('${id(7)}','${c}','${id(5)}','${id(4)}','consumption','active');
      insert into customer_supply_periods values('${id(8)}','${c}','${id(5)}','${id(4)}','${id(7)}');
      insert into normalized_metering_values(company_id,customer_id,metering_point_id,supply_period_id,period_start,period_end,quantity_kwh)
        select '${c}','${id(5)}','${id(4)}','${id(8)}',t,t+interval '15 min',case when t >= '${start}' and t < '${start}'::timestamptz+interval '1 hour' then 200 else 0.25 end
        from generate_series('${start}'::timestamptz-interval '720 hours','${stop}'::timestamptz-interval '15 min',interval '15 min') t;
    `)
  }
}, 60000)
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db.close() })
async function check(company: number) {
  return (await db.query<{facts:Record<string,unknown>}>('select gridex_review_consumption_days_v1($1,$2,$3,$4) facts',[id(company),id(8),start,stop])).rows[0].facts
}
async function tasks(company:number) {
  return (await db.query<{id:string,reason:string,version:string}>("select id,metadata->>'reason' reason,metadata->>'version' version from customer_operation_tasks where company_id=$1 and status='open'",[id(company)])).rows
}

it('uses 720 market hours over the extra local October hour and requires a fresh decision on replacement', async () => {
  expect(await check(1)).toMatchObject({held:true,noReference:false})
  const [first] = await tasks(1)
  expect(first.reason).toBe('history_limit')
  const release = async () => (await db.query("select gridex_release_consumption_day_v1($1,$2,$3,'Kontrollerad') ok",[id(1),first.id,first.version])).rows
  expect(await release()).toEqual([{ok:true}])
  expect(await check(1)).toMatchObject({held:false})
  await db.query("update normalized_metering_values set revision_number=2,id=gen_random_uuid() where company_id=$1 and period_start=$2",[id(1),start])
  expect(await check(1)).toMatchObject({held:true})
  expect((await tasks(1))[0].version).not.toBe(first.version)
  expect(await release()).toEqual([{ok:false}])
  expect(await tasks(2)).toEqual([])
})

it('does not fill a missing quarter in the reference with another company or old version', async () => {
  await db.query("update normalized_metering_values set revision_status='replaced' where company_id=$1 and period_end=$2",[id(2),start])
  expect(await check(2)).toMatchObject({held:false,noReference:true})
  expect(await tasks(2)).toEqual([])
  await db.query("update metering_points set estimated_annual_consumption_kwh=200 where company_id=$1",[id(2)])
  expect(await check(2)).toMatchObject({held:false,noReference:false})
  await db.query("update metering_points set estimated_annual_consumption_kwh=199 where company_id=$1",[id(2)])
  expect(await check(2)).toMatchObject({held:true})
  expect(await tasks(2)).toMatchObject([{reason:'annual_limit'}])
})

it('keeps production and shared energy out and permits a normal charging peak',async () => {
  await db.query("update customer_contracts set energy_direction='production' where company_id=$1",[id(3)])
  expect(await check(3)).toEqual({})
  await db.query("update customer_contracts set energy_direction='consumption' where company_id=$1",[id(3)])
  await db.query("insert into energy_sharing_case_points values($1,'P')",[id(3)])
  expect(await check(3)).toEqual({})
  await db.query('delete from energy_sharing_case_points where company_id=$1',[id(3)])
  await db.query(`insert into metering_points(id,company_id,customer_id,measurement_type,metering_type,consumption_metering_point_id)
    values($1,$2,$3,'production','production',$4)`,[id(15),id(3),id(5),id(4)])
  expect(await check(3)).toEqual({})
  await db.query('delete from metering_points where company_id=$1 and id=$2',[id(3),id(15)])
  await db.query('update normalized_metering_values set quantity_kwh=7.5 where company_id=$1 and quantity_kwh=200',[id(3)])
  expect(await check(3)).toMatchObject({held:false,noReference:false})
  expect(await tasks(3)).toEqual([])
})

it('closes the old review only after a complete replacement on the same point and day',async () => {
  expect(await check(1)).toMatchObject({held:true})
  await db.query('update normalized_metering_values set quantity_kwh=7.5 where company_id=$1 and quantity_kwh=200',[id(3)])
  await db.query('update normalized_metering_values set quantity_kwh=-10 where company_id=$1 and period_start=$2',[id(3),start])
  expect(await check(3)).toMatchObject({held:false})
  await db.query('update normalized_metering_values set quantity_kwh=-99 where company_id=$1 and period_start=$2',[id(3),start])
  expect(await check(3)).toMatchObject({held:true})
  expect(await tasks(3)).toMatchObject([{reason:'negative_day'}])
  await db.query("update normalized_metering_values set revision_status='replaced' where company_id=$1 and period_start=$2",[id(3),start])
  expect(await check(3)).toMatchObject({held:true})
  expect(await tasks(3)).toHaveLength(1)
  await db.query(`insert into normalized_metering_values(company_id,customer_id,metering_point_id,supply_period_id,period_start,period_end,quantity_kwh,revision_number)
      select company_id,customer_id,metering_point_id,supply_period_id,period_start,period_end,0,revision_number+1
      from normalized_metering_values where company_id=$1 and period_start=$2`,[id(3),start])
  expect(await check(3)).toMatchObject({held:false})
  expect(await tasks(3)).toEqual([])
  expect(await tasks(1)).toHaveLength(1)
})

it('retains the same customer’s previous supply history after a contract renewal', async () => {
  await db.query("update metering_points set estimated_annual_consumption_kwh=null where company_id=$1",[id(1)])
  await db.query("insert into customer_supply_periods select $2,company_id,customer_id,metering_point_id,contract_id from customer_supply_periods where company_id=$1",[id(1),id(24)])
  await db.query("update normalized_metering_values set supply_period_id=$2 where company_id=$1 and period_end<=$3",[id(1),id(24),start])
  expect(await check(1)).toMatchObject({held:true,noReference:false})
  await db.query("update customer_supply_periods set customer_id=$2 where company_id=$1 and id=$3",[id(1),id(25),id(24)])
  expect(await check(1)).toMatchObject({held:false,noReference:true})
})

it('does not mistake generic task completion for a decision on an extreme day',async () => {
  expect(await check(2)).toMatchObject({held:true})
  const [original] = await tasks(2)
  await db.query("update customer_operation_tasks set status='done',resolved_at=now() where id=$1 and company_id=$2",[original.id,id(2)])
  expect(await check(2)).toMatchObject({held:true})
  expect(await tasks(2)).toEqual([original])
})
