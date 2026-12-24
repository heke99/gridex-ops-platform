import {requireRegistryDispatchSource,type SourceQualifiedRegistryDispatch} from '@/lib/actor-registry/registryMarketSource'
import {EdifactEnvelopeCodec} from '@/lib/ediel/core/edifactEnvelopeCodec'
import {readProdatParty} from '@/lib/ediel/prodat/prodatPartyFields'
import {segmentComposite,tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import {prodatCharacteristicValues} from '@/lib/ediel/prodat/prodatCharacteristicFields'
import {createHash} from 'node:crypto'
import type {Database} from '@/supabase/database.types'
type ImmutableProjection=Partial<Pick<Database['public']['Tables']['ediel_messages']['Row'],'immutable_payload_hash'|'immutable_rendered_at'>>
import {buildProdatZ03FromSwitch} from '@/lib/ediel/prodat'
import {getEdielMessageById} from '@/lib/ediel/db'
import {getEdielMessageIntentById,evaluateIntentValidation,updateIntentLifecycle} from './intentEngine'
import {finalizeOutboundDraft} from '@/lib/ediel/flows/shared'
import {supabaseService} from '@/lib/supabase/service'
import {swapUnsentZ03,type Z03Replacement} from '@/lib/ediel/production/switchBasisPreflight'
import {requireBilateralSwitchAgreement,Z03H_CONTENT_MISMATCH} from '@/lib/ediel/production/bilateralProdatSwitchPreparation'
import type {DecisionBackedOutboundContext} from '@/lib/ediel/flows/routeDecisionContext'

// AV05. H gäller bara när bytet, avsikten och meddelandet säger samma sak. En blandning stoppas alltid.
const token=(value:unknown)=>String(value??'').trim().toUpperCase()
function bilateralChoice(variants:unknown[],reasons:unknown[]):boolean{
 const h=[...variants.map(value=>token(value)==='H'),...reasons.map(value=>token(value)==='Z25')]
 if(!h.includes(true))return false
 if(h.includes(false))throw new Error(Z03H_CONTENT_MISMATCH)
 return true
}

function assertSwitchWire(raw:string,registry:SourceQualifiedRegistryDispatch|null,bilateral:boolean) {
 const {segments,una}=tokenizeEdifact(raw)
 const reasons=prodatCharacteristicValues('223',segments,una).map(token)
 if(bilateral?reasons.length!==1||reasons[0]!=='Z25':reasons.includes('Z25'))throw new Error(Z03H_CONTENT_MISMATCH)
 if(!registry)return
 const envelope=EdifactEnvelopeCodec.decode(raw)
 const recipient=readProdatParty('DO',segments,una)
 const count=(tag:string)=>segments.filter(segment=>segment.tag===tag).length
 const receivers=segments.filter(segment=>segment.tag==='NAD'&&segmentComposite(segment,1,una)[0]?.trim().toUpperCase()==='DO')
 if(count('UNB')!==1||count('UNH')!==1||receivers.length!==1||!recipient.identityValid
    ||recipient.id!==registry.legalEdielId||recipient.country!==registry.countryCode
    ||envelope.environment!==registry.wire.environment||envelope.receiver!==registry.wire.interchangePartyId
    ||envelope.receiverSubAddress!==registry.wire.subaddress||envelope.applicationReference!==registry.selectedApplicationReference){
  throw new Error('switch_registry_receiver_mismatch')
 }
}

type SwitchSource=Parameters<typeof buildProdatZ03FromSwitch>[0]
type SwitchRegistryScope={companyId:string;environment:string;applicationReference:string;routeProfileId:string;receiverEdielId:string|null;receiverSubaddress?:string|null}

async function resolveSwitchRegistry(input:{scope:SwitchRegistryScope;routeContext:DecisionBackedOutboundContext;source:SwitchSource}):Promise<SourceQualifiedRegistryDispatch|null>{
 const {scope}=input,request=input.source.switchRequest
 // Resolve once for this attempt. Both a new draft and the stored immutable
 // original must name the same legal actor, even behind a transport agent.
 let registry:SourceQualifiedRegistryDispatch|null=null
 if(scope.environment==='production'){
  const owner=input.source.gridOwner
  const route=input.routeContext
  if(!owner||owner.id!==request.grid_owner_id||(owner.company_id!==null&&owner.company_id!==scope.companyId)
     ||route.companyId!==scope.companyId||route.applicationReference!==scope.applicationReference
     ||input.source.environment!=='production')throw new Error('switch_registry_receiver_mismatch')
  registry=await requireRegistryDispatchSource({companyId:scope.companyId,communicationRouteId:route.route.id,
   routeProfileId:scope.routeProfileId,environment:scope.environment,messageFamily:'PRODAT',applicationReference:scope.applicationReference})
  if(registry.companyId!==scope.companyId||registry.communicationRouteId!==route.route.id||registry.routeProfileId!==scope.routeProfileId
     ||registry.market!=='EL'||registry.wire.family!=='PRODAT'||registry.wire.environment!==scope.environment
     ||registry.actorId!==owner.platform_market_actor_id||registry.wire.actorId!==registry.actorId
     ||registry.legalEdielId!==registry.wire.partyId||registry.selectedApplicationReference!==scope.applicationReference
     ||registry.wire.interchangePartyId!==scope.receiverEdielId||registry.wire.subaddress!==(scope.receiverSubaddress??null)
     ||(owner.ediel_id!==registry.legalEdielId&&owner.ediel_id!==scope.receiverEdielId)){
   throw new Error('switch_registry_receiver_mismatch')
  }
 }
 return registry
}

/** Skriver meddelandet utan att spara det. Stoppas det här har inget avbrutits eller skapats. */
export async function assertSwitchRenders(input:{routeContext:DecisionBackedOutboundContext;source:SwitchSource}):Promise<void>{
 const {routeContext,source}=input
 const registry=await resolveSwitchRegistry({...input,scope:{companyId:source.switchRequest.company_id??'',environment:routeContext.environment,applicationReference:routeContext.applicationReference??'',
  routeProfileId:routeContext.routeDecision.edielRouteProfileId??'',receiverEdielId:routeContext.receiverEdielId,receiverSubaddress:routeContext.receiverSubAddress??null}})
 const draft=await buildProdatZ03FromSwitch({...source,legalReceiverCountry:registry?.countryCode})
 if(!draft.rawPayload?.trim())throw new Error('switch_draft_payload_required')
 assertSwitchWire(draft.rawPayload,registry,bilateralChoice([source.switchRequest.prodat_variant],[source.switchRequest.prodat_reason]))
}

/**
 * Normal switch business operations supply their source facts and an intent.
 * Only this gateway renders, binds the actual original, then queues it. */
export async function renderAndQueueNormalSwitch(input:{intentId:string;actorUserId:string;outboundRequestId:string;
 routeContext:DecisionBackedOutboundContext;source:SwitchSource;replacement?:(Z03Replacement&{outboundRequest:object})|null}){
 const intent=await getEdielMessageIntentById(input.intentId)
 if(!intent||!intent.companyId?.trim()||intent.validationStatus!=='validated'||!evaluateIntentValidation(intent).ok
  ||intent.companyId!==input.source.switchRequest.company_id||intent.messageFamily!=='PRODAT'||intent.messageCode!=='Z03'
  ||intent.environment!==input.routeContext.environment||intent.customerId!==input.source.switchRequest.customer_id
  ||intent.operationId!==input.source.switchRequest.id||intent.customerSiteId!==input.source.switchRequest.site_id||intent.supplierSwitchRequestId!==input.source.switchRequest.id
  ||intent.communicationRouteId!==input.routeContext.route.id||intent.routeProfileId!==input.routeContext.routeDecision.edielRouteProfileId
  ||(intent.senderSubaddress??null)!==(input.routeContext.senderSubAddress??null)||(intent.receiverSubaddress??null)!==(input.routeContext.receiverSubAddress??null)
  ||intent.senderEdielId!==input.routeContext.senderEdielId||intent.receiverEdielId!==input.routeContext.receiverEdielId
  ||!intent.interchangeReference||!intent.messageReference||!intent.transactionReference
  ||!['L','LK','H'].includes(String(intent.payload.transactionSubtype))||typeof intent.payload.documentReference!=='string')throw new Error('switch_validated_source_intent_required')
 const request=input.source.switchRequest
 const bilateral=bilateralChoice([intent.payload.transactionSubtype,request.prodat_variant],[intent.payload.reasonForTransaction,request.prodat_reason])
 // Prövas på nytt här, också för ett sparat original, så att inget köas på en överenskommelse som har upphört.
 if(bilateral)await requireBilateralSwitchAgreement({companyId:intent.companyId,actorUserId:input.actorUserId,environment:input.routeContext.environment,switchId:request.id})
 const registry=await resolveSwitchRegistry({...input,scope:{...intent,companyId:intent.companyId}})
 const scope={companyId:intent.companyId}
 let message=intent.edielMessageId?await getEdielMessageById(intent.edielMessageId,scope):null
 if(intent.edielMessageId!=null&&(!message||message.id!==intent.edielMessageId||message.environment!==intent.environment)){
  throw new Error('switch_original_intent_binding_conflict')
 }
 if(message&&(message.company_id!==intent.companyId||message.intent_id!==intent.id||message.outbound_request_id!==input.outboundRequestId))throw new Error('switch_original_intent_binding_conflict')
 if(!message){
  const draft=await buildProdatZ03FromSwitch({...input.source,legalReceiverCountry:registry?.countryCode,wireReferences:{documentReference:intent.payload.documentReference,transactionReference:intent.transactionReference!,interchangeReference:intent.interchangeReference,messageReference:intent.messageReference}})
  if(!draft.rawPayload?.trim())throw new Error('switch_draft_payload_required')
  assertSwitchWire(draft.rawPayload,registry,bilateral)
  draft.intentId=intent.id
  // Vid ett byte finns utskicket inte än. Bytet sparar det och länkar sedan meddelandet, i samma transaktion.
  // Dubblettkontrollen nedan söker ändå på det nya utskickets id, så att det gamla Z03:t inte tas för en dubblett.
  const linkedRequestId=input.replacement?null:input.outboundRequestId
  draft.outboundRequestId=linkedRequestId
  draft.sourceOperationId=input.source.switchRequest.id
  draft.parsedPayload={...(draft.parsedPayload??{}),
   prodatVariant:intent.payload.transactionSubtype,reasonForTransaction:intent.payload.reasonForTransaction,
   authorization_document_id:intent.payload.authorization_document_id??null,power_of_attorney_id:intent.payload.power_of_attorney_id??null,
   canonical_rule_pack_id:intent.payload.canonical_rule_pack_id,canonical_message_profile_id:intent.payload.canonical_message_profile_id,
   canonical_profile_key:intent.payload.canonical_profile_key}
  message=await finalizeOutboundDraft({actorUserId:input.actorUserId,requestType:'supplier_switch',routeContext:input.routeContext,draft,outboundRequestId:input.outboundRequestId,
   duplicateCheck:{sourceType:'supplier_switch_request',sourceId:input.source.switchRequest.id,receiverEdielId:intent.receiverEdielId,messageFamily:'PRODAT',messageCode:'Z03',messageVersion:draft.messageVersion}})
  if(message.environment!==intent.environment||message.intent_id!==intent.id||message.company_id!==intent.companyId||(message.outbound_request_id??null)!==linkedRequestId)throw new Error('switch_original_intent_binding_conflict')
  await updateIntentLifecycle(intent.id,{renderStatus:'rendered',edielMessageId:message.id,...(input.replacement?{}:{outboundRequestId:input.outboundRequestId}),actorUserId:input.actorUserId})
 }
 // Queueing may only use the persisted immutable original. A retry never
 // renders another wire or rebinds a non-draft original to recover queue state.
 const original=message as typeof message & ImmutableProjection
 const originalHash=original.immutable_payload_hash
 if(!message.raw_payload||typeof originalHash!=='string'||!original.immutable_rendered_at
  ||createHash('sha256').update(message.raw_payload,'utf8').digest('hex')!==originalHash)throw new Error('switch_original_immutable_payload_required')
 assertSwitchWire(message.raw_payload,registry,bilateral)
 const wasDraft=message.status==='draft'
 let outcome:Record<string,unknown>|null=null
 if(wasDraft&&input.replacement){
  outcome=await swapUnsentZ03({...input.replacement,companyId:intent.companyId,switchRequestId:input.source.switchRequest.id,environment:input.routeContext.environment,actorUserId:input.actorUserId,messageId:message.id,payloadHash:originalHash})
 }else if(wasDraft){
  const {data,error}=await supabaseService.rpc('ediel_bind_switch_original_v1',{p_company_id:intent.companyId,p_switch_id:input.source.switchRequest.id,p_message_id:message.id,p_actor_user_id:input.actorUserId})
  if(error)throw error
  if(!data||data.status!=='bound'||data.messageId!==message.id)throw new Error('switch_original_native_binding_required')
 }
 if(!outcome){
 // This installed generated RPC owns all four queue projections and both
 // native history lanes. It never grants provider entry or delivery authority.
 const {data,error}=await supabaseService.rpc('gridex_enqueue_normal_supplier_switch_v1',{
  p_company_id:intent.companyId,p_switch_id:input.source.switchRequest.id,p_intent_id:intent.id,p_message_id:message.id,
  p_outbound_request_id:input.outboundRequestId,p_actor_user_id:input.actorUserId,p_expected_payload_hash:originalHash})
 if(error)throw error
 outcome=data&&typeof data==='object'&&!Array.isArray(data)?data:null
 }
 const outboxId=outcome?.outboxId
 if(!outcome||typeof outcome.status!=='string'||!['queued','in_progress','accepted'].includes(outcome.status)||outcome.messageId!==message.id
  ||outcome.authorizesProviderEntry!==false||outcome.deliveryProven!==false
  ||(outcome.status!=='accepted'&&(typeof outboxId!=='string'||!(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i).test(outboxId))))throw new Error('switch_original_atomic_enqueue_unconfirmed')
 const persisted=await getEdielMessageById(message.id,scope)
 if(!persisted||persisted.id!==message.id||persisted.company_id!==intent.companyId||persisted.intent_id!==intent.id
  ||persisted.outbound_request_id!==input.outboundRequestId||persisted.environment!==intent.environment
  ||persisted.raw_payload!==message.raw_payload||(persisted as typeof persisted & ImmutableProjection).immutable_payload_hash!==originalHash
  ||!['queued','sending','dispatching','provider_accepted','sent','acknowledged'].includes(persisted.status))throw new Error('switch_original_atomic_enqueue_readback_unconfirmed')
 // Caller audit follows only a draft queued by this invocation. Persisted
 // message status remains truthful; an existing/replayed original adds no audit.
 return {message:persisted,queuedFromDraft:wasDraft&&outcome.status==='queued'}
}
