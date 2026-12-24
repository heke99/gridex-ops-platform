// r4456: SV.07, NY.47, NY.13, PB.03
// The whole way from the ordinary registration of the company's own rescission to a sent and answered Z08H.
// The supply starts from an ordinary accepted Z03L/Z04L. Only the browser session and the SMTP transport are replaced.
import {type SupabaseClient} from '@supabase/supabase-js'
import {afterEach,expect,it,vi} from 'vitest'
vi.mock('server-only',()=>({}))
const provider=vi.hoisted(()=>vi.fn())
const sourceSession=vi.hoisted(()=>({client:null as SupabaseClient|null}))
vi.mock('@/lib/supabase/server',()=>({createSupabaseServerClient:async()=>{
 if(!sourceSession.client)throw Error('native_actual_source_session_required')
 return sourceSession.client
}}))
const createTransport=vi.hoisted(()=>()=>({sendMail:provider}))
vi.mock('nodemailer',()=>({default:{createTransport}}))
import {nativeSql as sql,literal} from './helpers/ediel-normal-switch-native-fixture'
import {nationalRescissionNativeChain} from './helpers/nationalRescissionNative'
import {seedOriginalMailboxNative} from './helpers/originalMailboxNative'
import {registerSupplierTerminationWithdrawal,watchGridTerminationNotices} from '@/lib/customer-contracts/terminationGridNotice'
import {recordDisconnectionReview} from '@/lib/customer-legal/disconnectionReview'
import {buildAperakDraft,buildContrlDraft} from '@/lib/ediel/ack'
import {readCommittedInboundAck} from '@/lib/ediel/ack/committedInboundAck'
import {getEdielMessageById} from '@/lib/ediel/db'
import {processInboundEdielMessage} from '@/lib/ediel/flows/inboundProcessing'
import {prepareAndQueueSupplyRescissionZ08} from '@/lib/ediel/flows/prodatSupplyRescission'
import {getEdielOutboundReadinessBlocker,REPLACED_RESCISSION_BLOCKER} from '@/lib/ediel/outbox/readinessGuard'
import {edielSmtpConfig} from '@/lib/ediel/mailReadiness'
import {registerCompanyBrp,reviewCompanyBrp} from '@/lib/ediel/production/brpRegister'
import {archiveSupplyRescission,reviewSupplyRescission} from '@/lib/ediel/production/supplyRescissionIntake'
import {sendEdielMessageViaSmtp} from '@/lib/ediel/transport'
import {matchMeteringPointForInbound,matchOutboundRequestForInbound} from '@/lib/inbound-mail/inboundMatcher'
import {createInboundEdielMessage} from '@/lib/inbound-mail/inboundStatusUpdater'
import {stockholmDateForInstant} from '@/lib/time/stockholm'

type Row=Record<string,unknown>
const {supplyStart,actualNationalSourceSession,nationalNativeOperator}=nationalRescissionNativeChain({provider,createTransport,sourceSession})
const clock=()=>sql<string>('SELECT to_jsonb(clock_timestamp())')
afterEach(()=>{sourceSession.client=null;vi.unstubAllEnvs();vi.restoreAllMocks()})

/** The answer arrives through the real mailbox reception and is committed against exactly one own original. */
async function incomingAck(f:{companyId:string;actorUserId:string},originalId:string,raw:string){
 const mail=await seedOriginalMailboxNative(sql,literal,{companyId:f.companyId,environment:'test',raw,reuseCompanyMailbox:true,smtpFrom:edielSmtpConfig().from})
 const outboundMatch=await matchOutboundRequestForInbound({companyId:f.companyId,environment:mail.environment,parsed:mail.parsed,inboundEmailMessageId:mail.inboundEmailMessageId,parseResultId:mail.parseResultId})
 const meteringPointMatch=await matchMeteringPointForInbound({companyId:f.companyId,parsed:mail.parsed})
 const id=await createInboundEdielMessage({companyId:f.companyId,actorUserId:f.actorUserId,environment:'test',inboundEmailMessageId:mail.inboundEmailMessageId,parseResultId:mail.parseResultId,parsed:mail.parsed,outboundMatch,meteringPointMatch})
 if(!id)throw Error('native_answer_reception_required')
 await processInboundEdielMessage({actorUserId:f.actorUserId,edielMessageId:id})
 expect(await readCommittedInboundAck({actorUserId:f.actorUserId,message:(await getEdielMessageById(id))!})).toMatchObject({kind:'exact_receipt',sourceMessageId:originalId,result:{outcome:'positive'}})
}

