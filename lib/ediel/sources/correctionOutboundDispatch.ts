// masterplan: GOV-04, AT-GOV-04
import { isCancelledProdatTransport } from '@/lib/ediel/transport/cancelledProdat'
import {createHash,randomUUID} from 'node:crypto'
import {supabaseService} from '@/lib/supabase/service'
import {sendEdielEmail,type SendEdielEmailInput} from '@/lib/email/sendEdielEmail'
import {tokenizeEdifact,segmentComposite} from '@/lib/ediel/core/edifactTokenizer'
import {EdielPauseBeforeSmtp,assertEdielAdmissionDateCurrent,createGenericEdielAttemptGate,registryEntryRolledBack,sendGenericFencedEdielEmail,SmtpMailboxRefusedError} from '@/lib/ediel/transport/outboundAttempt'
import type {EdielBusinessExpectationPlan,EdielTechnicalExpectationPlan} from '@/lib/ediel/businessExpectations'
import type {EdielMeteringMethodExpectationPlan} from '@/lib/ediel/meteringMethodExpectationPolicy'
import type {ProdatTransportRetryBasis} from '@/lib/ediel/recovery/transportRetry'
import type {EdielSourceRulePackEvidence} from '@/lib/ediel/core/sourceRulePackEvidence'
import type {TechnicalSyntaxAckEvidence} from '@/lib/ediel/ack/technicalSyntaxAuthority'
import type {ProdatCommonHeaderRejectionEvidence} from '@/lib/ediel/ack/prodatCommonHeaderRejectionAuthority'
import {isRequeueAnswered} from '@/lib/ediel/outbox/requeueSettlement'
import {isMailboxRefusal,isSmtpConnectFailure,SmtpCertificateRejectedBeforeSmtpError,SmtpDeliveryUncertainError,SmtpUnsentError} from '@/lib/ediel/transport/smtpOutcome'
import {smtpErrorEvidence,smtpResultEvidence} from '@/lib/ediel/transport/smtpEvidence'
import {isTemporaryFault} from '@/lib/ediel/transport/temporaryFault'
import type {EdielMessageRow} from '@/lib/ediel/types'
import {transportExceptionBinding,type TransportExceptionAuthorization} from '@/lib/ediel/transport/exception/source'
import {edielNewBusinessRefusal} from '@/lib/tenant/newBusinessGate'
import {isKnownZ08LkProfileKey,prodatEditionExpired} from '@/lib/ediel/rulebook/prodatRulePackEdition'

