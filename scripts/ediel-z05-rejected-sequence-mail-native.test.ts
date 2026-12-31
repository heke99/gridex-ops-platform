// r4456: R5.22, NY.21, F37
// A Z05L with a wrong LIN number (314) that arrives through the polled mailbox:
// IMAP -> storage -> job -> birth -> positive CONTRL and one negative APERAK for
// the whole message. Supply, contracts and the other company stay as they were.
// Only the grid owner's wire and outgoing SMTP are synthetic.
import {randomUUID} from 'node:crypto'
import {afterEach,expect,it,vi} from 'vitest'
vi.mock('server-only',()=>({}))
vi.mock('nodemailer',async importOriginal=>{
 // Incoming mail is read over real IMAPS. Nothing is sent.
 const real=await importOriginal<typeof import('nodemailer')>()
 return {...real,default:{...real,createTransport:()=>({sendMail:async()=>({accepted:['recipient@example.invalid'],rejected:[],messageId:'<synthetic@example.invalid>',response:'250 synthetic accepted'}),close:()=>undefined})}}
})
import {nativeSql as sql,literal as lit,seedNormalSwitchNativeFixture,type NormalSwitchStageNativeFixture} from './helpers/ediel-normal-switch-native-fixture'
import {seedPollMailbox} from './helpers/natMailFixture'
import {runInboundEdielMailEngine} from '@/lib/inbound-mail/edielMailboxPoller'
import {edielSmtpConfig} from '@/lib/ediel/mailReadiness'
import {EdifactEnvelopeCodec} from '@/lib/ediel/core/edifactEnvelopeCodec'
import {escapeEdifactData} from '@/lib/ediel/core/una'
import {guideOrderedFixtureBody} from '../__tests__/helpers/prodatGuideOrderedFixture'
import {line,characteristic,type Parts} from '../__tests__/fixtures/prodat-register'

