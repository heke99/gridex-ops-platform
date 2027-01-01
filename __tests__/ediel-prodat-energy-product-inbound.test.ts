// masterplan: P-02, AT-P-02
// masterplan: SC-028
import {beforeEach,it,expect,vi} from 'vitest'
import {characteristic} from './fixtures/prodat-register'
import {guideOrderedFixtureRaw as raw} from './helpers/prodatGuideOrderedFixture'
import {source,z10,head,own} from './fixtures/prodat-identity'
import type {EdielMessageRow} from '@/lib/ediel/types'
const state=vi.hoisted(()=>({message:{} as EdielMessageRow, effects:[] as string[], drafts:[] as Record<string,unknown>[], events:[] as Record<string,unknown>[], inject:false,registryFailure:false}))
// Bolagets egna fakta (SIM-12) hör inte till det här provet. De prövas i ediel-prodat-sender-runtime.test.ts och ediel-prodat-received-own-facts.test.ts.
vi.mock('@/lib/ediel/prodat/receivedOwnFacts',()=>({ repliedOutsideEdiel: async () => false, receivedOwnFactIssues:async()=>[]}))
// The task for lines without an answer has its own tests against the whole database (r4456-prodat-blandat).
// Exemplens ombud i UNB är registrerat för den juridiska avsändaren. Kravet prövas i ediel-prodat-sender-transport.test.ts.
vi.mock('@/lib/ediel/prodat/receivedSenderTransport',async original=>({...await original<typeof import('@/lib/ediel/prodat/receivedSenderTransport')>(),receivedSenderTransportIssues:async()=>[],reviewMissingSenderTransport:async()=>undefined}))
vi.mock('@/lib/ediel/flows/prodatAnswerReview',()=>({recordAnswerReview:async()=>undefined}))
vi.mock('@/lib/ediel/rulebook/canonicalRulePackRegistry',async original=>({...await original<Record<string,unknown>>(),resolveCanonicalRulePack:async()=>{if(state.registryFailure)throw Error('Injected registry failure');return (await import('./helpers/prodatInboundSourceFixture')).prodatFixtureRegistryResolution}}))
vi.mock('@/lib/ediel/mailReadiness',()=>({assertEdielSmtpReadiness:()=>({from:'fixture@example.invalid',host:'smtp.example.invalid',port:465})}))
vi.mock('@/lib/supabase/service',async()=>({supabaseService:(await import('./helpers/prodatInboundSourceFixture')).prodatFixtureSourceDatabase}))
vi.mock('@/lib/ediel/db',()=>({getEdielMessageById:async()=>state.message,createEdielMessageEvent:async(p:Record<string,unknown>)=>{state.events.push(p)},updateEdielMessageStatus:async(p:{status:string;parsedPayload?:Record<string,unknown>;validationReport?:Record<string,unknown>})=>{state.message={...state.message,status:p.status,parsed_payload:p.parsedPayload??state.message.parsed_payload,validation_report:p.validationReport??state.message.validation_report} as EdielMessageRow;return state.message},linkEdielMessage:async()=>{state.effects.push('link')},listAckMessagesForSource:async()=>[],getEdielRouteProfileByCommunicationRouteId:async()=>null,listEdielMessagesByIds:async()=>[]}))
vi.mock('@/lib/ediel/core/tenantResolver',()=>({resolveInboundTenantForMessage:async()=>({status:'tenant_resolved',message:state.message,companyId:state.message.company_id,evidence:{companyId:state.message.company_id}})}))
vi.mock('@/lib/ediel/core/kernel',()=>({createCanonicalAckMessage:async(p:{ackFamily:string;sourceMessage:EdielMessageRow;draft:Record<string,unknown>})=>{state.drafts.push(p.draft);return (await import('./helpers/prodatInboundSourceFixture')).prodatFixtureAckResult(p)}}))
vi.mock('@/lib/ediel/actorTestingEngine',()=>({syncActorTestingForMessage:async()=>{state.effects.push('actor-auto');return null}}))
vi.mock('@/lib/ediel/inbound/inboundFacilityRecognition',()=>({recognizeInboundFacilityData:async()=>{state.effects.push('facility');return null}}))
vi.mock('@/lib/ediel/matching',()=>({matchMeteringPointForEdielMessage:async()=>null,matchSiteAndCustomerForMeteringPoint:async()=>null,findMatchingSupplierSwitchRequest:async()=>null}))
vi.mock('@/lib/ediel/inboundCases',()=>({createOrUpdateInboundProdatCase:async()=>{state.effects.push('case');return null}}))
vi.mock('@/lib/onboarding/inboundEdielLinking',()=>({applyInboundProdatZ02ToCustomerInfoRequest:async()=>{state.effects.push('z02');return null},applyInboundProdatZ14ToMeteringPermission:async()=>{state.effects.push('z14');return null}}))
vi.mock('@/lib/ediel/flows/inboundBusinessStateMachine',()=>({applyInboundBusinessStateMachine:async()=>{state.effects.push('business');return null}}))
vi.mock('@/lib/ediel/operationalVerification',()=>({buildSafeMasterdataProposal:async()=>[{field:'synthetic',reviewRequired:true}]}))
vi.mock('@/lib/ediel/orchestrator/edielProcessingPipeline',()=>({analyzeEdielProcessingPipeline:async()=>null}))
vi.mock('@/lib/ediel/core/messageBuilder',async importOriginal=>(await import('./helpers/p16bHold')).captureP16bPreflight(importOriginal))
vi.mock('@/lib/inbound-mail/edielMailboxPoller',()=>({runInboundEdielMailEngine:async()=>null}))
import {processInboundEdielMessage} from '@/lib/ediel/flows/inboundProcessing'
import {expectOwnReferencePair,p16bBlockedAperaks} from './helpers/p16bHold'
import {withProdatFixtureInsertContext} from './helpers/prodatInboundSourceFixture'

