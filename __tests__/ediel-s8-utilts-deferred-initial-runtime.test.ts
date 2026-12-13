// ediel-defect: steg 8 (uppskjuten första UTILTS-utvärdering: en utvärdering per anrop)
// A caller may defer the initial UTILTS runtime evaluation of the registry
// decision. The deferred decision runs no runtime, keeps its authorities and
// witness for the one final evaluation in the same invocation, and yields the
// same final decision as the non-deferred path. Nothing is reusable across
// invocations: a copied or reloaded decision has no owner.
import {beforeEach,describe,expect,it,vi} from 'vitest'
import {createHash} from 'node:crypto'
const io=vi.hoisted(()=>({registry:vi.fn(),rpc:vi.fn()}))
vi.mock('@/lib/ediel/rulebook/canonicalRulePackRegistry',()=>({resolveCanonicalRulePack:io.registry}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc:io.rpc}}))
import {finalizeCanonicalUtiltsRuntimeDecision,isDeferredInitialUtiltsDecision,readCanonicalPeriodicReasonAuthority,readCanonicalUtiltsIssuerIdentityAuthority,resolveCanonicalRuntimeDecisionWithRegistry,takeInitialUtiltsRuntime,type CanonicalRuntimeDecision} from '@/lib/ediel/core/runtimeDecision'
import {resetUtiltsRuntimeInvocationCounts,runUtiltsRuntimeForMessage,utiltsRuntimeInvocationCount} from '@/lib/ediel/utiltsEngine'
import {recountEdifactUnt} from './helpers/recountEdifactUnt'
import {energyHandoffMessage} from './helpers/utiltsObservationHandoff'
import {receivedUtiltsOwnerFixture} from './helpers/utiltsCanonicalOwnerIo'

const retainedMessage=()=>receivedUtiltsOwnerFixture(energyHandoffMessage())
beforeEach(()=>{
 resetUtiltsRuntimeInvocationCounts()
 io.registry.mockReset();io.registry.mockImplementation(async()=>({profileKey:'utilts_e66',databaseProfileKey:'UTILTS:E66:E5SE5A:3',messageProfileId:'p',rulePackId:'r',sourceHash:'a'.repeat(64),originalVersion:'25-A-3:r3',originalSnapshot:{rulePack:{id:'r',guide_version:'25-A-3',guide_revision:'3'},messageProfile:{id:'p',profile_key:'UTILTS:E66:E5SE5A:3'},guideSources:[]}}))
})
async function initialFor(message:ReturnType<typeof energyHandoffMessage>,defer:boolean){
 io.rpc.mockResolvedValue({data:{version:1,companyId:message.company_id,environment:message.environment,sourceMessageId:message.id,
  sourcePayloadHash:createHash('sha256').update(message.raw_payload!).digest('hex'),status:'qualified',authorityVersionId:'10000000-0000-4000-8000-000000000001',namespaceEpoch:'1',messageReferenceCollision:false,transactionReferenceCollisions:[],holdReason:null},error:null})
 return resolveCanonicalRuntimeDecisionWithRegistry(message,{},{deferInitialUtiltsRuntime:defer})
}
function finalEvaluation(message:ReturnType<typeof energyHandoffMessage>,initialDecision:CanonicalRuntimeDecision){
 return runUtiltsRuntimeForMessage(message,{canonicalPolicy:initialDecision.policy!,
  issuerIdentityAuthority:readCanonicalUtiltsIssuerIdentityAuthority({decision:initialDecision,message})??undefined,
  periodicReasonAuthority:readCanonicalPeriodicReasonAuthority({decision:initialDecision,message})??undefined})
}
/** The final decision without the trace lines that name the evaluation order;
 * the policy source rule is kept once (the initial pass no longer repeats it). */
const comparable=(decision:CanonicalRuntimeDecision)=>{
 const omit=(value:object)=>Object.fromEntries(Object.entries(value).filter(([key])=>key!=='decisionTrace'&&key!=='sourceRules'))
 return {...omit(decision),sourceRules:[...new Set(decision.sourceRules)].sort(),validationReport:omit(decision.validationReport)}
}

