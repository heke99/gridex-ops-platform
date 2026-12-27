import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { taskTarget } from '@/lib/operations/taskGuide'
import { createFakeSupabase } from './helpers/supabaseMock'

const io = vi.hoisted(() => ({ from:vi.fn(), rpc:vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService:io }))
const id = (n: number) => '13800000-0000-4000-8000-' + String(n).padStart(12, '0')
const db = new PGlite()
const tables = ['customer_cases','customer_case_events','customer_operation_tasks','metering_period_gaps',
  'partner_exports','billing_export_run_items','billing_export_runs','billing_underlays','customer_supply_periods',
  'customer_invoices','invoice_export_items','invoice_export_runs','invoice_provider_events']
const scope = [1,2,3,4].map(n => "'"+id(n)+"'").join(',')
const read = async (q: string) => (await db.query<Record<string, unknown>>(q)).rows
const invoke = async (kind:'case'|'task', row: number, company=1, actor=5) =>
  (await read(`select public.gridex_resolve_billing_${kind}_v1('${id(company)}','${id(row)}','${id(actor)}') as result`))[0].result
beforeAll(async () => {
  const schema = readFileSync('supabase/schema.sql','utf8')
  function part(start:string,end:string) {
    const pos=schema.indexOf(start)
    if(pos<0) throw new Error(start)
    return schema.slice(pos,schema.indexOf(end,pos)+end.length)
  }
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; create schema gridex_received_sources; create schema gridex_billing_source;
    create function auth.role() returns text language sql as $$select current_setting('role')$$;
    create function gridex_actor_has_company_permission(uuid,uuid,text) returns boolean language sql as $$
      select $1='${id(5)}'::uuid and $2='${id(1)}'::uuid $$;
    create table companies(id uuid,is_active boolean,is_paused boolean,status text,lifecycle_status text,suspended_at timestamptz);
    create table customers(id uuid,company_id uuid);
    create table customer_sites(id uuid,company_id uuid,customer_id uuid);
    create table metering_points(id uuid,company_id uuid,customer_id uuid,site_id uuid,customer_site_id uuid);
    create table audit_logs(company_id uuid,actor_user_id uuid,actor_type text,entity_type text,entity_id text,
      resource_type text,resource_id text,action text,new_values jsonb,metadata jsonb);
    ${tables.map(t=>part('CREATE TABLE public.'+t+' (','\n);')).join('\n')}
    ${part('CREATE TABLE gridex_received_sources.supply_end_followups (','\n);')}
    ${part('CREATE TABLE gridex_received_sources.legacy_supply_end_cases (','\n);')}
    create function gridex_received_sources.supply_end_retracted_v1(uuid,uuid,uuid,uuid,uuid,text,text)
      returns boolean language sql as $$ select coalesce(current_setting('test.retracted',true),'')='yes' $$;
    create table samples(company uuid,point uuid,customer uuid,span tstzrange,is_current boolean,is_final boolean);
    create function gridex_metering_day_values_v1(uuid,uuid,uuid,timestamptz,timestamptz)
      returns table(span tstzrange,is_current boolean,is_final boolean) language sql as $$
      select s.span * tstzrange($4,$5,'[)'),s.is_current,s.is_final from public.samples s
        where s.company=$1 and s.point=$2 and s.customer=$3 and s.span && tstzrange($4,$5,'[)') $$;
    create function gridex_metering_day_direction_v1(uuid,uuid,uuid,timestamptz,timestamptz)
      returns table(direction text) language sql as $$select 'consumption'::text$$;
    ${part('CREATE FUNCTION public.gridex_metering_day_state_v1(','$$;')}
    insert into companies values ('${id(1)}',true,false,'active','active',null),
      ('${id(8)}',true,false,'active','active',null);
    insert into customers values ('${id(2)}','${id(1)}');
    insert into customer_sites values ('${id(3)}','${id(1)}','${id(2)}');
    insert into metering_points values ('${id(4)}','${id(1)}','${id(2)}','${id(3)}',null);
    grant usage on schema auth to service_role;
    grant all on all tables in schema public to service_role;`)
  for(const name of ['20270120679136_proven_metering_partner_cases','20270120679137_proven_export_final_cases']) {
    await db.exec(readFileSync('supabase/migrations/'+name+'.sql','utf8'))
  }
  await db.exec('set role service_role')
},30_000)
afterAll(async()=>db.close())

it('requires final coverage across the exact month, point and customer before closing once',async()=>{
  await db.exec(`insert into customer_cases(id,company_id,customer_id,site_id,metering_point_id,case_type,status,
    title,reason_category,source,metadata) values ('${id(10)}',${scope},'technical_blocker','action_required','Test',
    'missing_meter_values','batch_2c_operations','{"metering_period_gap_id":"${id(11)}","periodMonth":"2025-01"}');
    insert into metering_period_gaps(id,company_id,customer_id,site_id,metering_point_id,period_month,period_start,
      period_end,customer_case_id) values ('${id(11)}',${scope},'2025-01','2025-01-01','2025-02-01','${id(10)}');
    insert into samples values ('${id(1)}','${id(4)}','${id(2)}','[2025-01-01,2025-01-31)',true,true),
      ('${id(1)}','${id(4)}','${id(2)}','[2025-01-31,2025-02-01)',true,false),
      ('${id(1)}','${id(4)}','${id(7)}','[2025-01-31,2025-02-01)',true,true);`)
  expect(await invoke('case',10)).toBe('held')
  await db.exec('update samples set is_final=true')
  expect(await invoke('case',10,1,6)).toBeNull()
  expect(await invoke('case',10,6)).toBeNull()
  expect(await invoke('case',10,8)).toBeNull()
  expect(await invoke('case',10)).toBe('resolved')
  expect(await invoke('case',10)).toBe('held')
  expect(await read('select status from metering_period_gaps')).toEqual([{status:'resolved'}])
  expect(await read('select customer_case_id from customer_case_events')).toEqual([{customer_case_id:id(10)}])
})

it('requires positive confirmation for both the linked export and its exact blocker', async()=>{
  await db.exec(`insert into customer_cases(id,company_id,customer_id,site_id,metering_point_id,case_type,status,
    title,reason_category,source,metadata) values ('${id(20)}',${scope},'technical_blocker','action_required','Test',
      'partner_export','batch_2c_operations','{"partner_export_id":"${id(21)}"}');
    insert into partner_exports(id,company_id,customer_id,site_id,metering_point_id,target_system,status,adapter_key,
      payload_version,customer_case_id,sent_at) values ('${id(21)}',${scope},'test','sent','test','1','${id(20)}',now());
    insert into billing_export_runs(id,company_id,period_month,status) values ('${id(22)}','${id(1)}','2025-01','sent');
    insert into billing_export_run_items(id,company_id,customer_id,site_id,metering_point_id,billing_export_run_id,
      partner_export_id,blocker_case_id,status,export_status,sent_at,readiness_status)
      values ('${id(23)}',${scope},'${id(22)}','${id(21)}','${id(24)}','ready','sent',now(),'ready');
    insert into customer_operation_tasks(id,company_id,customer_id,site_id,metering_point_id,task_type,status,title,metadata)
      values ('${id(24)}',${scope},'billing_export_blocker','in_progress','Test',
      '{"source":"billing_export_blocker","exportRunItemId":"${id(23)}","exportRunId":"${id(22)}"}');`)
  expect(await invoke('case',20)).toBe('held')
  expect(await invoke('task',24)).toBe('held')
  await db.exec(`update partner_exports set status='acknowledged',acknowledged_at=now(),failure_reason=null`)
  expect(await invoke('case',20)).toBe('held')
  await db.exec(`update billing_export_run_items set partner_result_type='accepted',last_partner_response_at=now(),
    partner_response_log='[{"ok":true}]';
    update partner_exports set partner_response_log='[{"ok":true}]',last_partner_response_at=now();`)
  await db.exec("update partner_exports set status='sent',acknowledged_at=null")
  expect(await invoke('case',20)).toBe('resolved')
  await db.exec("update billing_export_run_items set readiness_status='not_checked'")
  expect(await invoke('task',24)).toBe('held')
  await db.exec("update billing_export_run_items set readiness_status='ready'")
  expect(await invoke('task',24,1,6)).toBeNull()
  expect(await invoke('task',24,6)).toBeNull()
  expect(await invoke('task',24,8)).toBeNull()
  expect(await invoke('task',24)).toBe('resolved')
  expect(await invoke('task',24)).toBe('held')
  expect(await read('select status from partner_exports')).toEqual([{status:'sent'}])
})

it('links the authoritative termination case once and waits for the exact production delivery', async () => {
  await db.exec(`insert into customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,start_date,
      end_date,status,market_state_version,source_end_message_id,market_end_at)
    values ('${id(30)}','${id(1)}','${id(2)}','${id(4)}','${id(31)}','2024-01-01','2025-01-31','ended',4,
      '${id(32)}','2025-01-31T23:00Z');
    insert into customer_cases(id,company_id,customer_id,site_id,metering_point_id,customer_contract_id,
      title,reason_category,source,source_business_process,source_ediel_message_id,metadata)
    values ('${id(33)}',${scope},'${id(31)}','Test','final_metering_and_billing','ediel_supply_end_legacy',
      'supply_termination','${id(32)}','{"supply_period_id":"${id(30)}","source_ediel_message_id":"${id(32)}"}');
    insert into customer_operation_tasks(id,company_id,customer_id,metering_point_id,task_type,status,title,metadata)
    values ('${id(34)}','${id(1)}','${id(2)}','${id(4)}','final_invoice_pending','in_progress','Test',
      '{"supply_period_id":"${id(30)}","supply_end_date":"2025-01-31","market_state_version":4,
        "end_key":"source-end:${id(30)}:2025-01-31","source_end_message_id":"${id(32)}","market_end_at":"2025-01-31T23:00Z"}');`)
  expect(await invoke('task',34)).toBe('held')
  await db.exec(`reset role; insert into gridex_received_sources.legacy_supply_end_cases
    values ('${id(1)}','${id(32)}','${id(30)}','${id(33)}'); set role service_role;`)
  expect(await invoke('task',34)).toBe('linked')
  expect(await invoke('task',34)).toBe('held')
  expect(await read(`select status,metadata->>'followupCaseId' as linked from customer_operation_tasks where id='${id(34)}'`))
    .toEqual([{status:'in_progress',linked:id(33)}])
  expect(taskTarget({task_type:'final_invoice_pending',customer_id:id(2),metadata:{followupCaseId:id(33)}})?.href)
    .toBe('/admin/ediel/operational-cases?caseId='+id(33))
  await db.exec(`insert into billing_underlays(id,company_id,customer_id,site_id,metering_point_id,supply_period_id,contract_id,
      billing_period_start,billing_period_end,status,missing_values_count,source_meter_value_count,readiness_status,
      invoice_readiness_status,invoice_export_run_id,invoice_export_locked_at,payload)
    values ('${id(35)}',${scope},'${id(30)}','${id(31)}','2025-01-01','2025-02-01','exported',0,744,
      'ready','invoiced','${id(39)}',now(),
      '{"billing_period_end_instant":"2025-01-31T23:00Z"}');
    insert into invoice_export_runs(id,company_id,billing_month,status)
    values ('${id(39)}','${id(1)}','2025-01','sent');
    insert into invoice_export_items(id,company_id,customer_id,export_run_id,billing_underlay_id,customer_contract_id,
      metering_point_id,period_start,period_end,status,sent_at,provider_confirmed_at,provider_invoice_guid)
    values ('${id(36)}','${id(1)}','${id(2)}','${id(39)}','${id(35)}','${id(31)}','${id(4)}',
      '2025-01-01','2025-02-01','sent',now(),now(),'synthetic-fixture');
    insert into customer_invoices(id,company_id,customer_id,billing_underlay_id,customer_contract_id,period_start,
      period_end,invoice_reference,status,issued_at,invoice_export_item_id,partner_invoice_reference)
    values ('${id(37)}','${id(1)}','${id(2)}','${id(35)}','${id(31)}','2025-01-01','2025-02-01',
      'synthetic-invoice','sent',now(),'${id(36)}','synthetic-fixture');`)
  expect(await invoke('task',34)).toBe('held')
  await db.exec("update invoice_export_items set environment='production',provider_delivery_uncertain=true")
  expect(await invoke('task',34)).toBe('held')
  await db.exec("update invoice_export_items set provider_delivery_uncertain=false; set test.retracted='yes'")
  expect(await invoke('task',34)).toBe('held')
  await db.exec("set test.retracted='no'")
  expect(await invoke('task',34)).toBe('held')
  await db.exec("update invoice_export_runs set environment='production'; update billing_underlays set readiness_status='blocked'")
  expect(await invoke('task',34)).toBe('held')
  await db.exec("update billing_underlays set readiness_status='ready',invoice_readiness_issues='[1]'")
  expect(await invoke('task',34)).toBe('held')
  await db.exec("update billing_underlays set invoice_readiness_issues='[]'")
  expect(await invoke('task',34)).toBe('resolved')
  expect(await invoke('task',34)).toBe('held')
  expect(await read(`select status from customer_cases where id='${id(33)}'`)).toEqual([{status:'resolved'}])
  expect(await read('select status from customer_invoices')).toEqual([{status:'sent'}])
})

