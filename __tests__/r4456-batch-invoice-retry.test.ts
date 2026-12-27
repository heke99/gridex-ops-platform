// 21.2. Real monthly leases, reservations, drafts and invoices. Price and
// delivery inputs are synthetic. Lose an RPC reply *after* PostgreSQL commits.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { platformAdminCheckDdl } from './helpers/platformAdminCheck'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { runMonthlyBillingAutomationForCompany } from '@/lib/billing/monthlyAutomation'

const io=vi.hoisted(()=>({service:{}}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:io.service}))
vi.mock('@/lib/tenant/governance',()=>({requireCompanyOperationalForWrites:async()=>{}}))
vi.mock('@/lib/platform/schemaReadiness',()=>({assertPlatformSchemaReady:async()=>{}}))
vi.mock('@/lib/billing/invoiceReadiness',()=>({getBillingPeriodLock:async()=>null,captureTestPriceSeriesBillingConfiguration:async()=>true}))
vi.mock('@/lib/billing/underlayEngine',()=>({generateBillingUnderlaysForMonth:async()=>({results:[]})}))
vi.mock('@/lib/production/compensationMonth',()=>({prepareProductionMonth:async()=>({receipts:[],blocked:0})}))
vi.mock('@/lib/metering/monthlyAutopilot',()=>({runMeteringMarketDataAutopilot:async()=>({review:0,stopped:0,requested:0})}))

const db=new PGlite()
const id=(n:number)=>'21020000-0000-4000-8000-'+String(n).padStart(12,'0')
const companyId=id(1),actorUserId=id(2),billingMonth='2026-09'
const companyConfig={id:companyId,status:'active',is_active:true,billing_automation_enabled:true,invoice_export_enabled:true,
  invoice_export_target_system:'file_export',billing_provider_environment:'test'}
const run=(retryRunId?:string)=>runMonthlyBillingAutomationForCompany({companyId,companyConfig,actorUserId,billingMonth,retryRunId})
let lost=false, taskUnavailable=false
const attempts:string[]=[]
const invoiceRows=async()=> (await db.query<{customer_id:string;id:string;status:string}>(
  'select customer_id,id,status from customer_invoices where company_id=$1 order by customer_id',[companyId])).rows
const journal=async()=> (await db.query(
  'select status,total_exported,failure_reason from billing_automation_runs where company_id=$1 order by created_at',[companyId])).rows