describe('steg 8 PR-D: deferred initial UTILTS runtime evaluation',()=>{
 it('runs no UTILTS runtime, keeps the witness and authorities, and is marked deferred',async()=>{
  const message=retainedMessage(),initialDecision=await initialFor(message,true)
  expect(utiltsRuntimeInvocationCount(message.id)).toBe(0)
  expect(isDeferredInitialUtiltsDecision(initialDecision)).toBe(true)
  expect(initialDecision.policy?.family).toBe('UTILTS')
  expect(initialDecision.validationReport.rulePackEvidence).toMatchObject({rulePackId:'r'})
  expect(initialDecision.utiltsTransactionValidation).toBeUndefined()
  expect(initialDecision.responsePlan.every(item=>item.family==='CONTRL')).toBe(true)
  expect(readCanonicalUtiltsIssuerIdentityAuthority({decision:initialDecision,message})).not.toBeNull()
  expect(takeInitialUtiltsRuntime({decision:initialDecision,message,policy:initialDecision.policy!})).toBeNull()
  expect(io.registry).toHaveBeenCalledTimes(1)
 })

 it('the default (not deferred) decision still evaluates once in the registry decision',async()=>{
  const message=retainedMessage(),initialDecision=await initialFor(message,false)
  expect(utiltsRuntimeInvocationCount(message.id)).toBe(1)
  expect(isDeferredInitialUtiltsDecision(initialDecision)).toBe(false)
  expect(initialDecision.utiltsTransactionValidation?.transactions[0]).toMatchObject({disposition:'accepted'})
 })

 it('one final evaluation finalizes the deferred decision to the same final decision as the non-deferred path',async()=>{
  const deferredMessage=retainedMessage(),deferred=await initialFor(deferredMessage,true)
  const deferredFinal=finalizeCanonicalUtiltsRuntimeDecision({message:deferredMessage,initialDecision:deferred,runtime:finalEvaluation(deferredMessage,deferred)})
  expect(utiltsRuntimeInvocationCount(deferredMessage.id)).toBe(1)
  resetUtiltsRuntimeInvocationCounts()
  const plainMessage=retainedMessage(),plain=await initialFor(plainMessage,false)
  const plainFinal=finalizeCanonicalUtiltsRuntimeDecision({message:plainMessage,initialDecision:plain,runtime:finalEvaluation(plainMessage,plain)})
  expect(utiltsRuntimeInvocationCount(plainMessage.id)).toBe(2)
  expect(deferredFinal.utiltsTransactionValidation?.transactions[0]).toMatchObject({transactionId:'GRIDEX2607E66001',disposition:'accepted'})
  expect(comparable(deferredFinal)).toEqual(comparable(plainFinal))
  expect(deferredFinal.validationReport.rulePackEvidence).toBe(deferred.validationReport.rulePackEvidence)
  expect(isDeferredInitialUtiltsDecision(deferred)).toBe(false)
 })

 it('reuses the deferred decision only once and never across a copy or a reload (M-06)',async()=>{
  const message=retainedMessage(),initialDecision=await initialFor(message,true)
  const reloaded=JSON.parse(JSON.stringify(initialDecision)) as CanonicalRuntimeDecision
  for(const copy of [reloaded,{...initialDecision}]){
   expect(isDeferredInitialUtiltsDecision(copy)).toBe(false)
   expect(readCanonicalUtiltsIssuerIdentityAuthority({decision:copy,message})).toBeNull()
   expect(()=>finalizeCanonicalUtiltsRuntimeDecision({message,initialDecision:copy,runtime:finalEvaluation(message,initialDecision)})).toThrow('ediel_initial_utilts_owner_unavailable')
  }
  finalizeCanonicalUtiltsRuntimeDecision({message,initialDecision,runtime:finalEvaluation(message,initialDecision)})
  expect(()=>finalizeCanonicalUtiltsRuntimeDecision({message,initialDecision,runtime:finalEvaluation(message,initialDecision)})).toThrow('ediel_initial_utilts_owner_unavailable')
 })

 it('a failed registry keeps a no-witness owner: all-negative evaluations stay in review, an accepted one is refused',async()=>{
  const original=energyHandoffMessage();original.raw_payload=recountEdifactUnt(original.raw_payload!.replace("QTY+136:500'","QTY+136:500'\nQTY+136:501'"))
  const negative=receivedUtiltsOwnerFixture(original)
  io.registry.mockRejectedValue(new Error('registry-local-unavailable'))
  const negativeInitial=await initialFor(negative,true)
  expect(utiltsRuntimeInvocationCount(negative.id)).toBe(0)
  const final=finalizeCanonicalUtiltsRuntimeDecision({message:negative,initialDecision:negativeInitial,runtime:finalEvaluation(negative,negativeInitial)})
  expect(final.applicationDecision).toBe('manual_review');expect(final.functionalDecision).toBe('manual_review')
  expect(final.responsePlan.every(item=>item.family==='CONTRL')).toBe(true)
  const accepted=retainedMessage(),acceptedInitial=await initialFor(accepted,true)
  expect(()=>finalizeCanonicalUtiltsRuntimeDecision({message:accepted,initialDecision:acceptedInitial,runtime:finalEvaluation(accepted,acceptedInitial)})).toThrow('ediel_final_utilts_rule_witness_required')
 })

 it('keeps the non-enumerable logg measurement on the final decision',async()=>{
  const message=retainedMessage(),initialDecision=await initialFor(message,true)
  const matning={bedomda:['UTILTS-TEST'],underkanda:[]}
  Object.defineProperty(initialDecision,'prodatRegelMatning',{value:matning,enumerable:false})
  const final=finalizeCanonicalUtiltsRuntimeDecision({message,initialDecision,runtime:finalEvaluation(message,initialDecision)})
  expect(final.prodatRegelMatning).toBe(matning)
  expect(Object.getOwnPropertyDescriptor(final,'prodatRegelMatning')?.enumerable).toBe(false)
  expect(JSON.stringify(final)).not.toContain('UTILTS-TEST')
 })

 it('an authority *_read_scope_invalid keeps the old outcome: no owner, finalize refuses (no ACK can follow)',async()=>{
  const issuerMessage=retainedMessage()
  io.rpc.mockResolvedValue({data:{version:2},error:null})
  const issuerHeld=await resolveCanonicalRuntimeDecisionWithRegistry(issuerMessage,{},{deferInitialUtiltsRuntime:true})
  expect(issuerHeld.issues.find(item=>item.code==='CANONICAL_RULE_PACK_EVIDENCE_NOT_ACTIVE')?.description).toBe('ediel_utilts_issuer_identity_read_scope_invalid')
  expect(io.registry).not.toHaveBeenCalled()
  expect(readCanonicalUtiltsIssuerIdentityAuthority({decision:issuerHeld,message:issuerMessage})).toBeNull()
  const runtime=runUtiltsRuntimeForMessage(issuerMessage,{canonicalPolicy:issuerHeld.policy!})
  expect(()=>finalizeCanonicalUtiltsRuntimeDecision({message:issuerMessage,initialDecision:issuerHeld,runtime})).toThrow('ediel_initial_utilts_owner_unavailable')

  resetUtiltsRuntimeInvocationCounts()
  const row=energyHandoffMessage('2026-10-01')
  const dgi=receivedUtiltsOwnerFixture({...row,application_reference:'23-DGI-E66-T',raw_payload:row.raw_payload!.replaceAll('23-DDQ-E66-T','23-DGI-E66-T').replaceAll('23-DDQ-E66-S','23-DGI-E66-S').replace('NAD+DDQ','NAD+DGI').replace('STS+7++E88::260','STS+7++E23::260')})
  io.rpc.mockImplementation(async(name:string)=>name==='gridex_read_periodic_dgi_e66_reason_v1'?{data:{version:1,companyId:dgi.company_id,environment:dgi.environment,sourceMessageId:dgi.id,sourcePayloadHash:'0'.repeat(64),status:'held',expectedReasons:[],holdReason:'x'},error:null}
   :{data:{version:1,companyId:dgi.company_id,environment:dgi.environment,sourceMessageId:dgi.id,sourcePayloadHash:createHash('sha256').update(dgi.raw_payload!).digest('hex'),status:'qualified',authorityVersionId:'10000000-0000-4000-8000-000000000001',namespaceEpoch:'1',messageReferenceCollision:false,transactionReferenceCollisions:[],holdReason:null},error:null})
  const periodicHeld=await resolveCanonicalRuntimeDecisionWithRegistry(dgi,{},{deferInitialUtiltsRuntime:true})
  expect(periodicHeld.issues.find(item=>item.code==='CANONICAL_RULE_PACK_EVIDENCE_NOT_ACTIVE')?.description).toBe('ediel_periodic_reason_read_scope_invalid')
  expect(utiltsRuntimeInvocationCount(dgi.id)).toBe(0)
  expect(()=>finalizeCanonicalUtiltsRuntimeDecision({message:dgi,initialDecision:periodicHeld,runtime:runUtiltsRuntimeForMessage(dgi,{canonicalPolicy:periodicHeld.policy!})})).toThrow('ediel_initial_utilts_owner_unavailable')
 })

 it('a failure after both authority reads (registry) leaves the deferred no-witness owner',async()=>{
  const message=retainedMessage();io.registry.mockRejectedValue(new Error('registry-local-unavailable'))
  const initialDecision=await initialFor(message,true)
  expect(readCanonicalUtiltsIssuerIdentityAuthority({decision:initialDecision,message})).not.toBeNull()
  expect(()=>finalizeCanonicalUtiltsRuntimeDecision({message,initialDecision,runtime:finalEvaluation(message,initialDecision)})).toThrow('ediel_final_utilts_rule_witness_required')
 })
})
