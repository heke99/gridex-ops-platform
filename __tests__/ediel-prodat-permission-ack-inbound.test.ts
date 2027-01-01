import * as outbox from '@/lib/ediel/outbox/createOutboxItem'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import {expectOwnReferencePair} from './helpers/p16bHold'
import {createHash} from 'node:crypto'
import {beforeEach,it,expect,vi} from 'vitest'
import type {EdielMessageRow} from '@/lib/ediel/types'
const state=vi.hoisted(()=>({message:{} as EdielMessageRow, effects:[] as string[], drafts:[] as Record<string,unknown>[], events:[] as Record<string,unknown>[], retain:false,inject:false,registryFailure:false,sourceReceiptFailure:false}))
// Bolagets egna fakta (SIM-12) hör inte till det här provet. De prövas i ediel-prodat-sender-runtime.test.ts och ediel-prodat-received-own-facts.test.ts.
vi.mock('@/lib/ediel/prodat/receivedOwnFacts',()=>({ repliedOutsideEdiel: async () => false, receivedOwnFactIssues:async()=>[]}))
// The task for lines without an answer has its own tests against the whole database (r4456-prodat-blandat).
// Exemplens ombud i UNB är registrerat för den juridiska avsändaren. Kravet prövas i ediel-prodat-sender-transport.test.ts.
vi.mock('@/lib/ediel/prodat/receivedSenderTransport',async original=>({...await original<typeof import('@/lib/ediel/prodat/receivedSenderTransport')>(),receivedSenderTransportIssues:async()=>[],reviewMissingSenderTransport:async()=>undefined}))
vi.mock('@/lib/ediel/flows/prodatAnswerReview',()=>({recordAnswerReview:async()=>undefined}))
vi.mock('@/lib/ediel/rulebook/canonicalRulePackRegistry',async importOriginal=>({...await importOriginal<Record<string,unknown>>(),resolveCanonicalRulePack:async()=>{if(state.registryFailure)throw Error('Injected registry failure');return (await import('./helpers/prodatInboundSourceFixture')).prodatFixtureRegistryResolution}}))
vi.mock('@/lib/ediel/mailReadiness',()=>({assertEdielSmtpReadiness:()=>({from:'fixture@example.invalid',host:'smtp.example.invalid',port:465})}))
vi.mock('@/lib/supabase/service',async()=>({supabaseService:{from:(await import('./helpers/prodatInboundSourceFixture')).prodatFixtureSourceDatabase.from,rpc:(name:string,args:Record<string,unknown>)=>{
 // Declared prospective external owner transport only. Actual producers and
 // branded receipt checks run; this model is no native qualification proof.
 if(name==='gridex_record_prodat_source_validation_v6'){
  expect(args).toMatchObject({p_company_id:state.message.company_id,p_environment:state.message.environment,p_source_message_id:state.message.id,
   p_source_payload_hash:createHash('sha256').update(state.message.raw_payload!).digest('hex')})
  if(state.sourceReceiptFailure){const r=Promise.resolve({data:null,error:{message:'declared_current_source_receipt_failure'}});return Object.assign(r,{abortSignal:()=>r})}
 }
 if(state.retain && name==="gridex_read_outbound_acks_for_source_v2" && args.p_ack_family==="CONTRL" && state.drafts.length){
  const draft=state.drafts[0]
  const message=prodatFixtureAckResult({sourceMessage:state.message,ackFamily:"CONTRL",draft})
  const payloadHash=createHash("sha256").update(String(message.raw_payload)).digest("hex")
  return prodatFixtureSourceRpc(name,args).then(({data,error})=>({error,data:{...data as Record<string,unknown>,originals:[{status:"qualified",message,payloadHash}]}}))
 }
 return prodatFixtureSourceRpc(name,args)
}}}))
vi.mock('@/lib/ediel/db',()=>({getEdielMessageById:async()=>state.message,createEdielMessageEvent:async(p:Record<string,unknown>)=>{state.events.push(p)},updateEdielMessageStatus:async(p:{status:string;parsedPayload?:Record<string,unknown>;validationReport?:Record<string,unknown>})=>{state.message={...state.message,status:p.status,parsed_payload:p.parsedPayload??state.message.parsed_payload,validation_report:p.validationReport?JSON.parse(JSON.stringify(p.validationReport)):state.message.validation_report} as EdielMessageRow;return state.message},linkEdielMessage:async()=>{state.effects.push('link')},listAckMessagesForSource:async()=>[],getEdielRouteProfileByCommunicationRouteId:async()=>null,listEdielMessagesByIds:async()=>[]}))
vi.mock('@/lib/ediel/core/tenantResolver',()=>({resolveInboundTenantForMessage:async()=>({status:'tenant_resolved',companyId:state.message.company_id,message:state.message,evidence:{companyId:state.message.company_id}})}))
vi.mock('@/lib/ediel/core/kernel',()=>({createCanonicalAckMessage:async(p:{ackFamily:string;sourceMessage:EdielMessageRow;draft:Record<string,unknown>})=>{state.drafts.push(p.draft);return (await import('./helpers/prodatInboundSourceFixture')).prodatFixtureAckResult(p)}}))
vi.mock('@/lib/ediel/actorTestingEngine',()=>({syncActorTestingForMessage:async()=>{state.effects.push('actor-auto');return null}}))
vi.mock('@/lib/ediel/inbound/inboundFacilityRecognition',()=>({recognizeInboundFacilityData:async()=>{state.effects.push('facility');return null}}))
vi.mock('@/lib/ediel/matching',()=>({matchMeteringPointForEdielMessage:async()=>null,matchSiteAndCustomerForMeteringPoint:async()=>null,findMatchingSupplierSwitchRequest:async()=>null}))
vi.mock('@/lib/ediel/inboundCases',()=>({createOrUpdateInboundProdatCase:async()=>{state.effects.push('case');return null}}))
vi.mock('@/lib/onboarding/inboundEdielLinking',()=>({applyInboundProdatZ02ToCustomerInfoRequest:async()=>{state.effects.push('z02');return null},applyInboundProdatZ14ToMeteringPermission:async()=>{state.effects.push('z14');return null}}))
vi.mock('@/lib/ediel/flows/inboundBusinessStateMachine',()=>({applyInboundBusinessStateMachine:async()=>{state.effects.push('business');return null}}))
vi.mock('@/lib/ediel/operationalVerification',()=>({buildSafeMasterdataProposal:async()=>[{field:'synthetic',reviewRequired:true}]}))
vi.mock('@/lib/ediel/orchestrator/edielProcessingPipeline',()=>({analyzeEdielProcessingPipeline:async()=>null}))
vi.mock('@/lib/inbound-mail/edielMailboxPoller',()=>({runInboundEdielMailEngine:async()=>null}))
import {processInboundEdielMessage} from '@/lib/ediel/flows/inboundProcessing'
import {PRODAT_FIXTURE_COMPANY,prodatFixtureAckResult,prodatFixtureSourceRpc,withProdatFixtureInsertContext} from './helpers/prodatInboundSourceFixture'