import {permissionMessage} from './fixtures/prodat-energy-product'
beforeEach(()=>{p16bBlockedAperaks.length=0;state.effects=[];state.drafts=[];state.events=[];state.registryFailure=false})
const run=(message:EdielMessageRow,agt=true)=>{state.message=withProdatFixtureInsertContext({...message,status:'received',parsed_payload:agt?{fileEngine:{mode:'agt'}}:{}} as EdielMessageRow);return processInboundEdielMessage({actorUserId:'00000000-0000-4000-8000-000000000002',edielMessageId:message.id})}
for(const code of ['Z13','Z14'])for(const energy of [null,'INVALID','8716867000030'])it(`persists own ${code}/${energy} diagnosis and enforces full96A response grammar`,async()=>{
 await run(permissionMessage(code,'S17',energy),energy!=='8716867000030')
 const erc=energy===null?'41':energy==='INVALID'?'42':null
 expect(state.message.validation_report).toMatchObject({applicationDecision:erc?'rejected':'accepted',prodatProcessingDisposition:{kind:'continue'},responsePlan:expect.arrayContaining([expect.objectContaining({family:'APERAK',outcome:erc?'negative':'positive'})])})
 const report=JSON.parse(JSON.stringify(state.message.validation_report)) as {responsePlan:{family:string;applicationErrors?:{fieldCode:string;ercCode:string}[]}[]}
 expect(report.responsePlan.find(p=>p.family==='APERAK')?.applicationErrors??[]).toMatchObject(erc?[{fieldCode:'506',ercCode:erc}]:[])
 const wire=state.drafts.map(d=>d.rawPayload).join('')
 const aperaks=state.drafts.filter(d=>d.messageFamily==='APERAK').map(d=>String(d.rawPayload))
 if(code==='Z13'){
  // Z13 has no own object id: the actual nullable LIN/LI scope renders in D.96A.
  expect(aperaks.length).toBeGreaterThan(0);expect(aperaks.join('')).not.toContain('RFF+Z07')
  if(!erc)expect(aperaks.join('')).toContain('ERC+100::260')
  else for(const raw of aperaks){expect(raw).toContain(`ERC+${erc}::260`);expect(raw).toContain('FTX+AAO++506::260');expect(raw).toContain('RFF+LI:CASE?:A?+B??C');expect(raw).not.toContain('ERC+100')}
 }else if(erc){
  // Z14 own object id and LI share the ERC (P16B resolved): rendered E2SE6A pair.
  expectOwnReferencePair(aperaks);for(const raw of aperaks){expect(raw).toContain(`ERC+${erc}::260`);expect(raw).toContain('FTX+AAO++506::260')}
 }else{
  // A Z14 positive needs the native permission effect, which the declared unit
  // port does not apply: the object awaits review and no positive is minted.
  expect(aperaks).toEqual([]);expect(p16bBlockedAperaks).toEqual([])
  expect(state.events.some(event=>String(event.message).includes('inväntar granskning'))).toBe(true)
 }
 if(erc){
  expect(report.responsePlan.find(p=>p.family==='APERAK')?.applicationErrors).toMatchObject([{fieldCode:'506',ercCode:erc,lineItemReference:'CASE:A+B?C'}])
  expect(state.effects).not.toContain('business');expect(state.effects).not.toContain('z14');expect(wire).not.toContain('CACHED-UNRELATED')
 }
})
it('false extra506 persists no negative or hold and preserves raw evidence through staging',async()=>{
 const wire=raw([...head(),...own('1','735123456789012345','CASE'),...characteristic('Z14','INVALID',4)],'Z01')
 await run(source(wire),false);expect(state.message.raw_payload).toBe(wire);expect(state.message.validation_report).toMatchObject({applicationDecision:'accepted',prodatProcessingDisposition:{kind:'continue'}})
 expect(state.drafts.length).toBeGreaterThan(0);expect(state.drafts.every(d=>d.messageFamily==='CONTRL')).toBe(true)
 expect(state.effects).toContain('business');expect(state.effects).not.toContain('facility')
})
it('independent own fourth242 diagnosis survives false506 while full96A holds dual references',async()=>{
 const body=z10();body.splice(3,0,['CCI','','Z14'],['CAV',['','','','INVALID','IGNORED']])
 await run(source(raw(body,'Z10'),'Z10'));const wire=state.drafts.map(d=>d.rawPayload).join('')
 const errors=(state.message.validation_report.responsePlan as {applicationErrors?:{fieldCode:string}[]}[]).flatMap(plan=>plan.applicationErrors??[])
 expect(errors).toContainEqual(expect.objectContaining({fieldCode:'242',ercCode:'42'}));expect(errors.some(error=>error.fieldCode==='506')).toBe(false)
 expectOwnReferencePair(state.drafts.filter(d=>d.messageFamily==='APERAK').map(d=>String(d.rawPayload)))
 expect(state.events.some(event=>String(event.message).includes('UNSM_MESSAGE_STRUCTURE_INVALID'))).toBe(false)
 expect(wire).toContain('ERC+42::260');expect(wire).not.toContain('ERC+100::260');expect(state.message.validation_report.prodatProcessingDisposition).toMatchObject({kind:'continue'})
})
it('AGT without an attached run cannot take the ordinary Z01 business path',async()=>{
 const wire=raw([...head(),...own('1','735123456789012345','CASE'),...characteristic('Z14','INVALID',4)],'Z01')
 await run(source(wire))
 expect(state.message.raw_payload).toBe(wire)
 expect(state.effects).toEqual(['actor-auto'])
 expect(state.drafts.map(d=>d.messageFamily)).toEqual(['CONTRL'])
 expect(state.events).toContainEqual(expect.objectContaining({eventStatus:'warning',
   payload:expect.objectContaining({actorTestingGlobalHook:true,reviewRequired:true,authorizesBusinessEffects:false})}))
})
