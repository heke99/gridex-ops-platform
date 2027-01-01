import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { approveEdielInboundCase, createOrUpdateInboundProdatCase, parseInboundProdatBusinessData, rejectEdielInboundCase, type EdielInboundCaseRow } from '@/lib/ediel/inboundCases'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { line, qty, common, characteristic, type Parts } from './fixtures/prodat-register'
import {guideOrderedFixtureRaw} from './helpers/prodatGuideOrderedFixture'
import {head,source} from './fixtures/prodat-identity'
import {ownerRulePack,ownerId} from './helpers/sourceOwnerFixtures'
import {withProdatFixtureInsertContext,prodatFixtureSourceRpc} from './helpers/prodatInboundSourceFixture'
import {createProdatOwnSourceReadingSdk,resetProdatOwnSourceReadingSdk,installProdatOwnSourceReadingFixture,withProdatOwnSourceReadings} from './helpers/prodatOwnSourceReadingFixture'
import {prodatOwnSourceReadingAdapter} from './helpers/prodatOwnSourceReadingAdapter'
import {resolveCanonicalRuntimeDecisionWithRegistry} from '@/lib/ediel/core/runtimeDecision'
import {recordReceivedSourceValidation} from '@/lib/ediel/core/receivedSourceValidationLedger'
import { approveEdielInboundCaseAction } from '@/app/admin/ediel/actions.part-5'
// Bolagets egna fakta (SIM-12) hör inte till det här provet. De prövas i ediel-prodat-sender-runtime.test.ts och ediel-prodat-received-own-facts.test.ts.
vi.mock('@/lib/ediel/prodat/receivedOwnFacts',()=>({ repliedOutsideEdiel: async () => false, receivedOwnFactIssues:async()=>[]}))
vi.mock('@/lib/admin/guards',()=>({requireAdminActionAccess:vi.fn(async()=>({userId:'00000000-0000-4000-8000-000000000002'})),requireCompanyScopedActionAccess:vi.fn(async()=>({userId:'00000000-0000-4000-8000-000000000002'}))}))
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}))
vi.mock('@/app/admin/ediel/actions.part-1',()=>({formString:(v:unknown)=>typeof v==='string'?v.trim()||null:null,revalidateEdiel:vi.fn()}))


