// r4456: GR.15, R5.22
// Field 258 is grey: a wrong register number in Z04H is an internal note and never an
// APERAK. These tests used to require 42/258 through a protected rejection. They now
// require the same outcome as a healthy second register, plus the note. The protected
// reader itself is unchanged and keeps its tenant, actor and source refusals.
// Finite H258 regression. Real canonical syntax, physical
// register validators, fresh actor/source/legal/catalog decoders and public
// receiver execute. Database transport is declared and the canonical writer
// refuses persistence: no ledger, private prepare receipt or business authority is seeded.
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import type {EdielMessageRow} from '@/lib/ediel/types'
import {ownerId,ownerRows,ownerSource,ownerRulePack} from './helpers/sourceOwnerFixtures'
import {withProdatFixtureInsertContext} from './helpers/prodatInboundSourceFixture'
import {tokenizeEdifact,segmentComposite} from '@/lib/ediel/core/edifactTokenizer'
import {validateEdifactSyntax} from '@/lib/ediel/core/syntaxValidator'
import {resolveCanonicalRuntimeDecisionWithRegistry,readReceivedCanonicalProdatResponseValidation,
 readReceivedCanonicalProdatApplicationObjects,readReceivedCanonicalProdatSourceFunction} from '@/lib/ediel/core/runtimeDecision'
import {prodatAckObjectScopes,resolveProdatAckMessageFunction} from '@/lib/ediel/prodat/prodatAckMessageFunction'
import {projectProdatDiagnostics} from '@/lib/ediel/prodat/prodatDiagnosticProjection'
import {canonicalProdat26AFieldRules} from '@/lib/ediel/prodat/prodatFaltPlacering'
import {validateFieldMatrixPayload} from '@/lib/ediel/rulebook/fieldMatrix'
import {expectGreyNote} from './helpers/greyNote'
import {prepareSourceAckDraft} from '@/lib/ediel/ack/prepareSourceAckDraft'
import {processInboundEdielMessage} from '@/lib/ediel/flows/inboundProcessing'
import {evidenceHash} from '@/lib/ediel/utilts/durableSourceDiscovery'
import {buildReceivedSourceValidationEvidence} from '@/lib/ediel/core/receivedSourceValidationEvidence'
import {EdielExecutionFailure} from '@/lib/ediel/core/failureDisposition'
import {loadReceivedZ04HRegisterRejection,ownReceivedZ04HRegisterRejection,readReceivedZ04HRegisterWitness,
 hasReceivedZ04HRegisterRejection,observeReceivedZ04HRegister} from '@/lib/ediel/prodat/receivedZ04HRegisterRejection'


type Row=Record<string,unknown>
const io=vi.hoisted(()=>({source:{} as EdielMessageRow,rows:{} as Record<string,Row[]>,
 calls:[] as {name:string;args:Row}[],writes:[] as {port:string;value:Row}[],status:null as Row|null,
 legal:null as Row|null,registry:[] as Row[],sourceReadError:false,legalReadError:false,registryReadError:false,
 permission:true,readDelayMs:0,bilateralError:null as unknown,
 bornSourceId:'',sourceQueryFilters:[] as {key:string;value:unknown}[],
 actorReadHook:null as (()=>void)|null,originalReadHook:null as (()=>void)|null}))
