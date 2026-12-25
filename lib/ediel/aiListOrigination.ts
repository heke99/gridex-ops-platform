import {supabaseService} from '@/lib/supabase/service'
import {SERVER_BOUNDED_WRITE_RPC_DEADLINE_MS} from '@/lib/ediel/core/serverBoundedRpcDeadline'
import {assertEdielTenantActor} from '@/lib/ediel/services/authorization'
import {readAiListPartyBasis} from '@/lib/ediel/aiListPartyBasis'
import {projectAiListHistory,type AiListSupplyPeriod} from '@/lib/ediel/aiListHistory'
import {inspectStructuralReadset,reviewedBusinessFor} from '@/lib/ediel/sources/structuralSourceReadset'
import {getGridOwnerById} from '@/lib/masterdata/db'
import type {CustomerSiteRow} from '@/lib/masterdata/types'
import type {resolveCanonicalOutboundContext} from '@/lib/ediel/core/kernel'
import {readConfirmedCustomerHistory} from '@/lib/ediel/production/confirmedCustomerHistory'
import {requireAiListAppliedHistory} from '@/lib/ediel/aiListAppliedHistory'
import {readCustomerLifeEventPatches} from '@/lib/ediel/production/customerLifeEventPatches'
import {aiListDate} from '@/lib/ediel/aiListFormat'
import {prodatMarketMinuteToUtc} from '@/lib/ediel/prodat/render/dates'

export type AiListOriginRequest={companyId:string;actorUserId:string;intentId:string;environment:'test'|'production';customerId:string;siteId:string;meteringPointId?:string|null;fromDate:string;toDate:string}
export async function loadAiListOriginBasis(input:AiListOriginRequest,route:Awaited<ReturnType<typeof resolveCanonicalOutboundContext>>){
 await assertEdielTenantActor({companyId:input.companyId,actorUserId:input.actorUserId,permission:'communication.write'})
 const {data:decision,error:decisionError}=await supabaseService.rpc('ediel_ai_export_decision_v2',{p_company_id:input.companyId,p_actor_user_id:input.actorUserId,p_environment:input.environment}).abortSignal(AbortSignal.timeout(2000))
 if(decisionError||decision?.status!=='authorized'||decision?.decision?.purpose!=='ediel_list_export')throw new Error('ai_list_export_decision_required')
 const parties=await readAiListPartyBasis({companyId:input.companyId,actorUserId:input.actorUserId,intentId:input.intentId})
 if(route.environment!==input.environment||parties.environment!==input.environment||parties.technicalSender!==route.senderEdielId||parties.technicalReceiver!==route.receiverEdielId
  ||parties.communicationRouteId!==route.route.id||parties.routeProfileId!==route.routeRuntime?.route_profile_id)throw new Error('ai_list_verified_supplier_network_context_required')
 const {data:siteData,error:siteError}=await supabaseService.from('customer_sites').select('*').eq('id',input.siteId).eq('company_id',input.companyId).eq('customer_id',input.customerId).abortSignal(AbortSignal.timeout(2000)).maybeSingle()
 if(siteError||!siteData)throw new Error('ai_list_customer_site_scope_mismatch')
 // R19. Columns 18-19 follow the PRODAT rules for a protected customer, and the list
 // has no field for the grid company's id. The ordinary number and name are not exported.
 if((siteData as {protected_identity?:boolean|null}).protected_identity===true)throw new Error('ai_list_authorised_handler_required')
 const site=siteData as unknown as CustomerSiteRow
 if(input.meteringPointId){
  const {data:point,error}=await supabaseService.from('metering_points').select('id,company_id,customer_id,customer_site_id,site_id').eq('id',input.meteringPointId).eq('company_id',input.companyId).eq('customer_id',input.customerId).abortSignal(AbortSignal.timeout(2000)).maybeSingle()
  if(error||!point||(point.customer_site_id??point.site_id)!==site.id)throw new Error('ai_list_metering_point_scope_mismatch')
 }
 const gridOwner=site.grid_owner_id?await getGridOwnerById(supabaseService,site.grid_owner_id, input.companyId):null
 const cutoffAt=new Date().toISOString()

 let query=supabaseService.from('customer_supply_periods').select('id,company_id,customer_id,metering_point_id,start_date,end_date,actual_start_date,actual_end_date',{count:'exact'}).eq('company_id',input.companyId).eq('customer_id',input.customerId)
 if(input.meteringPointId)query=query.eq('metering_point_id',input.meteringPointId)
 const {data:periods,error:periodError,count}=await query.limit(1001).abortSignal(AbortSignal.timeout(2000))
 if(periodError||count===null||count>1000||periods?.length!==count)throw new Error('ai_list_supply_history_read_incomplete')
 const {data:snapshot,error:snapshotError}=await supabaseService.rpc('gridex_source_object_snapshot_v1',{p_company_id:input.companyId,p_environment:input.environment,p_cutoff:cutoffAt}).abortSignal(AbortSignal.timeout(SERVER_BOUNDED_WRITE_RPC_DEADLINE_MS))
 if(snapshotError)throw new Error('ai_list_source_history_read_unconfirmed')
 const scope={...input,legalSupplier:parties.legalSupplier,legalNetwork:parties.legalNetwork,cutoffAt},readset=inspectStructuralReadset({companyId:input.companyId,environment:input.environment,cutoffAt},snapshot)
 const customers=await readConfirmedCustomerHistory({scope,actorUserId:input.actorUserId,readset})
 const relevantPeriods=new Set((periods??[]).filter(period=>aiListDate(period.actual_start_date??period.start_date)<aiListDate(input.toDate)
  &&(!(period.actual_end_date??period.end_date)||aiListDate(period.actual_end_date??period.end_date)>aiListDate(input.fromDate))).map(period=>period.id))
 // This is only a bound for reading the SAME customer's actual source deltas.
 // The existing dated structural owner below qualifies each baseline/period.
 const baselineStarts=readset.versions.filter(version=>version.wire.businessCase==='supply_baseline'&&version.coverage&&relevantPeriods.has(version.coverage.supplyPeriodId)
  &&reviewedBusinessFor(readset,version.sourceMessageId,version.wire.object)?.siteId===input.siteId).map(version=>version.wire.effectiveFrom.utc).sort()
 const patches=baselineStarts.length?await readCustomerLifeEventPatches({companyId:input.companyId,customerId:input.customerId,actorUserId:input.actorUserId,
  from:baselineStarts[0],to:prodatMarketMinuteToUtc(`${aiListDate(input.toDate)}0000`)!,cutoff:cutoffAt}):[]
 const history=projectAiListHistory(scope,(periods??[]) as AiListSupplyPeriod[],readset,customers,patches)
 await requireAiListAppliedHistory({actorUserId:input.actorUserId,scope,history,readset})
 return {request:input,site,history,gridOwner,parties}
}