beforeAll(async()=>{
  const schema=readFileSync('supabase/schema.sql','utf8')
  function definition(prefix:string) {
    const start=schema.indexOf('CREATE '+prefix)
    if(start<0) throw Error(prefix)
    return schema.slice(start,schema.indexOf('\n--\n',start))
  }
  await db.exec(`
    create role service_role;
    create schema auth;
    create function auth.role() returns text language sql as 'select current_setting(''role'')';
    create schema gridex_billing_source;
    create schema gridex_case_confirmation;
    create schema gridex_invoice_groups;
    ${['public.customer_data_tasks','public.customer_operation_tasks','public.customer_invoices','public.billing_automation_runs','public.automation_locks',
      'gridex_billing_source.price_series_reservations','gridex_billing_source.price_series_invoice_drafts',
      'gridex_billing_source.price_series_reservation_members'].map(name=>definition('TABLE '+name+' (')).join('\n')}
    ${platformAdminCheckDdl()}
    alter table automation_locks add primary key(lock_key);
    alter table customer_invoices add primary key(id);
    create table invoice_export_items(id uuid,company_id uuid,billing_underlay_id uuid,status text);
    create table billing_export_run_items(company_id uuid,billing_underlay_id uuid,status text);
    create table gridex_invoice_groups.sources(company_id uuid,billing_underlay_id uuid);
    create table pricing_runs(id uuid,company_id uuid,billing_underlay_id uuid,status text,locked_at timestamptz);
    create table customer_contracts(id uuid,company_id uuid,customer_id uuid,contract_number text,contract_name text,
      contract_type text,status text,price_area_used text,contract_price_snapshot_id uuid,price_plan_id uuid,
      price_plan_version_id uuid,contract_product_version_id uuid,snapshot_hash text,customer_site_id uuid,site_id uuid,
      metering_point_id uuid,billing_address_same_as_site boolean,invoice_recipient text,invoice_email text,invoice_reference text,
      billing_street text,billing_postal_code text,billing_city text,billing_country text,billing_level text,
      consolidated_invoice boolean,export_blocked boolean,vat_rate numeric,updated_at timestamptz);
    create table billing_underlays(id uuid,company_id uuid,customer_id uuid,site_id uuid,customer_site_id uuid,
      metering_point_id uuid,contract_id uuid,customer_contract_id uuid,underlay_year int,underlay_month int,status text,
      readiness_status text,total_kwh numeric,currency text,billing_period_start date,billing_period_end date,
      missing_values_count int,source_meter_value_count int,price_area text,pricing_snapshot_id uuid,contract_price_snapshot_id uuid,
      price_plan_id uuid,price_plan_version_id uuid,billing_block_reason text,billing_configuration_snapshot_sha256 text,
      portfolio_id uuid,portfolio_monthly_settlement_id uuid,portfolio_settlement_revision int,
      portfolio_settlement_sha256 text,vat_rate numeric,energy_direction text,settlement_type text);
    create function gridex_billing_source.require_test_price_series_actor_v1(uuid,uuid) returns void language sql as 'select';
    create function gridex_billing_source.assert_invoice_sources_uncorrected_v1(uuid,uuid[]) returns void language sql as 'select';
    create function gridex_case_confirmation.require_underlay_invoice_open_v1(uuid,uuid) returns void language sql as 'select';
    create function gridex_billing_source.lock_price_series_members_v1(uuid,uuid,uuid,uuid,uuid,text,jsonb)
      returns jsonb language sql as $$
        select jsonb_build_object('quantityKwh',20,'amountExVat',20,'members',
          jsonb_agg(m||jsonb_build_object('from',u.billing_period_start,'until',u.billing_period_end) order by u.billing_period_start))
        from jsonb_array_elements($7) m join public.billing_underlays u on u.id=(m->>'underlayId')::uuid and u.company_id=$1
      $$;
    create function gridex_billing_source.project_price_series_money_v1(gridex_billing_source.price_series_reservations)
      returns jsonb language sql as $$select '{"projection":{"vatMinor":500,"grossMinor":2500}}'::jsonb$$;
    ${['public.gridex_new_public_resource_reference','gridex_invoice_groups.lock_source',
      'gridex_billing_source.reserve_price_series_v1','gridex_billing_source.prepare_test_price_series_invoice_v1',
      'public.gridex_prepare_test_price_series_by_underlays_v1','public.gridex_begin_monthly_billing_run_v1',
      'public.gridex_finish_monthly_billing_run_v1','public.gridex_release_automation_lock',
      'public.gridex_billing_month_ready_v1'].map(name=>definition('FUNCTION '+name+'(')).join('\n')}
    grant all on all tables in schema public to service_role;
    create function pg_temp.refuse_second() returns trigger language plpgsql as $$
    begin
      if new.customer_id='${id(12)}' then raise exception 'private' using errcode='42501'; end if;
      return new;
    end $$;
    create trigger refuse_second before insert on customer_invoices for each row execute function pg_temp.refuse_second();
  `)
  await db.query("insert into company_memberships(company_id,user_id,status,is_active) values($1,$2,'active',true)",[companyId,actorUserId])
  for(let n=1;n<=3;n++) {
    await db.query('insert into customer_contracts(id,company_id,customer_id) values($1,$2,$3)',[id(n+20),companyId,id(n+10)])
    for(const i of [0,1]) {
      await db.query(`insert into billing_underlays(id,company_id,customer_id,contract_id,site_id,metering_point_id,underlay_year,
        underlay_month,status,readiness_status,billing_block_reason,energy_direction,settlement_type,billing_period_start,billing_period_end)
        values($1,$2,$3,$4,$5,$6,2026,9,'validated','ready','price_timeline_invoice_review_required','consumption','invoice',$7,$8)`,
        [id(n*2+i+100),companyId,id(n+10),id(n+20),id(n+30),id(n+40),i?'2026-09-16':'2026-09-01',i?'2026-10-01':'2026-09-16'])
    }
  }
  await db.exec("insert into pricing_runs select gen_random_uuid(),company_id,id,'locked',now() from billing_underlays")
  const client=pgliteServiceClient(()=>db)
  Object.assign(io.service,client,{rpc:async(name:string,args:Record<string,unknown>)=>{
    if(taskUnavailable && name==='gridex_prepare_test_price_series_by_underlays_v1') throw Error('private')
    const result=await client.rpc(name,args)
    if(name==='gridex_prepare_test_price_series_by_underlays_v1'){
      const first=(args.p_underlay_ids as string[])[0]
      attempts.push(first)
      if(result.error && result.error.code!=='42501') throw new Error(result.error.message)
      if(lost && first===id(104) && !result.error) throw new TypeError('fetch failed')
    }
    return result
  }})
},90000)
afterAll(async()=>{ await db.close() })

it('stoppar vid behörighetsfel och förlorat skrivkvitto, återanvänder båda utkasten och skapar bara det som saknas',async()=>{
  const denied=await run()
  expect(denied.status).toBe('failed')
  expect(attempts.splice(0)).toEqual([id(102),id(104)])
  const first=await invoiceRows()
  expect(first).toMatchObject([{customer_id:id(11),status:'draft'}])
  await db.exec('drop trigger refuse_second on customer_invoices')
  lost=true
  const interrupted=await run(denied.automationRunId!)
  expect(interrupted.status).toBe('failed')
  expect(attempts.splice(0)).toEqual([id(102),id(104)])
  const partial=await invoiceRows()
  expect(partial).toEqual([first[0],{customer_id:id(12),id:expect.any(String),status:'draft'}])
  lost=false
  const retry=await run(interrupted.automationRunId!)
  expect(retry).toMatchObject({status:'completed',prepared:1,preparation:{alreadyPrepared:4,underlays:6}})
  const complete=await invoiceRows()
  expect(complete).toEqual([...partial,{customer_id:id(13),id:expect.any(String),status:'draft'}])
  expect(await run()).toMatchObject({status:'completed',prepared:0,preparation:{alreadyPrepared:6,underlays:6}})
  expect(await invoiceRows()).toEqual(complete)
  expect(await journal()).toEqual(['failed','failed','completed','completed'].map((status,i)=>({
    status,total_exported:[null,null,1,0][i],failure_reason:i<2?'Förberedelsen avbröts.':null,
  })))
  expect((await db.query('select count(*)::int n,count(distinct billing_underlay_id)::int u from gridex_billing_source.price_series_reservation_members')).rows).toEqual([{n:6,u:6}])
},90000)

it('lagrar failed i körningsjournalen när varken kundärendet eller reservärendet kan sparas',async()=>{
  taskUnavailable=true
  await db.exec('revoke insert on customer_data_tasks,customer_operation_tasks from service_role')
  const result=await run()
  expect(result).toMatchObject({status:'failed',error:'Förberedelsen avbröts.'})
  expect((await journal()).at(-1)).toEqual({status:'failed',total_exported:null,failure_reason:'Förberedelsen avbröts.'})
  expect(JSON.stringify(await journal())).not.toContain('private')
})