// Database and canonical graph RPC boundaries are explicit in-memory fakes.
// These tests exercise the actual orchestration, not a live database commit.
const boundary=vi.hoisted(()=>({from:vi.fn(),rpc:vi.fn(),read:vi.fn(),graph:vi.fn(),event:vi.fn(),link:vi.fn()}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{from:boundary.from,rpc:boundary.rpc}}))
vi.mock('@/lib/customers/canonicalOnboarding',async importOriginal=>({...await importOriginal<typeof import('@/lib/customers/canonicalOnboarding')>(),onboardCustomerGraph:boundary.graph}))
vi.mock('@/lib/ediel/db',()=>({createEdielMessageEvent:boundary.event,linkEdielMessage:boundary.link,getEdielMessageById:boundary.read}))
// Field 242 of object A and B, in wire order.
let products:string[]=['L917','L917']
let secondIndex = '2'
let secondRegisterCode = '222'
const raw=(body:readonly Parts[],code='Z04')=>{
 const enhanced:Parts[]=[]
 for(let i=0;i<body.length;i++){const p=body[i];enhanced.push(p);if(p[0]==='CAV'&&body[i-1]?.[0]==='CCI'&&body[i-1]?.[2]==='Z04')enhanced.push(...characteristic('Z07','Z12'),...characteristic('Z12','W',3),...characteristic('Z15','Z32'),['CCI','','Z14'],['CAV',['','','',products[enhanced.filter(x=>x[0]==='CCI'&&x[2]==='Z14').length]??'L917','8716867000030']]);if(p[0]==='NAD'&&p[1]==='UD'){const id=(p[2] as readonly string[])[0].replace('CUSTOMER-','');enhanced.push(['NAD','IT',[id,'','89'],'','','Street','City','','12345','SE'],['NAD','Z02',['11111','160','SVK']])}}
 return guideOrderedFixtureRaw([...head(),...enhanced],code).replace('+S+R+','+12345:14+54321:14+')
}
type Decision={meteringPointId:string;identityAgency:string;mode:'create_new_customer'|'update_existing_customer'|'link_existing_only';selectedCustomerId?:string;selectedSiteId?:string;selectedMeteringPointId?:string}
const approve=approveEdielInboundCase as (p:Parameters<typeof approveEdielInboundCase>[0]&{companyId:string;objectDecisions?:Decision[]})=>ReturnType<typeof approveEdielInboundCase>
let stored:EdielInboundCaseRow, message:EdielMessageRow, clock:number, failB:boolean, loseAResponse:boolean
let committed:Map<string,Record<string,unknown>>, writes:string[], graphRows:Record<string,Record<string,unknown>[]>
const keyValue=(row:Record<string,unknown>,key:string)=>{
 const value=key.split(/->>?/).reduce<unknown>((v,k)=>v && typeof v==='object' ? (v as Record<string,unknown>)[k] : null,row) ?? null
 return key.includes('->>') && value!==null ? String(value) : value
}
const reads=createProdatOwnSourceReadingSdk()
beforeEach(async()=>{
 vi.clearAllMocks();boundary.event.mockResolvedValue(undefined);clock=0;failB=false;loseAResponse=false;committed=new Map();writes=[];graphRows={customers:[],customer_sites:[],metering_points:[],customer_onboarding_operations:[]}
 // NY.31: use a listed code for the first register of each approved point.
 message=withProdatFixtureInsertContext({...source(withProdatOwnSourceReadings(raw([line('1','A','1'),qty('10'),...common('A','Customer A'),line('2','A','2'),qty('20'),...characteristic('Z02','1',3),...characteristic('Z05','6',3),...characteristic('Z16',secondRegisterCode,3),line('3','B'),qty('30'),...common('B','Customer B')],'Z04')).replace('LIN+2++A:::89+1:2', 'LIN+2++A:::89+1:'+secondIndex).replaceAll("CCI++Z16'CAV+:::111'", "CCI++Z16'CAV+:::201'"),'Z04'),inbound_email_message_id:ownerId(60),parsed_payload:{subtype:'L',prodatDependentFacts:{market:'electricity',meterReadingsSentInUtilts:false}}})
 resetProdatOwnSourceReadingSdk(reads)
 installProdatOwnSourceReadingFixture(reads,message,'L',{actorUserId:ownerId(2),receivedAt:message.message_received_at!,mailId:message.inbound_email_message_id!,parseId:ownerId(61),receptionId:ownerId(62),legalActorId:ownerId(9)})
 const original=structuredClone(message)
 let actorActive=true,sourceAvailable=true
 boundary.read.mockImplementation(async(id:string)=>id===message.id?structuredClone(message):null)
 boundary.rpc.mockImplementation((name:string,args:Record<string,unknown>)=>{
  if(name==='resolve_canonical_ediel_rule_pack_with_witness_v1')return Promise.resolve({data:[ownerRulePack()],error:null})
  if(name==='gridex_actor_has_company_permission')return Promise.resolve({data:actorActive&&args.p_company_id===message.company_id&&args.p_actor_user_id===ownerId(2)&&['communication.write','customers.write'].includes(String(args.p_permission)),error:null})
  if(name==='ediel_read_completed_prodat_object_batch_v1'){
   if(!actorActive||args.p_actor_user_id!==ownerId(2)||args.p_company_id!==original.company_id||args.p_case_id!==stored.id||args.p_source_message_id!==stored.ediel_message_id)return Promise.resolve({data:null,error:Error('prodat_object_batch_current_read_actor_required')})
   if(stored.status!=='applied'||committed.size!==2||JSON.stringify(args.p_decisions)!==JSON.stringify((stored.review_decision?.objectApplication as {decisions:unknown})?.decisions))return Promise.resolve({data:null,error:Error('declared_native_completed_receipt_required')})
   return Promise.resolve({data:structuredClone(stored),error:null})
  }
  if(name==='ediel_read_prodat_object_batch_source_v1'){
   if(!actorActive||!sourceAvailable||args.p_company_id!==original.company_id||args.p_source_message_id!==original.id||args.p_actor_user_id!==ownerId(2))return Promise.resolve({data:null,error:Error('prodat_object_batch_current_actor_required')})
   return prodatFixtureSourceRpc('ediel_read_prodat_application_objects_v1',{p_company_id:original.company_id,p_source_message_id:original.id}).then(({data})=>{if(!data||typeof data!=='object')throw Error('DECLARED_ACTUAL_APPLICATION_REQUIRED');return{data:{version:1,sourceMessage:structuredClone(original),sourcePayloadHash:createHash('sha256').update(original.raw_payload!).digest('hex'),assessmentId:data.assessmentId,applicationValidation:Object.fromEntries(Object.entries(data).filter(([k])=>k!=='assessmentId'))},error:null}})
  }
  if(name==='ediel_compare_and_set_prodat_object_case_v1'){
   if(!actorActive||args.p_company_id!==stored.company_id||args.p_case_id!==stored.id||args.p_source_message_id!==stored.ediel_message_id||args.p_actor_user_id!==ownerId(2))return Promise.resolve({data:null,error:Error('prodat_object_batch_current_actor_required')})
   const prior=stored.review_decision?.objectApplication as {fingerprint:string;revision:number}|undefined
   if(stored.updated_at!==args.p_expected_updated_at||stored.status!==args.p_expected_status||(prior?.fingerprint??null)!==args.p_expected_fingerprint||(prior?.revision??null)!==args.p_expected_revision)return Promise.resolve({data:null,error:null})
   const patch=args.p_patch as Record<string,unknown>
   const save=()=>{writes.push(String(patch.status??'receipt'));stored={...stored,...structuredClone(patch),updated_at:String(++clock)} as EdielInboundCaseRow;return{data:structuredClone(stored),error:null}}
   if(patch.status==='applied')return boundary.event({eventType:'validated'}).then(save)
   return Promise.resolve(save())
  }
  if(name==='batch_fixture_revoke_actor'){actorActive=false;reads.permissions.clear();return Promise.resolve({data:null,error:null})}
  if(name==='batch_fixture_remove_source'){sourceAvailable=false;return Promise.resolve({data:null,error:null})}
  return prodatFixtureSourceRpc(name,args)
 })
 const parsed=parseInboundProdatBusinessData(message)
 stored={id:'00000000-0000-4000-8000-000000000003',company_id:'00000000-0000-4000-8000-000000000002',ediel_message_id:'00000000-0000-4000-8000-000000000001',case_type:parsed.caseType,message_family:'PRODAT',message_code:'Z04',transaction_type:parsed.transactionType,status:'pending_review',customer_id:null,site_id:null,metering_point_id:null,match_confidence:0,parsed_customer:parsed.customer,parsed_site:parsed.site,parsed_metering_point:parsed.meteringPoint,parsed_contract:parsed.contract,parsed_production:parsed.production,proposed_action:parsed.proposedAction,review_decision:null,reviewed_by:null,reviewed_at:null,applied_at:null,failure_reason:null,created_at:'0',updated_at:'0',created_by:'00000000-0000-4000-8000-000000000002',updated_by:'00000000-0000-4000-8000-000000000002'}
 boundary.from.mockImplementation((table:string)=>{
  let change:Record<string,unknown>|null=null;const filters:((row:Record<string,unknown>)=>boolean)[]=[]
  const query={select:vi.fn(()=>query),update:vi.fn((p:Record<string,unknown>)=>{change=p;return query}),insert:vi.fn(()=>query),eq:vi.fn((k:string,v:unknown)=>{filters.push(row=>k==='review_decision' ? JSON.stringify(keyValue(row,k))===JSON.stringify(JSON.parse(v as string)) : v!==null && keyValue(row,k)===v);return query}),is:vi.fn((k:string,v:unknown)=>{filters.push(row=>keyValue(row,k)===v);return query}),in:vi.fn((k:string,v:unknown[])=>{filters.push(row=>v.includes(keyValue(row,k)));return query}),or:vi.fn(()=>query),limit:vi.fn(()=>query),maybeSingle:vi.fn(async()=>execute()),single:vi.fn(async()=>execute()),then:undefined as unknown}
  function execute(){
   if(table==='grid_owners')return {data:null,error:null}
   if(table==='ediel_messages')return {data:filters.every(f=>f(message as unknown as Record<string,unknown>))?structuredClone(message):null,error:null}
   if(table==='audit_logs')return {data:null,error:null}
   if(graphRows[table])return {data:graphRows[table].find(row=>filters.every(f=>f(row))) ?? null,error:null}
   if(table!=='ediel_inbound_cases')throw new Error(`Unexpected table ${table}`)
   if(!filters.every(f=>f(stored as unknown as Record<string,unknown>)))return {data:null,error:null}
   if(change){writes.push(String(change.status ?? 'receipt'));stored={...stored,...structuredClone(change),updated_at:String(++clock)} as EdielInboundCaseRow}
   return {data:structuredClone(stored),error:null}
  }
  query.then=(resolve:(v:ReturnType<typeof execute>)=>void)=>Promise.resolve(execute()).then(resolve)
  return query
 })
 const rpc=boundary.rpc.getMockImplementation()!,from=boundary.from.getMockImplementation()!
 const sdk=prodatOwnSourceReadingAdapter(()=>reads,{rpc:(name,args)=>rpc(name,args),from:table=>from(table)},{sourceMessageReads:false})
 boundary.rpc.mockImplementation(sdk.rpc);boundary.from.mockImplementation(sdk.from)
 boundary.graph.mockImplementation(async(command:Record<string,unknown>,context:{companyId:string})=>{
  expect(command.company_id).toBe('00000000-0000-4000-8000-000000000002');expect(context.companyId).toBe('00000000-0000-4000-8000-000000000002')
  const key=command.idempotency_key as string, id=(command.metering_point as Record<string,unknown>).meter_point_id
  if(committed.has(key))return committed.get(key)
  if(id==='B' && failB)throw new Error('B deliberately failed')
  const result={ok:true,code:'customer_onboarding_committed',operation_id:`op-${id}`,correlation_id:`corr-${id}`,customer_id:command.existing_customer_id ?? `customer-${id}`,site_id:command.existing_site_id ?? `site-${id}`,metering_point_id:command.existing_metering_point_id ?? `meter-${id}`,application_id:`application-${id}`}
  committed.set(key,result)
  if(id==='A' && loseAResponse){loseAResponse=false;throw new Error('response lost after A commit')}
  return result
 })
 const decision=await resolveCanonicalRuntimeDecisionWithRegistry(message,{actorUserId:ownerId(2)})
 expect(decision.prodatApplicationValidation?.objects.map(object=>object.applicationDecision),JSON.stringify(decision.issues.map(issue=>({code:issue.code,field:issue.prodatDiagnostic?.kind==='field'?issue.prodatDiagnostic.fieldNumber:null,description:issue.description})))).toEqual(['accepted','accepted'])
 const recorded=await recordReceivedSourceValidation({original:message,validated:message,resolvedCompanyId:message.company_id!,decision})
 expect(recorded.status,JSON.stringify({syntax:decision.syntaxDecision,app:decision.applicationDecision,issues:decision.issues})).toBe('recorded')
})
const decisions=():Decision[]=>[{meteringPointId:'A',identityAgency:'89',mode:'create_new_customer'},{meteringPointId:'B',identityAgency:'89',mode:'create_new_customer'}]
const params=()=>({actorUserId:'00000000-0000-4000-8000-000000000002',caseId:'00000000-0000-4000-8000-000000000003',companyId:'00000000-0000-4000-8000-000000000002',objectDecisions:decisions()})
const batch=()=>stored.review_decision?.objectApplication as {receipts:unknown[]}|undefined

