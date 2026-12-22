import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { POST } from '@/app/api/ediel/regulated-supply-sources/scope/route'
import { reviewLastResort, type LastResortCase } from '@/lib/ediel/rulebook/lastResort'
import { applyInboundBusinessStateMachine } from '@/lib/ediel/flows/inboundBusinessStateMachine'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { startAssignedSupplyInformation } from '@/lib/customer-notifications/assignedSupplyInformation'

const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), event: vi.fn(), workflow: vi.fn(), notification: vi.fn(), access:vi.fn() }))
vi.mock('@/lib/admin/apiGuards',()=>({requireAdminApiAccess:io.access}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: io.from } }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: io.event }))
vi.mock('@/lib/website/customerApplicationWorkflowBridge', () => ({ transitionCorrelatedCustomerApplicationWorkflow: io.workflow }))
vi.mock('@/lib/customer-notifications/notificationOrchestrator', () => ({ enqueueCustomerLifecycleNotification: io.notification }))
const uuid=(n:number)=>'aaaa0000-0000-4111-8111-00000000000'+n
const companyId=uuid(1),userId=uuid(2), day='2027-07-01'
const selector={environment:'production',kind:'assigned_supply',contractId:uuid(3),meteringPointId:uuid(4),identityAgency:'9',bilateralAgreementId:uuid(5),startAt:'2027-07-01T00:00:00+02:00'}
const request=(body:unknown)=>POST(new NextRequest('http://localhost/api/ediel/regulated-supply-sources/scope',{method:'POST',body:JSON.stringify(body)}))
beforeEach(()=>{
  vi.clearAllMocks()
  io.access.mockResolvedValue({guard:{companyId,userId}})
  io.event.mockResolvedValue(undefined)
  io.workflow.mockResolvedValue(undefined)
  io.notification.mockResolvedValue({status:'queued'})
})
const response=(patch:Record<string,unknown>)=>({data:{companyId,status:'scoped',scopeHash:'a'.repeat(64),missing:[],scope:{...selector,companyId,startAt:'2027-06-30T22:00:00+00:00',consumptionSupplyPeriodId:null,...patch}},error:null})
it('Sak.S06 source route uses signed in company, rejects client authority and accepts equivalent UTC',async()=>{
 io.rpc.mockResolvedValueOnce(response({}))
 expect((await request({...selector,companyId:uuid(6)})).status).toBe(400)
 expect((await request({...selector,publications:[]})).status).toBe(400)
 expect((await request(selector)).status).toBe(200)
 expect(io.rpc).toHaveBeenCalledExactlyOnceWith('ediel_regulated_supply_ground_scope_v1',{p_company_id:companyId,p_actor_user_id:userId,p_selector:selector})
})
it.each([{companyId:uuid(6)},{meteringPointId:uuid(6)},{environment:'test'},{contractId:uuid(6)},{kind:'production_receipt_obligation'},
 {bilateralAgreementId:uuid(6)},{identityAgency:'89'},{startAt:'2027-06-30T22:01:00+00:00'},{consumptionSupplyPeriodId:uuid(6)}])('Sak.S06 rejects mismatched scope %j',async patch=>{
 io.rpc.mockResolvedValueOnce(response(patch))
 const result=await request(selector)
 expect(result.status).toBe(403)
})
const evidence={tenant:companyId,environment:'live' as const,from:day,untilExclusive:'2028-07-01',reviewed:true,operator:'network',area:'area-1'}
const link={...evidence,point:selector.meteringPointId,grid:'ABC',reference:'map-v2'}
const publication={...evidence,reference:'published-v2',organisation:'supplier',ediel:'12345',source:'https://dso.example.test',publishedOn:'2027-06-28',retrievedOn:day}
const snapshot:LastResortCase={tenant:companyId,environment:'live',eventId:'case',day,reviewedOn:day,point:link.point,grid:link.grid,party:'party',proof:'receipt',direction:'withdrawal',forecastKwh:'100000',event:{kind:'takeover',section:26,notifyingOperator:'network'},links:[link],publications:[publication]}
it.each([26,27] as const)('B05 J06 section %i retains notification and balance day even above threshold or without forecast',section=>{
 for(const direction of ['withdrawal','injection'] as const) for(const forecastKwh of ['100001',null]){
  expect(reviewLastResort({...snapshot,event:{kind:'takeover',section,notifyingOperator:link.operator},direction,forecastKwh})).toMatchObject({
    rule:'J06',route:'manual',status:'takeover_review',section,balanceFrom:day,inform:direction==='withdrawal'?'user':'producer',urgency:'as_soon_as_possible',marketMessage:null})
 }
})
it('J08 Sak.S06 application environment needs explicit translation and historic evidence',()=>{
 expect(reviewLastResort({...snapshot,environment:selector.environment} as LastResortCase)).toMatchObject({status:'urgent_review',supplier:null})
 expect(reviewLastResort({...snapshot,links:[{...link,from:'2026-07-01',untilExclusive:day},link],publications:[{...publication,tenant:'other'},publication]})).toMatchObject({supplier:{publication:'published-v2',mapping:'map-v2',organisation:'supplier',ediel:'12345'}})
})
it.each([{links:[]},{publications:[]},{publications:[publication,{...publication,reference:'competing',organisation:'other',ediel:'54321'}]},{publications:[{...publication,reviewed:false}]},{publications:[{...publication,publishedOn:'2027-07-02'}]},{links:[link,{...link,area:'other'}]}])('G19 R23 ambiguous or absent evidence %#: urgent manual review',patch=>{
 expect(reviewLastResort({...snapshot,...patch})).toEqual({status:'urgent_review',supplier:null,route:'manual',marketMessage:null})
})
it('B05 J06 old assignment plan skips July and produces no customer contact',async()=>{
 expect(await startAssignedSupplyInformation({companyId,customerId:uuid(7),sourceMessageId:uuid(8),assignedAt:selector.startAt})).toEqual({notice:'skipped',schedule:'not_applicable',skippedReason:'rule_not_valid'})
 expect(io.notification).not.toHaveBeenCalled()
 expect(io.rpc).not.toHaveBeenCalled()
})
// Från 2027-07-01 får Z04A en uppgift för en person. Z04D väljs inte på analogi (B.INM).
const noticeTask=['gridex_last_resort_notice_task_v1',{p_company_id:companyId,p_message_id:uuid(8)}]
it.each(['A','D'])('G19 source hold for Z04%s reaches manual review without assignment',async subtype=>{
 io.rpc.mockResolvedValueOnce({data:{applied:false,reason:'regulated_supply_authentic_ground_required'},error:null}).mockResolvedValue({data:'created',error:null})
 const message: EdielMessageRow={...structuralOwnerSource('Z04'),id:uuid(8),company_id:companyId,customer_id:uuid(7),direction:'inbound',environment:'test',message_family:'PRODAT',message_code:'Z04',message_version:'E2SE6A',application_reference:'23-DDQ-PRODAT',message_received_at:'2027-07-02T10:00:00Z',raw_payload:null,parsed_payload:{subtype,bilateralCapabilityVerified:true}}
 expect(await applyInboundBusinessStateMachine({actorUserId:userId,message})).toMatchObject({outcome:'manual_review_required',reviewRequired:true,updated:[]})
 expect(io.rpc.mock.calls).toEqual([['ediel_apply_supply_source_v1',{p_company_id:companyId,p_actor_user_id:userId,p_source_message_id:message.id}],...(subtype==='A'?[noticeTask]:[])])
 expect(io.workflow).toHaveBeenCalledWith(expect.objectContaining({state:'manual_review',companyId}))
 expect(io.notification).not.toHaveBeenCalled()
})
it.each(['A','D'])('B05 J06 July Z04%s consumer records existing source outcomes, gives a person the takeover notice and queues no customer contact',async subtype=>{
 const effectReceiptId=uuid(9)
 io.rpc.mockResolvedValueOnce({data:{applied:true,reason:null,idempotent:false,periods:[{id:'period',status:'active'}],commits:[],
  partition:[{object:{messageIndex:0,messageReference:'msg',objectId:'point',identityAgency:'9',registers:[{lineIndex:0,segmentIndex:7,lineNumber:'1',registerIndex:null,registerPosition:1}]},
   disposition:'applied',effectReceiptId,effectFactsHash:'a'.repeat(64)}],effectReceiptIds:[effectReceiptId],fullyApplied:true,reviewRequired:false},error:null}).mockResolvedValue({data:'created',error:null})
 const message: EdielMessageRow={...structuralOwnerSource('Z04'),id:uuid(8),company_id:companyId,customer_id:uuid(7),direction:'inbound',environment:'test',message_family:'PRODAT',message_code:'Z04',message_version:'E2SE6A',application_reference:'23-DDQ-PRODAT',message_received_at:'2027-07-02T10:00:00Z',raw_payload:null,parsed_payload:{subtype,bilateralCapabilityVerified:true}}
 expect(await applyInboundBusinessStateMachine({actorUserId:userId,message})).toMatchObject({
  outcome:subtype==='A'?'assigned_supply_started':'mandatory_purchase_supply_started',reviewRequired:false,updated:['customer_supply_periods']})
 expect(io.rpc.mock.calls).toEqual([['ediel_apply_supply_source_v1',{p_company_id:companyId,p_actor_user_id:userId,p_source_message_id:message.id}],...(subtype==='A'?[noticeTask]:[])])
 expect(io.notification).not.toHaveBeenCalled()
 expect(io.from).not.toHaveBeenCalled()
})
