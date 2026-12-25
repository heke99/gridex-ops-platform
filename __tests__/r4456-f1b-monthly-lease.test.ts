// r4456: F1b
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it } from 'vitest'

const id = (n: number) => '49000000-0000-4000-8000-' + String(n).padStart(12, '0')
const db = new PGlite()
const month = '2026-11'
const key = (n: number) => 'billing-monthly-prepare:'+id(n)+':'+month
const migration = 'supabase/migrations/20270120000003_monthly_billing_lease.sql'
const begin = async (n: number, token: number, retry: string|null = null) =>
  (await db.query<{run:string|null}>('select gridex_begin_monthly_billing_run_v1($1,$2,$3,$4,$5) run', [id(n),month,id(n+40),id(token),retry])).rows[0].run
const renew = async (n: number, token: number, run: string) =>
  (await db.query<{ok:boolean}>('select gridex_renew_monthly_billing_run_v1($1,$2,$3,$4) ok',[id(n),month,id(token),run])).rows[0].ok
const state = async (n:number) => (await db.query<{value:unknown}>('select gridex_monthly_billing_state_v1($1,$2) value',[id(n),month])).rows[0].value
const expire = (n:number) => db.query("update automation_locks set expires_at=clock_timestamp()-interval '1 second' where lock_key=$1",[key(n)])
const tag = (n:number, token:number, run:string) => db.query("select set_config('request.headers',$1,false)",[JSON.stringify({'x-gridex-billing-run':[id(n),month,id(token),run].join('/')})])

beforeAll(async () => {
  const schema = readFileSync('supabase/schema.sql','utf8')
  const table = (name:string) => schema.match(new RegExp('CREATE TABLE public\\.'+name+' \\([\\s\\S]*?\\n\\);'))![0]
  const finish = schema.match(/CREATE FUNCTION public\.gridex_finish_monthly_billing_run_v1[\s\S]*?END \$\$;/)![0]
  await db.exec(`create role service_role; create role authenticated; create role anon;
    ${table('billing_automation_runs')} ${table('automation_locks')}
    alter table automation_locks add primary key(lock_key);
    alter table billing_automation_runs add primary key(id);
    create unique index one_running on billing_automation_runs(company_id,period_month) where status='running';
    ${finish}
    ${['billing_underlays','pricing_runs','invoice_export_runs','invoice_export_items','customer_operation_tasks',
      'customer_data_tasks','grid_owner_data_requests','domain_events','metering_period_gaps','billing_period_locks','billing_adjustment_cases']
      .map(table=>'create table '+table+'(company_id uuid);').join('\n')}
    create function gridex_store_billing_underlay_batch(uuid,jsonb,uuid) returns jsonb language sql as
    $$insert into billing_underlays values ($1) returning '["ok"]'::jsonb$$;
    grant all on all tables in schema public to service_role;
    set check_function_bodies=on;`)
  await db.exec(readFileSync(migration,'utf8'))
  await db.exec("set role service_role")
},90_000)
afterAll(async()=>{ await db.close() })

it('renews only the exact owner and prevents premature restart or release', async () => {
  const run = (await begin(1,11))!
  expect(run).toBeTruthy()
  expect(await state(1)).toMatchObject({status:'running',id:run})
  expect(await begin(1,12,run)).toBeNull()
  expect(await renew(1,12,run)).toBe(false)
  expect(await renew(2,11,run)).toBe(false)
  await db.exec("update automation_locks set expires_at=now()+interval '10 seconds'")
  expect(await renew(1,11,run)).toBe(true)
  expect((await db.query("delete from automation_locks where lock_key=$1 returning *",[key(1)])).rows).toHaveLength(0)
  expect((await db.query("select expires_at>clock_timestamp()+interval '1 minute' ok from automation_locks")).rows).toEqual([{ok:true}])
  await db.query("select gridex_finish_monthly_billing_run_v1($1,$2,$3,$4,$5,'completed',0,0,0,null,'{}')",[id(1),month,run,id(41),id(11)])
  await db.query('delete from automation_locks where lock_key=$1',[key(1)])
})

it('recovers once, fences late work and leaves the other companies untouched',async()=>{
  const prior = (await begin(1,11))!
  for(const n of [2,3]) expect(await begin(n,n+10)).toBeTruthy()
  const others = async () => (await db.query('select * from automation_locks where company_id<>$1 order by company_id',[id(1)])).rows
  const before = await others()
  await expire(1)
  expect(await state(1)).toMatchObject({status:'interrupted',id:prior})
  expect(await renew(1,11,prior)).toBe(false)
  const winners = await Promise.all([begin(1,14,prior),begin(1,15,prior)])
  expect(winners.filter(Boolean)).toHaveLength(1)
  const newRun = winners.find(Boolean)!, token = winners[0] ? 14 : 15
  expect((await db.query('select status,failure_reason,finished_at from billing_automation_runs where id=$1',[prior])).rows)
    .toMatchObject([{status:'failed',failure_reason:expect.stringMatching(/avbröts/),finished_at:expect.any(Date)}])
  expect(await renew(1,11,prior)).toBe(false)
  expect(await renew(1,token,prior)).toBe(false)
  await tag(1,11,prior)
  await expect(db.query('insert into billing_underlays values ($1)',[id(1)])).rejects.toMatchObject({code:'42501'})
  await expect(db.query("select gridex_finish_monthly_billing_run_v1($1,$2,$3,$4,$5,'completed',0,0,0,null,'{}')",[id(1),month,prior,id(41),id(11)])).rejects.toMatchObject({code:'42501'})
  await tag(1,token,newRun)
  await expect(db.query('insert into billing_underlays values ($1)',[id(2)])).rejects.toMatchObject({code:'42501'})
  await db.query('insert into billing_underlays values ($1)',[id(1)])
  expect((await db.query('select * from billing_underlays')).rows).toEqual([{company_id:id(1)}])
  expect(await others()).toEqual(before)
  await db.exec("set request.headers='{}'")
  await db.query("select gridex_finish_monthly_billing_run_v1($1,$2,$3,$4,$5,'completed',1,0,1,null,'{}')",[id(1),month,newRun,id(41),id(token)])
  await db.query('delete from automation_locks where lock_key=$1',[key(1)])
  expect(await begin(1,17,prior)).toBeNull()
  expect(await state(1)).toMatchObject({status:'completed',id:newRun})
})

it('recovers a legacy orphan with no remaining lease and refuses a stale retry form',async()=>{
  await db.query("insert into billing_automation_runs(id,company_id,period_month,started_at) values ($1,$2,$3,now()-interval '2 days')",[id(85),id(5),month])
  expect(await state(5)).toMatchObject({status:'interrupted',id:id(85)})
  expect(await begin(5,90,id(86))).toBeNull()
  expect(await begin(5,91,id(85))).toBeTruthy()
  expect((await db.query('select status from billing_automation_runs where id=$1',[id(85)])).rows).toEqual([{status:'failed'}])
})

it('denies direct access by ordinary users', async()=>{
  await db.exec('set role authenticated')
  await expect(begin(1,18)).rejects.toMatchObject({code:'42501'})
  await expect(state(1)).rejects.toMatchObject({code:'42501'})
  await expect(renew(1,18,id(3))).rejects.toMatchObject({code:'42501'})
})
