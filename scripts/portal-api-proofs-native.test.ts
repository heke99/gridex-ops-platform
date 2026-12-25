// Native SQL proofs (owned local Postgres, every case is one rolled-back transaction):
//   API-167/168/169  gridex_portal_monthly_consumption_v2 (range_agg coverage, supply bounds, month clipping)
//   API-150          portal_customer_documents_page_v2 keyset pagination with power-of-attorney winners
//   API-199          invoice provider event claim: bounded plan on the global (received_at,id) index
import {execFileSync} from 'node:child_process'
import {describe,expect,it} from 'vitest'

const url=process.env.GRIDEX_NATIVE_DB_URL??'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const CO='11111111-1111-4111-8111-111111111111',CU='22222222-2222-4222-8222-222222222222',SITE='33333333-3333-4333-8333-333333333333',MP='44444444-4444-4444-8444-444444444444'
type Outcome={ok:true,rows:string[]}|{ok:false,sqlstate:string,message:string}
function run(body:string):Outcome {
 try {
  const out=execFileSync('psql',[url,'-XAtq','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose'],{input:`BEGIN;\n${body}\nROLLBACK;\n`,encoding:'utf8',timeout:120000,stdio:['pipe','pipe','pipe'],maxBuffer:8_000_000})
  return {ok:true,rows:out.split('\n').filter(Boolean)}
 } catch(error) {
  const stderr=String((error as {stderr?:string}).stderr??'')
  const match=/ERROR:\s+([0-9A-Z]{5}):\s+(.*)/.exec(stderr)
  if(!match)throw Error('native_sql_unexpected_failure:'+stderr)
  return {ok:false,sqlstate:match[1],message:match[2].trim()}
 }
}
const rows=(outcome:Outcome)=>{if(!outcome.ok)throw Error(`unexpected ${outcome.sqlstate} ${outcome.message}`);return outcome.rows.map(r=>JSON.parse(r) as Record<string,unknown>)}
const fixture=(supply:string)=>`
INSERT INTO public.companies(id,name) VALUES ('${CO}','np company');
INSERT INTO public.customers(id,company_id) VALUES ('${CU}','${CO}');
INSERT INTO public.customer_sites(id,company_id,customer_id) VALUES ('${SITE}','${CO}','${CU}');
INSERT INTO public.metering_points(id,company_id,customer_id,customer_site_id,site_id,metering_point_id,measurement_type) VALUES ('${MP}','${CO}','${CU}','${SITE}','${SITE}','735999000000000044','consumption');
${supply}`
const confirmedSupply=`INSERT INTO public.customer_supply_periods(company_id,customer_id,metering_point_id,start_date,actual_start_date,market_start_at,status)
 VALUES ('${CO}','${CU}','${MP}','2026-01-01','2026-01-01','2025-12-31 23:00+00','active');`
const reading=(from:string,to:string,kwh:number)=>`INSERT INTO public.metering_values(company_id,customer_id,metering_point_id,period_start,period_end,read_at,value_kwh,direction,is_current,revision_status)
 VALUES ('${CO}','${CU}','${MP}','${from}','${to}','${to}',${kwh},'consumption',true,'current');`
const month=(fn:'v1'|'v2',from:string,to=from)=>`SELECT to_jsonb(r) FROM public.gridex_portal_monthly_consumption_${fn}('${CO}',ARRAY['${CU}']::uuid[],'${from}','${to}') r;`
const DAY=86400