type Ground=NormalSwitchStageNativeFixture&{inbox:ReturnType<typeof seedPollMailbox>}
const companies:string[]=[]
afterEach(()=>{
 vi.unstubAllEnvs();vi.restoreAllMocks()
 for(const company of companies.splice(0))sql(`WITH closed AS (UPDATE public.inbound_processing_jobs SET status='failed'
  WHERE company_id=${lit(company)} AND status NOT IN('completed','failed') RETURNING 1) SELECT to_jsonb(count(*)) FROM closed`)
})
async function ground():Promise<Ground>{
 const f=await seedNormalSwitchNativeFixture({requestedStartDate:'2026-10-15',deferOriginal:true});companies.push(f.companyId)
 // The fixture's own switch is unsent and past its start date, so the worker in the poll would move it. It is not under test.
 sql(`WITH parked AS (UPDATE public.customer_operation_jobs SET status='cancelled' WHERE company_id=${lit(f.companyId)} AND status='queued' RETURNING 1) SELECT to_jsonb(count(*)) FROM parked`)
 for(const [key,value] of Object.entries({EDIEL_APP_DKIM_ENABLED:'false',EMAIL_PROVIDER:'resend',EDIEL_SMTP_PASS:'synthetic-only',EDIEL_EMAIL_PROVIDER:'strato'}))vi.stubEnv(key,value)
 const inbox=seedPollMailbox(f.companyId);sendAs(inbox.address)
 const route=randomUUID(),{host,port}=edielSmtpConfig()
 sql(`INSERT INTO public.communication_routes(id,company_id,route_name,route_scope,grid_owner_id,environment_type,target_system,is_active,target_email) VALUES(${lit(route)},${lit(f.companyId)},'Synthetic ACK route','ediel_ack',${lit(f.gridId)},'bilateral_test','ediel',true,'recipient@example.invalid');
 INSERT INTO public.ediel_route_profiles(company_id,communication_route_id,route_name,environment,message_standard,sender_ediel_id,receiver_ediel_id,application_reference,is_enabled,is_active,transport_security_mode,smtp_to,receiver_email,mailbox,smtp_host,smtp_port)
 VALUES(${lit(f.companyId)},${lit(route)},'Synthetic ACK profile','test','edifact',${lit(f.sender)},${lit(f.receiver)},'23-DDQ-PRODAT',true,true,'unencrypted','recipient@example.invalid','recipient@example.invalid',${lit(inbox.address)},${lit(host)},${lit(port)});`)
 return {...f,inbox}
}
/** One account receives and answers: a CONTRL may only leave from the mailbox that got the original. */
function sendAs(address:string){for(const key of ['EDIEL_SHARED_MAILBOX_ADDRESS','EDIEL_SMTP_FROM','EDIEL_SMTP_USER'])vi.stubEnv(key,address)}
/** Z05L with one meter per LIN number. */
function wire(f:Ground,numbers:string[]){
 const ref='S'+randomUUID().replaceAll('-','').slice(0,12)
 const encode=(parts:Parts)=>parts.map(value=>typeof value==='string'?escapeEdifactData(value):value.map(part=>escapeEdifactData(part)).join(':')).join('+')
 const party=(role:string,id:string):Parts=>['NAD',role,[id,'160','SVK'],'','','','','','','SE']
 const body:Parts[]=[party('FR',f.receiver),party('DO',f.sender),...numbers.flatMap((number,index):Parts[]=>{
  const meter=index?'735999000000000008':f.external
  return [line(number,meter,undefined,'9'),['DTM',['93','202610161330','203']],...characteristic('Z13','Z22'),['RFF',['LI',`${ref}-${index+1}`]],['RFF',['Z05',f.gridAreaCode]],
   ['NAD','UD',[f.customerIdentity.id,f.customerIdentity.qualifier,f.customerIdentity.agency],'','Synthetic','Street','City','','12345','SE'],['NAD','IT',[meter,'','9'],'','','Street','Town','','12345','SE'],['NAD','Z02',[f.brpEdielId,'160','SVK']]]})]
 return EdifactEnvelopeCodec.encode({sender:f.receiver,receiver:f.sender,senderQualifier:'ZZ',receiverQualifier:'ZZ',interchangeReference:ref,applicationReference:'23-DDQ-PRODAT',
  acknowledgementRequest:true,environment:'test',messages:[{messageReference:ref,messageTypeToken:'PRODAT:D:97A:UN:E2SE6A',businessSegments:[
   `BGM+Z05+${ref}+9+AB`,'DTM+137:202610071200:203','DTM+ZZZ:1:805',...guideOrderedFixtureBody(body).map(encode)]}]})
}
async function mail(f:Ground,raw:string){
 const client=f.inbox.imapClient();await client.connect()
 try{await client.append('INBOX',f.inbox.edifactMail({messageId:`${randomUUID()}@example.invalid`,edifact:raw}),[],new Date())}finally{await client.logout()}
 return runInboundEdielMailEngine({companyId:f.companyId,environment:'test',mailboxId:f.inbox.mailboxId,force:true,actorUserId:f.actorUserId,allowTestEnvironmentBusinessEffects:true})
}
const rows=(tables:string[],company:string)=>sql(`SELECT jsonb_build_object(${tables.map(table=>`${lit(table)},(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text),'[]') FROM ${table} x WHERE company_id=${lit(company)})`).join(',')})`)
const business=(company:string)=>rows(['public.customer_supply_periods','public.customer_contracts','public.customer_contract_events','public.supplier_switch_requests','public.metering_points','public.customer_sites','public.customer_operation_tasks',
 'public.ediel_inbound_cases','gridex_received_sources.supply_source_transitions'],company)
