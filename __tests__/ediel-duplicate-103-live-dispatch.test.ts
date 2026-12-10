// masterplan: ACK-09, AT-ACK-09
// ACK-09 on the live path: lib/inbound-mail/edielInboundProcessor.ts is the producer that the
// mailbox poller runs for every retained mail. A new received protocol duplicate is answered
// with the prescribed duplicate response through the shared native 103 command; an internal
// replay, an identity conflict or a failed preparation never mints one, and none of them
// repeats business effects or drops the receipt silently. The reception classifier, the
// duplicate source authority and the 103 wire are proven by their owner tests
// (ediel-genuine-duplicate-103-response, ediel-inbound-duplicate-scope, the SQL regression).
// Declared reception ports; no mail trust or native acceptance is claimed here.
import{beforeEach,describe,expect,it,vi}from'vitest'
const dup=vi.hoisted(()=>({prepare:vi.fn()}))
vi.mock('@/lib/ediel/inbound/duplicateResponses',()=>({prepareDuplicate103Response:dup.prepare}))
const io=vi.hoisted(()=>({read:vi.fn(),record:vi.fn(),events:vi.fn(),acks:vi.fn(),create:vi.fn(),queue:vi.fn(),safe:vi.fn(),inbound:vi.fn(),parse:vi.fn(),status:vi.fn(),task:vi.fn(),match:'matched',actor:'00000000-0000-4000-8000-000000000002' as string|null,mailCompany:null as string|null}))
vi.mock('@/lib/ediel/inbound/receptions',async(original)=>({...await original<object>(),readInboundReceptionRequest:io.read,recordInboundReception:io.record}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{
 rpc:async(name:string,args:Record<string,unknown>)=>{
  if(name!=='ediel_read_unattributed_technical_intake_v1')throw Error(`Undeclared reception fixture RPC: ${name}`)
  expect(args).toEqual({p_inbound_email_message_id:'00000000-0000-4000-8000-000000000010',p_source_message_id:null,p_actor_user_id:io.actor})
  // This ordinary reception has no protected technical birth; null grants no authority.
  return{data:null,error:null}
 },
 from:(table:string)=>{const q={select:()=>q,eq:()=>q,is:()=>q,update:(patch:{company_id?:string})=>{if(table==='inbound_email_messages'&&patch.company_id)io.mailCompany=patch.company_id;return q},order:()=>q,limit:async()=>({data:[],error:null}),maybeSingle:async()=>({data:table==='inbound_email_messages'?{id:'00000000-0000-4000-8000-000000000010',body_text:"UNB+UNOC:3+54321:ZZ+21660:ZZ+261001:0000+OWN+++++23-DDQ-PRODAT'UNH+1+PRODAT:D:96B:UN:E2SE6A'BGM+Z02+OWN+9'LIN+1'UNT+4+1'UNZ+1+OWN'",environment:'test',company_id:io.mailCompany,ediel_mailboxes:{id:'00000000-0000-4000-8000-000000000004',environment:'test'}}:null,error:null})};return q}}}))
