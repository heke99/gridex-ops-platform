import {readProdatCommonHeaderRejectionEvidence,type ProdatCommonHeaderRejectionEvidence} from './prodatCommonHeaderRejectionAuthority'
import {isStoredWithSubtypeProblem} from '@/lib/ediel/prodat/receivedProdatHeaderRejection'
import {observeAssignedProdatHeaderNegativeField} from '@/lib/inbound-mail/prodatAssignedHeaderRejectionIntake'
import {buildAckDraftForSource,getUtiltsAckTransactionTargets} from '@/lib/ediel/ack'
import {readExistingAckBeforeDraft} from '@/lib/ediel/core/ackDraftSource'
import {readSourceBoundOutboundAckRulePackEvidence} from '@/lib/ediel/core/ackSourceRulePackEvidence'
import type {CreateEdielMessageInput,EdielMessageRow} from '@/lib/ediel/types'
import {tenantDb} from '@/lib/supabase/tenantDb'
import {segmentComposite,tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import {prodatDocumentState} from '@/lib/ediel/prodat/prodatDocumentFields'
import {nameableProdatErrors,otherProdatObjectLineIndices,prodatAckObjectScopes,resolveProdatAckMessageFunction} from '@/lib/ediel/prodat/prodatAckMessageFunction'

/** The file answer precedes every batch. Recheck the protected original and
 * its queue entry instead of spending each new turn preparing it again.
 * Every outbox status, including failed and delivery_uncertain, records a
 * previous transport decision. A missing row still requires normal repair. */
export async function readRetainedE66FileAck(input: {
  actorUserId: string
  sourceMessage: EdielMessageRow
  ackFamily: 'CONTRL' | 'APERAK'
  outcome: 'positive' | 'negative'
  expired: () => boolean
  savedAnswers: NonNullable<Parameters<typeof readExistingAckBeforeDraft>[0]['savedAnswers']>
}) {
  const { actorUserId, sourceMessage, ackFamily, outcome, savedAnswers } = input
  const companyId = sourceMessage.company_id
  if (!companyId || sourceMessage.message_family !== 'UTILTS' || sourceMessage.message_code !== 'E66' ||
      (ackFamily === 'CONTRL' ? outcome !== 'positive' : outcome !== 'negative')) return null
  if (ackFamily === 'APERAK') {
    const wire = tokenizeEdifact(sourceMessage.raw_payload)
    if (segmentComposite(wire.segments.find(token => token.tag === 'UNH'), 2, wire.una)[0] !== 'UTILTS') return null
  }
  const ack = await readExistingAckBeforeDraft({
    actorUserId, sourceMessage, ackFamily, outcome, savedAnswers,
    ackScope: ackFamily === 'CONTRL' ? 'interchange' : 'message', acknowledgedReferences: [],
  })
  if (!ack || input.expired()) return null
  return { kind: 'existing' as const, message: ack, queueRepair: await isUnqueuedOwnDraftAck(ack, sourceMessage) }
}

/** Fynd 025: a non-PRODAT own ACK that was persisted as `draft` but never got
 * its outbox row (enqueue failed after creation) may be queued on replay.
 * PRODAT APERAK originals (protected P27/P34 replay and document holds) never
 * qualify and are returned before this check. Only status `draft`, same
 * tenant/environment/source and no outbox row at all qualify; any other state
 * (sent/queued/sending/failed/prepared) is a retained transport fact. */
async function isUnqueuedOwnDraftAck(ack:EdielMessageRow,source:EdielMessageRow):Promise<boolean>{
 const companyId=source.company_id
 if(ack.status!=='draft'||!companyId||ack.company_id!==companyId||ack.environment!==source.environment
  ||ack.direction!=='outbound'||ack.related_message_id!==source.id)return false
 const query=tenantDb(companyId).from('ediel_outbox').select('id') as unknown as {eq:(column:string,value:string)=>{eq:(column:string,value:string)=>{limit:(n:number)=>PromiseLike<{data:unknown[]|null;error:unknown}>}}}
 const {data,error}=await query.eq('ediel_message_id',ack.id).eq('environment',ack.environment).limit(1)
 if(error)throw error
 return !data?.length
}

const protectedDocumentReferenceHolds=new WeakSet<Error>()
/** Only this exact post-replay guard error qualifies the retained hold. A copied
 * message, RPC refusal or caller-created Error cannot provide that provenance. */
export function isProtectedProdatDocumentReferenceHold(error:unknown):boolean{
 return error instanceof Error&&protectedDocumentReferenceHolds.has(error)
}

/** Operational construction follows protected replay first, then the actual
 * immutable source capability. The public synchronous builder remains a pure
 * observational renderer and cannot provide this original authority itself. */
export async function prepareSourceAckDraft(input:Parameters<typeof buildAckDraftForSource>[0]&{actorUserId:string;onDocumentReferenceHold?:(hold:Error)=>void
 /** NY.02: reject the faulty installations alone and leave the others open for their own answer. */
 leaveOtherProdatObjectsOpen?:boolean
 /** One reading of the saved answers that several series of the same UTILTS file share. Same source, family and actor only. */
 savedAnswers?:Parameters<typeof readExistingAckBeforeDraft>[0]['savedAnswers']}):Promise<
 {kind:'existing';message:EdielMessageRow;queueRepair?:boolean}|{kind:'draft';draft:CreateEdielMessageInput}
>{
 // The installation of an error that cannot be named to the sender stays open for a person; the others keep their answer.
 if(input.leaveOtherProdatObjectsOpen&&input.ackFamily==='APERAK'&&input.outcome==='negative')input={...input,applicationErrors:nameableProdatErrors(input.sourceMessage,input.applicationErrors)}
 let references:string[],scope:'interchange'|'message'|'transaction'|'object',open:number[]|undefined
 const sourceWire=input.ackFamily==='APERAK'&&input.sourceMessage.raw_payload?tokenizeEdifact(input.sourceMessage.raw_payload):null
 const sourceUnh=sourceWire?.segments.find(token=>token.tag==='UNH')
 const isProdat=input.ackFamily==='APERAK'&&sourceWire&&sourceUnh&&segmentComposite(sourceUnh,2,sourceWire.una)[0]==='PRODAT'
 if(isProdat){
  // Both reads below look among the same saved answers, which are read and checked once.
  const savedAnswers={}
  // True P27/header originals cover the whole source and are read before any
  // fresh error qualification. A P34 original never satisfies this read.
  const whole=await readExistingAckBeforeDraft({actorUserId:input.actorUserId,sourceMessage:input.sourceMessage,savedAnswers,ackFamily:'APERAK',outcome:input.outcome,ackScope:'message'})
  if(whole)return {kind:'existing',message:whole}
  let referenceError:unknown,objects:ReturnType<typeof prodatAckObjectScopes>=[]
  try{objects=prodatAckObjectScopes({sourceWire,messageCode:input.sourceMessage.message_code,outcome:input.outcome??'positive',applicationErrors:input.applicationErrors,relatedTransactionReference:input.relatedTransactionReference,prodatAcknowledgementLineIndices:input.prodatAcknowledgementLineIndices});references=objects.flatMap(own=>own.lineItemReference?[own.lineItemReference]:[])}
  catch(error){referenceError=error;references=[]}
  if(objects.length){
   const original=await readExistingAckBeforeDraft({actorUserId:input.actorUserId,sourceMessage:input.sourceMessage,savedAnswers,ackFamily:'APERAK',outcome:input.outcome,ackScope:'object',acknowledgedReferences:references,acknowledgedProdatObjects:objects})
   if(original)return {kind:'existing',message:original}
  }
  // A255 cannot copy an absent physical header BGM/1004. Preserve both
  // protected replay reads and their actor/source refusals before this fresh
  // correlation hold; present invalid IDs retain their existing path.
  const document=prodatDocumentState('203',sourceWire.segments,sourceWire.una)
  if(!document.present){
   const hold=new Error('aperak_prodat_document_reference_required')
   protectedDocumentReferenceHolds.add(hold)
   input.onDocumentReferenceHold?.(hold)
   throw hold
  }
  const fn=resolveProdatAckMessageFunction({sourceWire,hasProdatWire:true,messageCode:input.sourceMessage.message_code,outcome:input.outcome??'positive',applicationErrors:input.applicationErrors})
  if(fn==='34'&&referenceError)throw referenceError
  if(fn==='34'&&!objects.length)throw new Error('aperak_prodat_requested_scope_unqualified')
  scope=fn==='27'?'message':'object'
  if(input.leaveOtherProdatObjectsOpen&&fn==='34'&&input.outcome==='negative')open=otherProdatObjectLineIndices(sourceWire,input.sourceMessage.message_code,objects.map(own=>own.firstLineIndex))
 }else{
  references=input.ackFamily==='CONTRL'||input.utiltsHeaderRejected?[]:input.relatedTransactionReference?[input.relatedTransactionReference]
   :getUtiltsAckTransactionTargets(input.sourceMessage).map(target=>target.reference)
  scope=input.ackFamily==='CONTRL'?'interchange':references.length?'transaction':input.ackScope??'message'
  const existing=await readExistingAckBeforeDraft({actorUserId:input.actorUserId,sourceMessage:input.sourceMessage,savedAnswers:input.savedAnswers,ackFamily:input.ackFamily,outcome:input.outcome,ackScope:scope,acknowledgedReferences:references})
  if(existing)return {kind:'existing',message:existing,queueRepair:await isUnqueuedOwnDraftAck(existing,input.sourceMessage)}
 }
 const needsOriginal=input.ackFamily==='UTILTS_ERR'||input.ackFamily==='APERAK'&&input.sourceMessage.message_family==='UTILTS_ERR'
 const companyId=input.sourceMessage.company_id
 if(needsOriginal&&!companyId)throw new Error('canonical_ack_source_scope_mismatch')
 const ackSourceQualification=needsOriginal?await readSourceBoundOutboundAckRulePackEvidence({companyId:companyId!,environment:input.sourceMessage.environment,sourceMessageId:input.sourceMessage.id}):input.ackSourceQualification
 let commonEvidence:ProdatCommonHeaderRejectionEvidence|undefined
 if(input.ackFamily==='APERAK'&&input.outcome==='negative'&&input.sourceMessage.raw_payload
   &&(observeAssignedProdatHeaderNegativeField(input.sourceMessage.raw_payload)==='311'||isStoredWithSubtypeProblem(input.sourceMessage))){
   if(!companyId)throw new Error('canonical_ack_source_scope_mismatch')
   commonEvidence=(await readProdatCommonHeaderRejectionEvidence({companyId,environment:input.sourceMessage.environment,
     sourceMessageId:input.sourceMessage.id,expectedRawPayload:input.sourceMessage.raw_payload,actorUserId:input.actorUserId})).evidence
 }
 return {kind:'draft',draft:buildAckDraftForSource({...input,prodatOpenObjectLineIndices:open,ackScope:scope,ackSourceQualification,prodatCommonHeaderRejectionEvidence:commonEvidence})}
}