it('SV.07/NY.47: the registered rescission alone, approved by a second person, queues and sends Z08H the same day, and the positive APERAK closes the task',async()=>{
 const start=await supplyStart('business','L'),ground='SYNTHETIC NATIONAL RESCISSION GROUND'
 const f={...start,periodId:sql<string>(`SELECT to_jsonb(id) FROM public.customer_supply_periods WHERE company_id=${literal(start.companyId)} AND source_message_id=${literal(start.sourceId)}`)}
 const archiverSession=await actualNationalSourceSession(f.actorUserId),reviewerSession=await actualNationalSourceSession(f.reviewer)
 sql(`INSERT INTO public.user_permissions(user_id,company_id,permission_id,permission_key,effect,is_active,status) SELECT ${literal(f.reviewer)},${literal(f.companyId)},id,key,'allow',true,'active' FROM public.permissions WHERE key='ediel.supply_rescission.review'`)
 // The last supply day is today; the supply ends at 00.00 the day after, in Ediel market time.
 const lastDay=sql<string>(`SELECT to_jsonb((clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date)`),nextDay=new Date(Date.parse(lastDay)+86400000).toISOString().slice(0,10),effectiveAt=new Date(`${nextDay}T00:00:00+01:00`).toISOString()
 // 1. The company's own balance responsible party, registered and approved by two people.
 const brpPermissions=['communication.read','communication.write','customers.read','customers.write','contracts.read','contracts.write']
 const clerk=nationalNativeOperator(f.companyId,brpPermissions),approver=nationalNativeOperator(f.companyId,[...brpPermissions,'ediel.source.review'])
 const brp=await registerCompanyBrp({companyId:f.companyId,actorUserId:clerk},{environment:'test',gridAreaCode:f.gridAreaCode,direction:'consumption',dsoEdielId:f.receiver,brpEdielId:f.brpEdielId,validFrom:'2026-01-01',validThrough:null,
  sourceReference:'SYNTHETIC BRP AGREEMENT',sourceVersion:'1',sourceMimeType:'text/plain',sourceBase64:Buffer.from('SYNTHETIC BRP AGREEMENT').toString('base64')})
 expect(await reviewCompanyBrp({companyId:f.companyId,actorUserId:approver},{registrationId:brp.registrationId,sourceSha256:brp.sourceSha256,decision:'approve',reason:'Synthetic independent approval'})).toEqual({status:'approved'})
 // 2. The rescission is registered on the contract through the ordinary registration.
 const legalReviewer=nationalNativeOperator(f.companyId,['contracts.write','customers.read']),reviewDay=(actionOn:string)=>recordDisconnectionReview({companyId:f.companyId,customerId:f.customerId,contractId:f.contractId,meteringPointId:f.pointId,
  matter:ground,actionOn,assessedOn:lastDay,source:'SYNTHETIC native review; not a real legal assessment',applicableLawReviewed:true,complaint:'none',resolution:'none',decision:'proceed',actorUserId:legalReviewer})
 // One review, made on the termination day for the day the mandate starts to apply, covers registration, queueing and sending.
 // A review for the termination day itself does not cover the rescission.
 await reviewDay(lastDay)
 const termination={companyId:f.companyId,customerContractId:f.contractId,customerId:f.customerId,terminatedAt:clock(),ground,actorUserId:f.actorUserId,kind:'rescission' as const,disconnectionRequested:false}
 await expect(registerSupplierTerminationWithdrawal({...termination,supplyEndOn:lastDay})).rejects.toThrow('_provning_avser_annan_atgardsdag')
 await reviewDay(stockholmDateForInstant(effectiveAt))
 await expect(registerSupplierTerminationWithdrawal({...termination,supplyEndOn:null})).rejects.toThrow('supplier_termination_end_required')
 const {taskId}=await registerSupplierTerminationWithdrawal({...termination,supplyEndOn:lastDay})
 // SV.07 and T26 apply from 2027-01-01: before that day no same-day task is opened, but Z08H goes the same way.
 const inForce=lastDay>='2027-01-01'
 expect(taskId!==null).toBe(inForce)
 const task=()=>sql<Row|null>(`SELECT to_jsonb(x) FROM public.customer_operation_tasks x WHERE id=${literal(taskId)}`)
 if(inForce)expect(task()).toMatchObject({status:'open',metadata:{termination_kind:'rescission',supplyEndOn:lastDay}})
 // 3. The original is archived without an issuer receipt; the one who registered cannot approve it.
 sourceSession.client=archiverSession
 const rulePackId=sql<string>(`SELECT to_jsonb(pack.id) FROM public.ediel_rule_packs pack WHERE pack.family='PRODAT' AND pack.guide_version='26.A' AND pack.guide_revision='3' AND pack.status='active' AND(SELECT count(*) FROM public.ediel_message_profiles profile WHERE profile.rule_pack_id=pack.id AND profile.is_enabled AND profile.profile_key IN('PRODAT:Z08:H:26.A:r3','PRODAT:Z05:L:26.A:r3'))=2`)
 const quote='the company rescinds its own supply contract',artifact=await archiveSupplyRescission({companyId:f.companyId,actorUserId:f.actorUserId,environment:'test',supplyPeriodId:f.periodId,effectiveAt,rulePackId,
  source:{bytesBase64:Buffer.from(`SYNTHETIC ORIGINAL: ${quote}.`).toString('base64'),mimeType:'text/plain',reference:'SYNTHETIC REGISTERED RESCISSION',version:'1'}})
 expect(artifact.status,JSON.stringify(artifact)).toBe('archived')
 const review={artifactId:String(artifact.artifactId),sourceHash:String(artifact.sourceHash),scopeHash:String(artifact.scopeHash),decision:'approve' as const,reason:'Synthetic independent approval',sourceClauseLocator:'Sentence 1',sourceClauseQuote:quote}
 await expect(reviewSupplyRescission({companyId:f.companyId,actorUserId:f.actorUserId,...review})).rejects.toThrow()
 sourceSession.client=reviewerSession
 const approved=await reviewSupplyRescission({companyId:f.companyId,actorUserId:f.reviewer,...review})
 expect(approved.status,JSON.stringify(approved)).toBe('authorized')
 // 4. Z08H is queued and sent the same day with the day after the last supply day in field 211.
 // The company's send stop holds the first Z08H without any attempt. A second original is then approved and replaces it.
 const queue=(mandateId:unknown)=>prepareAndQueueSupplyRescissionZ08({companyId:f.companyId,actorUserId:f.actorUserId,mandateId:String(mandateId),preferredRouteId:f.routeId})
 const first=await queue(approved.mandateId)
 expect(first.status,JSON.stringify(first)).toBe('queued');if(!('message'in first))throw Error('registered rescission held')
 const outbox=()=>sql<Row>(`SELECT jsonb_object_agg(ediel_message_id,status) FROM public.ediel_outbox WHERE company_id=${literal(f.companyId)} AND message_code='Z08'`)
 const hold=()=>sql(`UPDATE public.ediel_outbox SET status='blocked',last_error='active_ediel_send_lock' WHERE company_id=${literal(f.companyId)} AND message_code='Z08'`)
 hold()
 sourceSession.client=archiverSession
 const second=await archiveSupplyRescission({companyId:f.companyId,actorUserId:f.actorUserId,environment:'test',supplyPeriodId:f.periodId,effectiveAt,rulePackId,
  source:{bytesBase64:Buffer.from(`SYNTHETIC SECOND ORIGINAL: ${quote}.`).toString('base64'),mimeType:'text/plain',reference:'SYNTHETIC SECOND REGISTERED RESCISSION',version:'1'}})
 sourceSession.client=reviewerSession
 const replacing=await reviewSupplyRescission({companyId:f.companyId,actorUserId:f.reviewer,...review,artifactId:String(second.artifactId),sourceHash:String(second.sourceHash),scopeHash:String(second.scopeHash)})
 expect(replacing.status,JSON.stringify(replacing)).toBe('authorized')
 const queued=await queue(replacing.mandateId)
 expect(queued.status,JSON.stringify(queued)).toBe('queued');if(!('message'in queued))throw Error('registered rescission held')
 expect(queued.message.raw_payload).toContain(`${nextDay.replaceAll('-','')}0000:203`)
 expect(sql(`SELECT to_jsonb(count(*)) FROM public.ediel_outbox WHERE company_id=${literal(f.companyId)} AND ediel_message_id=${literal(queued.message.id)}`)).toBe(1)
 // Releasing the stop requeues both with every trigger on. The replaced one is stopped at sending, before the provider.
 hold()
 sql(`INSERT INTO public.ediel_send_locks(company_id,environment,lock_key,locked) VALUES(${literal(f.companyId)},'test','synthetic',true) ON CONFLICT(company_id,environment) DO UPDATE SET locked=true`)
 const production=sql<string|null>(`SELECT to_jsonb((SELECT state FROM public.ediel_production_state WHERE company_id=${literal(f.companyId)}))`)
 // Only the approved transition can set a company live. Without it the write is refused; the owner of this disposable database names the company as the transition does.
 const live=`INSERT INTO public.ediel_production_state(company_id,state) VALUES(${literal(f.companyId)},'live') ON CONFLICT(company_id) DO UPDATE SET state='live'`
 expect(()=>sql(live)).toThrow('ediel_production_live_requires_approval')
 sql(`BEGIN;SET LOCAL gridex.ediel_production_going_live=${literal(f.companyId)};${live};COMMIT`)
 sql(`UPDATE public.ediel_send_locks SET locked=false WHERE company_id=${literal(f.companyId)} AND environment='test'`)
 sql(`UPDATE public.ediel_production_state SET state=${literal(production??'disabled')} WHERE company_id=${literal(f.companyId)}`)
 expect(outbox()).toEqual({[first.message.id]:'queued',[queued.message.id]:'queued'})
 const calls=provider.mock.calls.length
 expect(await getEdielOutboundReadinessBlocker((await getEdielMessageById(first.message.id))!)).toBe(REPLACED_RESCISSION_BLOCKER)
 await expect(sendEdielMessageViaSmtp((await getEdielMessageById(first.message.id))!,{actorUserId:f.actorUserId,smtpMimeMode:'nodemailer-attachment'})).rejects.toThrow('supply_rescission_current_mandate_required')
 expect(provider).toHaveBeenCalledTimes(calls)
 await sendEdielMessageViaSmtp((await getEdielMessageById(queued.message.id))!,{actorUserId:f.actorUserId,smtpMimeMode:'nodemailer-attachment'})
 expect(provider).toHaveBeenCalledTimes(calls+1)
 const sentMessage=(await getEdielMessageById(queued.message.id))!
 expect(sentMessage).toMatchObject({status:'sent',raw_payload:queued.message.raw_payload})
 // 5. The task waits for the answer and closes on the positive APERAK, with the evidence kept.
 await watchGridTerminationNotices({checkedAt:clock()})
 if(inForce)expect(task()).toMatchObject({status:'open',metadata:{z08hMessageId:queued.message.id,onTime:true}})
 const counterpart={...sentMessage,direction:'inbound' as const}
 await incomingAck(f,queued.message.id,buildContrlDraft({sourceMessage:counterpart,outcome:'positive'}).rawPayload!)
 await incomingAck(f,queued.message.id,buildAperakDraft({sourceMessage:counterpart,outcome:'positive'}).rawPayload!)
 await watchGridTerminationNotices({checkedAt:clock()})
 expect((await getEdielMessageById(queued.message.id))!).toMatchObject({contrl_status:'received',aperak_status:'received'})
 if(inForce)expect(task()).toMatchObject({status:'completed',metadata:{z08hMessageId:queued.message.id,aperakOutcome:'positive'}})
},120000)
