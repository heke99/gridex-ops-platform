// r443: D43.2, D43.3, D43.4, D43.5 (R44.3 rad 146–149)
// S-läge i den befintliga inkommande behandlingen: processInboundEdielMessage lämnar meddelandet
// till holdInboundSModeTransactions efter tenantupplösningen. Hålls det, stannar behandlingen före
// kanonisk affärsbedömning, svar och verkställande; annars fortsätter den oförändrad.
// Harnessen är den från ediel-inbound-actor-refusal-boundary (deklarerad IO); själva hållningen
// prövas mot databasen i ediel-r443-smode-inbound.
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import type {EdielMessageRow} from '@/lib/ediel/types'
import {processInboundEdielMessage} from '@/lib/ediel/flows/inboundProcessing'
import {ownerId,ownerRows,ownerSource} from './helpers/sourceOwnerFixtures'
import {sourceOwnerTestDatabase} from './helpers/sourceOwnerTestDatabase'
import {prodatFixtureAckResult,prodatFixtureSourceRpc,withProdatFixtureInsertContext} from './helpers/prodatInboundSourceFixture'

type Row=Record<string,unknown>
const io=vi.hoisted(()=>({message:{} as EdielMessageRow,rows:{} as Record<string,Row[]>,calls:[] as {name:string;args:Row}[],
 writes:[] as {port:string;value:unknown}[],reads:[] as string[],endpoint:'present',endpointError:null as unknown,
 actorReadError:null as unknown,writeAllowed:true,badReceipt:'',badCount:false,failTable:'',hideSupply:false,nativeUnavailable:true}))
const actor=ownerId(50),company=ownerId(2),foreign=ownerId(999)
const technicalNames=new Set(['ediel_read_technical_source_endpoint_v2','ediel_record_technical_syntax_facet_v2',
 'ediel_capture_technical_syntax_ack_basis_v2','ediel_require_technical_syntax_ack_basis_v2','ediel_read_technical_syntax_ack_route_v1'])
const ownerNames=new Set(['resolve_canonical_ediel_rule_pack_with_witness_v1','gridex_actor_has_company_permission',
 'gridex_record_prodat_source_validation_v6','ediel_probe_source_rule_pack_capture_v1','ediel_read_source_rule_pack_basis_v1',
 'gridex_read_outbound_acks_for_source_v2','ediel_apply_supply_source_v1','gridex_record_source_object_decisions_v1','gridex_witness_source_objects_v1'])
const writerNames=new Set(['ediel_record_technical_syntax_facet_v2','gridex_record_prodat_source_validation_v6',
 'ediel_probe_source_rule_pack_capture_v1','ediel_apply_supply_source_v1','gridex_record_source_object_decisions_v1','gridex_witness_source_objects_v1'])
