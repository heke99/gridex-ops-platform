import {needsPeriodicDgiReason,periodicReasonFacts,type PeriodicReasonAuthority} from './periodicReasonAuthority'
import {segmentComposite,tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import type {CanonicalEdielPolicy} from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import type {EdielMessageRow} from '@/lib/ediel/types'
import type {UtiltsRuntimeResult,UtiltsValidationIssue} from '@/lib/ediel/utiltsEngine.part-1'
const UNASSIGNED_OBJECT_ERR:Readonly<Record<string,{err:'E10'|'E50';code:string;title:string;description:string}>>={
 ediel_periodic_reason_object_not_assigned:{err:'E10',code:'UTILTS_DGI_OBJECT_NOT_ASSIGNED',title:'Anläggningen saknar uppdrag',description:'Energitjänsteföretaget har inget uppdrag för anläggningen; E66 besvaras med UTILTS-ERR E10 (AGT UE1/UE2, beslut E14).'},
 ediel_periodic_reason_object_period_not_assigned:{err:'E50',code:'UTILTS_DGI_PERIOD_NOT_ASSIGNED',title:'Perioden ligger utanför uppdraget',description:'Anläggningen har uppdrag men perioden, produkten eller giltigheten täcks inte; E66 besvaras med UTILTS-ERR E50 (beslut E14).'},
}
// Ägarbeslut M-06 (2026-12-11): ett uppdrag som täcker objekt, produkt, period och giltighet men
// väntar på godkännande (status held) ger intern hållning, inte E50. När uppdraget godkänns eller
// avslutas bearbetas hållna E66 om automatiskt (lib/ediel/services/heldDgiE66Reprocess.ts).
const ASSIGNMENT_PENDING_APPROVAL='ediel_periodic_reason_assignment_pending_approval'
const ASSIGNMENT_PENDING_APPROVAL_ISSUE:UtiltsValidationIssue=Object.freeze({severity:'warning',kind:'application',code:'UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL',
 title:'Uppdraget väntar på godkännande',
 description:'DGI-E66 hålls internt eftersom uppdraget väntar på godkännande (M-06). Meddelandet bearbetas om automatiskt när uppdraget blir aktivt; avslås uppdraget besvaras E66 med UTILTS-ERR E50.'})
// r4456 25.21: energidelningen (S19) är begärd men nätägarens svar saknas eller väntar på en person.
// Meddelandet hålls och bearbetas om när beslutet finns (lib/ediel/services/heldSharingE66Sweep.ts).
const SHARING_PERMISSION_PENDING='ediel_periodic_reason_sharing_permission_pending'
const SHARING_PERMISSION_PENDING_ISSUE:UtiltsValidationIssue=Object.freeze({severity:'warning',kind:'application',code:'UTILTS_DGI_SHARING_PERMISSION_PENDING',
 title:'Energidelningen väntar på nätägarens svar',
 description:'Mätvärdena hålls tills begäran om energidelning är avgjord. De bearbetas om automatiskt när beslutet finns.'})
/** Source U §3.6.11 / OE2g: current ESCO periodic DGI defaults to E23.
 * A signed and separately reviewed bilateral exception can qualify E88.
 * Unavailable scope gives a local hold, never an invented national rejection. */
export function applyPeriodicReasonGuide(input:{message:EdielMessageRow;policy:CanonicalEdielPolicy;result:UtiltsRuntimeResult;authority?:PeriodicReasonAuthority;
 rebuild:(input:{message:EdielMessageRow;result:UtiltsRuntimeResult;issues:UtiltsValidationIssue[]})=>UtiltsRuntimeResult}):UtiltsRuntimeResult{
 if(!needsPeriodicDgiReason(input.message,input.policy))return input.result
 const facts=input.authority?periodicReasonFacts({authority:input.authority,message:input.message,policy:input.policy}):{status:'held' as const,holdReason:'ediel_periodic_reason_authority_required',expectedReasons:[]}
 if(facts.status==='not_applicable')return input.result
 if(facts.status==='qualified'){
  const wire=tokenizeEdifact(input.message.raw_payload!),issues:UtiltsValidationIssue[]=[]
  for(const own of facts.expectedReasons){
   if(own.receivedReasonCode===own.reasonCode)continue
   const ide=wire.segments.filter(x=>x.tag==='IDE')[own.transactionIndex],end=wire.segments.find(x=>x.index>ide.index&&['IDE','UNT'].includes(x.tag))?.index??Infinity
   const received=wire.segments.find(x=>x.tag==='STS'&&x.index>ide.index&&x.index<end&&segmentComposite(x,1,wire.una)[0]==='7')
   if(!received||segmentComposite(received,3,wire.una)[0]!==own.receivedReasonCode)throw Error('ediel_periodic_reason_physical_occurrence_mismatch')
   issues.push({severity:'error',kind:'application',code:'UTILTS_PERIODIC_DGI_REASON_INVALID',title:'Felaktig periodisk transaktionsorsak',description:`Autentiserad periodisk E66 till energitjänsteföretag kräver ${own.reasonCode} enligt U §3.6.11/OE2g och aktuellt separat avtalsunderlag.`,
    aperakErcCode:'42',aperakFieldCode:'223',aperakText:'INCORRECT DATA',aperakInvalidOccurrence:{segmentIndex:received.index,elementIndex:3,componentIndex:0},referenceQualifier:'ACW',referenceNumber:own.transactionId,lineItemReference:own.transactionId})
  }
  return issues.length?input.rebuild({message:input.message,result:input.result,issues:[...input.result.validation.issues,...issues]}):input.result
 }
 // G2-DGI-HOLD (AGT UTILTS UE1/UE2; matris v55 E14): an E66 for an object the
 // energy service company has no assignment for is a functional error, not a
 // local hold: positive CONTRL and UTILTS-ERR E10 (object not assigned) or E50
 // (object assigned, period outside the assignment). Only a single-transaction
 // message is converted, because the native projection stops at the first
 // failing transaction and the others would otherwise skip the reason check.
 const unassigned=UNASSIGNED_OBJECT_ERR[facts.holdReason??'']
 const only=input.result.transactionDispositions.length===1?input.result.transactionDispositions[0]:null
 if(unassigned&&only&&only.disposition==='accepted'&&only.transactionId){
  return input.rebuild({message:input.message,result:input.result,issues:[...input.result.validation.issues,{severity:'error',kind:'functional',code:unassigned.code,title:unassigned.title,
   description:unassigned.description,utiltsErrCode:unassigned.err,referenceQualifier:'TN',referenceNumber:only.transactionId,lineItemReference:only.transactionId}]})
 }
 const held=new Set(input.result.transactionDispositions.filter(x=>x.disposition==='accepted'||x.disposition==='processability_rejected').map(x=>x.transactionId))
 if(!held.size)return input.result
 const result=input.result,dispositions=result.transactionDispositions.map(x=>held.has(x.transactionId)?{...x,disposition:'internal_review' as const,responseType:'none' as const,issueCodes:[...x.issueCodes,'UTILTS_PERIODIC_REASON_SOURCE_UNAVAILABLE']}:x)
 return {...result,transactionDispositions:dispositions,validation:{...result.validation,ok:false,classification:result.validation.classification==='application_rejected'?result.validation.classification:'internal_review',
  issues:[...result.validation.issues,{severity:'warning',kind:'application',code:'UTILTS_PERIODIC_REASON_SOURCE_UNAVAILABLE',title:'Periodiskt avtalsunderlag saknas',description:facts.holdReason??'Current native bilateral reason qualification unavailable.'},
   ...(facts.holdReason===ASSIGNMENT_PENDING_APPROVAL?[ASSIGNMENT_PENDING_APPROVAL_ISSUE]:facts.holdReason===SHARING_PERMISSION_PENDING?[SHARING_PERMISSION_PENDING_ISSUE]:[])]},
  ackPlan:{...result.ackPlan,shouldSendUtiltsErr:false,...(result.ackPlan.aperakOutcome==='positive'?{shouldSendAperak:false,aperakOutcome:null}:{}),reason:'Periodisk avtalsscope är inte kvalificerad; inga positiva affärseffekter eller nationella felkoder skapas.'}}
}