describe('explicit object-scoped customer graph application with durable receipts',()=>{
 for (const status of ['pending_review', 'failed'] as const) it(`rejects an unresolved-company ${status} case with a null-aware CAS`, async()=>{
  stored.company_id=null;stored.status=status
  const result=await rejectEdielInboundCase({actorUserId:'00000000-0000-4000-8000-000000000002',caseId:'00000000-0000-4000-8000-000000000003',note:'manual review'})
  expect(result).toMatchObject({company_id:null,status:'rejected',reviewed_by:'00000000-0000-4000-8000-000000000002',updated_by:'00000000-0000-4000-8000-000000000002',review_decision:{decision:'rejected',note:'manual review'}})
  expect(writes).toEqual(['rejected'])
  expect(boundary.graph).not.toHaveBeenCalled()
  expect(boundary.link).not.toHaveBeenCalled()
 })
 it('keeps a non-null company rejection scoped and refuses a mismatching caller company',async()=>{
  await expect(rejectEdielInboundCase({actorUserId:'00000000-0000-4000-8000-000000000002',caseId:'00000000-0000-4000-8000-000000000003',companyId:'other-company'})).rejects.toThrow('TENANT_CONTEXT_MISMATCH')
  expect(writes).toEqual([])
  expect((await rejectEdielInboundCase({actorUserId:'00000000-0000-4000-8000-000000000002',caseId:'00000000-0000-4000-8000-000000000003',companyId:'00000000-0000-4000-8000-000000000002'})).status).toBe('rejected')
  expect(writes).toEqual(['rejected'])
  expect(boundary.graph).not.toHaveBeenCalled()
 })

 it('actual admin action completes and resumes per-object choices without a legacy mode',async()=>{
  const f=new FormData();f.set('caseId','00000000-0000-4000-8000-000000000003')
  for(const id of ['A','B'])for(const [key,value] of Object.entries({objectMeteringPointId:id,objectIdentityAgency:'89',objectMode:'create_new_customer',objectCustomerId:'',objectSiteId:'',objectMeteringPointDbId:''}))f.append(key,value)
  failB=true
  await expect(approveEdielInboundCaseAction(f)).rejects.toThrow('B deliberately failed')
  expect(batch()?.receipts).toHaveLength(1)
  failB=false;await approveEdielInboundCaseAction(f)
  expect(stored.status).toBe('applied');expect(committed.size).toBe(2)
  expect(boundary.graph.mock.calls.map(c=>c[0].metering_point.meter_point_id)).toEqual(['A','B','B'])
 })
 it('reprocesses an unresolved-company case with IS NULL, not eq null',async()=>{
  message.company_id=null;stored.company_id=null
  const result=await createOrUpdateInboundProdatCase({actorUserId:'00000000-0000-4000-8000-000000000002',message})
  expect(result?.company_id).toBeNull();expect(result?.status).toBe('pending_review')
  expect(stored.updated_at).not.toBe('0')
 })

 it('applies A and B separately, preserves their registers, and never links a whole message to the first customer',async()=>{
  const result=await approve(params())
  expect(result.status).toBe('applied');expect(boundary.graph).toHaveBeenCalledTimes(2)
  const commands=boundary.graph.mock.calls.map(c=>c[0])
  expect(commands.map(c=>c.customer.full_name)).toEqual(['Customer A','Customer B'])
  expect(commands.map(c=>c.application.payload_snapshot.prodatRegisters.map((r:{annualConsumption:string})=>r.annualConsumption))).toEqual([['10','20'],['30']])
  expect(new Set(commands.map(c=>c.idempotency_key)).size).toBe(2)
  expect(new Set(commands.map(c=>c.application.source_record_id)).size).toBe(2)
  expect(result.customer_id).toBeNull();expect(result.site_id).toBeNull();expect(batch()?.receipts).toHaveLength(2)
  expect(boundary.link).not.toHaveBeenCalled()
 })
 it('does not mark the whole case applied when B fails, and resumes without repeating A',async()=>{
  failB=true;await expect(approve(params())).rejects.toThrow('B deliberately failed')
  expect(stored.status).toBe('failed');expect(batch()?.receipts).toHaveLength(1);expect(writes).not.toContain('applied')
  failB=false;const result=await approve(params());expect(result.status).toBe('applied')
  expect(boundary.graph.mock.calls.map(c=>c[0].metering_point.meter_point_id)).toEqual(['A','B','B'])
  expect(boundary.graph.mock.calls[1][0].idempotency_key).toBe(boundary.graph.mock.calls[2][0].idempotency_key)
 })
 it('replays the same key when the graph committed but its response was lost',async()=>{
  loseAResponse=true;await expect(approve(params())).rejects.toThrow('response lost')
  await approve(params());expect(committed.size).toBe(2)
  expect(boundary.graph.mock.calls[0][0].idempotency_key).toBe(boundary.graph.mock.calls[1][0].idempotency_key)
  expect(batch()?.receipts).toHaveLength(2)
 })
 it('rejects changed choices after partial completion instead of reusing a stale completed result',async()=>{
  failB=true;await expect(approve(params())).rejects.toThrow();const calls=boundary.graph.mock.calls.length
  const p=params();p.objectDecisions[1].mode='link_existing_only';p.objectDecisions[1].selectedCustomerId='11111111-1111-4111-8111-111111111111'
  await expect(approve(p)).rejects.toThrow('PRODAT_OBJECT_APPLICATION_PLAN_MISMATCH');expect(boundary.graph).toHaveBeenCalledTimes(calls)
 })
 it('rejects a changed source before any replay',async()=>{
  failB=true;await expect(approve(params())).rejects.toThrow();const calls=boundary.graph.mock.calls.length
  message.raw_payload=message.raw_payload!.replace('31:30','31:999')
  await expect(approve(params())).rejects.toThrow(/PRODAT_OBJECT_APPLICATION_(PLAN_MISMATCH|CURRENT_SOURCE_REQUIRED)/);expect(boundary.graph).toHaveBeenCalledTimes(calls)
 })
 it('reconstructs commands from the source instead of trusting a replaced command and checksum',async()=>{
  failB=true;await expect(approve(params())).rejects.toThrow();const count=boundary.graph.mock.calls.length
  const plan=stored.review_decision!.objectApplication as {commands:Record<string,unknown>[];commandHash:string}
  plan.commands[1].contract={status:'signed',unexpected:true}
  const canonical=(value:unknown):unknown=>Array.isArray(value)?value.map(canonical):value && typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical((value as Record<string,unknown>)[key])])):value
  plan.commandHash=createHash('sha256').update(JSON.stringify(canonical(plan.commands))).digest('hex')
  failB=false;await expect(approve(params())).rejects.toThrow('PRODAT_OBJECT_APPLICATION_PLAN_MISMATCH');expect(boundary.graph).toHaveBeenCalledTimes(count)
 })
 it('survives JSONB object-key reordering while retaining array order',async()=>{
  failB=true;await expect(approve(params())).rejects.toThrow()
  const reorder=(v:unknown):unknown=>Array.isArray(v)?v.map(reorder):v && typeof v==='object'?Object.fromEntries(Object.entries(v).reverse().map(([k,value])=>[k,reorder(value)])):v
  stored.review_decision=reorder(stored.review_decision) as Record<string,unknown>;failB=false
  expect((await approve(params())).status).toBe('applied')
 })
 it('serializes identical concurrent choices through stable RPC keys and conditional receipts',async()=>{
  const results=await Promise.all([approve(params()),approve(params())])
  expect(results.every(r=>r.status==='applied')).toBe(true);expect(committed.size).toBe(2)
  expect(batch()?.receipts).toHaveLength(2)
 })
 it('preserves an in-progress batch when inbound processing sees the message again',async()=>{
  failB=true;await expect(approve(params())).rejects.toThrow();const snapshot=structuredClone(stored)
  expect(await createOrUpdateInboundProdatCase({actorUserId:'00000000-0000-4000-8000-000000000002',message})).toEqual(snapshot)
  expect(stored).toEqual(snapshot)
 })
 it('does not reject a partially applied batch and erase its receipts',async()=>{
  failB=true;await expect(approve(params())).rejects.toThrow()
  await expect(rejectEdielInboundCase({actorUserId:'00000000-0000-4000-8000-000000000002',caseId:'00000000-0000-4000-8000-000000000003'})).rejects.toThrow('PRODAT_OBJECT_APPLICATION_IN_PROGRESS')
  expect(batch()?.receipts).toHaveLength(1)
 })
 for(const ds of [[],[decisions()[0]],[decisions()[0],decisions()[0]],[decisions()[0],{...decisions()[1],identityAgency:'9'}]]) it(`requires exact decisions for every source object ${JSON.stringify(ds)}`,async()=>{
  await expect(approve({...params(),objectDecisions:ds})).rejects.toThrow(/PRODAT_OBJECT|PRODAT_MULTIPLE/);expect(boundary.graph).not.toHaveBeenCalled()
 })
 it('retains the existing fail-closed guard when explicit per-object decisions are absent',async()=>{
  await expect(approve({...params(),objectDecisions:undefined})).rejects.toThrow('PRODAT_MULTIPLE_OBJECTS_REQUIRE_OBJECT_SCOPED_APPLICATION');expect(boundary.graph).not.toHaveBeenCalled()
 })
 it('rejects a caller company mismatch before a graph write',async()=>{
  await expect(approve({...params(),companyId:'other-company'})).rejects.toThrow(/TENANT|COMPANY/);expect(boundary.graph).not.toHaveBeenCalled()
 })
 it('makes already-applied identical requests idempotent at the case boundary',async()=>{
  await approve(params());const result=await approve(params());expect(result.status).toBe('applied');expect(boundary.graph).toHaveBeenCalledTimes(2)
 })
 for (const id of ['B:local','B-local','blocal']) it(`retains unsupported exact identity in staging but stops before any graph write: ${id}`,async()=>{
  message.raw_payload=raw([line('1','A'),qty('10'),...common('A','A'),line('2',id),qty('20'),...common(id,'B')],'Z04')
  const p=params();p.objectDecisions[1].meteringPointId=id
  await expect(approve(p)).rejects.toThrow('PRODAT_OBJECT_APPLICATION_IDENTITY_SCHEMA_REQUIRED');expect(boundary.graph).not.toHaveBeenCalled()
 })
 for(const mode of ['update_existing_customer','link_existing_only'] as const)it(`applies an explicitly selected same-object graph through the shared RPC: ${mode}`,async()=>{
  const customer='11111111-1111-4111-8111-111111111111',site='22222222-2222-4222-8222-222222222222',meter='33333333-3333-4333-8333-333333333333'
  graphRows.customers=[{id:customer,company_id:'00000000-0000-4000-8000-000000000002'}]
  graphRows.customer_sites=[{id:site,company_id:'00000000-0000-4000-8000-000000000002',customer_id:customer,facility_id:'B'}]
  graphRows.metering_points=[{id:meter,company_id:'00000000-0000-4000-8000-000000000002',customer_id:customer,site_id:site,meter_point_id:'B'}]
  const p=params();p.objectDecisions[1]={...p.objectDecisions[1],mode,selectedCustomerId:customer,selectedSiteId:site,selectedMeteringPointId:meter}
  expect((await approve(p)).status).toBe('applied')
  expect(boundary.graph.mock.calls[1][0]).toMatchObject({matching_policy:'link_selected',existing_customer_id:customer,existing_site_id:site,existing_metering_point_id:meter})
 })
 for(const field of ['facility_id','meter_point_id'])it(`rejects a selected graph for a different object even under the same customer: ${field}`,async()=>{
  const customer='11111111-1111-4111-8111-111111111111',site='22222222-2222-4222-8222-222222222222',meter='33333333-3333-4333-8333-333333333333'
  graphRows.customers=[{id:customer,company_id:'00000000-0000-4000-8000-000000000002'}]
  graphRows.customer_sites=[{id:site,company_id:'00000000-0000-4000-8000-000000000002',customer_id:customer,facility_id:field==='facility_id'?'A':'B'}]
  graphRows.metering_points=[{id:meter,company_id:'00000000-0000-4000-8000-000000000002',customer_id:customer,site_id:site,meter_point_id:field==='meter_point_id'?'A':'B'}]
  const p=params();p.objectDecisions[1]={...p.objectDecisions[1],mode:'link_existing_only',selectedCustomerId:customer,selectedSiteId:site,selectedMeteringPointId:meter}
  await expect(approve(p)).rejects.toThrow('PRODAT_OBJECT_GRAPH_SELECTION_INVALID');expect(boundary.graph).not.toHaveBeenCalled()
 })
 it('rejects a selected graph that is not owned by this company and source object before applying A',async()=>{
  const p=params();p.objectDecisions[1]={...p.objectDecisions[1],mode:'link_existing_only',selectedCustomerId:'11111111-1111-4111-8111-111111111111'}
  await expect(approve(p)).rejects.toThrow('PRODAT_OBJECT_GRAPH_SELECTION_INVALID');expect(boundary.graph).not.toHaveBeenCalled()
 })
 it('validates all selected database IDs before applying even the first object',async()=>{
  const p=params();p.objectDecisions[1]={...p.objectDecisions[1],mode:'link_existing_only',selectedCustomerId:'not-a-uuid'}
  await expect(approve(p)).rejects.toThrow('PRODAT_OBJECT_SELECTION_ID_INVALID');expect(boundary.graph).not.toHaveBeenCalled()
 })
 it('requires complete graph receipts and leaves the case resumable on incomplete success',async()=>{
  boundary.graph.mockResolvedValueOnce({ok:true,operation_id:'bad-receipt',customer_id:'only-customer'})
  await expect(approve(params())).rejects.toThrow('PRODAT_OBJECT_APPLICATION_RECEIPT_INVALID')
  expect(stored.status).toBe('failed');expect(batch()?.receipts).toHaveLength(0);expect(writes).not.toContain('applied')
 })
 it('retains completed graph receipts when the final event fails and retries no graphs',async()=>{
  boundary.event.mockRejectedValueOnce(new Error('event failed'))
  await expect(approve(params())).rejects.toThrow('event failed');expect(batch()?.receipts).toHaveLength(2)
  expect((await approve(params())).status).toBe('applied');expect(boundary.graph).toHaveBeenCalledTimes(2)
 })
 it('does not permit a shared root customer selection to decide all objects',async()=>{
  await expect(approve({...params(),selectedCustomerId:'root-customer'})).rejects.toThrow('PRODAT_OBJECT_DECISION_REQUIRED');expect(boundary.graph).not.toHaveBeenCalled()
 })
 it('link-only never downgrades the selected customer/site/meter or replaces their data',async()=>{
  const customer='11111111-1111-4111-8111-111111111111',site='22222222-2222-4222-8222-222222222222',meter='33333333-3333-4333-8333-333333333333'
  graphRows.customers=[{id:customer,company_id:'00000000-0000-4000-8000-000000000002',status:'active'}]
  graphRows.customer_sites=[{id:site,company_id:'00000000-0000-4000-8000-000000000002',customer_id:customer,facility_id:'B',status:'active'}]
  graphRows.metering_points=[{id:meter,company_id:'00000000-0000-4000-8000-000000000002',customer_id:customer,site_id:site,meter_point_id:'B',status:'active'}]
  const p=params();p.objectDecisions[1]={...p.objectDecisions[1],mode:'link_existing_only',selectedCustomerId:customer,selectedSiteId:site,selectedMeteringPointId:meter}
  await approve(p);const command=boundary.graph.mock.calls[1][0]
  expect(command.update_existing).toBe(false);expect(command.customer).toEqual({})
  expect(command.site).toEqual({facility_id:'B'});expect(command.metering_point).toEqual({meter_point_id:'B'})
 })
 it('an update preserves absent fields and does not invent a daily/monthly default for weekly reporting',async()=>{
  const customer='11111111-1111-4111-8111-111111111111'
  graphRows.customers=[{id:customer,company_id:'00000000-0000-4000-8000-000000000002'}]
  const p=params();p.objectDecisions[1]={...p.objectDecisions[1],mode:'update_existing_customer',selectedCustomerId:customer}
  await approve(p);const command=boundary.graph.mock.calls[1][0]
  for(const record of [command.customer,command.site,command.metering_point]){
   expect(record).not.toHaveProperty('status');expect(record).not.toHaveProperty('created_by');expect(Object.values(record)).not.toContain(null)
  }
  expect(command.customer).not.toHaveProperty('personal_number');expect(command.metering_point).not.toHaveProperty('reading_frequency')
 })
 it('does not attach a selected existing meter to an implicitly created or missing site',async()=>{
  const customer='11111111-1111-4111-8111-111111111111',meter='33333333-3333-4333-8333-333333333333'
  graphRows.customers=[{id:customer,company_id:'00000000-0000-4000-8000-000000000002'}]
  graphRows.metering_points=[{id:meter,company_id:'00000000-0000-4000-8000-000000000002',customer_id:customer,site_id:'site-before',meter_point_id:'B'}]
  const p=params();p.objectDecisions[1]={...p.objectDecisions[1],mode:'update_existing_customer',selectedCustomerId:customer,selectedMeteringPointId:meter}
  await expect(approve(p)).rejects.toThrow('PRODAT_OBJECT_GRAPH_SELECTION_INVALID');expect(boundary.graph).not.toHaveBeenCalled()
 })
 it('detects a retry under a different actor before impersonating the saved command actor',async()=>{
  failB=true;await expect(approve(params())).rejects.toThrow();boundary.graph.mockClear();failB=false
  await expect(approve({...params(),actorUserId:'another-operator'})).rejects.toThrow('PRODAT_OBJECT_APPLICATION_ACTOR_MISMATCH');expect(boundary.graph).not.toHaveBeenCalled()
 })

})