const result=(data:unknown,error:unknown=null)=>{const p=Promise.resolve({data,error});return Object.assign(p,{abortSignal:()=>p})}
function rpc(name:string,args:Row){
 if(!technicalNames.has(name)&&!ownerNames.has(name))throw Error('UNDECLARED_ACTOR_BOUNDARY_RPC:'+name)
 io.reads.push(name)
 if(writerNames.has(name))io.writes.push({port:name,value:structuredClone(args)})
 if(name==='ediel_read_technical_source_endpoint_v2'){
  if(io.endpoint==='none')return result(null)
  if(io.endpointError)return result(null,io.endpointError)
 }
 if(name==='gridex_actor_has_company_permission'&&!io.writeAllowed)return result(false)
 return technicalNames.has(name)?prodatFixtureSourceRpc(name,args):sourceOwnerTestDatabase(io).rpc(name,args)
}
function table(tableName:string){
 if(!Object.hasOwn(io.rows,tableName))throw Error('UNDECLARED_ACTOR_BOUNDARY_TABLE:'+tableName)
 io.reads.push('table:'+tableName)
 const filters:((r:Row)=>boolean)[]=[],matching=()=>io.rows[tableName].filter(r=>filters.every(f=>f(r)))
 let columns='*',patch:Row|undefined
 const read=(single=false)=>{
  const rows=matching()
  if(patch){rows.forEach(r=>Object.assign(r,patch));if(tableName==='ediel_messages')io.message=rows[0] as unknown as EdielMessageRow}
  const data=rows.map(r=>columns==='*'?structuredClone(r):Object.fromEntries(columns.split(',').map(k=>[k,r[k]])))
  return {data:single?data[0]??null:data,error:tableName==='company_memberships'?io.actorReadError:null,count:data.length}
 }
 const q={select:(value='*')=>{columns=value;return q},eq:(k:string,v:unknown)=>{filters.push(r=>r[k]===v);return q},
  not:(k:string,operator:string,v:unknown)=>{if(operator!=='is')throw Error('UNDECLARED_ACTOR_BOUNDARY_NOT');filters.push(r=>r[k]!==v);return q},
  limit:()=>q,abortSignal:()=>q,update:(value:Row)=>{io.writes.push({port:'table:'+tableName,value:structuredClone(value)});patch=value;return q},
  maybeSingle:async()=>read(true),single:async()=>read(true),then:(resolve:(v:ReturnType<typeof read>)=>unknown)=>Promise.resolve(read()).then(resolve)}
 return q
}
// The task for lines without an answer has its own tests against the whole database (r4456-prodat-blandat).
vi.mock('@/lib/ediel/flows/prodatAnswerReview',()=>({recordAnswerReview:async()=>undefined}))
// Bolagets egna uppgifter har egna prov (ediel-prodat-received-own-facts).
vi.mock('@/lib/ediel/prodat/receivedOwnFacts', () => ({ repliedOutsideEdiel: async () => false, receivedOwnFactIssues: async () => [] }))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc:(name:string,args:Row)=>rpc(name,args),from:(name:string)=>table(name)}}))
vi.mock('@/lib/ediel/db',()=>({
 getEdielMessageById:async(id:string)=>id===io.message.id?io.message:null,
 createEdielMessageEvent:async(value:Row)=>{io.writes.push({port:'event',value:structuredClone(value)});return {id:'finite-event'}},
 updateEdielMessageStatus:async(value:{status:string;parsedPayload?:Row;validationReport?:Row})=>{
  io.writes.push({port:'status',value:structuredClone(value)})
  io.message={...io.message,status:value.status,parsed_payload:value.parsedPayload??io.message.parsed_payload,validation_report:value.validationReport??io.message.validation_report} as EdielMessageRow
  io.rows.ediel_messages[0]=io.message as unknown as Row;return io.message
 },
 linkEdielMessage:async(value:Row)=>{io.writes.push({port:'link',value});return io.message},
 listAckMessagesForSource:async()=>[],getEdielRouteProfileByCommunicationRouteId:async()=>null,listEdielMessagesByIds:async()=>[],
}))
vi.mock('@/lib/ediel/core/kernel',()=>({createCanonicalAckMessage:async(input:{ackFamily:string;sourceMessage:EdielMessageRow;draft:Row})=>{
 io.writes.push({port:'ack',value:structuredClone(input)});return prodatFixtureAckResult(input)
}}))
vi.mock('@/lib/ediel/outbox/createOutboxItem',()=>({createOutboxItem:async(value:Row)=>{io.writes.push({port:'outbox',value});return {id:'finite-outbox'}}}))
vi.mock('@/lib/ediel/mailReadiness',()=>({assertEdielSmtpReadiness:()=>({from:'synthetic@example.invalid',host:'smtp.example.invalid',port:465})}))
vi.mock('@/lib/ediel/actorTestingEngine',()=>({syncActorTestingForMessage:async()=>null}))
vi.mock('@/lib/ediel/inboundCases',()=>({createOrUpdateInboundProdatCase:async(value:Row)=>{io.writes.push({port:'case',value});return null}}))
const sMode=vi.hoisted(()=>({hold:vi.fn()}))
vi.mock('@/lib/ediel/energySharing/sModeInbound',()=>({holdInboundSModeTransactions:sMode.hold}))
vi.mock('@/lib/ediel/orchestrator/edielProcessingPipeline',()=>({analyzeEdielProcessingPipeline:async()=>null}))