export type AiListProspectiveOriginalReceipt={owner:'ai-list-private-original-v1';companyId:string;environment:'test'|'production';intentId:string;operationId:string;sourceHash:string;snapshotId:string;readsetHash:string;sourceSha256:string;technicalVersion:string;processingDecisionId:string;headerBasis:Record<string,unknown>}
/** Fresh protected native read before ordinary message INSERT. No caller history,
 * parsed metadata or EDIFACT rule-pack witness can substitute for this original. */
export async function qualifyAiListProspectiveOriginal(input:{draft:import('@/lib/ediel/types').CreateEdielMessageInput;actorUserId:string}):Promise<AiListProspectiveOriginalReceipt>{
 const d=input.draft
 const {assertAiListOutboundMessage,AI_LIST_SOURCE_PROFILE}=await import('@/lib/ediel/aiListFormat')
 const {isEvidenceUuid}=await import('@/lib/ediel/utilts/durableSourceDiscovery')
 const {createHash}=await import('node:crypto')
 if(!isEvidenceUuid(input.actorUserId)||!isEvidenceUuid(d.companyId)||!isEvidenceUuid(d.intentId)||!isEvidenceUuid(d.sourceOperationId)||d.actorUserId!==input.actorUserId)throw new Error('ai_list_prospective_actor_operation_required')
 assertAiListOutboundMessage({message_standard:d.messageStandard,message_family:d.messageFamily,raw_payload:d.rawPayload,sender_ediel_id:d.senderEdielId,receiver_ediel_id:d.receiverEdielId,file_name:d.fileName,mime_type:d.mimeType})
 const {data,error}=await supabaseService.rpc('gridex_ai_prepare_outbound_original_v1',{p_company_id:d.companyId,p_actor_user_id:input.actorUserId,p_intent_id:d.intentId,p_draft_text:JSON.stringify(d)}).abortSignal(AbortSignal.timeout(2000))
 if(error||!data||data.owner!=='ai-list-private-original-v1'||data.companyId!==d.companyId||data.environment!==d.environment||data.intentId!==d.intentId||data.operationId!==d.sourceOperationId||data.sourceHash!==createHash('sha256').update(d.rawPayload??'','utf8').digest('hex')||data.sourceSha256!==AI_LIST_SOURCE_PROFILE.sourceSha256||data.technicalVersion!==AI_LIST_SOURCE_PROFILE.technicalVersion||!isEvidenceUuid(data.snapshotId)||!isEvidenceUuid(data.processingDecisionId)||!(/^[a-f0-9]{64}$/.test(String(data.readsetHash)))||!data.headerBasis||typeof data.headerBasis!=='object'||Array.isArray(data.headerBasis)||data.headerBasis.technicalSender!==d.senderEdielId||data.headerBasis.technicalReceiver!==d.receiverEdielId)throw new Error('ai_list_prospective_original_unconfirmed')
 return data as AiListProspectiveOriginalReceipt
}
