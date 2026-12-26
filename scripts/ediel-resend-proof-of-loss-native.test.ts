// r4456: NY.03, IN.14, E10
// Native: a genuine queued Z03 is lost after DATA. It is never sent again by itself. An operator may
// requeue it only after the counterparty has confirmed that the file is missing, and an acknowledgement
// that is linked while the requeue runs stops it. The Z03 is bound to its switch, so the same row and the same
// file are sent again as one new attempt; the first attempt stays as it was (NY.03). Two real database connections prove the race.
// Only external SMTP is replaced. Synthetic tenants, contract and legal inputs come from the fixture.
import {spawn} from 'node:child_process'
import {afterEach,expect,it,vi} from 'vitest'
vi.mock('server-only',()=>({}))
const smtp=vi.hoisted(()=>vi.fn())
vi.mock('nodemailer',()=>({default:{createTransport:()=>({sendMail:smtp})}}))
import {seedNormalSwitchNativeFixture,futureNativeSupplyDate,nativeSql as sql,literal} from './helpers/ediel-normal-switch-native-fixture'
import {sendOutboxItem} from '@/lib/ediel/outbox/sendOutboxItem'
import {processEdielOutbox} from '@/lib/ediel/outbox/processEdielOutbox'
import {requeueEdielOutboundWithNewInterchange} from '@/lib/ediel/outbox/requeueOutbound'
import {readEdifactInterchangeReference} from '@/lib/ediel/outbox/interchangeReissue'
import {readResendEvidence,saveCounterpartyFact} from '@/lib/ediel/sla/withdrawalWatch'

afterEach(()=>{smtp.mockReset();vi.unstubAllEnvs()})
function configureSmtp(){for(const [key,value] of Object.entries({EDIEL_SHARED_MAILBOX_ADDRESS:'synthetic@example.invalid',EDIEL_APP_DKIM_ENABLED:'false',EMAIL_PROVIDER:'resend',EDIEL_SMTP_FROM:'synthetic@example.invalid',EDIEL_SMTP_USER:'synthetic@example.invalid',EDIEL_SMTP_PASS:'synthetic-only',EDIEL_EMAIL_PROVIDER:'strato'}))vi.stubEnv(key,value)}
async function lostAfterData(){
 configureSmtp()
 const f=await seedNormalSwitchNativeFixture({requestedStartDate:futureNativeSupplyDate()}),messageId=f.originalZ03.id
 const outboxId=sql<string>(`SELECT to_jsonb(id) FROM public.ediel_outbox WHERE company_id=${literal(f.companyId)} AND ediel_message_id=${literal(messageId)}`)
 smtp.mockRejectedValue(Object.assign(Error('synthetic loss after DATA'),{code:'ETIMEDOUT',command:'DATA'}))
 expect(await sendOutboxItem({actorUserId:f.actorUserId,outboxItemId:outboxId})).toMatchObject({status:'delivery_uncertain'})
 // A restarted worker leaves the uncertain row alone.
 expect(await processEdielOutbox({actorUserId:f.actorUserId,companyId:f.companyId,environment:'test'})).toMatchObject({processed:0})
 expect(smtp).toHaveBeenCalledTimes(1)
 const scope={companyId:f.companyId,outboxId}
 const requeue=()=>requeueEdielOutboundWithNewInterchange({...scope,actorUserId:f.actorUserId,reason:'Synthetic requeue after timeout'})
 const contact=(outcome:'missing'|'unknown')=>saveCounterpartyFact({companyId:f.companyId,messageId,actorUserId:f.actorUserId,kind:'contact',
  facts:{contactedAt:new Date().toISOString(),channel:'phone',counterpartyContact:'Synthetic desk',reference:'case 1',outcome,confirmation:'Synthetic answer'}})
 return{...f,messageId,outboxId,scope,requeue,contact}
}
const messages=(companyId:string)=>sql<number>(`SELECT to_jsonb(count(*)) FROM public.ediel_messages WHERE company_id=${literal(companyId)}`)
const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))