const actor=ownerId(50),company=ownerId(2),foreign=ownerId(999)
const result=(data:unknown,error:unknown=null)=>{const p=Promise.resolve({data,error});return Object.assign(p,{abortSignal:()=>p})}
const stop=()=>new Error('DECLARED_FIRST_STATUS_BOUNDARY_NO_PERSISTENCE')
function rpc(name:string,args:Row){
 io.calls.push({name,args:structuredClone(args)})
 if(name==='ediel_read_prodat_bilateral_source_capability_v1')return result(null,io.bilateralError)
 if(name==='ediel_require_inbound_legal_context_v1'){
  expect(args).toEqual({p_company_id:company,p_message_id:io.bornSourceId})
  if(io.readDelayMs)vi.setSystemTime(new Date(Date.now()+io.readDelayMs))
  return result(structuredClone(io.legal),io.legalReadError?new Error('DECLARED_REQUIRED_START_LEGAL_READ_REFUSED'):null)
 }
 if(name==='resolve_canonical_ediel_rule_pack_with_witness_v1'){
  expect(args).toMatchObject({p_market:'electricity',p_family:'PRODAT',p_message_code:'Z04',p_direction:'inbound'})
  return result(structuredClone(io.registry),io.registryReadError?new Error('DECLARED_REQUIRED_START_REGISTRY_READ_REFUSED'):null)
 }
 if(name==='ediel_read_technical_source_endpoint_v2')return result(null)
 if(name==='gridex_actor_has_company_permission'){
  const allowed=io.permission&&args.p_company_id===company&&args.p_actor_user_id===actor&&
   ['communication.read','communication.write','ediel_testing.write'].includes(String(args.p_permission))
  const hook=io.actorReadHook;io.actorReadHook=null;hook?.()
  return result(allowed)
 }
 if(name==='ediel_list_business_acks_for_source_v1')return result({version:1,companyId:company,sourceMessageId:io.source.id,
  environment:io.source.environment,ackFamily:args.p_ack_family??null,messages:[]})
 if(name==='gridex_read_outbound_acks_for_source_v2')return result({version:2,executionActorUserId:actor,executionPhase:args.p_phase,
  sourceMessageId:io.source.id,sourcePayloadHash:evidenceHash(io.source.raw_payload!),
  companyId:company,environment:io.source.environment,originals:[]})
 if(name==='ediel_apply_customer_life_event_source_v1')return result({applied:false,reason:'not_customer_life_event'})
 if(name==='gridex_record_prodat_source_validation_v6'){
  io.writes.push({port:name,value:structuredClone(args)})
  return result(null,new Error('DECLARED_CANONICAL_WRITE_REFUSED_NO_RECEIPT'))
 }
 throw Error('UNDECLARED_REQUIRED_START_RPC:'+name)
}
function table(name:string){
 if(!Object.hasOwn(io.rows,name))throw Error('UNDECLARED_REQUIRED_START_TABLE:'+name)
 const predicates:((row:Row)=>boolean)[]=[]
 let columns='*'
 const read=(single=false)=>{
  const data=io.rows[name].filter(row=>predicates.every(fn=>fn(row))).map(row=>columns==='*'?structuredClone(row):
   Object.fromEntries(columns.split(',').map(key=>[key,row[key]])))
  return {data:single?data[0]??null:data,error:name==='ediel_messages'&&io.sourceReadError?
   new Error('DECLARED_REQUIRED_START_ORIGINAL_READ_REFUSED'):null,count:data.length}
 }
 const q={select:(value='*')=>{columns=value;return q},eq:(key:string,value:unknown)=>{
  if(name==='ediel_messages')io.sourceQueryFilters.push({key,value})
  predicates.push(row=>row[key]===value);return q},
  not:(key:string,op:string,value:unknown)=>{if(op!=='is')throw Error('UNDECLARED_REQUIRED_START_NOT');predicates.push(row=>row[key]!==value);return q},
  lte:()=>q,or:()=>q,limit:()=>q,abortSignal:()=>q,
  update:(value:Row)=>{io.writes.push({port:'table:'+name,value:structuredClone(value)});return q},
  maybeSingle:async()=>read(true),single:async()=>{
   const result=read(true)
   if(name==='ediel_messages'){const hook=io.originalReadHook;io.originalReadHook=null;hook?.()}
   return result
  },
  then:(resolve:(value:ReturnType<typeof read>)=>unknown)=>Promise.resolve(read()).then(resolve)}
 return q
}
// Bolagets egna fakta (SIM-12) hör inte till det här provet. De prövas i ediel-prodat-sender-runtime.test.ts och ediel-prodat-received-own-facts.test.ts.
vi.mock('@/lib/ediel/prodat/receivedOwnFacts',()=>({ repliedOutsideEdiel: async () => false, receivedOwnFactIssues:async()=>[]}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc:(name:string,args:Row)=>rpc(name,args),from:(name:string)=>table(name)}}))
vi.mock('@/lib/ediel/db',()=>({getEdielMessageById:async(id:string)=>id===io.source.id?structuredClone(io.source):null,
 updateEdielMessageStatus:async(value:Row)=>{io.status=structuredClone(value);throw stop()},
 createEdielMessageEvent:async(value:Row)=>{io.writes.push({port:'event',value:structuredClone(value)});return {id:'declared-event'}},
 linkEdielMessage:async()=>{throw Error('UNEXPECTED_LINK_WRITE')},listAckMessagesForSource:async()=>[],
 getEdielRouteProfileByCommunicationRouteId:async()=>null,listEdielMessagesByIds:async()=>[],
}))
vi.mock('@/lib/ediel/core/kernel',()=>({createCanonicalAckMessage:async()=>{throw Error('UNEXPECTED_ACK_WRITE')}}))
vi.mock('@/lib/ediel/outbox/createOutboxItem',()=>({createOutboxItem:async()=>{throw Error('UNEXPECTED_OUTBOX_WRITE')}}))
vi.mock('@/lib/ediel/actorTestingEngine',()=>({syncActorTestingForMessage:async()=>null}))
vi.mock('@/lib/ediel/inboundCases',()=>({createOrUpdateInboundProdatCase:async()=>{throw Error('UNEXPECTED_CASE_WRITE')}}))
vi.mock('@/lib/ediel/orchestrator/edielProcessingPipeline',()=>({analyzeEdielProcessingPipeline:async()=>null}))