it('rejects a revoked actor before any approval, audit, event or customer graph',async()=>{await boundary.rpc('batch_fixture_revoke_actor',{});await expect(approve(params())).rejects.toThrow('current_actor');expect(writes).toEqual([]);expect(boundary.graph).not.toHaveBeenCalled();expect(boundary.event).not.toHaveBeenCalled()})
it('rejects missing native source authority despite public source flags',async()=>{message.parsed_payload={approved:true,applicationDecision:'accepted'};await boundary.rpc('batch_fixture_remove_source',{});await expect(approve(params())).rejects.toThrow('current_actor');expect(writes).toEqual([]);expect(boundary.graph).not.toHaveBeenCalled()})
it('completed identical replay attempts no conditional save or final event',async()=>{await approve(params());boundary.rpc.mockClear();boundary.event.mockClear();await approve(params());expect(boundary.rpc.mock.calls.filter(([name])=>name==='ediel_compare_and_set_prodat_object_case_v1')).toEqual([]);expect(boundary.event).not.toHaveBeenCalled()})

function corruptBatchSource(change:(receipt:Record<string,unknown>)=>void){
 const original=boundary.rpc.getMockImplementation()!
 boundary.rpc.mockImplementation((name:string,args:Record<string,unknown>)=>{
  const result=original(name,args)
  return name==='ediel_read_prodat_object_batch_source_v1'?Promise.resolve(result).then(({data,error})=>{const copy=structuredClone(data);change(copy);return{data:copy,error}}):result
 })
}
for(const [description,mutate]of [
 ['wrong native version',(r:Record<string,unknown>)=>{r.version=2}],
 ['foreign native company',(r:Record<string,unknown>)=>{(r.sourceMessage as Record<string,unknown>).company_id=ownerId(99)}],
 ['different native environment',(r:Record<string,unknown>)=>{(r.sourceMessage as Record<string,unknown>).environment='production'}],
 ['different immutable source bytes',(r:Record<string,unknown>)=>{(r.sourceMessage as Record<string,unknown>).raw_payload+=' '}],
 ['missing immutable INSERT context',(r:Record<string,unknown>)=>{(r.sourceMessage as Record<string,unknown>).execution_context_snapshot={}}],
 ['different actual source clock',(r:Record<string,unknown>)=>{(r.sourceMessage as Record<string,unknown>).message_received_at='2026-09-19T00:00:00Z'}],
 ['missing owner assessment',(r:Record<string,unknown>)=>{r.assessmentId=null}],
 ['different application source hash',(r:Record<string,unknown>)=>{(r.applicationValidation as Record<string,unknown>).sourcePayloadHash='f'.repeat(64)}],
 ['held application header',(r:Record<string,unknown>)=>{(r.applicationValidation as Record<string,unknown>).headerDecision='held'}],
 ['missing physical sibling',(r:Record<string,unknown>)=>{((r.applicationValidation as {objects:unknown[]}).objects).pop()}],
 ['own rejected sibling',(r:Record<string,unknown>)=>{const own=(r.applicationValidation as {objects:Record<string,unknown>[]}).objects[1];own.applicationDecision='rejected';own.reasonCodes=['DECLARED_NEGATIVE']}],
 ['foreign physical object',(r:Record<string,unknown>)=>{(r.applicationValidation as {objects:Record<string,unknown>[]}).objects[1].objectId='FOREIGN'}],
]as const)it(`rejects ${description} before approval or graph effects`,async()=>{
 corruptBatchSource(mutate);await expect(approve(params())).rejects.toThrow('PRODAT_OBJECT_APPLICATION_CURRENT_SOURCE_REQUIRED');expect(writes).toEqual([]);expect(boundary.graph).not.toHaveBeenCalled();expect(boundary.event).not.toHaveBeenCalled()
})
it('revocation after a real partial receipt cannot authorize B or change the plan',async()=>{
 failB=true;await expect(approve(params())).rejects.toThrow('B deliberately failed');const before=structuredClone(stored),count=committed.size;boundary.graph.mockClear();writes=[];await boundary.rpc('batch_fixture_revoke_actor',{});failB=false
 await expect(approve(params())).rejects.toThrow('current_actor');expect(stored).toEqual(before);expect(committed.size).toBe(count);expect(writes).toEqual([]);expect(boundary.graph).not.toHaveBeenCalled()
})
it('missing native original after partial completion cannot borrow the saved checksum',async()=>{
 failB=true;await expect(approve(params())).rejects.toThrow('B deliberately failed');const before=structuredClone(stored);boundary.graph.mockClear();writes=[];await boundary.rpc('batch_fixture_remove_source',{});failB=false
 await expect(approve(params())).rejects.toThrow('current_actor');expect(stored).toEqual(before);expect(writes).toEqual([]);expect(boundary.graph).not.toHaveBeenCalled()
})