describe('API-167 portal monthly consumption v2 coverage uses the union of reading ranges',()=>{
 it('counts overlapping readings once, withholds ambiguous energy and reports the overlap',()=>{
  const [feb]=rows(run(fixture(confirmedSupply)+reading('2026-02-01 00:00+01','2026-02-15 00:00+01',10)+reading('2026-02-10 00:00+01','2026-02-20 00:00+01',5)+month('v2','2026-02-01')))
  expect(feb).toMatchObject({month_key:'2026-02',total_kwh:null,value_count:2,metering_point_count:1,is_complete:false,expected_seconds:28*DAY,covered_seconds:19*DAY,reason_codes:['coverage_gap','reading_overlap']})
 })
 it('reports complete coverage and the exact energy sum for contiguous readings',()=>{
  const [feb]=rows(run(fixture(confirmedSupply)+reading('2026-02-01 00:00+01','2026-02-15 00:00+01',10)+reading('2026-02-15 00:00+01','2026-03-01 00:00+01',6)+month('v2','2026-02-01')))
  expect(feb).toMatchObject({total_kwh:16,is_complete:true,expected_seconds:28*DAY,covered_seconds:28*DAY,reason_codes:[]})
  expect(Number(feb.value_count)).toBe(2)
 })
 it('gives the same answer from the v1 reserve for the same overlapping data (21.4, 20270120627100)',()=>{
  const body=fixture(confirmedSupply)+reading('2026-02-01 00:00+01','2026-02-15 00:00+01',10)+reading('2026-02-10 00:00+01','2026-02-20 00:00+01',5)
  const v1=rows(run(body+month('v1','2026-02-01')))[0], v2=rows(run(body+month('v2','2026-02-01')))[0]
  expect(v2.total_kwh).toBeNull()
  // v1 now reads the same confirmed month and only leaves out the reasons and the bounds.
  expect(v1).toMatchObject({month_key:'2026-02',total_kwh:null,value_count:2,is_complete:false,covered_seconds:19*DAY,expected_seconds:28*DAY})
  expect(v1).toEqual(Object.fromEntries(Object.keys(v1).map(key=>[key,v2[key]])))
  expect(Object.keys(v2)).toEqual(expect.arrayContaining(Object.keys(v1)))
 })
})

describe('API-168 v2 derives expected time from confirmed supply periods',()=>{
 it('expects time only from the confirmed actual start inside the month',()=>{
  const supply=`INSERT INTO public.customer_supply_periods(company_id,customer_id,metering_point_id,start_date,actual_start_date,market_start_at,status)
   VALUES ('${CO}','${CU}','${MP}','2026-02-10','2026-02-10','2026-02-09 23:00+00','active');`
  const [feb]=rows(run(fixture(supply)+reading('2026-02-10 00:00+01','2026-03-01 00:00+01',19)+month('v2','2026-02-01')))
  expect(feb).toMatchObject({expected_seconds:19*DAY,covered_seconds:19*DAY,is_complete:true,total_kwh:19})
 })
 it('ends expected time after the inclusive confirmed actual end date',()=>{
  const supply=`INSERT INTO public.customer_supply_periods(company_id,customer_id,metering_point_id,start_date,actual_start_date,market_start_at,end_date,actual_end_date,market_end_at,status)
   VALUES ('${CO}','${CU}','${MP}','2026-01-01','2026-01-01','2025-12-31 23:00+00','2026-02-10','2026-02-10','2026-02-10 23:00+00','ended');`
  const [feb]=rows(run(fixture(supply)+reading('2026-02-01 00:00+01','2026-02-11 00:00+01',10)+month('v2','2026-02-01')))
  expect(feb).toMatchObject({expected_seconds:10*DAY,covered_seconds:10*DAY,is_complete:true})
 })
 it('never treats an unconfirmed (planned) supply as complete',()=>{
  const supply=`INSERT INTO public.customer_supply_periods(company_id,customer_id,metering_point_id,start_date,status)
   VALUES ('${CO}','${CU}','${MP}','2026-02-01','active');`
  const [feb]=rows(run(fixture(supply)+reading('2026-02-01 00:00+01','2026-03-01 00:00+01',28)+month('v2','2026-02-01')))
  expect(feb).toMatchObject({is_complete:false,expected_seconds:0,reason_codes:expect.arrayContaining(['supply_unconfirmed'])})
 })
 it('refuses a foreign customer scope and invalid arguments',()=>{
  expect(run(fixture(confirmedSupply)+`SELECT * FROM public.gridex_portal_monthly_consumption_v2('${CO}',ARRAY['99999999-9999-4999-8999-999999999999']::uuid[],'2026-02-01','2026-02-01');`)).toMatchObject({ok:false,sqlstate:'42501'})
  expect(run(fixture(confirmedSupply)+`SELECT * FROM public.gridex_portal_monthly_consumption_v2('${CO}',ARRAY[]::uuid[],'2026-02-01','2026-02-01');`)).toMatchObject({ok:false,sqlstate:'22023'})
  expect(run(fixture(confirmedSupply)+`SELECT * FROM public.gridex_portal_monthly_consumption_v2('${CO}',ARRAY['${CU}']::uuid[],'2026-03-01','2026-02-01');`)).toMatchObject({ok:false,sqlstate:'22023'})
 })
 it('is executable by service_role only',()=>{
  const [acl]=rows(run(`SELECT jsonb_build_object('service',has_function_privilege('service_role','public.gridex_portal_monthly_consumption_v2(uuid,uuid[],date,date)','EXECUTE'),
   'anon',has_function_privilege('anon','public.gridex_portal_monthly_consumption_v2(uuid,uuid[],date,date)','EXECUTE'),
   'authenticated',has_function_privilege('authenticated','public.gridex_portal_monthly_consumption_v2(uuid,uuid[],date,date)','EXECUTE'),
   'private',has_function_privilege('service_role','gridex_private.portal_monthly_consumption_v2(uuid,uuid[],date,date)','EXECUTE'));`))
  expect(acl).toEqual({service:true,anon:false,authenticated:false,private:false})
 })
})