import {permissionAckMessage as message,permissionAckObject as object,alphabets,characteristic} from './fixtures/prodat-permission-ack'
import type {EdielAperakApplicationError} from '@/lib/ediel/ack'
beforeEach(()=>{state.retain=false;state.effects=[];state.drafts=[];state.events=[];state.registryFailure=false;state.sourceReceiptFailure=false})
const run=(message:EdielMessageRow,agt=true)=>{state.message=withProdatFixtureInsertContext({...message,status:'received',parsed_payload:agt?{fileEngine:{mode:'agt'}}:{}} as EdielMessageRow);return processInboundEdielMessage({actorUserId:'00000000-0000-4000-8000-000000000002',edielMessageId:message.id})}
for(const a of alphabets)for(const [code,status,end,field] of [['Z14',"x:+",null,'322'],['Z15','A74',"x:+",'324'],['Z18',null,'X99','324']] as const)it(`persist/reload own field diagnosis and hold conflicting dual reference ${code}/${a.join('')}`,async()=>{
 const m=message(code,'S17',status,end,a);await run(m)
 const report=JSON.parse(JSON.stringify(state.message.validation_report)) as {responsePlan:{family:string;applicationErrors?:EdielAperakApplicationError[]}[]}
 const errors=report.responsePlan.flatMap(p=>p.applicationErrors??[]).filter(e=>e.fieldCode===field)
 expect(errors).toMatchObject([{ercCode:'42',fieldCode:field,prodatOccurrence:{lineIndex:0},prodatFieldDiagnostic:{kind:'field',fieldNumber:field},prodatAperakText:{kind:'ready'}}])
 // P16B resolved: the Swedish E2SE6A reply carries both original Z07 and LI
 // in one ERC; the typed own diagnosis reaches the wire.
 const aperaks=state.drafts.filter(d=>d.messageFamily==='APERAK').map(d=>String(d.rawPayload))
 expectOwnReferencePair(aperaks);expect(aperaks.join('')).toContain(`FTX+AAO++${field}::260`)
 expect(state.events.some(e=>String(e.message).includes('UNSM_MESSAGE_STRUCTURE_INVALID'))).toBe(false)
 expect(state.message.raw_payload).toBe(m.raw_payload);expect(state.message.validation_report).toMatchObject({applicationDecision:'rejected'})
})
for(const [code,reason,status,end] of [['Z14','Z96','A76',null],['Z15','Z24','A74','E37'],['Z18','S17',null,'E37']] as const)it(`persisted positive ${code}/${reason}/${end}`,async()=>{
 await run(message(code,reason,status,end),false);expect(state.message.validation_report).toMatchObject({applicationDecision:'accepted',prodatProcessingDisposition:{kind:'continue'}})
 // Z14/Z15 positives need the native permission effect, which the declared
 // unit port does not apply; Z18 sends its dual-reference ERC100 (P16B resolved).
 const aperaks=state.drafts.filter(d=>d.messageFamily==='APERAK').map(d=>String(d.rawPayload))
 if(code==='Z18'){expectOwnReferencePair(aperaks);expect(aperaks.join('')).toContain('ERC+100::260')}
 else{expect(aperaks).toEqual([]);expect(state.events.some(e=>String(e.message).includes('inväntar granskning'))).toBe(true)}
})
it('false322/324 remains accepted through stored response and raw evidence',async()=>{
 const body=object('Z13'),refs=body.findIndex(segment=>segment[0]==='RFF')
 const m=message('Z13','S17',null,null,alphabets[0],[...body.slice(0,refs),...characteristic('Z23','X99'),...characteristic('Z25','X99'),...body.slice(refs)]);await run(m,false)
 expect(state.message.raw_payload).toBe(m.raw_payload);expect(state.message.validation_report).toMatchObject({applicationDecision:'accepted',prodatProcessingDisposition:{kind:'continue'}})
 expect(state.drafts.map(d=>d.rawPayload).join('')).toContain('ERC+100::260')
})
it('oversize status is rejected by actual directory before application ACK and business',async()=>{
 const m=message('Z15','S17','X99','X'.repeat(80));await run(m)
 expect(state.message.raw_payload).toBe(m.raw_payload)
 expect(state.message.validation_report).toMatchObject({applicationDecision:'not_applicable',responsePlan:[{family:'CONTRL',outcome:'negative'}]})
 expect(state.drafts.filter(d=>d.messageFamily==='APERAK')).toEqual([])
 expect(state.effects).not.toContain('business');expect(state.effects).not.toContain('facility');expect(state.effects).not.toContain('z14')
 expect(JSON.stringify(state.message.validation_report)).toContain('UNSM_ELEMENT_LENGTH_INVALID')
})

