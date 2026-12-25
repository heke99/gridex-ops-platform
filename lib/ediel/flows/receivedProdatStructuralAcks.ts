import {withHeldReplyReceipts,type HeldProdatReply} from '@/lib/ediel/ack/heldProdatReply'
import {buildAperakDraft,type EdielAperakApplicationError} from '@/lib/ediel/ack'
import {getEdielMessageById} from '@/lib/ediel/db'
import type {EdielMessageRow} from '@/lib/ediel/types'
import {assertEdielTenantActor} from '@/lib/ediel/services/authorization'
import {readReceivedProdatFinalResponsePlan,receivedProdatFinalResponseQualification} from '@/lib/ediel/core/receivedProdatFinalResponsePlan'
import {readExistingAckBeforeDraft} from '@/lib/ediel/core/ackDraftSource'
import {readSourceBoundOutboundAckRulePackEvidence} from '@/lib/ediel/core/ackSourceRulePackEvidence'
import {createCanonicalAckMessage} from '@/lib/ediel/core/kernel'
import type {ProdatAckObjectScope} from '@/lib/ediel/ack/sourceCorrelation'
import {createOutboxItem} from '@/lib/ediel/outbox/createOutboxItem'
import {segmentComposite,tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import {otherProdatObjectLineIndices,prodatAckObjectScopes} from '@/lib/ediel/prodat/prodatAckMessageFunction'
import {prodatRegisterGroups} from '@/lib/ediel/prodat/prodatRegisterGroups'

/** Manual approval consumes actual native own effects. Each own response and
 * outbox identity is immutable; retries repair only an absent prepared outbox. */
export async function createReceivedProdatCommittedEffectAcks(input:{actorUserId:string;companyId:string;sourceMessageId:string;objectLineIndices?:readonly number[]
 /** The source's own qualified negatives (initial mixed reply only). */
 heldReply?:HeldProdatReply;ownNegativeErrors?:readonly EdielAperakApplicationError[]}):Promise<string[]>{
 await assertEdielTenantActor({companyId:input.companyId,actorUserId:input.actorUserId,permission:'communication.send'})
 const source=await getEdielMessageById(input.sourceMessageId)
 if(!source||source.company_id!==input.companyId||!source.raw_payload||source.direction!=='inbound'||source.message_family!=='PRODAT'||!['Z04','Z05','Z06','Z10','Z14','Z15'].includes(source.message_code))throw new Error('prodat_structural_response_source_required')
 const wire=tokenizeEdifact(source.raw_payload),physical=prodatRegisterGroups(wire.segments,wire.una,source.message_code).groups.filter(group=>group.registerPosition===1)
 const selected=input.objectLineIndices===undefined?physical:physical.filter(group=>input.objectLineIndices!.includes(group.segments[0].index))
 if(input.objectLineIndices&&(!input.objectLineIndices.length||new Set(input.objectLineIndices).size!==input.objectLineIndices.length||selected.length!==input.objectLineIndices.length))throw new Error('prodat_structural_response_scope_required')
 const ids:string[]=[]
 const fixed=new Set<number>(),savedAnswers={},repaired=new Map<string,{retained:EdielMessageRow;lines:number[]}>()
 // Read the actual fixed original before requiring any prospective primary
 // receipt/current owner. This is physical source membership, not acceptance.
 for(const group of selected){
  const lineIndex=group.segments[0].index,refs=group.segments.filter(segment=>segment.tag==='RFF'&&segmentComposite(segment,1,wire.una)[0]==='LI')
  if(refs.length!==1)continue
  const reference=segmentComposite(refs[0],1,wire.una)[1]
  if(!reference)continue
  const retained=await readExistingAckBeforeDraft({actorUserId:input.actorUserId,sourceMessage:source,ackFamily:'APERAK',ackScope:'object',acknowledgedReferences:[reference],
   acknowledgedProdatObjects:[{objectId:group.itemId,identityAgency:group.identityAgency,firstLineIndex:lineIndex,lineItemReference:reference}],savedAnswers})
  if(!retained)continue
  if(retained.ack_outcome!=='positive'){
   if(input.objectLineIndices)throw new Error('blocked_final_ack_exists: Originalets ACK-utfall är oföränderligt.')
   fixed.add(lineIndex);continue
  }
  const own=repaired.get(retained.id)??{retained,lines:[]}
  own.lines.push(lineIndex);repaired.set(retained.id,own);fixed.add(lineIndex)
 }
 // One saved answer has one place in the outbox, however many installations it carries.
 for(const {retained,lines} of repaired.values()){
  await createOutboxItem({actorUserId:input.actorUserId,message:retained,sourceMessageId:source.id,status:'prepared',queueOnlyIfInserted:true,
   payload:{createdBy:'retained_source_response',sourceMessageId:source.id,objectLineIndices:lines,ackFamily:'APERAK',outcome:'positive'}})
  ids.push(retained.id)
 }
 const remaining=selected.filter(group=>!fixed.has(group.segments[0].index)).map(group=>group.segments[0].index)
 if(!remaining.length)return ids
 let final=await readReceivedProdatFinalResponsePlan({companyId:input.companyId,sourceMessageId:source.id,rawPayload:source.raw_payload,
  objectLineIndices:input.objectLineIndices?remaining:undefined})
 if(!final){if(ids.length&&input.objectLineIndices===undefined)return ids;throw new Error('prodat_structural_response_own_effect_unavailable')}
 // Objects approved one at a time: the last approval completes the original, and
 // the one reply must then carry every object, not only the ones just requested.
 if(input.objectLineIndices&&!fixed.size&&final.plans.length<physical.length){
  const whole=await readReceivedProdatFinalResponsePlan({companyId:input.companyId,sourceMessageId:source.id,rawPayload:source.raw_payload})
  if(whole?.plans.length===physical.length)final=whole
  else if(source.message_code==='Z06'||source.message_code==='Z10'){
   // An approved subset has a durable receipt but cannot yet form BGM34.
   // Defer only when the full source still confirms every requested effect.
   if(!whole||whole.totalObjectCount!==physical.length||remaining.some(index=>!whole.plans.some(plan=>plan.objectLineIndices[0]===index))){
    throw new Error('prodat_structural_response_own_effect_unavailable')
   }
   return ids
  }
 }
 // A mixed source answers its own qualified negatives
 // and ERC 100 for exactly the objects whose committed effect receipts the
 // final response plan returns. No sibling is answered without its receipt.
 if(input.ownNegativeErrors?.length&&input.objectLineIndices===undefined&&!fixed.size){
  const positives=final.plans.map(plan=>{
   const indices=receivedProdatFinalResponseQualification({plan,sourceMessage:final.sourceMessage}),own=physical.find(group=>group.segments[0].index===indices?.[0])
   if(!indices||indices.length!==1||!own||!plan.acknowledgedReferences[0])throw new Error('prodat_structural_response_scope_required')
   return {ercCode:'100',fieldCode:null,text:'OK',referenceQualifier:own.itemId?'Z07':null,referenceNumber:own.itemId,lineItemReference:plan.acknowledgedReferences[0]}
  })
  const applicationErrors=[...input.ownNegativeErrors,...positives]
  // An installation that is neither rejected nor executed stays open and gets its own answer later (NY.02).
  const answered=[...final.plans.map(plan=>plan.objectLineIndices[0]),...prodatAckObjectScopes({sourceWire:wire,messageCode:source.message_code,outcome:'negative',applicationErrors:input.ownNegativeErrors}).map(own=>own.firstLineIndex)]
  const open=otherProdatObjectLineIndices(wire,source.message_code,answered)
  let ack=await readExistingAckBeforeDraft({actorUserId:input.actorUserId,sourceMessage:final.sourceMessage,ackFamily:'APERAK',outcome:'negative',ackScope:'object',
   acknowledgedReferences:applicationErrors.map(error=>error.lineItemReference).filter((reference):reference is string=>Boolean(reference))})
  const retained=ack!==null
  if(!ack){
   const qualification=await readSourceBoundOutboundAckRulePackEvidence({companyId:input.companyId,environment:source.environment,sourceMessageId:source.id})
   const draft=buildAperakDraft({actorUserId:input.actorUserId,sourceMessage:qualification.sourceMessage,outcome:'negative',ackScope:'object',ackSourceQualification:qualification,applicationErrors,prodatOpenObjectLineIndices:input.heldReply?undefined:open,heldReply:input.heldReply?await withHeldReplyReceipts(input.heldReply,final.sourceMessage,final.plans):undefined})
   ack=await createCanonicalAckMessage({actorUserId:input.actorUserId,sourceMessage:qualification.sourceMessage,ackFamily:'APERAK',outcome:'negative',draft})
  }
  await createOutboxItem({actorUserId:input.actorUserId,message:ack,sourceMessageId:source.id,status:retained?'prepared':'queued',queueOnlyIfInserted:true,
   payload:{createdBy:'reviewed_structural_source_effect',sourceMessageId:source.id,objectLineIndices:final.plans.map(plan=>plan.objectLineIndices[0]),
    effectReceiptIds:final.plans.map(plan=>plan.effectReceiptId),ackFamily:'APERAK',outcome:'mixed'}})
  return [ack.id]
 }
 // BGM34 answers every physical object of the original. When each object has its
 // own committed receipt and none is answered, they share one positive reply.
 const complete=!fixed.size&&final.plans.length>1&&final.plans.length===physical.length
 const replies=complete?[final.plans]:final.plans.filter(plan=>!fixed.has(plan.objectLineIndices[0])).map(plan=>[plan])
 for(const plans of replies){
  const indices:number[]=[],references:string[]=[],objects:ProdatAckObjectScope[]=[]
  for(const plan of plans){
   const own=receivedProdatFinalResponseQualification({plan,sourceMessage:final.sourceMessage})
   if(!own)throw new Error('prodat_structural_response_own_effect_unavailable')
   const group=physical.find(candidate=>candidate.segments[0].index===own[0])
   if(!group||own.length!==1)throw new Error('prodat_structural_response_scope_required')
   indices.push(own[0]);references.push(...plan.acknowledgedReferences)
   objects.push({objectId:group.itemId,identityAgency:group.identityAgency,firstLineIndex:own[0],lineItemReference:plan.acknowledgedReferences[0]??null})
  }
  let ack=await readExistingAckBeforeDraft({actorUserId:input.actorUserId,sourceMessage:final.sourceMessage,ackFamily:'APERAK',outcome:'positive',ackScope:'object',
   acknowledgedReferences:references,acknowledgedProdatObjects:objects})
  const retained=ack!==null
  if(!ack){
   const qualification=await readSourceBoundOutboundAckRulePackEvidence({companyId:input.companyId,environment:source.environment,sourceMessageId:source.id})
   const draft=buildAperakDraft({actorUserId:input.actorUserId,sourceMessage:qualification.sourceMessage,outcome:'positive',ackScope:'object',
    ackSourceQualification:qualification,prodatAcknowledgementLineIndices:indices})
   ack=await createCanonicalAckMessage({actorUserId:input.actorUserId,sourceMessage:qualification.sourceMessage,ackFamily:'APERAK',outcome:'positive',draft})
  }
  const [plan]=plans
  await createOutboxItem({actorUserId:input.actorUserId,message:ack,sourceMessageId:source.id,status:retained?'prepared':'queued',queueOnlyIfInserted:true,
   payload:{createdBy:'reviewed_structural_source_effect',sourceMessageId:source.id,objectLineIndices:indices,
    ...(complete?{effectReceiptIds:plans.map(own=>own.effectReceiptId)}:{canonicalAssessmentId:plan.canonicalAssessmentId,objectAssessmentId:plan.objectAssessmentId,
     effectReceiptId:plan.effectReceiptId,effectFactsHash:plan.effectFactsHash,effectKind:plan.effectKind}),ackFamily:'APERAK',outcome:'positive'}})
  ids.push(ack.id)
 }
 return ids
}

/** Existing manual structural routes consume the same committed-effect port. */
export const createReceivedProdatStructuralAcks=createReceivedProdatCommittedEffectAcks