function message(valid=false):EdielMessageRow {
 const original=ownerSource(),wire=tokenizeEdifact(original.raw_payload!)
 const parts=wire.segments.map(segment=>segment.tag==='CAV'&&segmentComposite(segment,1,wire.una)[0]==='Z22'
  ?segment.raw.replace('Z22','Z25'):segment.tag==='LIN'?segment.raw+'+1:1':segment.raw)
 const end=parts.findIndex(part=>part.startsWith('UNT+'))
 parts.splice(end,0,`LIN+2++735123456789012345:::9+1:${valid?'2':''}`,'QTY+31:20:KWH')
 const first=parts.findIndex(part=>part.startsWith('UNH+')),last=parts.findIndex(part=>part.startsWith('UNT+'))
 parts[last]=`UNT+${last-first+1}+M`
 return withProdatFixtureInsertContext({...original,raw_payload:"UNA:+.? '"+parts.join("'")+"'",
  message_version:'E2SE6A',message_created_at:'2026-09-17T12:00:00Z',parsed_payload:{},customer_id:null,site_id:null,metering_point_id:null})
}
function setSource(source:EdielMessageRow){
 io.source=source;io.rows=ownerRows();io.rows.ediel_messages=[structuredClone(source) as unknown as Row]
 io.rows.customers=[{id:ownerId(3),company_id:company},{id:ownerId(903),company_id:foreign}]
 io.rows.metering_permissions=[{id:ownerId(904),company_id:company,status:'pending'},{id:ownerId(905),company_id:foreign,status:'active'}]
 for(const name of ['ediel_actor_settings','ediel_route_profiles','communication_routes'])io.rows[name]=[]
 io.calls=[];io.writes=[];io.status=null;io.legal=null;io.registry=[]
 io.sourceReadError=false;io.legalReadError=false;io.registryReadError=false;io.permission=true;io.readDelayMs=0;io.bilateralError=null
 io.bornSourceId=source.id;io.sourceQueryFilters=[];io.actorReadHook=null;io.originalReadHook=null
}
/** These are declared immutable birth/legal/activation READ results, never a
 * business agreement or accepted ledger. The real public decoders below verify
 * them; the catalogue only compares the static named guide/profile. */
function qualified(){
 const registry=ownerRulePack(),profileKey='PRODAT:Z04:H:26.A:r3'
 const profile={...registry.profile,transactionSubtype:'H',reasonForTransaction:'Z25'}
 const rulePack=structuredClone(registry.original_snapshot.rulePack)
 const messageProfile={...registry.original_snapshot.messageProfile,profile_key:profileKey,profile}
 const snapshot={rulePack,messageProfile,guideSources:[]}
 const row=message(),tokens=tokenizeEdifact(row.raw_payload!).segments.map(segment=>segment.raw)
 const unb=tokens.findIndex(segment=>segment.startsWith('UNB+'))
 tokens[unb]+='++1++1' // Declared test source agrees with its physical UNB.
 const raw="UNA:+.? '"+tokens.join("'")+"'"
 setSource(withProdatFixtureInsertContext({...row,raw_payload:raw,canonical_rule_pack_id:registry.rule_pack_id,
  rule_profile_key:profileKey,rule_profile_version_id:registry.message_profile_id,rule_profile_version:registry.original_version,
  rule_pack_checksum:registry.source_hash,rule_pack_snapshot:{...snapshot,profileKey,profileVersionId:registry.message_profile_id,
   version:registry.original_version,checksum:registry.source_hash}}))
 io.registry=[{...registry,profile_key:profileKey,profile,original_snapshot:structuredClone(snapshot)}]
 io.legal={basisKind:'observed_source_persistence',companyId:company,environment:'test',direction:'inbound',family:'PRODAT',
  code:'Z04',subtype:'H',legalActorId:ownerId(9),legalEdielId:'54321',actorRole:'electricity_supplier',
  // This opaque legal catalogue edition is distinct from the born pack checksum.
  transportActorId:ownerId(9),transportEdielId:'54321',applicationReference:'23-DDQ-PRODAT',sourceEdition:'c'.repeat(64),
  canonicalProjection:{family:'PRODAT',code:'Z04',subtype:'H',transactionReasonCode:'Z25',direction:'inbound',
   senderRoles:['grid_owner'],receiverRoles:['supplier'],applicationReferences:['23-DDQ-PRODAT']},
  observedAt:io.source.message_received_at,sourceReceivedAt:io.source.message_received_at,facts:{profile:io.rows.tenant_ediel_profiles[0],
   identifiers:io.rows.tenant_actor_identifiers,roles:io.rows.tenant_actor_roles,transportRelation:null,transportIdentifiers:null}}
}

