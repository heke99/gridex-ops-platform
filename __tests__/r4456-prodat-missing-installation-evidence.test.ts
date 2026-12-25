// r4456: FK-PF-Z15C-209
// An original whose installation (209) is missing is stored with its own rejection. The database accepts exactly the
// evidence of the validation and refuses every altered copy. The SQL is the captured current schema; registry and
// legal admission are declared inputs of the shared fixture.
import {afterAll,beforeAll,expect,it} from 'vitest'
import {renderProdat} from '@/lib/ediel/prodatEngine'
import {EdifactEnvelopeCodec} from '@/lib/ediel/core/edifactEnvelopeCodec'
import {resolveCanonicalRuntimeDecision} from '@/lib/ediel/core/runtimeDecision'
import {buildReceivedSourceValidationEvidence} from '@/lib/ediel/core/receivedSourceValidationEvidence'
import {originalRuleWitnessFixture} from './helpers/originalRuleWitnessFixture'
import {withProdatFixtureInsertContext} from './helpers/prodatInboundSourceFixture'
import {createProdatSourceValidationSql} from './helpers/prodatSourceValidationSql'
import {source} from './fixtures/prodat-identity'
import {omitPermissionField} from '@/scripts/helpers/ediel-permission-field-omissions'

const z15=()=>{
 const rendered=renderProdat({code:'Z15',variant:'C',mode:'test',actor:{senderEdielId:'54321',receiverEdielId:'12345'},route:{applicationReference:'23-DGI-PRODAT'},
  version:{selectedVersion:'E2SE6A',messageTypeToken:'PRODAT:D:97A:UN:E2SE6A'},context:{code:'Z15',bgmReference:'DOC-1',transactionReference:'CASE-1',
  senderEdielId:'54321',receiverEdielId:'12345',legalSenderId:'54321',legalReceiverId:'12345',customerName:'Synthetic Customer',customerId:'199001011234',
  customerIdCodeListQualifier:'SE2',customerIdAgency:'260',customerCountry:'SE',meterPointId:'735123456789012345',siteIdAgency:'9',gridAreaId:'TES',
  reasonForTransaction:'Z24',permissionStatus:'A74',permissionId:'PERMISSION-1',permissionEndDate:'2026-10-02T00:00:00Z',permissionEndReason:'E37'}} as unknown as Parameters<typeof renderProdat>[0])
 return EdifactEnvelopeCodec.encode({sender:'54321',receiver:'12345',applicationReference:'23-DGI-PRODAT',interchangeReference:'I1',environment:'test',
  acknowledgementRequest:true,messages:[{messageReference:'1',messageTypeToken:'PRODAT:D:97A:UN:E2SE6A',businessSegments:rendered.segments}]})
}
function evidenceOf(raw:string,code:string){
 const message=withProdatFixtureInsertContext({...source(raw,code),raw_payload:raw})
 const decision=resolveCanonicalRuntimeDecision(message)
 const witness=originalRuleWitnessFixture({profileKey:`PRODAT:${code}`,messageProfileId:'00000000-0000-4000-8000-000000000032',rulePackId:'00000000-0000-4000-8000-000000000033',sourceHash:'a'.repeat(64)})
 Object.assign(decision.validationReport,{rulePackEvidence:witness})
 const evidence=buildReceivedSourceValidationEvidence({original:message,validated:message,resolvedCompanyId:message.company_id!,decision})
 return {message,decision,evidence:evidence!}
}
let sql:Awaited<ReturnType<typeof createProdatSourceValidationSql>>
beforeAll(async()=>{sql=await createProdatSourceValidationSql()},120_000)
afterAll(()=>sql?.close())

type Evidence=ReturnType<typeof evidenceOf>['evidence']
type Facts={registerValidation:{objects:{objectId:string|null;identityAgency:string|null;reasons:string[]}[]}}
type Objects=NonNullable<Evidence['prodatObjectValidation']>
const recorded=(raw:string,evidence:Evidence,change:(facts:Facts,objects:Objects)=>void=()=>{})=>{
 const facts=JSON.parse(evidence.factsText) as Facts,objects=structuredClone(evidence.prodatObjectValidation!)
 change(facts,objects)
 return sql.record({p_company_id:evidence.companyId,p_environment:evidence.environment,p_source_message_id:evidence.sourceMessageId,
  p_source_payload_hash:evidence.sourcePayloadHash,p_facts_text:JSON.stringify(facts),p_ignored_fields_text:JSON.stringify(evidence.prodatIgnoredFields??[]),
  p_object_facts_text:JSON.stringify(objects)},raw,'Z15')
}

// 209: the installation itself is missing. 325: another field of a named installation is missing.
it.each([['209',null],['325','735123456789012345']] as const)('a Z15C without field %s keeps its own rejection and refuses altered evidence',async(field,objectId)=>{
 const raw=omitPermissionField(z15(),field),{decision,evidence}=evidenceOf(raw,'Z15')
 expect(decision.applicationDecision).toBe('rejected')
 expect(evidence.prodatObjectValidation).toMatchObject({sharedAccepted:true,objects:[{objectId,firstLineIndex:0,disposition:'rejected',negativeFields:[field]}]})
 expect(await recorded(raw,evidence)).toMatchObject({version:6,sourceDisposition:'not_established',sourceMessageId:evidence.sourceMessageId})
 // The validation rejects one installation only when the shared parts of the message are accepted.
 expect(await recorded(raw,evidence,(_,objects)=>{objects.sharedAccepted=false})).toEqual({refused:'prodat_full_object_own_decision_required'})
 expect(await recorded(raw,evidence,(facts,objects)=>{facts.registerValidation.objects[0].reasons.push('ARBITRARY');objects.objects[0].reasons.push('ARBITRARY')}))
  .toEqual({refused:'prodat_full_object_reason_changed'})
 expect(await recorded(raw,evidence,(facts,objects)=>{for(const own of [facts.registerValidation.objects[0],objects.objects[0]]){own.objectId='FOREIGN';own.identityAgency='9'}}))
  .toEqual({refused:'prodat_full_object_physical_scope_required'})
})