it('missing prospective canonical receipt denies application ACK and business while retaining separate syntax ACK',async()=>{
 state.sourceReceiptFailure=true
 await expect(run(message('Z14','Z96','A76',null))).rejects.toThrow('prodat_canonical_source_validation_unconfirmed')
 expect(state.drafts).toHaveLength(1)
 expect(state.drafts[0]).toMatchObject({messageFamily:'CONTRL'})
 expect(state.drafts[0].rawPayload).not.toContain('ERC+')
 expect(state.effects).toEqual([])
})
it.each([false,true])('R14 holds inbound processing with retained CONTRL %s', async (retained) => {
  const parts = object('Z14', 'S17', 'A74', null)
  const li = parts.findIndex(part => part[0] === 'RFF' && part[1]?.[0] === 'LI')
  expect(li).toBeGreaterThan(0)
  parts.splice(li + 1, 0, ['RFF', ['LI', 'SECOND']])
  const source = message('Z14', 'S17', 'A74', null, undefined, parts)
  state.retain = retained
  const writes = vi.spyOn(outbox,"createOutboxItem").mockResolvedValue(null)
  const calls = writes.mock.calls
  try { await run(source) } finally { writes.mockRestore() }
  if (retained) {
    expect(state.drafts).toHaveLength(1)
    expect(calls.map(([p]) => [p.sourceMessageId,p.status,p.message.company_id,p.message.message_family,p.message.raw_payload])).toEqual([[source.id,"prepared",PRODAT_FIXTURE_COMPANY,"CONTRL",state.drafts[0].rawPayload]])
  }
  const indices = tokenizeEdifact(source.raw_payload!).segments.filter(t => t.raw.startsWith('RFF+LI:')).map(t => t.index)
  expect(indices).toHaveLength(2)
  expect(state.message.validation_report).toMatchObject({
    prodatProcessingDisposition: { kind: 'internal_review',
    reasons: expect.arrayContaining([expect.objectContaining({
      sourceRule: 'T.02', reason: 'Repeated LI at segment indices ' + indices.join(','),
    })]), },
  })
  // Empty reads exercise family selection. Retained reads also exercise original reuse.
  expect(state.drafts.length).toBeGreaterThan(0)
  expect(new Set(state.drafts.map(d => d.messageFamily))).toEqual(new Set(["CONTRL"]))
  expect(state.events).toContainEqual(expect.objectContaining({
    eventType: "validated", eventStatus: "warning", edielMessageId: source.id,
    payload: expect.objectContaining({prodatProcessingDisposition: state.message.validation_report?.prodatProcessingDisposition}),
  }))
  expect(state.effects).toEqual([])
})
it('AGT without an attached run cannot approve a permission response through the ordinary Z18 path',async()=>{
 await run(message('Z18','S17',null,'E37'))
 expect(state.message.validation_report).toMatchObject({applicationDecision:'accepted'})
 expect(state.drafts.map(d=>d.messageFamily)).toEqual(['CONTRL'])
 expect(state.effects).toEqual(['actor-auto'])
 expect(state.events).toContainEqual(expect.objectContaining({eventStatus:'warning',
   payload:expect.objectContaining({actorTestingGlobalHook:true,reviewRequired:true,authorizesBusinessEffects:false})}))
})