/** The same qualified source with a correct second register number. */
function healthy(){
 const {legal,registry}=io
 setSource(withProdatFixtureInsertContext({...io.source,raw_payload:io.source.raw_payload!.replace(':::9+1:\'',':::9+1:2\'')}))
 expect(io.source.raw_payload).toContain(':::9+1:2\'')
 io.legal=legal;io.registry=registry
}
const outcome=(decision:Awaited<ReturnType<typeof resolveCanonicalRuntimeDecisionWithRegistry>>)=>({policy:decision.policy,
 syntax:decision.syntaxDecision,application:decision.applicationDecision,functional:decision.functionalDecision,
 disposition:decision.prodatProcessingDisposition,plan:decision.responsePlan,blocking:decision.issues.filter(issue=>issue.severity==='error')})
/** The error the old flow sent, rebuilt from the unfiltered field matrix. */
function sent258(){
 const wire=tokenizeEdifact(io.source.raw_payload!)
 const errors=projectProdatDiagnostics(validateFieldMatrixPayload({family:'PRODAT',code:'Z04',direction:'inbound',mode:'parse',
  rawSegments:wire.segments.map(row=>row.raw),una:wire.una},canonicalProdat26AFieldRules('Z04').filter(rule=>rule.fieldNumber==='258'))).applicationErrors
 expect(errors.length).toBeGreaterThan(0)
 return errors
}
function expectNoResponseAuthority(decision:Awaited<ReturnType<typeof resolveCanonicalRuntimeDecisionWithRegistry>>){
 expect(errors258(decision)).toEqual([])
 expect(readReceivedCanonicalProdatResponseValidation(decision,io.source)).toBeNull()
 expect(readReceivedCanonicalProdatApplicationObjects(decision,io.source)).toBeNull()
 expect(readReceivedCanonicalProdatSourceFunction(decision,io.source)).toBeNull()
}
beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-09-30T13:00:00Z'));qualified()})
afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks()})
const errors258=(decision:Awaited<ReturnType<typeof resolveCanonicalRuntimeDecisionWithRegistry>>)=>
 decision.responsePlan.filter(plan=>plan.family==='APERAK'&&plan.outcome==='negative').flatMap(plan=>plan.applicationErrors??[]).filter(error=>error.fieldCode==='258')
it.each([['no actor',undefined],['the qualified actor',actor]])('a wrong second register number gives %s the healthy outcome plus an internal note',async(_name,actorUserId)=>{
 const options=actorUserId?{actorUserId}:undefined
 expect(validateEdifactSyntax(io.source).ok).toBe(true)
 const before=structuredClone(io.source),decision=await resolveCanonicalRuntimeDecisionWithRegistry(io.source,options)
 expectGreyNote(decision.issues,'258')
 expect(decision.issues.filter(issue=>issue.prodatDiagnostic?.kind==='field'&&issue.prodatDiagnostic.fieldNumber==='258')
  .every(issue=>issue.prodatDiagnostic?.kind==='field'&&issue.prodatDiagnostic.occurrence.lineIndex===1)).toBe(true)
 expect(decision.applicationDecision).not.toBe('accepted');expect(decision.policy).toBeNull()
 expectNoResponseAuthority(decision)
 expect(hasReceivedZ04HRegisterRejection(decision,io.source)).toBe(false)
 expect(buildReceivedSourceValidationEvidence({original:io.source,validated:io.source,resolvedCompanyId:company,decision})?.prodatResponseValidation).toBeUndefined()
 // No rejection, so none of its private reads.
 expect(io.calls.map(call=>call.name)).toEqual(['ediel_read_prodat_bilateral_source_capability_v1'])
 expect(io.writes).toEqual([]);expect(io.source).toEqual(before)
 healthy()
 expect(outcome(decision)).toEqual(outcome(await resolveCanonicalRuntimeDecisionWithRegistry(io.source,options)))
})
it('public receiver records the held source without a rejection, an ACK or business writes',async()=>{
 const graphs=structuredClone(io.rows)
 const error=await processInboundEdielMessage({actorUserId:actor,edielMessageId:io.source.id}).catch(error=>error)
 // The declared first status write ends the run, exactly as for a healthy second register.
 expect(error?.message).toBe('DECLARED_FIRST_STATUS_BOUNDARY_NO_PERSISTENCE')
 const writes=io.writes.filter(write=>write.port==='gridex_record_prodat_source_validation_v6')
 expect(writes).toHaveLength(1)
 const facts=String(writes[0].value.p_facts_text)
 expect(JSON.parse(facts)).toMatchObject({applicationDecision:'manual_review',functionalDecision:'not_applicable'})
 for(const key of ['p_response_facts_text','p_object_facts_text','p_application_facts_text','p_source_function_facts_text'])expect(writes[0].value[key]).toBeNull()
 expect(io.rows).toEqual(graphs)
})
it('healthy second register never borrows the rejection-only H route when positive bilateral grounds are absent',async()=>{
 const healthy=message(true),raw=tokenizeEdifact(healthy.raw_payload!).segments.map(segment=>segment.raw)
 const unb=raw.findIndex(segment=>segment.startsWith('UNB+'));raw[unb]+='++1++1'
 setSource(withProdatFixtureInsertContext({...healthy,raw_payload:"UNA:+.? '"+raw.join("'")+"'"}))
 const decision=await resolveCanonicalRuntimeDecisionWithRegistry(io.source,{actorUserId:actor})
 expect(errors258(decision)).toEqual([]);expect(decision.applicationDecision).not.toBe('accepted')
 expect(decision.responsePlan.filter(plan=>plan.family==='APERAK'&&plan.outcome==='negative')).toEqual([])
 expect(readReceivedCanonicalProdatResponseValidation(decision,io.source)).toBeNull()
})

