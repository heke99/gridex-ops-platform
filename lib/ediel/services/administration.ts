import {z} from 'zod'
import {after} from 'next/server'
import {supabaseService} from '@/lib/supabase/service'
import {tenantSelect} from '@/lib/supabase/tenantQuery'
import {assertEdielTenantActor} from './authorization'
import {coordinateEdielServicePermission} from './commands'
import {createZ18TerminationTask} from './z18Trigger'
import {cancelledPermissionRequestNotice} from './cancelledPermissionRequest'
import {closeHistoryPermissionFields,closeHistoryPermissionLocally} from './closeHistoryPermission'
import {prepareAndQueueServicePermissionZ13,prepareAndQueueServicePermissionZ18} from '@/lib/ediel/flows/prodatServicePermission'
import {EDIEL_SERVICE_PURPOSE_MAX_LENGTH,OWN_TERMINATION_REASONS} from './limits'
import {reprocessHeldDgiE66AfterAssignmentDecision} from './heldDgiE66Reprocess'
import {releaseDecidedE66} from './releaseDecidedE66'
const uuid=z.string().uuid(),version=z.number().int().positive().safe(),date=z.string().datetime({offset:true})
const calendarDate=z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/).refine(value=>{const day=new Date(value+'T00:00:00Z');return Number.isFinite(day.getTime())&&day.toISOString().slice(0,10)===value})
const texts=z.array(z.string().trim().min(1).max(100)).nonempty().max(4096).refine(v=>new Set(v).size===v.length,'Duplicerade scopevärden.')
const period={data_start:date,data_end:date.nullable(),valid_from:date,valid_to:date.nullable()}
const assignment=z.object({beneficiary_company_id:uuid,provider_actor_id:uuid,actor_profile_id:uuid,customer_id:uuid,dso_actor_id:uuid,environment:z.enum(['test','production']),mode:z.enum(['V','VH']),purpose:z.string().trim().min(1).max(EDIEL_SERVICE_PURPOSE_MAX_LENGTH),object_ids:texts,product_ids:texts,field_sets:texts,...period}).strict()
const evidence=z.object({kind:z.enum(['end_user_contract','dso_contract','service_contract','downstream_use','privacy_roles','transport_mandate']),source_reference:z.string().trim().min(1).max(2000),source_sha256:z.string().regex(/^[a-f0-9]{64}$/),source_version:z.string().trim().min(1).max(200),valid_from:date,valid_to:date.nullable(),transport_relation_id:uuid.nullable().optional(),transport_actor_id:uuid.nullable().optional(),permission_network_contract_start:calendarDate.nullable().optional(),permission_network_contract_end:calendarDate.nullable().optional(),permission_agreement_reference:z.string().trim().min(1).max(35).nullable().optional(),permission_requested_method:z.string().trim().min(1).max(12).nullable().optional(),permission_purpose_code:z.enum(['B71','B72','B73','B74','B75','B76']).nullable().optional(),permission_reporting_frequency:z.string().trim().min(1).max(35).nullable().optional(),permission_request_grid_area:z.string().trim().min(1).max(35).nullable().optional(),permission_reporting_term_kind:z.enum(['bounded','indefinite']).nullable().optional(),permission_customer_classification:z.enum(['private','nonprivate']).nullable().optional(),permission_termination_reason:z.enum(OWN_TERMINATION_REASONS).nullable().optional(),permission_termination_at:date.nullable().optional()}).strict()
const grant=z.object({permission_link_id:uuid,object_ids:texts,product_ids:texts,fields:z.array(z.enum(['reading_at','quantity','unit','quality','qualifier','registration_date','resolution','product_id'])).nonempty().max(8),...period}).strict()
// E20: juridisk tidpunkt enligt handlingen, inte när systemet stoppade åtkomsten.
const revocation=z.object({revocation_effective_at:date,revocation_source_reference:z.string().trim().min(1).max(500)}).strict()
const owned={commandId:uuid,assignmentId:uuid,expectedVersion:version}
const lifecycle={assignmentId:uuid,expectedVersion:version}
export const edielServiceCommandSchema=z.discriminatedUnion('action',[
 z.object({action:z.literal('create_assignment'),commandId:uuid,fields:assignment}).strict(),
 z.object({action:z.literal('stage_evidence'),...owned,fields:evidence}).strict(),
 z.object({action:z.literal('create_grant'),...owned,fields:grant}).strict(),
 z.object({action:z.literal('approve_assignment'),...owned}).strict(),
 z.object({action:z.literal('publish_grant'),...owned,grantId:uuid,expectedGrantVersion:version}).strict(),
 z.object({action:z.literal('revoke_grant'),...owned,grantId:uuid,expectedGrantVersion:version,fields:revocation.optional()}).strict(),
 z.object({action:z.literal('request_access'),...lifecycle,permissionId:uuid.optional(),preferredRouteId:uuid.nullable().optional()}).strict(),
 z.object({action:z.literal('end_assignment'),...lifecycle}).strict(),
 z.object({action:z.literal('close_history_permission'),...closeHistoryPermissionFields}).strict(),
 z.object({action:z.literal('terminate_permission'),...lifecycle,permissionId:uuid,preferredRouteId:uuid.nullable().optional()}).strict(),
])
export type EdielServiceAdministrationCommand=z.infer<typeof edielServiceCommandSchema>
export type HeldDgiE66ReprocessSchedule={status:'queued'|'not_queued'}
/** M-06: ombearbetningen av hållna DGI-E66 körs efter svaret (next/server after), inte i
 * administratörens förfrågan. Bolag och aktör är sessionens; varje meddelande bearbetas under
 * sitt claim. Misslyckas schemaläggningen står beslutet kvar och E66 förblir hållna (synliga
 * och körbara via UTILTS-motorn). Kastar aldrig. */