it('reads the actual completed native result after source bytes become unavailable without new writes',async()=>{await approve(params());const before=structuredClone(stored);message.raw_payload=null;await boundary.rpc('batch_fixture_remove_source',{});boundary.graph.mockClear();boundary.event.mockClear();writes=[];expect(await approve(params())).toEqual(before);expect(writes).toEqual([]);expect(boundary.graph).not.toHaveBeenCalled();expect(boundary.event).not.toHaveBeenCalled()})
it('current actor revoke still holds completed retained result without mutations',async()=>{await approve(params());const before=structuredClone(stored);message.raw_payload=null;await boundary.rpc('batch_fixture_revoke_actor',{});boundary.graph.mockClear();boundary.event.mockClear();writes=[];await expect(approve(params())).rejects.toThrow('current_read_actor');expect(stored).toEqual(before);expect(writes).toEqual([]);expect(boundary.graph).not.toHaveBeenCalled()})

// r4456: NY.61, PM.14
type Plan={commands:Record<string,Record<string,unknown>>[];commandHash:string}
const storedPlan=()=>stored.review_decision!.objectApplication as unknown as Plan
/** The exact plan shape that was locked before field 242 decided the direction, written out independently of the code. */
function lockInOldShape(directions:string[],labels:string[],caseTypes?:string[]){
 const plan=storedPlan(),canonical=(value:unknown):unknown=>Array.isArray(value)?value.map(canonical):value && typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical((value as Record<string,unknown>)[key])])):value
 plan.commands.forEach((command,index)=>{
  const point={...command.metering_point}
  for(const key of ['metering_type','product_direction','ediel_metering_point_id','grid_area_code','grid_owner_ediel_id','consumption_point_reference'])delete point[key]
  command.metering_point={...point,ediel_reference:null,measurement_type:directions[index]}
  command.site={...command.site,site_type:directions[index],internal_notes:String(command.site.internal_notes).replace(/^Produkt: .*$/m,`Produkt: ${labels[index]}`)}
  if(caseTypes){
   const before=(command.application.payload_snapshot as Record<string,unknown>).caseType as string
   command.site.internal_notes=String(command.site.internal_notes).replace(`Case: ${before}`,`Case: ${caseTypes[index]}`)
   ;(command.application.payload_snapshot as Record<string,unknown>).caseType=caseTypes[index];(command.customer.metadata as Record<string,unknown>).caseType=caseTypes[index]
  }
 })
 plan.commandHash=createHash('sha256').update(JSON.stringify(canonical(plan.commands))).digest('hex')
}
const oldLabel:Record<string,string>={L917:'L917 – månadsavräknad förbrukning/andelstal enligt äldre testdata',L641Q:'L641Q – mikroproduktion/produktion enligt PRODAT-testdata'}
describe.each([['L635Q','L639Q'],['L641Q','L917']])('one fed-in and one withdrawn object in the same message: %s and %s',(fedIn,withdrawn)=>{
 beforeAll(()=>{products=[fedIn,withdrawn]});afterAll(()=>{products=['L917','L917']})
 it('gives each object its own direction from its own code',async()=>{
  expect((await approve(params())).status).toBe('applied')
  const commands=boundary.graph.mock.calls.map(c=>c[0])
  expect(commands.map(c=>[c.site.site_type,c.metering_point.product_direction,c.metering_point.measurement_type,c.metering_point.metering_type])).toEqual([Array(4).fill('production'),Array(4).fill('consumption')])
  expect(commands.map(c=>[c.metering_point.ediel_metering_point_id,c.metering_point.grid_area_code,c.metering_point.grid_owner_ediel_id])).toEqual([['A','NET-A','12345'],['B','NET-B','12345']])
  expect(commands.every(c=>!('ediel_reference' in c.metering_point))).toBe(true)
 })
 it('states the direction when an update may create the point, and never for a selected one',async()=>{
  const customer='11111111-1111-4111-8111-111111111111',site='22222222-2222-4222-8222-222222222222',meter='33333333-3333-4333-8333-333333333333'
  graphRows.customers=[{id:customer,company_id:ownerId(2)}]
  graphRows.customer_sites=[{id:site,company_id:ownerId(2),customer_id:customer,facility_id:'B',site_type:'consumption'}]
  graphRows.metering_points=[{id:meter,company_id:ownerId(2),customer_id:customer,site_id:site,meter_point_id:'B',measurement_type:'consumption'}]
  const p=params();p.objectDecisions=p.objectDecisions.map((d,i)=>({...d,mode:'update_existing_customer' as const,selectedCustomerId:customer,...(i?{selectedSiteId:site,selectedMeteringPointId:meter}:{})}))
  await approve(p);const [created,selected]=boundary.graph.mock.calls.map(c=>c[0])
  expect(created.site.site_type).toBe('production');expect(created.metering_point).toMatchObject({product_direction:'production',measurement_type:'production'})
  expect(selected.site).not.toHaveProperty('site_type')
  for(const key of ['product_direction','measurement_type','metering_type','ediel_metering_point_id','grid_area_code'])expect(selected.metering_point).not.toHaveProperty(key)
 })
 it('stops before any plan when a selected or matched point has the opposite direction',async()=>{
  const customer='11111111-1111-4111-8111-111111111111',site='22222222-2222-4222-8222-222222222222',meter='33333333-3333-4333-8333-333333333333'
  graphRows.customers=[{id:customer,company_id:ownerId(2)}]
  graphRows.customer_sites=[{id:site,company_id:ownerId(2),customer_id:customer,facility_id:'B',normalized_facility_id:'B'}]
  graphRows.metering_points=[{id:meter,company_id:ownerId(2),customer_id:customer,site_id:site,meter_point_id:'B',normalized_metering_point_id:'B',measurement_type:'production'}]
  for(const selection of [{},{selectedSiteId:site,selectedMeteringPointId:meter}]){
   const p=params();p.objectDecisions[1]={...p.objectDecisions[1],mode:'update_existing_customer',selectedCustomerId:customer,...selection}
   await expect(approve(p)).rejects.toThrow('PRODAT_DIRECTION_OPPOSITE')
  }
  graphRows.metering_points[0].measurement_type='mixed'
  const mixedPoint=params();mixedPoint.objectDecisions[1]={...mixedPoint.objectDecisions[1],mode:'update_existing_customer',selectedCustomerId:customer}
  await expect(approve(mixedPoint)).rejects.toThrow('PRODAT_DIRECTION_OPPOSITE')
  graphRows.metering_points[0].measurement_type='consumption';(graphRows.customer_sites[0] as Record<string,unknown>).site_type='mixed'
  const p=params();p.objectDecisions[1]={...p.objectDecisions[1],mode:'update_existing_customer',selectedCustomerId:customer}
  await expect(approve(p)).rejects.toThrow('PRODAT_DIRECTION_OPPOSITE')
  expect(boundary.graph).not.toHaveBeenCalled();expect(writes).toEqual([])
 })
 it('a registered row nobody selected is never overwritten: the handler must choose it',async()=>{
  const customer='11111111-1111-4111-8111-111111111111',site='22222222-2222-4222-8222-222222222222',meter='33333333-3333-4333-8333-333333333333',direction='consumption'
  graphRows.customers=[{id:customer,company_id:ownerId(2)}]
  const sites=[{id:site,company_id:ownerId(2),customer_id:customer,facility_id:'B',normalized_facility_id:'B',site_type:direction}]
  const meters=[{id:meter,company_id:ownerId(2),customer_id:customer,site_id:site,meter_point_id:'B',normalized_metering_point_id:'B',measurement_type:direction,consumption_point_reference:null}]
  const choose=(selection:Partial<Decision>)=>{const p=params();p.objectDecisions[1]={...p.objectDecisions[1],mode:'update_existing_customer',selectedCustomerId:customer,...selection};return p}
  for(const [rows,selection] of [[[sites,meters],{}],[[sites,[]],{}],[[[],meters],{}],[[sites,meters],{selectedSiteId:site}]] as const){
   graphRows.customer_sites=structuredClone(rows[0]) as never;graphRows.metering_points=structuredClone(rows[1]) as never
   await expect(approve(choose(selection))).rejects.toThrow('PRODAT_OBJECT_GRAPH_SELECTION_REQUIRED')
  }
  expect(boundary.graph).not.toHaveBeenCalled();expect(writes).toEqual([])
  graphRows.customer_sites=structuredClone(sites) as never;graphRows.metering_points=structuredClone(meters) as never
  expect((await approve(choose({selectedSiteId:site,selectedMeteringPointId:meter}))).status).toBe('applied')
  expect(boundary.graph.mock.calls[1][0].metering_point).not.toHaveProperty('product_direction')
 })
 it('a resumed plan accepts the row its own earlier attempt created',async()=>{
  const customer='11111111-1111-4111-8111-111111111111';graphRows.customers=[{id:customer,company_id:ownerId(2)}];graphRows.customer_sites=[];graphRows.metering_points=[]
  const p=params();p.objectDecisions[1]={...p.objectDecisions[1],mode:'update_existing_customer',selectedCustomerId:customer}
  failB=true;await expect(approve(p)).rejects.toThrow('B deliberately failed');failB=false
  graphRows.customer_sites=[{id:'s',company_id:ownerId(2),customer_id:customer,facility_id:'B',normalized_facility_id:'B',site_type:'consumption'}] as never
  graphRows.metering_points=[{id:'m',company_id:ownerId(2),customer_id:customer,meter_point_id:'B',normalized_metering_point_id:'B',product_direction:'consumption'}] as never
  expect((await approve(p)).status).toBe('applied')
 })
 it('resumes a plan locked in the old shape only when its directions match the original',async()=>{
  failB=true;await expect(approve(params())).rejects.toThrow('B deliberately failed')
  const label=(code:string)=>oldLabel[code]??`${code} – okänd/ej mappad kod i Gridex`,caseB=(storedPlan().commands[1].application.payload_snapshot as Record<string,unknown>).caseType as string
  const right=fedIn==='L641Q'
  lockInOldShape([right?'production':'consumption','consumption'],[label(fedIn),label(withdrawn)],right?['Mottagningspliktig mikroproduktion / Z04D',caseB]:undefined)
  const plan=structuredClone(storedPlan());failB=false;boundary.graph.mockClear()
  if(right){
   expect((await approve(params())).status).toBe('applied')
   expect(boundary.graph.mock.calls.map(c=>c[0])).toEqual([plan.commands[1]])
  }else{
   await expect(approve(params())).rejects.toThrow('PRODAT_OBJECT_APPLICATION_PLAN_DIRECTION_OBSOLETE')
   expect(boundary.graph).not.toHaveBeenCalled();expect(storedPlan()).toEqual(plan)
  }
 })
 // r4456: NY.61, PM.14
 it('an obsolete plan can be rejected only when nothing is saved, and keeps the plan as evidence',async()=>{
  failB=true;await expect(approve(params())).rejects.toThrow('B deliberately failed')
  const reject=()=>rejectEdielInboundCase({actorUserId:ownerId(2),caseId:'00000000-0000-4000-8000-000000000003',companyId:ownerId(2),note:'manual review'})
  const saved=()=>storedPlan() as unknown as {receipts:unknown[]},forget=()=>{saved().receipts=[]}
  const real=structuredClone(saved().receipts)
  forget();await expect(reject()).rejects.toThrow('PRODAT_OBJECT_APPLICATION_IN_PROGRESS')
  lockInOldShape(['consumption','consumption'],[oldLabel[fedIn]??fedIn,oldLabel[withdrawn]??withdrawn]);forget()
  const plan=structuredClone(storedPlan());expect(real).toHaveLength(1);saved().receipts=real
  await expect(reject()).rejects.toThrow('PRODAT_OBJECT_APPLICATION_IN_PROGRESS');forget()
  await expect(rejectEdielInboundCase({actorUserId:ownerId(2),caseId:'00000000-0000-4000-8000-000000000003',companyId:'other-company'})).rejects.toThrow('TENANT_CONTEXT_MISMATCH')
  graphRows.customer_onboarding_operations=[{id:'op',company_id:ownerId(2),channel:'ediel_inbound',status:'completed',idempotency_key:(plan.commands[0] as unknown as {idempotency_key:string}).idempotency_key}]
  await expect(reject()).rejects.toThrow('PRODAT_OBJECT_APPLICATION_IN_PROGRESS');graphRows.customer_onboarding_operations[0].company_id='other-company'
  expect(await reject()).toMatchObject({status:'rejected',review_decision:{decision:'rejected',obsoleteObjectApplication:plan}})
 })
 it('does not accept an old-shape plan that was changed afterwards',async()=>{
  failB=true;await expect(approve(params())).rejects.toThrow()
  lockInOldShape(['production','production'],[oldLabel.L641Q,oldLabel.L917]);failB=false;boundary.graph.mockClear()
  await expect(approve(params())).rejects.toThrow('PRODAT_OBJECT_APPLICATION_PLAN_MISMATCH');expect(boundary.graph).not.toHaveBeenCalled()
 })
})
describe('an object without a direction',()=>{
 beforeAll(()=>{products=['L917','6109']});afterAll(()=>{products=['L917','L917']})
 it('stops the whole message before a plan is saved',async()=>{
  await expect(approve(params())).rejects.toThrow('Riktningen måste avgöras');expect(boundary.graph).not.toHaveBeenCalled();expect(writes).toEqual([])
 })
})