it.each(['copy','wrong actor','expired','changed source'] as const)('the fresh H258 READ token refuses %s redemption',async adverse=>{
 const token=await loadReceivedZ04HRegisterRejection(io.source,actor)
 expect(token).not.toBeNull();expect(readReceivedZ04HRegisterWitness(token!,io.source,actor)).not.toBeNull()
 const candidate=adverse==='copy'?structuredClone(token!):token!
 const source=adverse==='changed source'?{...io.source,raw_payload:io.source.raw_payload!+' '}:io.source
 if(adverse==='expired')vi.setSystemTime(new Date(Date.now()+2001))
 expect(readReceivedZ04HRegisterWitness(candidate,source,adverse==='wrong actor'?foreign:actor)).toBeNull()
 expect(io.writes).toEqual([])
})
it('no decision, original or copied, can acquire an H258 owner and a token is redeemed once',async()=>{
 const decision=await resolveCanonicalRuntimeDecisionWithRegistry(io.source,{actorUserId:actor})
 for(const candidate of [decision,structuredClone(decision)]){
  const token=await loadReceivedZ04HRegisterRejection(io.source,actor)
  expect(ownReceivedZ04HRegisterRejection(candidate,io.source,actor,token!)).toBe(false)
  expect(readReceivedZ04HRegisterWitness(token!,io.source,actor)).toBeNull()
  expect(hasReceivedZ04HRegisterRejection(candidate,io.source,actor)).toBe(false)
  expect(readReceivedCanonicalProdatResponseValidation(candidate,io.source)).toBeNull()
 }
 expect(io.writes).toEqual([])
})
it.each([
 ['actor','id'],['actor','company_id'],['original-read','id'],['original-read','company_id'],
] as const)('caller %s-stage %s mutation cannot redirect the authorized H258 original READ',async(stage,field)=>{
 const original=structuredClone(io.source),mutate=()=>{io.source[field]=foreign}
 if(stage==='actor')io.actorReadHook=mutate;else io.originalReadHook=mutate
 const token=await loadReceivedZ04HRegisterRejection(io.source,actor)
 expect(io.calls.filter(call=>call.name==='gridex_actor_has_company_permission').map(call=>call.args))
  .toEqual([{p_actor_user_id:actor,p_company_id:original.company_id,p_permission:'communication.read'}])
 expect(io.sourceQueryFilters).toEqual([{key:'id',value:original.id},{key:'company_id',value:original.company_id}])
 expect(token).not.toBeNull();expect(readReceivedZ04HRegisterWitness(token!,io.source,actor)).toBeNull()
 expect(readReceivedZ04HRegisterWitness(token!,original,actor)).not.toBeNull();expect(io.writes).toEqual([])
})
const wireChanges:readonly [string,(raw:string)=>string][]=[
 ['valid second',raw=>raw.replace('LIN+2++735123456789012345:::9+1:', 'LIN+2++735123456789012345:::9+1:2')],
 ['wrong first',raw=>raw.replace('LIN+1++735123456789012345:::9+1:1','LIN+1++735123456789012345:::9+1:2')],
 ['foreign second point',raw=>raw.replace('LIN+2++735123456789012345:::9','LIN+2++FOREIGN:::9')],
 ['foreign second agency',raw=>raw.replace('LIN+2++735123456789012345:::9','LIN+2++735123456789012345:::89')],
 ['wrong reason',raw=>raw.replace('CAV+Z25', 'CAV+Z26')],
 ['extra reason',raw=>raw.replace('QTY+31:20:KWH', "QTY+31:20:KWH'CCI++Z13'CAV+Z25")],
 ['wrong code',raw=>raw.replace('BGM+Z04','BGM+Z05')],
]
it.each(wireChanges)('physical %s cannot borrow the exact second258 rejection',(_name,change)=>{
 const wire=tokenizeEdifact(change(io.source.raw_payload!))
 expect(observeReceivedZ04HRegister({rawSegments:wire.segments.map(row=>row.raw),una:wire.una})).toEqual([])
 expect(io.writes).toEqual([])
})
const adverseReads:readonly [string,()=>void][]=[
 ['missing protected original',()=>{io.rows.ediel_messages=[]}],
 ['different protected raw/hash',()=>{io.rows.ediel_messages[0].raw_payload=String(io.rows.ediel_messages[0].raw_payload)+' '}],
 ['foreign protected company',()=>{io.rows.ediel_messages[0].company_id=foreign}],
 ['wrong protected environment',()=>{io.rows.ediel_messages[0].environment='production'}],
 ['wrong born H profile',()=>{io.rows.ediel_messages[0].rule_profile_key='PRODAT:Z04:D:26.A:r3'}],
 ['wrong born guide checksum',()=>{io.rows.ediel_messages[0].rule_pack_checksum='f'.repeat(64)}],
 ['missing protected legal receipt',()=>{io.legal=null}],
 ['foreign legal company',()=>{io.legal!.companyId=foreign}],
 ['wrong legal environment',()=>{io.legal!.environment='production'}],
 ['wrong born legal receiver',()=>{io.legal!.legalEdielId='99999'}],
 ['different protected receipt clock',()=>{io.legal!.sourceReceivedAt='2026-09-22T10:00:00.000001Z'}],
 ['missing born edition',()=>{delete io.legal!.sourceEdition}],
 ['malformed born edition',()=>{io.legal!.sourceEdition='CALLER-UNKNOWN'}],
 ['wrong born physical projection',()=>{(io.legal!.canonicalProjection as Row).transactionReasonCode='Z70'}],
 ['missing named catalogue row',()=>{io.registry=[]}],
 ['ambiguous named catalogue rows',()=>{io.registry.push(structuredClone(io.registry[0]))}],
 ['different named profile snapshot',()=>{const snapshot=io.registry[0].original_snapshot as Row;(snapshot.messageProfile as Row).profile_key='FOREIGN'}],
 ['mismatched named rule-pack hash',()=>{io.registry[0].source_hash='f'.repeat(64)}],
 ['expired named catalogue window',()=>{io.registry[0].valid_to='2025-01-01'}],
 ['protected source READ refusal',()=>{io.sourceReadError=true}],
 ['protected legal READ refusal',()=>{io.legalReadError=true}],
 ['named catalogue READ refusal',()=>{io.registryReadError=true}],
 ['elapsed protected READ deadline',()=>{io.readDelayMs=2501}],
 ['missing execution membership',()=>{io.rows.company_memberships=[]}],
 ['revoked execution permission',()=>{io.permission=false}],
]
it.each(adverseReads)('unqualified %s refuses the protected H258 READ and adds no response authority',async(_name,change)=>{
 change();const before=structuredClone({source:io.source,graphs:io.rows})
 const denied=_name==='missing execution membership'||_name==='revoked execution permission'
 let failure:unknown
 const token=await loadReceivedZ04HRegisterRejection(io.source,actor).catch(error=>{failure=error;return null})
 expect(token).toBeNull()
 if(denied){
  expect(failure).toBeInstanceOf(EdielExecutionFailure)
  expect(failure).toMatchObject({disposition:{kind:'security_quarantine',code:_name==='missing execution membership'?'EDIEL_TENANT_ACTOR_FORBIDDEN':'EDIEL_TENANT_PERMISSION_FORBIDDEN'},
   message:_name==='missing execution membership'?'ediel_tenant_actor_forbidden':'ediel_tenant_permission_forbidden'})
 }else expect(failure).toBeUndefined()
 // A prior early policy hold cannot credit the reader's protection.
 const legalReadRequired=['missing protected legal receipt','foreign legal company','wrong legal environment','wrong born legal receiver',
  'different protected receipt clock','missing born edition','malformed born edition','wrong born physical projection',
  'protected legal READ refusal','elapsed protected READ deadline']
 const registryReadRequired=['missing named catalogue row','ambiguous named catalogue rows','different named profile snapshot',
  'mismatched named rule-pack hash','expired named catalogue window','named catalogue READ refusal']
 if(legalReadRequired.includes(_name)||registryReadRequired.includes(_name))expect.soft(io.calls.some(call=>call.name==='ediel_require_inbound_legal_context_v1')).toBe(true)
 if(registryReadRequired.includes(_name))expect.soft(io.calls.some(call=>call.name==='resolve_canonical_ediel_rule_pack_with_witness_v1')).toBe(true)
 const decision=await resolveCanonicalRuntimeDecisionWithRegistry(io.source,{actorUserId:actor})
 expect(decision.policy).toBeNull();expect(decision.applicationDecision).not.toBe('accepted')
 expect(decision.functionalDecision).not.toBe('accepted')
 expectNoResponseAuthority(decision)
 expect(io.writes).toEqual([]);expect({source:io.source,graphs:io.rows}).toEqual(before)
})
it('malformed international grammar reaches no rejection authority reads',async()=>{
 const malformed={...io.source,raw_payload:io.source.raw_payload!.replace('UNH+M+PRODAT:D:97A:UN:E2SE6A','UNH+M+PRODAT:D:00A:UN:E2SE6A')}
 const decision=await resolveCanonicalRuntimeDecisionWithRegistry(malformed,{actorUserId:actor})
 expect(decision.syntaxDecision).not.toBe('accepted');expect(readReceivedCanonicalProdatResponseValidation(decision,malformed)).toBeNull()
 expect(io.calls).toEqual([]);expect(io.writes).toEqual([])
})