beforeEach(()=>{
 vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2027-04-02T08:00:00Z'))
 io.message=withProdatFixtureInsertContext(ownerSource());io.rows=ownerRows()
 io.rows.ediel_messages=[io.message as unknown as Row]
 // Complete legal identity is independent of the execution-user membership.
 // Both current tenant graphs are retained even when the execution user fails.
 io.rows.customers=[{id:ownerId(3),company_id:company},{id:ownerId(903),company_id:foreign}]
 io.rows.metering_permissions=[{id:ownerId(904),company_id:company,status:'pending'},{id:ownerId(905),company_id:foreign,status:'active'}]
 for(const name of ['tenant_ediel_profiles','tenant_actor_identifiers','tenant_actor_roles']){
  io.rows[name].push(...structuredClone(io.rows[name]).map(r=>({...r,company_id:foreign,id:ownerId(950+io.rows[name].length),
   ...(name==='tenant_actor_identifiers'?{identifier_value:'99999'}:{})})))
 }
 for(const name of ['ediel_actor_settings','ediel_route_profiles','communication_routes'])io.rows[name]=[]
 io.calls=[];io.writes=[];io.reads=[];io.endpoint='present';io.endpointError=null;io.actorReadError=null;io.writeAllowed=true
 io.badReceipt='';io.badCount=false;io.failTable='';io.hideSupply=false;io.nativeUnavailable=true
})
afterEach(()=>{vi.useRealTimers();sMode.hold.mockReset()})
const run=()=>processInboundEdielMessage({actorUserId:actor,edielMessageId:io.message.id})

it('ett hållet S-svar stannar efter tenantupplösningen: ingen kanonisk bedömning, inget svar, ingen verkan',async()=>{
 sMode.hold.mockResolvedValue({held:true,results:[{lineNo:0,profile:'Z14S',result:'held',inboundId:'i-1'}]})
 await expect(run()).resolves.toMatchObject({id:io.message.id,company_id:company})
 expect(sMode.hold).toHaveBeenCalledTimes(1)
 expect(sMode.hold.mock.calls[0][1]).toMatchObject({actorUserId:actor,message:{id:io.message.id,company_id:company}})
 expect(io.calls.filter(c=>c.name==='gridex_record_prodat_source_validation_v6')).toHaveLength(0)
 const ports=io.writes.map(w=>w.port)
 for(const port of ['outbox','status','case','link','ediel_apply_supply_source_v1','gridex_record_source_object_decisions_v1'])expect(ports).not.toContain(port)
 // Endast den tekniska syntaxkvittensen (CONTRL), som föregår tenantupplösningen; inget affärssvar.
 expect(io.writes.filter(w=>w.port==='ack').map(w=>(w.value as {ackFamily:string}).ackFamily)).toEqual(['CONTRL'])
 expect(io.writes.filter(w=>w.port==='event').map(w=>(w.value as {payload?:Row}).payload?.energySharingSMode).filter(Boolean)).toEqual(['held_for_person'])
})
it('utan hållning (före gränsen, utan bevis eller inte S) fortsätter den befintliga behandlingen oförändrad',async()=>{
 sMode.hold.mockResolvedValue({held:false,results:[]})
 await expect(run()).resolves.toMatchObject({id:io.message.id,company_id:company})
 expect(sMode.hold).toHaveBeenCalledTimes(1)
 expect(io.calls.filter(c=>c.name==='gridex_record_prodat_source_validation_v6')).toHaveLength(1)
 expect(io.writes.map(w=>w.port)).toContain('status')
})
it('ett fel i hållningen stoppar behandlingen; meddelandet ligger kvar för ny körning',async()=>{
 sMode.hold.mockRejectedValue(new Error('ediel_smode_source_conflict'))
 await expect(run()).rejects.toThrow('ediel_smode_source_conflict')
 expect(io.calls.filter(c=>c.name==='gridex_record_prodat_source_validation_v6')).toHaveLength(0)
 expect(io.writes.filter(w=>w.port==='ack').map(w=>(w.value as {ackFamily:string}).ackFamily)).toEqual(['CONTRL'])
})
