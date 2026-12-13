// ediel-defect: steg 8 (uppskjuten första UTILTS-utvärdering: initial ägare bunden till låsta bytes)
// A read-to-persist race hands the processor bytes that differ from the stored,
// locked original. The issuer identity read then fails its source-payload scope
// and no initial owner exists, so the source must be refused before any ACK,
// completion or sink (ediel_initial_utilts_owner_unavailable). A deferred
// decision must not turn that refusal into an early E66 receipt hold: the old
// (non-deferred) path never ran the runtime that raises the receipt issue for
// such a decision either.
import {beforeEach,describe,expect,it,vi} from 'vitest'
import {createHash} from 'node:crypto'
const io=vi.hoisted(()=>({registry:vi.fn(),rpc:vi.fn(),event:vi.fn()}))
vi.mock('@/lib/ediel/rulebook/canonicalRulePackRegistry',()=>({resolveCanonicalRulePack:io.registry}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc:io.rpc}}))
vi.mock('@/lib/ediel/db',async original=>({...await original<Record<string,unknown>>(),createEdielMessageEvent:io.event}))
import {finalizeCanonicalUtiltsRuntimeDecision,resolveCanonicalRuntimeDecisionWithRegistry} from '@/lib/ediel/core/runtimeDecision'
import {holdCanonicalEvidenceGateBlocked} from '@/lib/ediel/flows/utiltsCanonicalValidation'
import {hasUnavailableE66RegistrationReceipt,resetUtiltsRuntimeInvocationCounts,runUtiltsRuntimeForMessage,utiltsRuntimeInvocationCount} from '@/lib/ediel/utiltsEngine'
import {energyHandoffMessage} from './helpers/utiltsObservationHandoff'
import {receivedUtiltsOwnerFixture} from './helpers/utiltsCanonicalOwnerIo'

const hash=(raw:string)=>createHash('sha256').update(raw).digest('hex')
beforeEach(()=>{
 resetUtiltsRuntimeInvocationCounts();io.event.mockReset();io.rpc.mockReset()
 io.registry.mockReset();io.registry.mockImplementation(async()=>({profileKey:'utilts_e66',databaseProfileKey:'UTILTS:E66:E5SE5A:3',messageProfileId:'p',rulePackId:'r',sourceHash:'a'.repeat(64),originalVersion:'25-A-3:r3',originalSnapshot:{rulePack:{id:'r',guide_version:'25-A-3',guide_revision:'3'},messageProfile:{id:'p',profile_key:'UTILTS:E66:E5SE5A:3'},guideSources:[]}}))
})

describe('steg 8: the deferred initial UTILTS owner stays bound to the locked bytes',()=>{
 it.each([true,false])('changed upstream bytes (deferred=%s) are refused, never held as a missing receipt',async defer=>{
  const stored=receivedUtiltsOwnerFixture(energyHandoffMessage())
  // The read returned changed bytes; the stored row (and its receipt) keep the original.
  const changed={...stored,raw_payload:stored.raw_payload!.replace('QTY+136:500','QTY+136:999')}
  expect(changed.raw_payload).not.toBe(stored.raw_payload)
  io.rpc.mockResolvedValue({data:{version:1,companyId:stored.company_id,environment:stored.environment,sourceMessageId:stored.id,
   sourcePayloadHash:hash(stored.raw_payload!),status:'qualified',authorityVersionId:'10000000-0000-4000-8000-000000000001',namespaceEpoch:'1',messageReferenceCollision:false,transactionReferenceCollisions:[],holdReason:null},error:null})
  const initialDecision=await resolveCanonicalRuntimeDecisionWithRegistry(changed,{},{deferInitialUtiltsRuntime:defer})
  expect(initialDecision.issues.find(item=>item.code==='CANONICAL_RULE_PACK_EVIDENCE_NOT_ACTIVE')?.description).toBe('ediel_utilts_issuer_identity_read_scope_invalid')
  expect(utiltsRuntimeInvocationCount(changed.id)).toBe(0)
  // Precondition: the changed bytes have no retained receipt of their own.
  expect(hasUnavailableE66RegistrationReceipt(changed,initialDecision.policy)).toBe(true)
  // No early receipt hold: the processor must reach finalize, which refuses.
  await expect(holdCanonicalEvidenceGateBlocked({actorUserId:'a',message:changed,initialDecision})).resolves.toBe(false)
  expect(io.event).not.toHaveBeenCalled()
  const runtime=runUtiltsRuntimeForMessage(changed,{canonicalPolicy:initialDecision.policy!})
  expect(()=>finalizeCanonicalUtiltsRuntimeDecision({message:changed,initialDecision,runtime})).toThrow('ediel_initial_utilts_owner_unavailable')
 })
})