it.each(wireChanges.filter(([name])=>!['wrong code','wrong reason'].includes(name)))('non-target %s H runtime creates no prospective negative258 plan',async(_name,change)=>{
 const source=withProdatFixtureInsertContext({...io.source,raw_payload:change(io.source.raw_payload!)})
 setSource(source)
 const decision=await resolveCanonicalRuntimeDecisionWithRegistry(io.source)
 expect(decision.responsePlan.filter(plan=>plan.family==='APERAK'&&plan.outcome==='negative')).toEqual([])
 expect(readReceivedCanonicalProdatResponseValidation(decision,io.source)).toBeNull()
 expect(io.writes).toEqual([])
})

it('ACK preparation refuses a caller-supplied 258 rejection before any protected write',async()=>{
 await expect(prepareSourceAckDraft({actorUserId:actor,sourceMessage:io.source,ackFamily:'APERAK',outcome:'negative',applicationErrors:sent258()}))
  .rejects.toThrow('aperak_prodat_grey_field_rejection_forbidden')
 expect(io.writes).toEqual([])
})
it.each([['the exact source',(raw:string)=>raw],...wireChanges] as const)('the ACK owner refuses a 258 rejection on %s',(_name,change)=>{
 const applicationErrors=sent258(),sourceWire=tokenizeEdifact(change(io.source.raw_payload!))
 expect(()=>resolveProdatAckMessageFunction({sourceWire,hasProdatWire:true,messageCode:'Z04',outcome:'negative',applicationErrors}))
  .toThrow('aperak_prodat_grey_field_rejection_forbidden')
})
it.each(['erc','field','text','national-text','physical-coordinate'] as const)('the negative mapper refuses %s substitution on a genuine 258 finding',change=>{
 const applicationErrors=structuredClone(sent258()),error=applicationErrors[0]
 if(change==='erc')error.ercCode='100'
 if(change==='field')error.fieldCode='209'
 if(change==='text')error.text+=' forged'
 if(change==='national-text')error.prodatAperakText=undefined
 if(change==='physical-coordinate')error.prodatOccurrence!.registerPosition=1
 expect(()=>prodatAckObjectScopes({sourceWire:tokenizeEdifact(io.source.raw_payload!),messageCode:'Z04',outcome:'negative',applicationErrors}))
  .toThrow('aperak_prodat_requested_scope_unqualified')
})
it('a positive answer can name the object although its second register number is wrong, but not when 314 is broken',()=>{
 const scopes=(raw:string)=>{const sourceWire=tokenizeEdifact(raw),first=sourceWire.segments.find(row=>row.tag==='LIN')!
  return prodatAckObjectScopes({sourceWire,messageCode:'Z04',outcome:'positive',prodatAcknowledgementLineIndices:[first.index]})}
 expect(scopes(io.source.raw_payload!)).toEqual([expect.objectContaining({objectId:'735123456789012345',identityAgency:'9',lineItemReference:'CASE-1'})])
 expect(()=>scopes(io.source.raw_payload!.replace('LIN+2++','LIN+3++'))).toThrow('aperak_prodat_selected_scope_invalid')
})

