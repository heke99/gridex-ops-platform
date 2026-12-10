// These explicitly declared receipt ports prove consumers, not authentic mail
// trust, T duplicate response policy or native acceptance.
import{beforeEach,describe,expect,it,vi}from'vitest'
const io=vi.hoisted(()=>({read:vi.fn(),record:vi.fn(),events:vi.fn(),acks:vi.fn(),create:vi.fn(),queue:vi.fn(),safe:vi.fn(),inbound:vi.fn(),parse:vi.fn(),status:vi.fn(),task:vi.fn(),match:'matched',mailCompany:null as string|null}))
vi.mock('@/lib/ediel/inbound/receptions',async(original)=>({...await original<object>(),readInboundReceptionRequest:io.read,recordInboundReception:io.record}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{
 rpc:async(name:string,args:Record<string,unknown>)=>{
  if(name!=='ediel_read_unattributed_technical_intake_v1')throw Error(`Undeclared reception fixture RPC: ${name}`)
  expect(args).toEqual({p_inbound_email_message_id:'00000000-0000-4000-8000-000000000010',p_source_message_id:null,p_actor_user_id:'00000000-0000-4000-8000-000000000002'})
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
const company='00000000-0000-4000-8000-000000000001',actor='00000000-0000-4000-8000-000000000002',sourceId='00000000-0000-4000-8000-000000000003',mail='00000000-0000-4000-8000-000000000010',parse='00000000-0000-4000-8000-000000000020',raw='SYNTHETIC ORIGINAL'
const held:InboundReception={companyId:company,sourceMessageId:sourceId,inboundEmailMessageId:mail,parseResultId:parse,receptionId:'receipt',classification:'protocol_duplicate',isReplay:false,receivedAt:'2026-10-01T00:00:00Z',canonicalPayloadHash:'a'.repeat(64),receivedPayloadHash:'a'.repeat(64),responseRequestId:'request',status:'held',reason:'authentic_duplicate_transport_response_policy_required',businessEffectAuthorized:false}
beforeEach(()=>{vi.resetAllMocks();io.match='matched';io.mailCompany=null;io.parse.mockResolvedValue(parse);io.safe.mockRejectedValue(new InboundReceptionHeldError(held));io.inbound.mockRejectedValue(new InboundReceptionHeldError(held));io.read.mockResolvedValue(held);io.acks.mockResolvedValue([])})
describe('new receipt held projection and existing ACK separation',()=>{
 it.each(['matched','missing'])('keeps NEWmail held and stops business work/status overwrite for %s ingress',async(match)=>{
  io.match=match
  expect(await processInboundEmailMessage({inboundEmailMessageId:mail,actorUserId:actor})).toEqual({status:'manual_review',companyId:company,parseResultId:parse})
  expect(io.task).toHaveBeenCalledOnce();expect(io.task).toHaveBeenCalledWith(expect.objectContaining({taskType:'ediel_duplicate_response_held',metadata:expect.objectContaining({sourceId:'request',inboundEmailMessageId:mail})}))
  expect(io.status).not.toHaveBeenCalled();expect(io.create).not.toHaveBeenCalled();expect(io.queue).not.toHaveBeenCalled()
  if(match==='missing')expect(io.inbound).toHaveBeenCalledWith(expect.objectContaining({actorUserId:actor,environment:'test',parseResultId:parse}))
 })
 // OPS-1811-14 (port of #1244): a reference conflict is not a pending duplicate answer.
 it('gives a held reference conflict its own work heading and keeps both originals reachable',async()=>{
  const conflict:InboundReception={...held,classification:'identity_conflict',receivedPayloadHash:'b'.repeat(64),reason:'identity_conflict_requires_review'}
  io.safe.mockRejectedValue(new InboundReceptionHeldError(conflict));io.inbound.mockRejectedValue(new InboundReceptionHeldError(conflict))
  expect(await processInboundEmailMessage({inboundEmailMessageId:mail,actorUserId:actor})).toEqual({status:'manual_review',companyId:company,parseResultId:parse})
  expect(io.task).toHaveBeenCalledOnce()
  const task=io.task.mock.calls[0][0]
  expect(task.title).toBe('Referenskonflikt i Ediel-mottagning kräver granskning')
  expect(task.title).not.toMatch(/dubblettsvar/)
  expect(task.metadata).toMatchObject({sourceId:'request',inboundEmailMessageId:mail,sourceMessageId:sourceId,reception:{classification:'identity_conflict'}})
 })
 it('keeps the duplicate-response heading for a genuine protocol duplicate',async()=>{
  await processInboundEmailMessage({inboundEmailMessageId:mail,actorUserId:actor})
  expect(io.task.mock.calls[0][0].title).toBe('Ny Ediel-mottagning väntar på källbelagt dubblettsvar')
 })
})
