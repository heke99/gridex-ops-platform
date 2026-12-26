// r4456: R5.22
import {afterAll,beforeAll,beforeEach,expect,it,vi} from 'vitest'
import type {EdielMessageRow} from '@/lib/ediel/types'
import {createFakeSupabase,type Row} from './helpers/supabaseMock'
import {createProdatSourceValidationSql} from './helpers/prodatSourceValidationSql'

// A counterparty may answer our own PRODAT with BGM 27 and still name an installation in its
// errors. BGM 27 rejects the whole message, so the reference must not turn it into an answer for
// one installation. Table storage and the protected RPC transport are finite test doubles; the
// inbound flow and the SQL that decides the scope of the answer are the real ones.
const io=vi.hoisted(()=>({from:vi.fn(),rpc:vi.fn()}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{from:io.from,rpc:io.rpc,auth:{getUser:async()=>({data:{user:null}})}}}))

import {EdifactEnvelopeCodec} from '@/lib/ediel/core/edifactEnvelopeCodec'
import {qualifyInboundAckSourceCandidates,readInboundAckSourceCorrelation} from '@/lib/ediel/ack/sourceCorrelation'
import {processInboundAckMessage} from '@/lib/ediel/flows/inboundAckProcessing'

const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const COMPANY=id(1),OTHER_COMPANY=id(2),ACTOR=id(3),SOURCE=id(4),ACK=id(5)
const wire=(type:string,segments:string[],reply=false)=>EdifactEnvelopeCodec.encode({sender:reply?'54321':'12345',receiver:reply?'12345':'54321',
 senderSubAddress:'ZZ',receiverSubAddress:'ZZ',environment:'test',applicationReference:'23-DDQ-PRODAT',acknowledgementRequest:false,
 interchangeReference:reply?'REPLY':'OWN',messages:[{messageReference:'1',messageTypeToken:type,businessSegments:segments}]})
const z03=wire('PRODAT:D:97A:UN:E2SE6A',['BGM+Z03+OWN-DOC+9+AB','NAD+FR+12345:160:SVK','NAD+DO+54321:160:SVK',
 'LIN+1++735123456789012345:::9','RFF+LI:CASE-1','LIN+3++735123456789012352:::9','RFF+LI:CASE-2'])
const reply=(bgm:'27'|'34',errors:string[],type='APERAK:D:96A:UN:E2SE6A')=>wire(type,[`BGM+++${bgm}`,'RFF+ACW:OWN-DOC','NAD+FR+54321:160:SVK','NAD+DO+12345:160:SVK',...errors],true)
const sequence=['ERC+42::260','FTX+AAO++314::260+Felaktigt Sekvensnummer 3','RFF+Z07:735123456789012352','RFF+LI:CASE-2']
const header=['ERC+42::260','FTX+AAO++205::260+Felaktigt Meddelandedatum 20260917']
const row=(own:Partial<EdielMessageRow>)=>({company_id:COMPANY,environment:'test',message_standard:'edifact',parsed_payload:{},validation_report:{},outbound_request_id:null,
 switch_request_id:null,grid_owner_data_request_id:null,partner_export_id:null,customer_id:null,site_id:null,metering_point_id:null,grid_owner_id:null,...own}) as EdielMessageRow
const original=()=>row({id:SOURCE,direction:'outbound',message_family:'PRODAT',message_code:'Z03',status:'sent',raw_payload:z03,message_sent_at:'2026-09-30T11:00:00Z'})
const answer=(raw:string,own:Partial<EdielMessageRow>={})=>row({id:ACK,direction:'inbound',message_family:'APERAK',message_code:'APERAK',status:'received',raw_payload:raw,message_received_at:'2026-09-30T12:00:00Z',...own})

let sql:Awaited<ReturnType<typeof createProdatSourceValidationSql>>
beforeAll(async()=>{sql=await createProdatSourceValidationSql()},60000)
afterAll(async()=>{await sql?.close()})
beforeEach(()=>vi.clearAllMocks())

it.each([['the installation of the wrong LIN number',sequence],['an installation next to a header fault',[...header,...sequence]]])(
 'an incoming BGM 27 that names %s rejects our whole Z03',async(_name,errors)=>{
 const raw=reply('27',errors),message=answer(raw),candidates=[original()]
 expect(readInboundAckSourceCorrelation(message)).toMatchObject({classification:{outcome:'negative'},scope:'message',wholeSourceOutcome:'negative',acknowledgedReferences:['CASE-2']})
 expect(readInboundAckSourceCorrelation(message)).not.toHaveProperty('scopedOutcomes')
 expect(qualifyInboundAckSourceCandidates({ackMessage:message,candidates,expectedCompanyId:COMPANY})).toMatchObject({status:'unique',sourceMessage:{id:SOURCE}})
 // The database reads the same answer as one negative outcome for the message.
 const scopes=await sql.scopes(raw,z03)
 expect(scopes).toEqual([{scope:'message',reference:'OWN-DOC',physicalReference:{documentId:'OWN-DOC'},outcome:'negative'}])

 const tables:Record<string,Row[]>={ediel_messages:[original() as unknown as Row,message as unknown as Row],ediel_message_events:[],customer_cases:[],customer_case_events:[],audit_logs:[]}
 const db=createFakeSupabase({tables}).client;io.from.mockImplementation((table:string)=>{const query=db.from(table);return Object.assign(query,{single:()=>query.maybeSingle()})})
 io.rpc.mockImplementation(async(name:string,args:Row)=>{
  expect(args).toMatchObject({p_company_id:COMPANY,p_ack_message_id:ACK})
  if(name==='gridex_read_committed_inbound_ack_v2')return {data:null,error:null}
  if(name==='gridex_read_inbound_ack_source_v1')return {data:{version:1,sourceMessage:original()},error:null}
  if(name==='gridex_apply_inbound_ack_source_v1'){
   expect(args).toMatchObject({p_source_message_id:SOURCE,p_actor_user_id:ACTOR})
   const whole=scopes.some(scope=>scope.scope==='message'&&scope.outcome==='negative')
   return {data:{version:1,sourceMessage:{...original(),status:'failed',aperak_status:'rejected'},outcome:'negative',finalAckReached:true,wholeSourceRejected:whole,sourceAccepted:false,failureReason:null},error:null}
  }
  throw Error(`undeclared rpc ${name}`)
 })
 expect(await processInboundAckMessage({actorUserId:ACTOR,message})).toMatchObject({outcome:'negative',wholeSourceRejected:true,sourceAccepted:false,sourceMessage:{id:SOURCE,company_id:COMPANY}})
 expect(io.rpc.mock.calls.filter(([name])=>name==='gridex_apply_inbound_ack_source_v1')).toHaveLength(1)
})