it.each([['no actor',undefined],['the qualified actor',actor]])('a capability refusal leaves %s the healthy hold plus the note, without private reads',async(_name,actorUserId)=>{
 const options=actorUserId?{actorUserId}:undefined
 const refusal={code:'P0001',message:'ediel_historical_rule_pack_basis_unavailable'}
 io.bilateralError=refusal
 const decision=await resolveCanonicalRuntimeDecisionWithRegistry(io.source,options)
 expectGreyNote(decision.issues,'258');expectNoResponseAuthority(decision)
 expect(io.calls.map(call=>call.name)).toEqual(['ediel_read_prodat_bilateral_source_capability_v1'])
 expect(io.writes).toEqual([])
 healthy();io.bilateralError=refusal
 expect(outcome(decision)).toEqual(outcome(await resolveCanonicalRuntimeDecisionWithRegistry(io.source,options)))
})
it('a capability refusal never records a 258 response in the canonical writer',async()=>{
 io.bilateralError={code:'P0001',message:'ediel_historical_rule_pack_basis_unavailable'}
 await processInboundEdielMessage({actorUserId:actor,edielMessageId:io.source.id}).catch(()=>null)
 const writes=io.writes.filter(write=>write.port==='gridex_record_prodat_source_validation_v6')
 expect(writes).toHaveLength(1)
 for(const key of ['p_response_facts_text','p_object_facts_text','p_application_facts_text','p_source_function_facts_text'])expect(writes[0].value[key]).toBeNull()
})
it('positive capability security quarantine must throw before all H258 negative authority reads',async()=>{
 const error=new EdielExecutionFailure({kind:'security_quarantine',code:'DECLARED_SECURITY_STOP'},'DECLARED_SECURITY_STOP')
 io.bilateralError=error
 await expect(resolveCanonicalRuntimeDecisionWithRegistry(io.source,{actorUserId:actor})).rejects.toBe(error)
 expect(io.calls.map(call=>call.name)).toEqual(['ediel_read_prodat_bilateral_source_capability_v1'])
 expect(io.writes).toEqual([])
})
it.each(wireChanges)('ordinary positive capability refusal retains the pre-existing hold for non-target %s source',async(_name,change)=>{
 setSource(withProdatFixtureInsertContext({...io.source,raw_payload:change(io.source.raw_payload!)}))
 io.bilateralError={code:'P0001',message:'ediel_historical_rule_pack_basis_unavailable'}
 const decision=await resolveCanonicalRuntimeDecisionWithRegistry(io.source,{actorUserId:actor})
 expect(readReceivedCanonicalProdatResponseValidation(decision,io.source)).toBeNull()
 expect(readReceivedCanonicalProdatApplicationObjects(decision,io.source)).toBeNull()
 expect(readReceivedCanonicalProdatSourceFunction(decision,io.source)).toBeNull()
 expect(io.calls.some(call=>call.name==='ediel_require_inbound_legal_context_v1')).toBe(false)
 expect(io.writes).toEqual([])
})