describe('API-169 v2 clips readings to the Stockholm month',()=>{
 it('counts only in-month time of a boundary-crossing reading and withholds its energy',()=>{
  const [feb]=rows(run(fixture(confirmedSupply)+reading('2026-01-25 00:00+01','2026-02-05 00:00+01',11)+month('v2','2026-02-01')))
  expect(feb).toMatchObject({total_kwh:null,covered_seconds:4*DAY,expected_seconds:28*DAY,is_complete:false,reason_codes:expect.arrayContaining(['coverage_gap','reading_crosses_boundary'])})
 })
 it('uses exact half-open Stockholm month bounds across the spring DST change',()=>{
  const [mar]=rows(run(fixture(confirmedSupply)+reading('2026-03-01 00:00+01','2026-04-01 00:00+02',31)+month('v2','2026-03-01')))
  expect(mar).toMatchObject({period_start:'2026-02-28T23:00:00+00:00',period_end:'2026-03-31T22:00:00+00:00',expected_seconds:31*DAY-3600,covered_seconds:31*DAY-3600,is_complete:true,total_kwh:31})
 })
})

describe('API-150 portal documents page v2 is stable across power-of-attorney winners',()=>{
 const P1='aaaaaaaa-0000-4000-8000-000000000001',P2='aaaaaaaa-0000-4000-8000-000000000002'
 const poa=(id:string)=>`INSERT INTO public.powers_of_attorney(id,company_id,customer_id) VALUES ('${id}','${CO}','${CU}');`
 const doc=(id:string,poaId:string|null,at:string)=>`INSERT INTO public.customer_documents(id,company_id,customer_id,document_type,status,title,file_name,mime_type,file_size_bytes,power_of_attorney_id,created_at)
  VALUES ('${id}','${CO}','${CU}','power_of_attorney','active','t','f.pdf','application/pdf',1,${poaId?`'${poaId}'`:'NULL'},'${at}');`
 const auth=(id:string,poaId:string,at:string)=>`INSERT INTO public.customer_authorization_documents(id,company_id,customer_id,document_type,status,title,file_name,file_path,mime_type,file_size_bytes,power_of_attorney_id,created_at,uploaded_at)
  VALUES ('${id}','${CO}','${CU}','power_of_attorney','active','t','a.pdf','${CO}/${id}/a.pdf','application/pdf',1,'${poaId}','${at}','${at}');`
 const page=(cursor:string,limit=2)=>`SELECT to_jsonb(r) FROM public.portal_customer_documents_page_v2('${CO}','${CU}',${cursor},${limit}) r;`
 const D=(n:number)=>`d0000000-0000-4000-8000-00000000000${n}`
 const seed=fixture('')+poa(P1)+poa(P2)
   +doc(D(1),P1,'2026-01-01T10:00:00Z')+auth('a0000000-0000-4000-8000-000000000001',P1,'2026-01-09T10:00:00Z')
   +auth('a0000000-0000-4000-8000-000000000002',P2,'2026-01-02T10:00:00Z')+auth('a0000000-0000-4000-8000-000000000003',P2,'2026-01-03T10:00:00Z')
   +doc(D(4),null,'2026-01-04T10:00:00Z')+doc(D(5),null,'2026-01-05T10:00:00Z')
 it('lists one winner per power of attorney (customer_documents beats authorization documents, newest authorization wins otherwise)',()=>{
  const all=rows(run(seed+page('NULL,NULL,NULL',50)))
  const refs=all.map(r=>String(r.public_reference_source)).sort()
  expect(refs).toEqual([D(4),D(5),'power-of-attorney:'+P1,'power-of-attorney:'+P2].sort())
  expect(all.find(r=>r.public_reference_source==='power-of-attorney:'+P1)).toMatchObject({id:D(1),source_table:'customer_documents'})
  expect(all.find(r=>r.public_reference_source==='power-of-attorney:'+P2)).toMatchObject({id:'a0000000-0000-4000-8000-000000000003',source_table:'customer_authorization_documents'})
 })
 it('keyset paging with limit 2 yields every winner exactly once',()=>{
  const seen:string[]=[]
  let cursor='NULL,NULL,NULL'
  for(let i=0;i<6;i++){
   const batch=rows(run(seed+page(cursor)))
   seen.push(...batch.map(r=>String(r.public_reference_source)))
   if(batch.length<2)break
   const last=batch[batch.length-1]
   cursor=`'${last.cursor_created_at}'::timestamptz,${last.cursor_source_rank},'${last.cursor_id}'::uuid`
  }
  expect(seen.sort()).toEqual([D(4),D(5),'power-of-attorney:'+P1,'power-of-attorney:'+P2].sort())
 })
})