it('an incoming BGM 27 never reaches another original, company or installation',()=>{
 const candidates=[original()]
 expect(qualifyInboundAckSourceCandidates({ackMessage:answer(reply('27',sequence)),candidates,expectedCompanyId:OTHER_COMPANY})).toMatchObject({status:'unresolved',sourceMessage:null})
 expect(qualifyInboundAckSourceCandidates({ackMessage:answer(reply('27',sequence).replace('CASE-2','CASE-9')),candidates})).toMatchObject({status:'unresolved',sourceMessage:null})
 expect(qualifyInboundAckSourceCandidates({ackMessage:answer(reply('27',sequence).replace('OWN-DOC','OTHER-DOC')),candidates})).toMatchObject({status:'unresolved',sourceMessage:null})
})

it('BGM 34 still answers one installation at a time and refuses an error without its installation',()=>{
 expect(readInboundAckSourceCorrelation(answer(reply('34',sequence)))).toMatchObject({scope:'object',scopedOutcomes:[{reference:'CASE-2',outcome:'negative'}]})
 expect(readInboundAckSourceCorrelation(answer(reply('34',sequence)))).not.toHaveProperty('wholeSourceOutcome')
 expect(()=>readInboundAckSourceCorrelation(answer(reply('34',[...header,...sequence])))).toThrow('ack_processed_negative_scope_unavailable')
})

// r4456: 25.18. En sen nekande kvittens ändrar inte ett byte som nätägaren redan har bekräftat.
// Mottagningen sätter bytet till avvisat först. Samma kvittens ska ändå sluta som misslyckat, men aldrig ändra nätägarens eget nej.
const byAck='APERAK avvisade Ediel-meddelandet.',byContrl='CONTRL avvisade Ediel-meddelandet.'
it.each([['accepted',0,null,null],['completed',0,null,null],['submitted',1,null,null],['rejected',1,byAck,null],['rejected',1,byContrl,null],
 ['rejected',0,'Nätägaren nekade bytet.',null],['rejected',0,null,null],['rejected',0,byContrl,'2026-11-01'],['failed',0,byContrl,null]] as const)('ett nekande svar på hela meddelandet när bytet är %s (%s skrivning, orsak %s, bekräftat %s)',async(status,writes,failure_reason,confirmed_start_date)=>{
 const SWITCH=id(9),source={...original(),switch_request_id:SWITCH},message=answer(reply('27',sequence))
 const tables:Record<string,Row[]>={ediel_messages:[source as unknown as Row,message as unknown as Row],ediel_message_events:[],customer_cases:[],customer_case_events:[],audit_logs:[],
  supplier_switch_requests:[{id:SWITCH,company_id:COMPANY,status,failure_reason,confirmed_start_date}],supplier_switch_events:[]}
 const db=createFakeSupabase({tables}).client;io.from.mockImplementation((table:string)=>{const query=db.from(table);return Object.assign(query,{single:()=>query.maybeSingle()})})
 io.rpc.mockImplementation(async(name:string)=>{
  if(name==='gridex_read_committed_inbound_ack_v2')return {data:null,error:null}
  if(name==='gridex_read_inbound_ack_source_v1')return {data:{version:1,sourceMessage:source},error:null}
  if(name==='gridex_apply_inbound_ack_source_v1')return {data:{version:1,sourceMessage:{...source,status:'failed',aperak_status:'rejected'},outcome:'negative',finalAckReached:true,wholeSourceRejected:true,sourceAccepted:false,failureReason:null},error:null}
  if(name==='gridex_transition_supplier_switch_v1')return {data:{request:{id:SWITCH,status:'failed'}},error:null}
  return {data:null,error:null}
 })
 await processInboundAckMessage({actorUserId:ACTOR,message})
 expect(io.rpc.mock.calls.filter(([name])=>name==='gridex_transition_supplier_switch_v1')).toHaveLength(writes)
 if(writes)expect(io.rpc).toHaveBeenCalledWith('gridex_transition_supplier_switch_v1',expect.objectContaining({p_company_id:COMPANY,p_patch:expect.objectContaining({status:'failed'})}))
 expect(tables.supplier_switch_events).toEqual([expect.objectContaining({company_id:COMPANY,event_status:writes?'failed':status,payload:expect.objectContaining({ackEdielMessageId:ACK})})])
})