it.each(adverseReads.filter(([name])=>['missing protected original','wrong born legal receiver','missing named catalogue row'].includes(name)))
 ('ordinary positive capability refusal does not replace %s proof with negative authority',async(_name,change)=>{
  io.bilateralError={code:'P0001',message:'ediel_historical_rule_pack_basis_unavailable'}
  change()
  const decision=await resolveCanonicalRuntimeDecisionWithRegistry(io.source,{actorUserId:actor})
  expect(readReceivedCanonicalProdatResponseValidation(decision,io.source)).toBeNull()
  expect(readReceivedCanonicalProdatApplicationObjects(decision,io.source)).toBeNull()
  expect(readReceivedCanonicalProdatSourceFunction(decision,io.source)).toBeNull()
  expect(decision.policy).toBeNull();expect(decision.applicationDecision).not.toBe('accepted')
  expect(io.writes).toEqual([])
 })
it('a denied actor gets no response authority and no private legal read',async()=>{
 io.bilateralError={code:'P0001',message:'ediel_historical_rule_pack_basis_unavailable'}
 io.permission=false
 expectNoResponseAuthority(await resolveCanonicalRuntimeDecisionWithRegistry(io.source,{actorUserId:actor}))
 await expect(loadReceivedZ04HRegisterRejection(io.source,actor))
  .rejects.toMatchObject({disposition:{kind:'security_quarantine',code:'EDIEL_TENANT_PERMISSION_FORBIDDEN'}})
 expect(io.calls.some(call=>call.name==='ediel_require_inbound_legal_context_v1')).toBe(false)
 expect(io.writes).toEqual([])
})