it('visits only the selected kinds in active companies, keeps failures visible and never sends',async()=>{
  const { runNightlyBillingCaseResolution } = await import('@/lib/operations/billingCaseResolution')
  const companies = [1,2].map(n=>({id:id(n),status:'active',is_active:true,lifecycle_status:'active',is_paused:n===2,suspended_at:null}))
  const tasks = [1,2].map(n=>({id:id(60+n),company_id:id(n),task_type:'final_invoice_pending',status:'in_progress'}))
  const cases = ['partner_export','missing_meter_values','manual','metering_period_gap'].map((reason_category,n)=>({
    id:id(70+n),company_id:id(1),source:'batch_2c_operations',status:'action_required',reason_category,
  }))
  const fake=createFakeSupabase({tables:{companies,customer_cases:cases,customer_operation_tasks:tasks}})
  io.from.mockImplementation(fake.client.from)
  io.rpc.mockImplementation(async (name:string, args:{p_case_id?:string})=>{
    if(name==='gridex_resolve_billing_task_v1') return {data:'linked'}
    if(args.p_case_id===id(73)) return {data:null,error:null}
    return args.p_case_id===id(70)?{data:'resolved'}:{error:{code:'test'}}
  })
  const run = (now:string)=>runNightlyBillingCaseResolution({actorUserId:id(5),now:new Date(now)})
  expect((await run('2027-01-03T02:01:00Z')).checked).toBe(0)
  expect(await run('2027-01-03T02:06:00Z')).toMatchObject({checked:4,linked:1,resolved:1,failed:1})
  expect(io.rpc).toHaveBeenCalledTimes(4)
  for(const [name,args] of io.rpc.mock.calls) {
    expect(['gridex_resolve_billing_case_v1','gridex_resolve_billing_task_v1']).toContain(name)
    expect(args).toMatchObject({p_company_id:id(1),p_actor_user_id:id(5)})
  }
  expect(fake.calls.every(c=>c.operation==='select')).toBe(true)
})
