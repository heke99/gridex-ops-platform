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
})