const messages=(company:string)=>rows(['public.ediel_messages','public.ediel_outbox'],company)
type State={sources:{raw:string;profile:string}[];answers:{family:string;outcome:string;raw:string}[];outbox:number}
const state=(company:string)=>sql<State>(`SELECT jsonb_build_object(
 'sources',(SELECT coalesce(jsonb_agg(jsonb_build_object('raw',raw_payload,'profile',rule_profile_key) ORDER BY created_at),'[]') FROM public.ediel_messages WHERE company_id=${lit(company)} AND direction='inbound'),
 'answers',(SELECT coalesce(jsonb_agg(jsonb_build_object('family',a.message_family,'outcome',a.ack_outcome,'raw',a.raw_payload) ORDER BY a.message_family,a.created_at),'[]') FROM public.ediel_messages a JOIN public.ediel_messages s ON s.id=a.related_message_id AND s.company_id=a.company_id
  WHERE a.company_id=${lit(company)} AND a.direction='outbound' AND s.message_code='Z05'),
 'outbox',(SELECT count(*) FROM public.ediel_outbox o JOIN public.ediel_messages s ON s.id=o.source_message_id WHERE o.company_id=${lit(company)} AND s.message_code='Z05'))`)
/** Every outbound message of the company, also the receipt for a repeated file, which has no message of its own. */
const outbound=(company:string)=>sql<{id:string;family:string;outcome:string|null;raw:string}[]>(`SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'family',message_family,'outcome',ack_outcome,'raw',raw_payload) ORDER BY created_at,id),'[]') FROM public.ediel_messages WHERE company_id=${lit(company)} AND direction='outbound'`)
/** T 24.A r7 p. 13 and 24: the repeated file gets exactly one negative CONTRL and no APERAK. */
function expectOneNegativeContrl(before:ReturnType<typeof outbound>,after:ReturnType<typeof outbound>){
 expect(after.filter(row=>before.some(old=>old.id===row.id))).toEqual(before)
 const added=after.filter(row=>!before.some(old=>old.id===row.id))
 expect(added.map(row=>[row.family,row.outcome])).toEqual([['CONTRL','negative']])
 expect(added[0].raw).toMatch(/'UCI\+[^']*\+4(\+[^']*)?'/)
}
const trail=(company:string)=>JSON.stringify(sql(`SELECT jsonb_build_object(
 'jobs',(SELECT jsonb_agg(jsonb_build_object('status',status,'error',error_message)) FROM public.inbound_processing_jobs WHERE company_id=${lit(company)}),
 'events',(SELECT jsonb_agg(jsonb_build_object('message',e.message,'reason',e.payload->'reason') ORDER BY e.created_at) FROM public.ediel_message_events e JOIN public.ediel_messages m ON m.id=e.ediel_message_id WHERE m.company_id=${lit(company)} AND m.direction='inbound'))`))

it.each([['skips a number',['1','3'],'42'],['starts at two',['2'],'42'],['is missing',[''],'41']] as const)('a mailed Z05L whose LIN number (314) %s is stored, rejected once as a whole and ends nothing',async(_name,numbers,erc)=>{
 const other=await ground(),otherBefore=[business(other.companyId),messages(other.companyId)]
 const f=await ground(),before=business(f.companyId),raw=wire(f,[...numbers])
 const run=await mail(f,raw)
 expect(run.storedEmails).toBe(1)
 expect(run.failedJobs,trail(f.companyId)).toBe(0)
 const answered=state(f.companyId)
 expect(answered.sources).toEqual([{raw,profile:'PRODAT:Z05:L:26.A:r3'}])
 expect(answered.answers.map(answer=>[answer.family,answer.outcome]),trail(f.companyId)).toEqual([['APERAK','negative'],['CONTRL','positive']])
 expect(answered.answers[0].raw).toContain('BGM+++27')
 expect([...answered.answers[0].raw.matchAll(/ERC\+(\d+)::260'FTX\+AAO\+\+(\d+)::260/g)].map(match=>`${match[1]}/${match[2]}`)).toEqual([`${erc}/314`])
 expect(answered.outbox).toBe(2)
 expect(business(f.companyId)).toEqual(before)
 // The same EDIFACT in a second mail is not treated again. It gets one negative CONTRL and nothing else.
 const sent=outbound(f.companyId)
 await mail(f,raw)
 expect(state(f.companyId)).toEqual({...answered,outbox:3})
 expectOneNegativeContrl(sent,outbound(f.companyId))
 expect(business(f.companyId)).toEqual(before)
 expect([business(other.companyId),messages(other.companyId)]).toEqual(otherBefore)
})