export type OutboundDispatchOwner={kind:'direct'}|{kind:'worker';outboxId:string;sendAttemptId:string;workerId:string}
type Receipt={scoped:boolean;state?:string;attemptId?:string;kind?:string;unscopedReason?:string;proceed?:boolean;eventId?:string;witnessed?:boolean;facts?:{classification?:string;proof?:string};acceptedReceipt?:unknown;observedAt?:string;observationClock?:string}
type ProviderResult=Awaited<ReturnType<typeof sendEdielEmail>> & {dispatchReplay?:boolean;dispatchObservedAt?:string}
class ReplayAccepted extends Error {constructor(readonly result:ProviderResult){super('outbound_dispatch_projection_repair')}}
function acceptedReceipt(value:unknown):ProviderResult|null{
 if(!value||typeof value!=='object')return null
 const r=value as Record<string,unknown>
 if(!Array.isArray(r.accepted)||r.accepted.length===0||!r.accepted.every(v=>typeof v==='string'&&v.trim())||!Array.isArray(r.rejected)||r.rejected.length!==0)return null
 if(typeof r.observedAt!=='string'||!Number.isFinite(Date.parse(r.observedAt)))return null
 if(r.messageId!==null&&typeof r.messageId!=='string'||r.response!==null&&typeof r.response!=='string')return null
 return {dispatchReplay:true,dispatchObservedAt:r.observedAt,accepted:r.accepted,rejected:r.rejected,messageId:r.messageId as string|null ?? undefined,response:r.response as string|null ?? undefined}
}
const hash=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex')
function receipt(value:unknown):Receipt{
 if(!value||typeof value!=='object'||typeof (value as Receipt).scoped!=='boolean')throw Error('outbound_dispatch_invalid_receipt')
 return value as Receipt
}
export async function sendCorrectionFencedEmail(input:SendEdielEmailInput,context:{message:EdielMessageRow;actorUserId:string;owner?:OutboundDispatchOwner;mimeMode:string;payload:Buffer;encoding:string;admissionDecision?:Readonly<Record<string,unknown>>|null;businessExpectationPlan?:EdielBusinessExpectationPlan|null;technicalExpectationPlan?:EdielTechnicalExpectationPlan|null;meteringMethodExpectationPlan?:EdielMeteringMethodExpectationPlan|null;recoveryAuthorization?:ProdatTransportRetryBasis|null;sourceRulePackEvidence?:EdielSourceRulePackEvidence|null;technicalSyntaxAckEvidence?:TechnicalSyntaxAckEvidence|null;prodatCommonHeaderRejectionEvidence?:ProdatCommonHeaderRejectionEvidence|null;transportException?:TransportExceptionAuthorization|null}){
 const {message}=context
 // The source owner selects the Z08 closure lane. All other families use
 // the shared transport journal; inspect the sealed wire as well as row code.
 let potential=message.message_code==='Z08'
 if(message.message_standard==='edifact'){
  try{const t=tokenizeEdifact(message.raw_payload);potential ||= t.segments.some(s=>s.tag==='BGM'&&segmentComposite(s,1,t.una)[0]==='Z08')}
  catch{potential=true} // malformed EDIFACT cannot use the uninstrumented lane
 }
 if(!potential)return sendGenericFencedEdielEmail(input,context)
 const identity={companyId:message.company_id,environment:message.environment,messageId:message.id,actorUserId:context.actorUserId,
  attemptId:randomUUID()}
 let callbackUsed=false,entryAttempted=false,prepared=false,scoped=false,resultCaptured=false
 let requireReleaseReceipt=false
 const generic:{gate:ReturnType<typeof createGenericEdielAttemptGate>|null}={gate:null}
 const call=async(action:string,extra:Record<string,unknown>={})=>{
  const {data,error,status}=await supabaseService.rpc('gridex_outbound_dispatch_v1',{p_input:{...identity,action,...extra}})
  if(error){
   if(action==='enter'&&registryEntryRolledBack(message,status,data,error)){
    requireReleaseReceipt=true
    entryAttempted=false
   }
   throw error
  }
  const reply=receipt(data)
  if((action==='prepare'||action==='enter')&&reply.scoped&&reply.proceed===false&&reply.state==='platform_outbound_paused'){
   if(action==='enter'){
    requireReleaseReceipt=true
    entryAttempted=false
   }
   throw new EdielPauseBeforeSmtp()
  }
  return reply
 }
 const witness=async(r:Receipt)=>{
  if(!r.eventId)throw Error('outbound_dispatch_event_missing')
  const w=await call('witness',{eventId:r.eventId})
  if((requireReleaseReceipt&&!w.scoped)||w.eventId!==r.eventId||w.witnessed!==true)throw Error('outbound_dispatch_witness_missing')
 }
 try{
  const entry={archiveContext:{companyId:message.company_id!,messageId:message.id},beforeProviderCall:async (actual:Record<string,unknown>)=>{
   if(callbackUsed)throw Error('outbound_dispatch_callback_reused')
   callbackUsed=true
   assertEdielAdmissionDateCurrent(context.admissionDecision)
   const binding={...actual,originalHash:hash(Buffer.from(message.raw_payload ?? '','utf8')),routeId:message.communication_route_id,
    mimeMode:context.mimeMode,encoding:context.encoding,payloadBase64:context.payload.toString('base64'),payloadHash:hash(context.payload),payloadLength:context.payload.length,admissionDecision:context.admissionDecision??null,
    businessExpectationPlan:context.businessExpectationPlan??null,technicalExpectationPlan:context.technicalExpectationPlan??null,
    meteringMethodExpectationPlan:context.meteringMethodExpectationPlan??null,
    recoveryAuthorization:context.recoveryAuthorization??null,sourceRulePackEvidence:context.sourceRulePackEvidence??null,
    technicalSyntaxAckEvidence:context.technicalSyntaxAckEvidence??null,
    prodatCommonHeaderRejectionEvidence:context.prodatCommonHeaderRejectionEvidence??null,
    transportException:context.transportException?transportExceptionBinding(context.transportException,message,context.actorUserId):null}
   const reservation=await call('prepare',{owner:context.owner ?? {kind:'direct'},binding})
   scoped=reservation.scoped
   if(!scoped){
    if(potential && !(reservation.unscopedReason==='canonical_lk_exemption' && isKnownZ08LkProfileKey(message.rule_profile_key)))
     throw Error('outbound_dispatch_scope_mismatch')
    // Select the generic owner inside this same archived-MIME/provider call.
    // Starting another helper would archive/recompile the bytes a second time.
    const gate=createGenericEdielAttemptGate(input,context)
    generic.gate=gate
    await gate.entry.beforeProviderCall(actual)
    return
   }
   if(reservation.proceed!==true){
    const prior=acceptedReceipt(reservation.acceptedReceipt)
    if(prior)throw new ReplayAccepted(prior) // helper aborts; repair projections only
    throw new SmtpDeliveryUncertainError(Error('outbound_dispatch_resend_suppressed'))
   }
   prepared=true
   await witness(reservation)
   assertEdielAdmissionDateCurrent(context.admissionDecision)
   // Set before RPC: response loss after commit is not proof that entry failed.
   entryAttempted=true
   let entered:Receipt
   try{entered=await call('enter')}
   // NY.68, J10: spärrens nej, eller en PRODAT-utgåva som gick ut vid midnatt, rullar tillbaka anropet. Försöket är bara reserverat och släpps.
   catch(error){if(edielNewBusinessRefusal(error)||prodatEditionExpired(error)||isCancelledProdatTransport(error,message)||isRequeueAnswered(error))entryAttempted=false;else if(isTemporaryFault(error))throw new SmtpUnsentError('before_provider_call',error);throw error}
   if(entered.proceed!==true)throw Error('outbound_dispatch_entry_denied')
   await witness(entered)
   assertEdielAdmissionDateCurrent(context.admissionDecision)
  }}
  const result=await sendEdielEmail(input,entry)
  if(!callbackUsed)throw Error('outbound_dispatch_callback_missing')
  if(generic.gate)return await generic.gate.capture(result)
  if(scoped){
   const captured=await call('result',{result:smtpResultEvidence(result)})
   resultCaptured=true
   await witness(captured)
   if(captured.facts?.classification!=='accepted')throw new SmtpDeliveryUncertainError(Error(`outbound_dispatch_${captured.facts?.classification ?? 'uncertain'}`),result.messageId ?? null)
   if(captured.observationClock!=='database_provider_result_capture'||typeof captured.observedAt!=='string'||!Number.isFinite(Date.parse(captured.observedAt)))throw new SmtpDeliveryUncertainError(Error('outbound_dispatch_capture_clock_missing'),result.messageId ?? null)
   return {...result,dispatchObservedAt:captured.observedAt}
  }
  throw Error('outbound_dispatch_source_authority_missing')
 }catch(error){
  if(generic.gate)return generic.gate.fail(error)
  if(error instanceof ReplayAccepted)return error.result
  if(scoped&&entryAttempted){
   if(!resultCaptured){
    // Failure to capture this observation leaves an entered, unresolved attempt.
    let captured:Receipt|undefined
    const evidence=smtpErrorEvidence(error)
    try{
     const observation=await call('result',{result:evidence})
     await witness(observation)
     captured=observation
    }catch{/* durable entry remains the no-resend fence */}
    if(error instanceof SmtpCertificateRejectedBeforeSmtpError && captured?.facts?.classification==='pre_connect_negative'
      && captured.observationClock==='database_provider_result_capture'
      && typeof captured.observedAt==='string' && Number.isFinite(Date.parse(captured.observedAt)))throw error
    if((error instanceof SmtpUnsentError||isSmtpConnectFailure(error))&&captured?.facts?.classification==='pre_connect_negative')
     throw error instanceof SmtpUnsentError?error:new SmtpUnsentError('before_implicit_tls',error)
    if(captured?.facts?.classification==='explicit_negative'&&evidence.smtpCode!==null&&isMailboxRefusal(evidence))throw new SmtpMailboxRefusedError(evidence.smtpCode)
   }
   const uncertain=error instanceof SmtpDeliveryUncertainError?error:new SmtpDeliveryUncertainError(error)
   uncertain.smtpNeverCalled=error instanceof SmtpUnsentError&&error.phase==='before_provider_call'
   throw uncertain
  }
  if(scoped&&prepared){
   try{
    const released=await call('release')
    if(requireReleaseReceipt&&(!released.scoped||released.proceed!==true||released.kind!=='released'
      ||released.attemptId!==identity.attemptId||released.facts?.proof!=='entry_never_committed')){
     throw Error('outbound_dispatch_release_unconfirmed')
    }
    await witness(released)
   }catch(cause){
    if(requireReleaseReceipt)throw new SmtpDeliveryUncertainError(cause)
    // A stale or ambiguous owner cannot release the reservation.
   }
  }
  throw error
 }
}