// r4456: NY.31. Both objects passed the ordinary source validation in beforeEach.
describe('register review in a resumable batch', () => {
 beforeAll(() => { secondRegisterCode = '999' })
 afterAll(() => { secondRegisterCode = '222' })

 it('keeps A’s own investigation when B fails and the same actor resumes only B', async () => {
  const request = params()
  const reviewed = { ...request, note: 'Kontroll med nätägare, ärende 549', registerMeanings: { '999': 'Lokal mätserie' } }
  await expect(approve(request)).rejects.toThrow('PRODAT_REGISTER_INVESTIGATION_REQUIRED')
  await expect(approve({ ...reviewed, companyId: ownerId(71) })).rejects.toThrow('TENANT_CONTEXT_MISMATCH')
  await expect(approve({ ...reviewed, actorUserId: ownerId(72) })).rejects.toThrow('current_actor')
  expect(writes).toEqual([])
  expect(boundary.graph).not.toHaveBeenCalled()

  failB = true
  await expect(approve(reviewed)).rejects.toThrow('B deliberately failed')
  expect(stored.company_id).toBe(request.companyId)
  expect(stored.ediel_message_id).toBe(message.id)
  const evidence = structuredClone(stored.review_decision?.registerCodeInvestigations)
  expect(evidence).toMatchObject([{ objectId: 'A', identityAgency: '89', registerIndex: '2', code: '999',
   actorUserId: request.actorUserId, reviewedAt: expect.any(String), reason: reviewed.note, meaning: reviewed.registerMeanings['999'] }])
  expect(batch()?.receipts).toMatchObject([{ result: { customer_id: 'customer-A', metering_point_id: 'meter-A' } }])
  await expect(approve({ ...request, actorUserId: ownerId(72) })).rejects.toThrow('PRODAT_OBJECT_APPLICATION_ACTOR_MISMATCH')

  failB = false
  const completed = await approve(request)
  expect(completed.status).toBe('applied')
  expect(completed.review_decision?.registerCodeInvestigations).toEqual(evidence)
  expect(boundary.graph.mock.calls.map(([command]) => command.metering_point.meter_point_id)).toEqual(['A', 'B', 'B'])
  expect((await approve(request)).review_decision?.registerCodeInvestigations).toEqual(evidence)
  expect(boundary.graph).toHaveBeenCalledTimes(3)
 })
})