vi.mock('@/lib/inbound-mail/inboundStatusUpdater',()=>({applySafeInboundStatusUpdate:io.safe,createInboundEdielMessage:io.inbound,createParseResult:io.parse,createUnresolvedInboundEdielMessage:vi.fn(),updateInboundEmailProcessingStatus:io.status}))
vi.mock('@/lib/inbound-mail/inboundTaskFactory',()=>({createInboundMailTask:io.task}))
vi.mock('@/lib/inbound-mail/inboundTenantResolver',()=>({resolveTenantForInboundEdiel:vi.fn(async()=>({status:'resolved',companyId:'00000000-0000-4000-8000-000000000001',shared:null}))}))
vi.mock('@/lib/inbound-mail/inboundMatcher',()=>({matchOutboundRequestForInbound:vi.fn(async()=>({status:io.match,entityId:'out',entityType:'ediel_message',reasons:[],candidates:[{customer_id:'00000000-0000-4000-8000-000000000009'}]})),matchMeteringPointForInbound:vi.fn(async()=>({status:'missing',entityId:null,reasons:[],candidates:[]}))}))
vi.mock('@/lib/ediel/core/kernel',()=>({createCanonicalAckMessage:io.create,registerInboundCanonicalMessage:vi.fn()}))
vi.mock('@/lib/ediel/db',()=>({createEdielMessageEvent:io.events,listAckMessagesForSource:io.acks}))
vi.mock('@/lib/ediel/outbox/createOutboxItem',()=>({createOutboxItem:io.queue}))
import{InboundReceptionHeldError,type InboundReception}from'@/lib/ediel/inbound/receptions'
import{processInboundEmailMessage}from'@/lib/inbound-mail/edielInboundProcessor'
const company='00000000-0000-4000-8000-000000000001',actor='00000000-0000-4000-8000-000000000002',sourceId='00000000-0000-4000-8000-000000000003',mail='00000000-0000-4000-8000-000000000010',parse='00000000-0000-4000-8000-000000000020'
const held:InboundReception={companyId:company,sourceMessageId:sourceId,inboundEmailMessageId:mail,parseResultId:parse,receptionId:'receipt',classification:'protocol_duplicate',isReplay:false,receivedAt:'2026-10-01T00:00:00Z',canonicalPayloadHash:'a'.repeat(64),receivedPayloadHash:'a'.repeat(64),responseRequestId:'request',status:'held',reason:'authentic_duplicate_transport_response_policy_required',businessEffectAuthorized:false}
const hold=(reception:InboundReception)=>{io.safe.mockRejectedValue(new InboundReceptionHeldError(reception));io.inbound.mockRejectedValue(new InboundReceptionHeldError(reception))}
beforeEach(()=>{vi.resetAllMocks();io.match='matched';io.actor=actor;io.mailCompany=null;io.parse.mockResolvedValue(parse);hold(held);io.read.mockResolvedValue(held);io.acks.mockResolvedValue([]);dup.prepare.mockResolvedValue({ackMessage:{id:'new-103'},replayed:false})})
// No ordinary business work, status overwrite, ordinary ACK draft or queue entry.
const noBusinessEffect=()=>{expect(io.status).not.toHaveBeenCalled();expect(io.create).not.toHaveBeenCalled();expect(io.queue).not.toHaveBeenCalled();expect(io.events).not.toHaveBeenCalled()}
describe('ACK-09 on the live inbound processor',()=>{
 it.each([['matched',false],['matched',true],['missing',false]] as const)('a new received protocol duplicate (%s ingress, replayed=%s) gets the prescribed duplicate response exactly once and no second business effect',async(match,replayed)=>{
  io.match=match;dup.prepare.mockResolvedValue({ackMessage:{id:'new-103'},replayed})
  expect(await processInboundEmailMessage({inboundEmailMessageId:mail,actorUserId:actor})).toEqual({status:'protocol_response_prepared',companyId:company,parseResultId:parse})
  expect(dup.prepare).toHaveBeenCalledExactlyOnceWith({companyId:company,sourceMessageId:sourceId,inboundEmailMessageId:mail,actorUserId:actor})
  // The receipt is answered, not parked: no held task, and nothing ordinary runs again.
  expect(io.task).not.toHaveBeenCalled();noBusinessEffect()
 })
 it.each(['current_actor_denied: private source details','duplicate_source_unqualified','ediel_wire_reference_namespace_collision: x'])('a failed duplicate response (%s) is never dropped silently: the receipt stays held for review with the failure code only',async message=>{
  dup.prepare.mockRejectedValue(new Error(message))
  expect(await processInboundEmailMessage({inboundEmailMessageId:mail,actorUserId:actor})).toEqual({status:'manual_review',companyId:company,parseResultId:parse})
  expect(dup.prepare).toHaveBeenCalledOnce();expect(io.task).toHaveBeenCalledOnce()
  const task=io.task.mock.calls[0][0]
  expect(task).toMatchObject({taskType:'ediel_duplicate_response_held',title:'Ny Ediel-mottagning väntar på källbelagt dubblettsvar',
   metadata:{sourceId:'request',sourceMessageId:sourceId,inboundEmailMessageId:mail,parseResultId:parse,protocolResponseFailureCode:message.split(/[:\s]/)[0],reception:{classification:'protocol_duplicate'}}})
  expect(JSON.stringify(task)).not.toContain('private source details')
  noBusinessEffect()
 })
 it('without a current actor no response is prepared and the receipt is held, not discarded',async()=>{
  io.actor=null
  expect(await processInboundEmailMessage({inboundEmailMessageId:mail})).toMatchObject({status:'manual_review'})
  expect(dup.prepare).not.toHaveBeenCalled()
  expect(io.task).toHaveBeenCalledOnce();expect(io.task.mock.calls[0][0].metadata).toMatchObject({protocolResponseFailureCode:'current_actor_required'})
  noBusinessEffect()
 })
 it.each(['identity_conflict','first_reception'] as const)('a held %s is not a protocol duplicate: no duplicate response is minted and the receipt stays held',async classification=>{
  hold({...held,classification,reason:'held-native-original'})
  expect(await processInboundEmailMessage({inboundEmailMessageId:mail,actorUserId:actor})).toEqual({status:'manual_review',companyId:company,parseResultId:parse})
  expect(dup.prepare).not.toHaveBeenCalled();expect(io.task).toHaveBeenCalledOnce()
  expect(io.task.mock.calls[0][0]).toMatchObject({taskType:'ediel_duplicate_response_held',metadata:{reception:{classification},protocolResponseFailureCode:null}})
  noBusinessEffect()
 })
 it('an error that is not a held reception is not swallowed as a duplicate',async()=>{
  io.safe.mockRejectedValue(new Error('synthetic_store_failure'));io.inbound.mockRejectedValue(new Error('synthetic_store_failure'))
  await expect(processInboundEmailMessage({inboundEmailMessageId:mail,actorUserId:actor})).rejects.toThrow('synthetic_store_failure')
  expect(dup.prepare).not.toHaveBeenCalled()
 })
})
