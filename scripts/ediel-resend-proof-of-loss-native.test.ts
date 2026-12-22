// r4456: NY.03, IN.14, E10
// Native: a genuine queued Z03 is lost after DATA. It is never sent again by itself. An operator may
// requeue it only after the counterparty has confirmed that the file is missing, and an acknowledgement
// that is linked while the requeue runs stops it. Two real database connections prove the race.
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

it('a lost Z03 is requeued once, only after the counterparty has confirmed that the file is missing',async()=>{
 const f=await lostAfterData(),before=messages(f.companyId)
 await expect(f.requeue()).rejects.toThrow('ediel_requeue_contact_required')
 await f.contact('unknown')
 await expect(f.requeue()).rejects.toThrow('ediel_requeue_contact_not_sufficient')
 expect(messages(f.companyId)).toBe(before)
 await f.contact('missing')
 expect(await readResendEvidence(f.scope)).toMatchObject({uncertain:true,blocker:null,contactOutcome:'missing'})
 const result=await f.requeue()
 expect(sql(`SELECT jsonb_build_object('original',original_message_id,'status',original_status,'outcome',counterparty_contact->>'outcome','by',counterparty_contact->>'recordedBy') FROM public.ediel_outbound_requeues WHERE new_message_id=${literal(result.messageId)}`))
  .toEqual({original:f.messageId,status:'delivery_uncertain',outcome:'missing',by:f.actorUserId})
 await expect(f.requeue()).rejects.toThrow('ediel_requeue_already_superseded')
 expect(messages(f.companyId)).toBe(before+1)
 expect(smtp).toHaveBeenCalledTimes(1)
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
