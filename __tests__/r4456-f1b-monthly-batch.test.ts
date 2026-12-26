// r4456: F1b
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { companies, gridex, clientA, clientB, id } from './helpers/supplyReceptionStack'
import { runMonthlyBillingAutomation, runMonthlyBillingAutomationForCompany } from '@/lib/billing/monthlyAutomation'
import { AutomationAlreadyRunningError } from '@/lib/automation/locks'

const io=vi.hoisted(()=>({service:{},prepare:vi.fn(async()=>({underlays:1,created:1,blocked:0,failed:0}))}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:io.service,renewMonthlyBillingLease:vi.fn(async()=>true)}))
vi.mock('@/lib/platform/schemaReadiness',()=>({assertPlatformSchemaReady:vi.fn()}))
vi.mock('@/lib/billing/invoiceReadiness',()=>({getBillingPeriodLock:async()=>null}))
vi.mock('@/lib/metering/monthlyAutopilot',()=>({runMeteringMarketDataAutopilot:async()=>({review:0,stopped:0,requested:0})}))
vi.mock('@/lib/billing/underlayEngine',()=>({generateBillingUnderlaysForMonth:async()=>({results:[]})}))
vi.mock('@/lib/billing/invoiceReviewPrepare',()=>({prepareInvoiceDraftsForReview:io.prepare}))

let db:PGlite
beforeAll(async()=>{
  db=await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  await applyForwardMigration(db,'20270120000003_monthly_billing_lease')
  await db.exec(addProductionConstraints(false))
  await db.exec('set session_replication_role=replica')
  for(const c of companies){
    await db.query(`insert into companies(id,name,status,is_active,billing_automation_enabled,invoice_export_enabled,
      invoice_export_target_system,billing_provider_environment) values($1,$2,'active',true,true,true,'file_export','test')`,[c.id,c.key])
    await db.query('insert into auth.users(id,email) values($1,$2)',[c.actor,c.actor+'@example.invalid'])
    await db.query("insert into user_profiles(id,email,user_status) values($1,$2,'active')",[c.actor,c.actor+'@example.invalid'])
    await db.query("insert into company_memberships(company_id,user_id,status,is_active) values($1,$2,'active',true)",[c.id,c.actor])
    // Körningen för alla bolag görs av samma handläggare, som därför är aktiv medlem i vart och ett.
    if(c!==gridex)await db.query("insert into company_memberships(company_id,user_id,status,is_active) values($1,$2,'active',true)",[c.id,gridex.actor])
  }
  await db.exec('set session_replication_role=origin; set role service_role')
},180_000)
beforeEach(()=>{ Object.assign(io.service,pgliteServiceClient(()=>db)) })
afterAll(async()=>{ await db?.close() })

it('keeps A’s lease intact and still prepares B after A is busy',async()=>{
  const billingMonth='2026-10',token=id(701),actorUserId=gridex.actor
  const run=(await db.query<{id:string}>('select gridex_begin_monthly_billing_run_v1($1,$2,$3,$4) id',
    [clientA.id,billingMonth,clientA.actor,token])).rows[0].id
  expect(run).toBeTruthy()
  const result=await runMonthlyBillingAutomation({billingMonth,actorUserId})
  expect(result).toMatchObject({billingMonth,processed:3,completed:2,completedWithBlockers:0,failed:0,busy:1,results:[
    {companyId:gridex.id,status:'completed',prepared:1},
    // A har en start sedan tidigare. Bolag som aldrig körts går före.
    {companyId:clientB.id,status:'completed',prepared:1},
    {companyId:clientA.id,status:'busy',automationRunId:null,error:expect.stringMatching(/pågår/)},
  ]})
  expect(JSON.stringify(result)).not.toContain(token)
  expect((await db.query(`select company_id,status,export_requested,export_confirmed from billing_automation_runs
    where period_month=$1 order by company_id`,[billingMonth])).rows).toEqual(companies.map(c=>({
    company_id:c.id,status:c===clientA?'running':'completed',export_requested:false,export_confirmed:false,
  })))
  expect((await db.query('select company_id,lock_token from automation_locks where lock_key like $1',['billing-monthly-prepare:%:'+billingMonth])).rows)
    .toEqual([{company_id:clientA.id,lock_token:token}])
  await expect(runMonthlyBillingAutomationForCompany({companyId:clientA.id,billingMonth,actorUserId})).rejects.toBeInstanceOf(AutomationAlreadyRunningError)
})

it('isolates a rejected start and records a preparation failure without stopping the third company',async()=>{
  const billingMonth='2026-11'
  let failStart=true
  Object.assign(io.service,pgliteServiceClient(()=>db,{fault:({target})=>{
    if(failStart&&target==='gridex_begin_monthly_billing_run_v1'){
      failStart=false
      throw new Error('test internal details')
    }
  }}))
  io.prepare.mockRejectedValueOnce(new Error('Förberedelsen avbröts.'))
  const result=await runMonthlyBillingAutomation({billingMonth,actorUserId:gridex.actor})
  expect(result).toMatchObject({billingMonth,processed:3,completed:1,busy:0,failed:2,results:[
    // A har väntat längst sedan sin senaste start och går först.
    {companyId:clientA.id,status:'failed',automationRunId:null,error:expect.any(String)},
    {companyId:gridex.id,status:'failed',error:'Förberedelsen avbröts.'},
    {companyId:clientB.id,status:'completed',prepared:1},
  ]})
  expect(JSON.stringify(result)).not.toContain('test internal details')
  expect((await db.query('select company_id,status,failure_reason from billing_automation_runs where period_month=$1 order by company_id',[billingMonth])).rows)
    .toEqual([{company_id:gridex.id,status:'failed',failure_reason:'Förberedelsen avbröts.'},
      {company_id:clientB.id,status:'completed',failure_reason:null}])
})

it('lämnar personuppgifter och råfil utanför månadshistorik och körningssvar i alla tre bolag',async()=>{
  const billingMonth='2026-12'
  for (const c of companies) io.prepare.mockRejectedValueOnce(new Error('UNB+SYNTHETIC 19000101-0000 Provgränd ' + c.key))
  const result=await runMonthlyBillingAutomation({billingMonth,actorUserId:gridex.actor})
  const history=await db.query('select company_id,status,failure_reason,metadata from billing_automation_runs where period_month=$1 order by company_id',[billingMonth])
  expect(result.failed).toBe(3)
  expect(history.rows).toHaveLength(3)
  expect(JSON.stringify([result,history.rows])).not.toMatch(/UNB\+|19000101|Provgränd/)
  expect(history.rows).toMatchObject(companies.map(c=>({company_id:c.id,status:'failed',failure_reason:'Förberedelsen avbröts.'})))
})