function scheduleHeldDgiE66Reprocess(input:{companyId:string;actorUserId:string;assignmentId:string;decision:'approved'|'rejected'}):HeldDgiE66ReprocessSchedule{
 try{
  after(async()=>{
   const result=await reprocessHeldDgiE66AfterAssignmentDecision(input)
   if(result.status!=='done'&&result.status!=='skipped')console.error('[held-dgi-e66] reprocess_not_done',{companyId:input.companyId,assignmentId:input.assignmentId,status:result.status,failed:result.failed.length})
   // Filer i de vanliga stegen. Misslyckas det tar driftcronen dem.
   for(const environment of ['test','production'] as const)await releaseDecidedE66({environment,companyId:input.companyId,actorUserId:input.actorUserId})
    .catch(()=>console.error('[held-dgi-e66] release_failed',{companyId:input.companyId,environment}))
  })
  return {status:'queued'}
 }catch{
  console.error('[held-dgi-e66] reprocess_not_queued',{companyId:input.companyId,assignmentId:input.assignmentId})
  return {status:'not_queued'}
 }
}
/** E20: sekunder från återkallelsens juridiska tid till att systemet stoppade åtkomsten.
 * Negativt om systemet stoppade före den juridiska tiden. Null när den juridiska tiden
 * inte är registrerad; då är fördröjningen okänd, inte noll. */
