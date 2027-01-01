// 21.2. Exercise the monthly worker and the normal task writer twice.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { runMonthlyBillingAutomation } from '@/lib/billing/monthlyAutomation'
import { reviewBrpDays } from '@/lib/billing/brpDayReview'

const io=vi.hoisted(()=>({service:{},check:vi.fn(),rpc:vi.fn(),drafts:vi.fn(),underlays:vi.fn()}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:io.service}))
vi.mock('@/lib/platform/schemaReadiness',()=>({assertPlatformSchemaReady:async()=>{}}))
vi.mock('@/lib/automation/locks',()=>({releaseAutomationLock:async()=>{},AutomationAlreadyRunningError:class extends Error{}}))
vi.mock('@/lib/billing/invoiceReadiness',()=>({getBillingPeriodLock:async()=>null}))
vi.mock('@/lib/billing/invoiceReviewPrepare',()=>({prepareInvoiceDraftsForReview:io.drafts}))
vi.mock('@/lib/billing/underlayEngine',()=>({generateBillingUnderlaysForMonth:io.underlays}))
vi.mock('@/lib/production/compensationMonth',()=>({prepareProductionMonth:async()=>({receipts:[],blocked:0})}))
vi.mock('@/lib/cis/db',()=>({}))
vi.mock('@/lib/cis/edielAutomation',()=>({}))
vi.mock('@/lib/metering/validation',()=>({evaluateMeteringCompletenessForMonth:io.check}))
// Provets databas saknar leveranser. Leveransperioderna prövas i monthly-metering-windows.
vi.mock('@/lib/billing/deliveryMeteringPeriods',()=>({deliveryMeteringPeriods:async()=>new Map()}))
vi.mock('@/lib/metering/contractMeteringResolution',()=>({loadMeteringResolutionRequirements:async()=>new Map()}))

const id=(n:number)=>'21020000-0000-4000-8000-'+String(n).padStart(12,'0')
const db=new PGlite()
const companies=[id(1),id(2),id(3)]
const actorUserId=id(90), billingMonth='2027-01'
const customers=(i:number)=>[1,2,3].map(n=>id(10*i+10+n))
const points=(i:number)=>[1,2,3].map(n=>id(10*i+50+n))

beforeAll(async()=>{
  const schema=readFileSync('supabase/schema.sql','utf8')
  const table=(name:string)=>schema.match(new RegExp('CREATE TABLE public\\.'+name+' \\([\\s\\S]*?\\n\\);'))![0]
  await db.exec(`create role service_role;
    ${table('customer_data_tasks')}
    ${table('customer_operation_tasks')}
    ${table('billing_automation_runs')}
    create table companies(id uuid, status text default 'active', is_active boolean default true,
      billing_automation_enabled boolean default true, invoice_export_enabled boolean default true,
      invoice_export_target_system text default 'file_export', billing_provider_environment text default 'test',
      billing_settings jsonb not null default '{}'::jsonb);
    create table metering_points(id uuid, company_id uuid, customer_id uuid, site_id uuid, customer_site_id uuid,
      grid_owner_id uuid, status text default 'active', product_direction text, measurement_type text,
      reading_frequency text default 'hourly' not null);
    create table billing_underlays(id uuid,company_id uuid,customer_id uuid,metering_point_id uuid);
    grant all on all tables in schema public to service_role;`)
  for(const [i,c] of companies.entries()){
    await db.query('insert into companies(id) values($1)',[c])
    for(const [n,p] of points(i).entries()){
      await db.query('insert into metering_points(id,company_id,customer_id,site_id,grid_owner_id) values($1,$2,$3,$4,$5)',
        [p,c,customers(i)[n],id(100+i*10+n),id(80)])
      await db.query('insert into billing_underlays values($1,$2,$3,$4)',[id(n+200),c,customers(i)[n],p])
    }
  }
  Object.assign(io.service,pgliteServiceClient(()=>db),{rpc:io.rpc})
},90000)
afterAll(async()=>{ await db.close() })

