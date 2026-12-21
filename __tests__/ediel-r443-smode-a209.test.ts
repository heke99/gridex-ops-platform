// r443: D43.3 (R44.3 rad 147)
// A209 i kvittensen på Z14N (avslag, Z96) i P 27.A: registrets FP-03 / PA-209 (P §3.3 s. 92,
// §3.5 s. 107): positivt APERAK återger A226 (RFF+LI) ur originalets F226; A209 (RFF+Z07) återges
// bara när originalet bär ett anläggnings-id. Z14N sänds utan 209, så svaret får inget Z07.
// Den riktiga kvittensberedningen (prepareSourceAckDraft) och renderingen körs; endast
// databasläsningarna av identitet och tidigare kvittenser är deklarerad IO.
import {beforeEach,expect,it,vi} from 'vitest'
import {createHash} from 'node:crypto'
import {EdifactEnvelopeCodec} from '@/lib/ediel/core/edifactEnvelopeCodec'
import {segmentComposite,tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import {prepareSourceAckDraft} from '@/lib/ediel/ack/prepareSourceAckDraft'
import type {EdielMessageRow} from '@/lib/ediel/types'
const io=vi.hoisted(()=>({source:{} as EdielMessageRow,originals:[] as EdielMessageRow[],reads:0}))
const company='00000000-0000-4000-8000-000000000002',actor='00000000-0000-4000-8000-000000000050'
vi.mock('@/lib/supabase/service',()=>({supabaseService:{
 rpc:async(name:string,args:Record<string,unknown>)=>{
  if(name==='gridex_actor_has_company_permission')return {data:args.p_company_id===company&&args.p_actor_user_id===actor&&args.p_permission==='communication.write',error:null}
  if(name!=='gridex_read_outbound_acks_for_source_v2')throw Error('UNEXPECTED_NATIVE_PORT:'+name)
  io.reads++;expect(args).toEqual({p_source_message_id:io.source.id,p_ack_family:'APERAK',p_actor_user_id:actor,p_phase:expect.stringMatching(/^(prepare|read)$/)})
  return {data:{version:2,executionActorUserId:actor,executionPhase:args.p_phase,sourceMessageId:io.source.id,sourcePayloadHash:createHash('sha256').update(io.source.raw_payload!).digest('hex'),companyId:company,environment:'test',
   originals:io.originals.map(message=>({status:'qualified',message,payloadHash:createHash('sha256').update(message.raw_payload!).digest('hex')}))},error:null}
 },
 from:(table:string)=>{const q={select:()=>q,eq:()=>q,not:()=>q,maybeSingle:async()=>({error:null,data:table==='company_memberships'
  ?{company_id:company,user_id:actor,status:'active',is_active:true,accepted_at:'2026-01-01T00:00:00Z'}:{id:actor,user_status:'active'}})};return q}
}}))


function z14n(identity:string){
 const rawPayload=EdifactEnvelopeCodec.encode({sender:'12345',senderQualifier:'14',receiver:'54321',receiverQualifier:'14',environment:'test',applicationReference:'23-DGI-PRODAT',interchangeReference:'SOURCE',acknowledgementRequest:true,createdAt:new Date('2027-04-02T10:00:00Z'),
  messages:[{messageReference:'M',messageTypeToken:'PRODAT:D:97A:UN:E2SE7A',businessSegments:['BGM+Z14+D+9+AB','DTM+137:202704021100:203','DTM+ZZZ:1:805',
   'NAD+FR+12345:160:SVK+++++++SE','NAD+DO+54321:160:SVK+++++++SE',`LIN+1${identity?'++'+identity:''}`,'CCI++Z13','CAV+Z96','CCI++Z23','CAV+A13','RFF+LI:REQUEST-S']}]})
 return {id:'00000000-0000-4000-8000-000000000001',company_id:company,environment:'test',direction:'inbound',message_standard:'edifact',message_family:'PRODAT',message_code:'Z14',
  raw_payload:rawPayload,message_received_at:'2027-04-02T10:00:00Z',created_at:'2027-04-02T10:00:00Z',status:'received',sender_ediel_id:'12345',receiver_ediel_id:'54321',
  application_reference:'23-DGI-PRODAT',parsed_payload:{},validation_report:{}} as EdielMessageRow
}
const refs=(raw:string)=>{const wire=tokenizeEdifact(raw);return wire.segments.filter(segment=>segment.tag==='RFF').map(segment=>segmentComposite(segment,1,wire.una))}
beforeEach(()=>{io.originals=[];io.reads=0})

it('positivt APERAK på Z14N utan 209 återger A226 men inget A209',async()=>{
 io.source=z14n('')
 const prepared=await prepareSourceAckDraft({actorUserId:actor,sourceMessage:io.source,ackFamily:'APERAK',outcome:'positive',relatedTransactionReference:'REQUEST-S'})
 expect(prepared.kind).toBe('draft');if(prepared.kind!=='draft')return
 const found=refs(prepared.draft.rawPayload!)
 expect(found).toContainEqual(['LI','REQUEST-S'])
 expect(found.some(ref=>ref[0]==='Z07')).toBe(false)
 expect(prepared.draft.rawPayload).toContain('ERC+100')
})