// r4456: GR.15, 258. Only the identity and physical line order own these quantities.
describe('12.8 Z04 with a repeated register index', () => {
 beforeAll(() => { secondIndex = '1' })
 afterAll(() => { secondIndex = '2' })

 it('stages and applies both accepted points in physical order without changing a saved decision', async () => {
  const request = params()
  const original = message.raw_payload
  expect(original).toContain("LIN+2++A:::89+1:1'")
  await createOrUpdateInboundProdatCase({message, actorUserId: request.actorUserId})
  expect((await approve(request)).status).toBe('applied')
  expect(boundary.graph.mock.calls.map(([c]) => c.application.payload_snapshot.prodatRegisters.map(
    (r: {annualConsumption:string}) => r.annualConsumption))).toEqual([['10','20'],['30']])
  const saved = structuredClone(stored.review_decision)
  await approve(request)
  expect(stored.review_decision).toEqual(saved)
  expect(boundary.graph).toHaveBeenCalledTimes(2)
  expect(message.raw_payload).toBe(original)
 })

 it.each([2, 102, 202])('keeps the staged Z04 bound to company %s', async n => {
  const companyId = ownerId(n)
  message = {...message, company_id:companyId, id:ownerId(n + 10)}
  stored = {...stored, company_id:companyId, ediel_message_id:message.id}
  const input = {actorUserId:ownerId(n + 20), message}
  const staged = await createOrUpdateInboundProdatCase(input)
  expect(staged).toMatchObject({company_id:companyId, ediel_message_id:message.id, status:'pending_review'})
  const saved = structuredClone(stored)
  await expect(createOrUpdateInboundProdatCase({...input, message:{...message,company_id:ownerId(n + 1)}}))
   .rejects.toThrow('TENANT_CONTEXT_MISMATCH')
  expect(stored).toEqual(saved)
 })

 it('rejects a foreign point and agency before writes', async () => {
  for (const extra of [{meteringPointId:'FOREIGN'}, {identityAgency:'9'}]) {
   const request = params()
   Object.assign(request.objectDecisions[0],extra)
   await expect(approve(request)).rejects.toThrow('PRODAT_OBJECT_DECISION_REQUIRED')
  }
  expect(writes).toEqual([])
  expect(boundary.graph).not.toHaveBeenCalled()
 })
})