it('a lost Z03 is sent again once as the same file, only after the counterparty has confirmed that the file is missing',async()=>{
 const f=await lostAfterData(),before=messages(f.companyId)
 await expect(f.requeue()).rejects.toThrow('ediel_requeue_contact_required')
 await f.contact('unknown')
 await expect(f.requeue()).rejects.toThrow('ediel_requeue_contact_not_sufficient')
 expect(messages(f.companyId)).toBe(before)
 await f.contact('missing')
 expect(await readResendEvidence(f.scope)).toMatchObject({uncertain:true,blocker:null,contactOutcome:'missing'})
 const file=()=>sql<{raw:string;hash:string;interchange:string}>(`SELECT jsonb_build_object('raw',raw_payload,'hash',encode(sha256(convert_to(raw_payload,'UTF8')),'hex'),'interchange',interchange_reference) FROM public.ediel_messages WHERE id=${literal(f.messageId)}`)
 const attempts=()=>sql<Array<{id:string;classification:string;observed_at:string;binding:{originalHash:string}}>>(`SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.entered_at,a.id),'[]') FROM gridex_ediel_transport.attempts a WHERE company_id=${literal(f.companyId)} AND message_id=${literal(f.messageId)}`)
 const rows=()=>sql(`SELECT jsonb_agg(jsonb_build_object('id',id,'message',ediel_message_id,'status',status)) FROM public.ediel_outbox WHERE company_id=${literal(f.companyId)}`)
 const original=file(),first=attempts()
 expect(first).toMatchObject([{classification:'unknown',binding:{originalHash:original.hash}}])
 expect(readEdifactInterchangeReference(original.raw)).toBe(original.interchange)

 // Two clicks at once: one requeue, the same message, row and UNB reference.
 const clicks=await Promise.allSettled([f.requeue(),f.requeue()]),done=clicks.flatMap(click=>click.status==='fulfilled'?[click.value]:[])
 expect(done).toEqual([{requeueId:expect.any(String),messageId:f.messageId,outboxId:f.outboxId,interchangeReference:original.interchange,sameMessage:true}])
 expect(clicks.find(click=>click.status==='rejected')).toMatchObject({reason:{message:'ediel_requeue_status_not_requeueable'}})
 await expect(f.requeue()).rejects.toThrow('ediel_requeue_status_not_requeueable')
 expect(rows()).toEqual([{id:f.outboxId,message:f.messageId,status:'queued'}])
 expect(sql(`SELECT jsonb_agg(jsonb_build_object('company',company_id,'message',message_id,'outbox',outbox_id,'left',may_have_left,'previous',previous_attempt_id,'actor',actor_user_id,'stopped',stopped_at)) FROM gridex_ediel_transport.same_file_requeues_v1 WHERE company_id=${literal(f.companyId)}`))
  .toEqual([{company:f.companyId,message:f.messageId,outbox:f.outboxId,left:true,previous:first[0].id,actor:f.actorUserId,stopped:null}])
 expect(sql(`SELECT jsonb_agg(jsonb_build_object('log',id,'actor',actor_user_id,'status',old_values->>'status','outcome',metadata#>>'{contact,outcome}','by',metadata#>>'{contact,recordedBy}')) FROM public.audit_logs WHERE company_id=${literal(f.companyId)} AND action='ediel_outbox.requeue_same_message'`))
  .toEqual([{log:done[0].requeueId,actor:f.actorUserId,status:'delivery_uncertain',outcome:'missing',by:f.actorUserId}])
 // No copy and no journal of a replacement. Nothing is sent by the requeue itself.
 expect(sql(`SELECT to_jsonb(count(*)) FROM public.ediel_outbound_requeues WHERE company_id=${literal(f.companyId)}`)).toBe(0)
 expect(messages(f.companyId)).toBe(before);expect(attempts()).toEqual(first);expect(smtp).toHaveBeenCalledTimes(1)

 // The next send is one new attempt with exactly the same file.
 smtp.mockResolvedValue({accepted:['recipient@example.invalid'],rejected:[],messageId:'<synthetic-resend@example.invalid>',response:'250 synthetic accepted'})
 expect(await sendOutboxItem({actorUserId:f.actorUserId,outboxItemId:f.outboxId})).toMatchObject({status:'sent',delivery:'new_acceptance'})
 expect(smtp).toHaveBeenCalledTimes(2)
 const after=attempts()
 expect(after).toHaveLength(2)
 expect(after.find(attempt=>attempt.id===first[0].id)).toEqual(first[0])
 expect(after.find(attempt=>attempt.id!==first[0].id)).toMatchObject({classification:'accepted',binding:{originalHash:original.hash}})
 expect(file()).toEqual(original);expect(messages(f.companyId)).toBe(before)
 expect(rows()).toEqual([{id:f.outboxId,message:f.messageId,status:'sent'}])
 // A sent file is not sent again without a new answer from the counterparty.
 await expect(f.requeue()).rejects.toThrow('ediel_requeue_contact_required')
 expect(await processEdielOutbox({actorUserId:f.actorUserId,companyId:f.companyId,environment:'test'})).toMatchObject({processed:0})
 expect(smtp).toHaveBeenCalledTimes(2)
},300000)

it('an acknowledgement that is linked while the requeue runs stops it',async()=>{
 const f=await lostAfterData(),before=messages(f.companyId)
 await f.contact('missing')
 // Links the answer under the same table lock as the acknowledgement authority, and holds it.
 const child=spawn('psql',['postgresql://postgres:postgres@127.0.0.1:54322/postgres','-XAtq','-v','ON_ERROR_STOP=1'],{stdio:['pipe','pipe','pipe']})
 let output='',held!:()=>void
 const locked=new Promise<void>(resolve=>{held=resolve}),closed=new Promise<number|null>(resolve=>child.on('close',resolve))
 child.stdout.on('data',data=>{output+=data;if(output.includes('locked'))held()});child.stderr.on('data',data=>{output+=data})
 child.stdin.write(`BEGIN;LOCK TABLE public.ediel_messages IN SHARE ROW EXCLUSIVE MODE;SELECT 'locked';\n`)
 await Promise.race([locked,closed.then(()=>{throw Error('lock_session_failed: '+output)})])
 let settled=false
 const requeue=f.requeue().finally(()=>{settled=true}),refused=expect(requeue).rejects.toThrow('ediel_requeue_acknowledged')
 await pause(2000)
 expect(settled).toBe(false)
 child.stdin.end(`UPDATE public.ediel_messages SET contrl_status='accepted' WHERE id=${literal(f.messageId)} AND company_id=${literal(f.companyId)};COMMIT;\n`)
 expect({code:await closed,output}).toMatchObject({code:0})
 await refused
 expect(messages(f.companyId)).toBe(before)
},300000)
