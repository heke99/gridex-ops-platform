import { PGlite } from '@electric-sql/pglite'
import { tableDdl, readMigration } from './helpers/canonicalPgliteSchema'
import { expect, it, vi } from 'vitest'
import { createFakeSupabase } from './helpers/supabaseMock'
import { runNightlyReadinessTasks } from '@/lib/operations/readinessTaskSweep'

const io = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
const id = (n: number) => '13800000-0000-4000-8000-' + String(n).padStart(12, '0')
const night = new Date('2027-01-03T02:01:00Z')
const run = (now = night) => runNightlyReadinessTasks({ actorUserId:id(100), now })

function setup(failure?: string) {
  const scope = {company_id:id(1),customer_id:id(2),site_id:id(3)}
  const task = (n: number, type: string, code = type) => ({
    ...scope, id:id(n), task_type:type, status:'in_progress', metering_point_id:null as string|null,
    updated_at:night.toISOString(), metadata:{readinessCode:code}, 'metadata->>readinessCode':code,
  })
  const tasks = [task(10,'grid_owner_missing'), task(11,'power_of_attorney_missing'),
    task(12,'grid_owner_missing','manual'), task(13,'invoice_review_required'),
    task(14,'meter_point_id_missing'), task(15,'metering_point_missing'),
    {...task(16,'grid_owner_missing'),company_id:id(9)},
    {...task(17,'grid_owner_missing'),customer_id:id(5)},
    {...task(18,'grid_owner_missing'),metering_point_id:id(7)}]
  const points = [{ ...scope,id:id(4), status:'active',grid_owner_id:id(6),meter_point_id:null }]
  const powers = [{ ...scope,id:id(5), scope:'supplier_switch', signed_scope_snapshot:[],
    status:'pending_verification',created_at:'2026-01-01' }]
  const requests = [{ ...scope,id:id(32),status:'queued',request_type:'switch',metering_point_id:id(4),
    contract_id:id(33),power_of_attorney_id:id(34) }]
  const tables = {
    supplier_switch_requests:requests,
    companies:[{id:id(1),is_active:true,is_paused:false,status:"active",lifecycle_status:'active',suspended_at:null},
      {id:id(9),is_active:false,is_paused:false,status:"active",lifecycle_status:'suspended',suspended_at:null}],
    customer_operation_tasks:tasks,
    customer_sites:[{company_id:id(1),customer_id:id(2),id:id(3)}],
    metering_points:points, powers_of_attorney:powers,
  }
  const db = createFakeSupabase({ tables, errorsByTable: failure ? { [failure]:{code:'test'} } : {} })
  io.from.mockImplementation(db.client.from)
  io.rpc.mockReset().mockImplementation(async (name:string, args:Record<string,string>)=>{
    if (name==='gridex_actor_has_company_permission') return {data:args.p_company_id===id(1)}
    if (name!=='gridex_resolve_readiness_task_v1') throw Error('unexpected command')
    const row=tasks.find(t=>t.id===args.p_task_id)
    if (!row) return {data:false}
    row.status='done'
    return {data:true}
  })
  return { tasks,points,powers,requests,companies:tables.companies,calls:db.calls }
}

it('repeats the actual site check and closes only the verified issue on the same customer and point', async () => {
  const {tasks,calls} = setup()
  expect(await run()).toMatchObject({closed:2,failed:0})
  expect(tasks.filter(t => t.status==='done').map(t => t.id)).toEqual([id(10),id(15)])
  expect(await run()).toMatchObject({closed:0})
  expect(calls.every(c=>c.operation==='select')).toBe(true)
  expect(io.rpc).toHaveBeenCalledWith('gridex_resolve_readiness_task_v1',{
    p_company_id:id(1),p_customer_id:id(2),p_site_id:id(3),p_task_id:id(10),p_actor_user_id:id(100),
    p_task_type:'grid_owner_missing',p_expected_status:'in_progress',p_version:night.toISOString(),
    p_candidate_id:id(4),p_task_point_id:null,
  })
})
it('keeps dependent tasks open if the candidate is gone and never substitutes another point', async () => {
  const {points} = setup()
  points.length=0
  expect(await run()).toMatchObject({closed:0})
})
it.each(['customer_sites','metering_points'])('holds all affected tasks on %s read failure', async name => {
  const {tasks} = setup(name)
  const result = await run()
  expect(result.failed).toBeGreaterThan(0)
  expect(tasks.every(t => t.status==='in_progress')).toBe(true)
})
it('runs in the first five minutes of the Swedish 03 hour in winter and summer', async () => {
  const {calls} = setup()
  expect(await run(new Date('2027-01-03T02:06:00Z'))).toMatchObject({closed:0})
  expect(calls).toEqual([])
  expect(await run(new Date('2027-07-03T01:01:00Z'))).toMatchObject({closed:2})
})

it.each(['power_of_attorney_missing','power_of_attorney_not_signed'])(
  'never replaces the queued switch mandate or closes a task without a binding for %s', async code => {
    const {powers,requests,tasks} = setup()
    Object.assign(tasks[1],{task_type:code,metering_point_id:id(4),metadata:{readinessCode:code},'metadata->>readinessCode':code})
    Object.assign(powers[0],{status:'signed',signed_at:'2026-03-01',metering_point_id:id(4),contract_id:id(33)})
    await run()
    expect(tasks[1].status).toBe('in_progress')
    requests.length=0
    await run()
    expect(tasks[1].status).toBe('in_progress')
  })

it('leaves paused companies untouched',async()=>{
  const { companies,tasks } = setup()
  companies[0].is_paused=true
  expect(await run()).toMatchObject({checked:0,closed:0})
  expect(tasks.every(t=>t.status==='in_progress')).toBe(true)
})