it('lämnar ett bestående ärende, bereder övriga utkast och går vidare till tredje bolaget',async()=>{
  io.rpc.mockImplementation(async(name,args)=>{
    if(name==='ediel_stale_production_periods_v1') return {data:[]}
    if(name==='gridex_begin_monthly_billing_run_v1') return {data:args.p_company_id}
    if(name==='gridex_finish_monthly_billing_run_v1') return {data:args.p_run_id}
    throw Error(name)
  })
  io.check.mockImplementation(async({meteringPoints})=>{
    if(meteringPoints[0].meteringPointId===points(1)[1]) throw Error('private')
    return {issues:[]}
  })
  io.underlays.mockResolvedValue({results:[]})
  io.drafts.mockImplementation(async({companyId,failedCustomerIds=[]})=>{
    const created=customers(companies.indexOf(companyId)).filter(c=>!failedCustomerIds.includes(c)).length
    return {created,underlays:3,blocked:0,failed:0}
  })
  for(let n=0;n<2;n++){
    const run=await runMonthlyBillingAutomation({actorUserId,billingMonth})
    expect(run.results.map(r=>r.companyId)).toEqual(companies)
    expect(run.results.map(r=>r.status)).toEqual(['completed','completed_with_blockers','completed'])
    expect(JSON.stringify(run)).not.toContain('private')
    expect(run.results.map(r=>r.prepared)).toEqual([3,2,3])
  }
  expect(io.check).toHaveBeenCalledTimes(18)
  expect((await db.query('select company_id,customer_id,metering_point_id,task_type,status from customer_data_tasks')).rows).toEqual([{
    company_id:companies[1],customer_id:customers(1)[1],metering_point_id:points(1)[1],
    task_type:'invoice_review_required',status:'open',
  }])
})

it('kundärenden vid BRP-fel hålls isär mellan tre bolag även med samma lokala nyckel',async()=>{
  io.rpc.mockImplementation(async (_name,{p_underlay_id:underlayId})=>{
    if(underlayId===id(201)) throw Error('private')
    return {data:{underlayId,heldDays:0,settledDays:1,days:[{}]}}
  })
  for(const c of [...companies,...companies]){
    const result=await reviewBrpDays(c,id(77),id(78),[200,201,202].map(i=>({underlayId:id(i),status:'ready_for_pricing',
      sourceTable:'normalized_metering_values',sourceRows:1,warnings:[]})))
    expect(result.blocked).toBe(1)
  }
  const tasks=await db.query("select company_id,customer_id,metering_point_id from customer_data_tasks where description like '%balansansvaret%' order by company_id")
  expect(tasks.rows).toEqual(companies.map((c,i)=>({company_id:c,customer_id:customers(i)[1],metering_point_id:points(i)[1]})))
  expect((await db.query('select * from customer_operation_tasks')).rows).toEqual([])
})

it('räknar den felande kreditavstämningen en gång i både rapport och journal',async()=>{
  io.rpc.mockReset().mockImplementation(async(name,args)=>{
    if(name==='ediel_stale_production_periods_v1') return {data:[]}
    if(name==='gridex_begin_monthly_billing_run_v1') return {data:args.p_company_id}
    if(name==='gridex_finish_monthly_billing_run_v1') return {data:args.p_run_id}
    throw Error(name)
  })
  io.check.mockResolvedValue({issues:[]})
  io.underlays.mockImplementation(async ({companyId})=>companyId===companies[1]
    ? {results:[{underlayId:null,status:'needs_review',sourceRows:0,sourceTable:'normalized_metering_values'}],
      lockedEstimateReconciliationReviewCount:1}
    : {results:[]})
  io.drafts.mockResolvedValue({created:3,underlays:3,blocked:0,failed:0})
  const run=await runMonthlyBillingAutomation({actorUserId,billingMonth})
  expect(run.results.map(r=>r.blocked)).toEqual([0,1,0])
  expect(io.rpc.mock.calls.filter(([name])=>name==='gridex_finish_monthly_billing_run_v1')
    .map(([,args])=>args.p_total_blocked)).toEqual([0,1,0])
})