it.each([['retained',true],['repair',true],['retained',false],['repair',false]] as const)('does not count %s ACKs as created in the gate audit (AGT=%s)',async (kind,agt)=>{
 const original=message('Z18','S17',null,'X99')
 state.retain=true
 const receive=()=>{
  state.message=withProdatFixtureInsertContext({...original,status:'received',parsed_payload:{
    ...(agt?{fileEngine:{mode:'agt'}}:{}),inboundEnvironmentGate:{businessEffects:'suppressed'},
  }} as EdielMessageRow)
  return processInboundEdielMessage({actorUserId:'00000000-0000-4000-8000-000000000002',edielMessageId:original.id})
 }
 const gates=()=>state.events.flatMap(e=>{
  const p=e.payload as Record<string,unknown>
  return p?.inboundEnvironmentGate==='test_environment_store_and_acknowledge_only'?[p.createdAckMessageIds]:[]
 })
 await receive()
 expect(gates()).toEqual([['CONTRL','APERAK']])
 const prepared=await import('@/lib/ediel/ack/prepareSourceAckDraft')
 const writes=vi.spyOn(outbox,'createOutboxItem').mockResolvedValue(null)
 const spy=vi.spyOn(prepared,'prepareSourceAckDraft').mockImplementation(async p=>{
  const draft=state.drafts.find(d=>d.messageFamily===p.ackFamily)!
  const ack=prodatFixtureAckResult({...p,draft})
  return {kind:'existing',message:{...ack,status:kind==='repair'?'draft':'sent'} as EdielMessageRow,queueRepair:kind==='repair'}
 })
 try {
  await receive()
  expect(writes.mock.calls.map(([p])=>p.message.message_family)).toContain('APERAK')
  expect(gates()).toEqual([['CONTRL','APERAK'],[]])
  expect(state.effects).toEqual(agt?['actor-auto','actor-auto']:[])
 } finally {spy.mockRestore();writes.mockRestore()}
})