it('checks masterdata.write for each company before reading its queue',async()=>{
  const { companies,calls,tasks } = setup()
  Object.assign(companies[1],{is_active:true,lifecycle_status:'active'})
  await run()
  expect(io.rpc).toHaveBeenCalledWith('gridex_actor_has_company_permission',{
    p_actor_user_id:id(100),p_company_id:id(9),p_permission:'masterdata.write',
  })
  expect(calls.filter(c=>c.table==='customer_operation_tasks')).toHaveLength(1)
  expect(tasks.find(t=>t.company_id===id(9))?.status).toBe('in_progress')
})

it('closes atomically only with the current permission, active company and matching live evidence',async()=>{
  const db=new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create function auth.role() returns text language sql as $$select current_setting('role')$$;
      create table companies(id uuid,is_active boolean,is_paused boolean,status text,lifecycle_status text,suspended_at timestamptz);
      create table customers(id uuid,company_id uuid);
      create table customer_sites(id uuid,company_id uuid,customer_id uuid,grid_owner_id uuid,price_area_code text,
        grid_area_code text,current_supplier_name text,current_supplier_unknown boolean,move_in_date date,
        is_active boolean default true,archived_at timestamptz);
      create table metering_points(id uuid,company_id uuid,customer_id uuid,site_id uuid,customer_site_id uuid,
        grid_owner_id uuid,price_area_code text,grid_area_code text,meter_point_id text,ediel_reference text,
        verification_status text,facility_data_verified_at timestamptz,status text,created_at timestamptz default now(),
        archived_at timestamptz);
      create table supplier_switch_requests(id uuid,company_id uuid,customer_id uuid,site_id uuid,metering_point_id uuid,status text);
      create table grants_for_actor(actor uuid,company uuid,permission text);
      create function gridex_actor_has_company_permission(uuid,uuid,text) returns boolean language sql as $$
        select exists(select from public.grants_for_actor where actor=$1 and company=$2 and permission=$3) $$;
      ${tableDdl('public.customer_data_tasks')}
      ${tableDdl('public.customer_operation_tasks')}
      ${readMigration('20270120679131_customer_data_task_queue.sql')}
      insert into companies values ('${id(1)}',true,false,'active','active',null);
      insert into customers values ('${id(2)}','${id(1)}');
      insert into customer_sites(id,company_id,customer_id) values ('${id(3)}','${id(1)}','${id(2)}');
      insert into metering_points(id,company_id,customer_id,site_id,grid_owner_id,status)
        values ('${id(4)}','${id(1)}','${id(2)}','${id(3)}','${id(6)}','active');
      insert into customer_operation_tasks(id,company_id,customer_id,site_id,status,task_type,metadata,title,updated_at)
        values ('${id(10)}','${id(1)}','${id(2)}','${id(3)}','in_progress','grid_owner_missing',
          '{"readinessCode":"grid_owner_missing"}','Test','${night.toISOString()}');
      insert into grants_for_actor values ('${id(100)}','${id(1)}','masterdata.write'),
        ('${id(100)}','${id(9)}','masterdata.write');
    `)
    const invoke = async (version=night.toISOString(),point=id(4),taskType='grid_owner_missing')=>{
      await db.exec('set role service_role')
      try {
        return (await db.query<{ok:boolean}>(`select public.gridex_resolve_readiness_task_v1(
          p_company_id=>'${id(1)}',p_customer_id=>'${id(2)}',p_site_id=>'${id(3)}',p_task_id=>'${id(10)}',
          p_actor_user_id=>'${id(100)}',p_task_type=>$3,p_expected_status=>'in_progress',
          p_version=>$1,p_task_point_id=>null,p_candidate_id=>$2) as ok`,[version,point,taskType])).rows[0].ok
      } finally { await db.exec('reset role') }
    }
    await db.exec(`delete from grants_for_actor where company='${id(1)}'`)
    expect(await invoke()).toBe(false)
    await db.exec(`insert into grants_for_actor values ('${id(100)}','${id(1)}','masterdata.write');
      update companies set is_paused=true`)
    expect(await invoke()).toBe(false)
    await db.exec('update companies set is_paused=false; update metering_points set grid_owner_id=null')
    expect(await invoke()).toBe(false)
    await db.exec(`update metering_points set grid_owner_id='${id(6)}'`)
    expect(await invoke('2026-01-03T02:01:00Z')).toBe(false)
    expect(await invoke(night.toISOString(),id(7))).toBe(false)
    await db.exec(`insert into supplier_switch_requests values ('${id(50)}','${id(1)}','${id(2)}','${id(3)}','${id(7)}','queued')`)
    expect(await invoke()).toBe(false)
    await db.exec(`update customer_operation_tasks set task_type='metering_point_missing',
      metadata='{"readinessCode":"metering_point_missing"}'`)
    for (const status of ['queued','prepared']) {
      await db.query('update supplier_switch_requests set status=$1',[status])
      expect(await invoke(night.toISOString(),id(4),'metering_point_missing')).toBe(false)
    }
    await db.exec(`update supplier_switch_requests set metering_point_id='${id(4)}';
      update customer_operation_tasks set task_type='grid_owner_missing',metadata='{"readinessCode":"grid_owner_missing"}'`)
    expect(await invoke()).toBe(true)
    expect(await invoke()).toBe(false)
    expect((await db.query('select status,updated_by from customer_operation_tasks')).rows)
      .toEqual([{status:'done',updated_by:id(100)}])
  } finally { await db.close() }
},30_000)