export function revocationDelaySeconds(revokedAt:unknown,effectiveAt:unknown):number|null{
 const stopped=typeof revokedAt==='string'?Date.parse(revokedAt):NaN,effective=typeof effectiveAt==='string'?Date.parse(effectiveAt):NaN
 return Number.isFinite(stopped)&&Number.isFinite(effective)?Math.round((stopped-effective)/1000):null
}
/** Session derives provider and actor; body never chooses either authority. */
export async function executeEdielServiceAdministration(input:{companyId:string;actorUserId:string;command:unknown}):Promise<unknown>{
 const command=edielServiceCommandSchema.parse(input.command)
 await assertEdielTenantActor({companyId:input.companyId,actorUserId:input.actorUserId,permission:'metering.write'})
 if(command.action==='request_access'){
  const requested=await prepareAndQueueServicePermissionZ13({...command,providerCompanyId:input.companyId,actorUserId:input.actorUserId})
  if(requested?.status!=='reuse_permission'||!requested.messageId)return requested
  const notice=await cancelledPermissionRequestNotice({companyId:input.companyId,actorUserId:input.actorUserId,messageId:requested.messageId,code:'Z13'})
  return notice?{...requested,notice}:requested
 }
 if(command.action==='close_history_permission')return closeHistoryPermissionLocally({companyId:input.companyId,actorUserId:input.actorUserId,permissionId:command.permissionId,reason:command.reason})
 if(command.action==='terminate_permission')return prepareAndQueueServicePermissionZ18({...command,providerCompanyId:input.companyId,actorUserId:input.actorUserId})
 if(command.action==='end_assignment'){
  const ended=await coordinateEdielServicePermission({...command,providerCompanyId:input.companyId,actorUserId:input.actorUserId,command:'end_assignment'})
  if(ended.status==='market_termination_required')await createZ18TerminationTask({companyId:input.companyId,actorUserId:input.actorUserId,assignmentId:command.assignmentId,permissionId:ended.permissionId})
  // M-06: avslaget uppdrag; hållna DGI-E66 köas för ombearbetning och besvaras med UTILTS-ERR E50.
  const heldDgiE66Reprocess=scheduleHeldDgiE66Reprocess({companyId:input.companyId,actorUserId:input.actorUserId,assignmentId:command.assignmentId,decision:'rejected'})
  return {...ended,heldDgiE66Reprocess}
 }
 const {data,error}=await supabaseService.rpc('ediel_service_administration_command_v1',{p_company_id:input.companyId,p_actor_user_id:input.actorUserId,p_input:command})
 if(error)throw error
 if(!data||typeof data.status!=='string')throw new Error('ediel_service_administration_result_invalid')
 // M-06: godkänt uppdrag; hållna DGI-E66 för samma täckning köas för ombearbetning.
 if(command.action==='approve_assignment'&&data.status==='approved_waiting_permission')
  return {...data,heldDgiE66Reprocess:scheduleHeldDgiE66Reprocess({companyId:input.companyId,actorUserId:input.actorUserId,assignmentId:command.assignmentId,decision:'approved'})}
 if(command.action==='revoke_grant')return {...data,revocationDelaySeconds:revocationDelaySeconds(data.revokedAt,data.revocationEffectiveAt)}
 return data
}

export async function readEdielServiceAdministration(input:{companyId:string;actorUserId:string;assignmentId?:string|null}):Promise<Record<string,unknown>>{
 const assignmentId=input.assignmentId==null?null:uuid.parse(input.assignmentId)
 await assertEdielTenantActor({companyId:input.companyId,actorUserId:input.actorUserId,permission:'metering.read'})
 const {data,error}=await supabaseService.rpc('ediel_service_administration_read_v1',{p_company_id:input.companyId,p_actor_user_id:input.actorUserId,p_assignment_id:assignmentId})
 if(error)throw error
 if(!data||data.companyId!==input.companyId||!Array.isArray(data.assignments)||data.marketActivationGranted!==false)throw new Error('ediel_service_administration_result_invalid')
 const grants=(Array.isArray(data.grants)?data.grants:[]) as Record<string,unknown>[]
 const revoked=grants.filter(grant=>grant.status==='revoked').map(grant=>String(grant.id))
 if(!revoked.length)return data
 const {data:bases,error:basisError}=await tenantSelect(input.companyId,'ediel_grant_revocation_bases','grant_id,effective_at,source_reference,recorded_by,recorded_at').in('grant_id',revoked)
 if(basisError)throw basisError
 const byGrant=new Map((bases as unknown as RevocationBasis[]).map(basis=>[basis.grant_id,basis]))
 return {...data,grants:grants.map(grant=>{
  if(grant.status!=='revoked')return grant
  const basis=byGrant.get(String(grant.id))
  return {...grant,revocation_effective_at:basis?.effective_at??null,revocation_source_reference:basis?.source_reference??null,revocation_recorded_by:basis?.recorded_by??null,
   revocation_recorded_at:basis?.recorded_at??null,revocation_delay_seconds:revocationDelaySeconds(grant.revoked_at,basis?.effective_at)}
 })}
}
type RevocationBasis={grant_id:string;effective_at:string;source_reference:string;recorded_by:string;recorded_at:string}