describe('API-199 invoice provider event claim is bounded by the global (received_at,id) index',()=>{
 const seed=(n:number)=>`INSERT INTO public.companies(id,name) VALUES ('${CO}','np company');
  INSERT INTO public.invoice_provider_events(company_id,provider,event_type,status,environment,received_at)
  SELECT '${CO}','nordfin','invoice.status',CASE WHEN g%5=0 THEN 'failed' WHEN g%7=0 THEN 'dead_letter' WHEN g%3=0 THEN 'processed' ELSE 'received' END,'test',now()-(g||' seconds')::interval
  FROM generate_series(1,${n}) g;
  ANALYZE public.invoice_provider_events;`
 it('plans the oldest-first claim as an ordered index scan with a bounded limit (volume plan test)',()=>{
  const outcome=run(seed(60000)+`SET LOCAL enable_seqscan=on;
   EXPLAIN (ANALYZE,FORMAT JSON) SELECT e.id FROM public.invoice_provider_events e WHERE e.company_id IS NOT NULL AND e.received_at>=now()-interval '30 days'
    AND e.status IN ('received','needs_review','failed','processing') AND (e.status=ANY(ARRAY['received','failed']) OR (e.status='processing' AND e.processing_started_at<now()-interval '15 minutes'))
    ORDER BY e.received_at,e.id LIMIT 100;`)
  if(!outcome.ok)throw Error(outcome.message)
  const plan=JSON.parse(outcome.rows.join('\n'))
  const text=JSON.stringify(plan)
  expect(text).toContain('invoice_provider_events_global_received_id_idx')
  expect(text).not.toContain('"Node Type":"Sort"')
  const root=(plan as unknown as Array<{Plan:{'Actual Rows':number}}>)[0].Plan
  expect(root['Actual Rows']).toBe(100)
 })
 it('claims at most the limit, oldest first, honours the age cut-off and reclaims stale processing only',()=>{
  const tok='bbbbbbbb-0000-4000-8000-00000000000a'
  const body=`INSERT INTO public.companies(id,name) VALUES ('${CO}','np company');
   INSERT INTO public.invoice_provider_events(id,company_id,provider,event_type,status,environment,received_at,processing_started_at) VALUES
   ('e0000000-0000-4000-8000-000000000001','${CO}','nordfin','x','received','test',now()-interval '3 hours',NULL),
   ('e0000000-0000-4000-8000-000000000002','${CO}','nordfin','x','failed','test',now()-interval '2 hours',NULL),
   ('e0000000-0000-4000-8000-000000000003','${CO}','nordfin','x','processing','test',now()-interval '90 minutes',now()-interval '20 minutes'),
   ('e0000000-0000-4000-8000-000000000004','${CO}','nordfin','x','processing','test',now()-interval '80 minutes',now()-interval '1 minute'),
   ('e0000000-0000-4000-8000-000000000005','${CO}','nordfin','x','received','test',now()-interval '40 days',NULL),
   ('e0000000-0000-4000-8000-000000000006','${CO}','nordfin','x','received','test',now()-interval '1 hour',NULL);
   SELECT to_jsonb(r)-'payload' FROM public.gridex_claim_invoice_provider_events('${CO}',ARRAY['received','failed']::text[],3,'${tok}'::uuid,30) r;`
  const claimed=rows(run(body)).map(r=>String(r.id).slice(-1))
  expect(claimed).toEqual(['1','2','3'])
 })
})
