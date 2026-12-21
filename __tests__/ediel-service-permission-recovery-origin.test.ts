import {beforeEach,expect,it,vi} from 'vitest'
const io=vi.hoisted(()=>({rpc:vi.fn(),from:vi.fn(),actor:vi.fn()}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc:io.rpc,from:io.from}}))
vi.mock('@/lib/ediel/services/authorization',()=>({assertEdielTenantActor:io.actor}))
import {loadServicePermissionRecoveryOrigin} from '@/lib/ediel/services/permissionOrigin'
const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const scope={companyId:id(1),operationId:id(2),actorUserId:id(3)}
const basis={status:'authorized',companyId:id(1),assignmentId:id(4),assignmentVersion:2,scopeBasisVersion:1,code:'Z18',environment:'test',customerId:id(8),customer:{org_number:'5560360793',company_name:'Synthetic',country:'SE'},mode:'V',terminationReason:'Z32',li:'owned-li',objects:[{point:'owned-point',permissionId:'source-permission',product:'8716867000030'}]}
const original={id:id(5),company_id:id(1),direction:'outbound',message_family:'PRODAT',message_code:'Z18',environment:'test',customer_id:id(8),intent_id:id(6),parsed_payload:{sourcePermissionBasis:basis}}
const recovery={originalMessageId:id(5),sourceOriginMessageId:id(5),operationId:id(2),correctedPayloadHash:'a'.repeat(64),allowedObjects:[{point:'owned-point',li:'owned-li',customerIdentity:'5560360793',reason:'Z32'}]}
beforeEach(()=>{
 vi.clearAllMocks();io.rpc.mockReset();io.actor.mockResolvedValue(undefined)
 io.rpc.mockImplementation(async(name:string)=>({data:name==='ediel_prodat_recovery_operation_basis_v1'?recovery:{basis,intentId:id(6),actorUserId:id(7)},error:null}))
 io.from.mockImplementation(()=>{const query={select:()=>query,eq:()=>query,maybeSingle:async()=>({data:original,error:null})};return query})
})
it('uses qualified private recovery and current original origin for Z18 without binding the new intent to the old one',async()=>{
 const result=await loadServicePermissionRecoveryOrigin(scope)
 expect(result?.basis.assignmentId).toBe(id(4));expect(result?.sourceIntentId).toBe(id(6))
 expect(io.actor).toHaveBeenCalledWith({companyId:scope.companyId,actorUserId:scope.actorUserId,permission:'communication.write'})
 expect(io.rpc).toHaveBeenCalledWith('ediel_service_permission_message_basis_v1',{p_company_id:scope.companyId,p_message_id:original.id,p_actor_user_id:scope.actorUserId,p_phase:'prepare'})
})
it('does not follow public original selectors when private recovery qualification is absent',async()=>{
 io.rpc.mockResolvedValue({data:null,error:null});expect(await loadServicePermissionRecoveryOrigin(scope)).toBeUndefined();expect(io.from).not.toHaveBeenCalled()
})
it('holds foreign failed object, wrong LI and changed current source basis',async()=>{
 for(const allowedObjects of [[{...recovery.allowedObjects[0],point:'foreign-point'}],[{...recovery.allowedObjects[0],li:'foreign-li'}]]){
  io.rpc.mockImplementation(async(name:string)=>({data:name==='ediel_prodat_recovery_operation_basis_v1'?{...recovery,allowedObjects}:{basis,intentId:id(6),actorUserId:id(7)},error:null}))
  await expect(loadServicePermissionRecoveryOrigin(scope)).rejects.toThrow('object_scope_invalid')
 }
 io.rpc.mockImplementation(async(name:string)=>({data:name==='ediel_prodat_recovery_operation_basis_v1'?recovery:{basis:{...basis,assignmentVersion:99},intentId:id(6),actorUserId:id(7)},error:null}))
 await expect(loadServicePermissionRecoveryOrigin(scope)).rejects.toThrow('origin_stale')
})
it('does no source read after current tenant actor revocation',async()=>{
 io.actor.mockRejectedValue(Error('forbidden'));await expect(loadServicePermissionRecoveryOrigin(scope)).rejects.toThrow('forbidden');expect(io.rpc).not.toHaveBeenCalled();expect(io.from).not.toHaveBeenCalled()
})

it('send follows the same qualified source with a separate current send grant',async()=>{
 await loadServicePermissionRecoveryOrigin({...scope,phase:'send'})
 expect(io.actor).toHaveBeenCalledWith({companyId:scope.companyId,actorUserId:scope.actorUserId,permission:'communication.send'})
 expect(io.rpc).toHaveBeenCalledWith('ediel_service_permission_message_basis_v1',{p_company_id:scope.companyId,p_message_id:original.id,p_actor_user_id:scope.actorUserId,p_phase:'send'})
})
it('uses the privately qualified terminal service origin while retaining the immediate failed original',async()=>{
 const source={...original,id:id(20)},immediate={...original,id:id(5),intent_id:id(21),parsed_payload:{sourcePermissionBasis:{forged:true}}}
 io.rpc.mockImplementation(async(name:string)=>({data:name==='ediel_prodat_recovery_operation_basis_v1'?{...recovery,sourceOriginMessageId:source.id}:{basis,intentId:source.intent_id,actorUserId:id(7)},error:null}))
 io.from.mockImplementation(()=>{let selected:string;const query={select:()=>query,eq:(key:string,value:string)=>{if(key==='id')selected=value;return query},maybeSingle:async()=>({data:selected===source.id?source:immediate,error:null})};return query})
 const result=await loadServicePermissionRecoveryOrigin({...scope,phase:'send'})
 expect(result?.originalMessage.id).toBe(immediate.id);expect(result?.sourceMessage.id).toBe(source.id)
 expect(result?.sourceIntentId).toBe(source.intent_id)
 expect(io.rpc).toHaveBeenCalledWith('ediel_service_permission_message_basis_v1',{p_company_id:scope.companyId,p_message_id:source.id,p_actor_user_id:scope.actorUserId,p_phase:'send'})
})

it.each([null,undefined,'S','unexpected'])('R21 does not resume a Z18 with unrecognized assignment mode %s',async mode=>{
 const changed={...basis,mode}
 const stored={...original,parsed_payload:{sourcePermissionBasis:changed}}
 io.rpc.mockImplementation(async(name:string)=>({data:name==='ediel_prodat_recovery_operation_basis_v1'?recovery:{basis:changed,intentId:id(6),actorUserId:id(7)},error:null}))
 io.from.mockImplementation(()=>{const query={select:()=>query,eq:()=>query,maybeSingle:async()=>({data:stored,error:null})};return query})
 for(const phase of ['prepare','send'] as const) {
  await expect(loadServicePermissionRecoveryOrigin({...scope,phase})).rejects.toThrow('ediel_permission_origin_result_invalid')
 }
})

import {loadRecoveryReportingValidationContext} from '@/lib/ediel/recovery/reportingContext'
import type {EdielMessageRow} from '@/lib/ediel/types'
import {createHash} from 'node:crypto'
it.each(['V','VH',null,'S'])('checks an original Z18 again before transport for mode %s',async mode=>{
 const current={...basis,mode,permissionId:id(15)}
 const message={...original,source_operation_id:id(15),transaction_reference:'owned-li',message_standard:'edifact',
  parsed_payload:{sourcePermissionBasis:current,draftType:'service_permission'}} as unknown as EdielMessageRow
 io.rpc.mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:{basis:current,intentId:id(6),actorUserId:id(7)},error:null})
 const check=loadRecoveryReportingValidationContext(message,scope.actorUserId)
 if(mode==='V'||mode==='VH')await expect(check).resolves.toBeUndefined()
 else await expect(check).rejects.toThrow('ediel_permission_origin_result_invalid')
 expect(io.rpc).toHaveBeenCalledWith('ediel_service_permission_message_basis_v1',{p_company_id:id(1),p_message_id:id(5),p_actor_user_id:id(3),p_phase:'send'})
})
it.each(['companyId','customerId','permissionId','environment','li','terminationReason'])('holds stale Z18 source after %s changes',async field=>{
 const current={...basis,permissionId:id(15)}
 const message={...original,source_operation_id:id(15),transaction_reference:'owned-li',message_standard:'edifact',
  parsed_payload:{sourcePermissionBasis:current,draftType:'service_permission'}} as unknown as EdielMessageRow
 io.rpc.mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:{basis:{...current,[field]:'changed'},intentId:id(6),actorUserId:id(7)},error:null})
 await expect(loadRecoveryReportingValidationContext(message,scope.actorUserId)).rejects.toThrow('ediel_service_reporting_source_stale')
})
it('a non-service TGT original has no service basis and stays on its own path',async()=>{
 io.rpc.mockResolvedValueOnce({data:null,error:null})
 io.rpc.mockResolvedValueOnce({data:null,error:null})
 const tgt={...original,parsed_payload:{draftType:'tgt'}} as unknown as EdielMessageRow
 await expect(loadRecoveryReportingValidationContext(tgt,scope.actorUserId)).resolves.toBeUndefined()
 expect(io.rpc).toHaveBeenCalledTimes(2)
})
it.each(['valid','tgt','stale','wrong-original'])('revalidates only the source original for a %s Z18 correction',async kind=>{
 const raw='synthetic correction'
 const corrected={...original,id:id(33),source_operation_id:scope.operationId,raw_payload:raw,
   original_message_id:kind==='wrong-original'?id(80):original.id} as unknown as EdielMessageRow
 const binding={...recovery,sourceAckMessageId:id(40),kind:'contrl_correction',
  correctedPayloadHash:createHash('sha256').update(raw).digest('hex'),
  allowedObjects:recovery.allowedObjects.map(o=>({...o,identityAgency:null}))}
 io.rpc.mockImplementation(async(name:string)=>({data:name==='ediel_service_permission_message_basis_v1'
   ?kind==='tgt'?null:{basis:kind==='stale'?{...basis,mode:'VH'}:basis,intentId:id(6),actorUserId:id(7)}:binding,error:null}))
 const check=loadRecoveryReportingValidationContext(corrected,scope.actorUserId)
 if(kind==='valid'||kind==='tgt') await expect(check).resolves.toEqual({status:'qualified',context:undefined})
 else await expect(check).rejects.toThrow(kind==='stale'?'ediel_service_recovery_origin_stale':'prodat_recovery_reporting_message_scope')
 expect(io.rpc.mock.calls.filter(([name])=>name==='ediel_service_permission_message_basis_v1').map(([,args])=>args.p_message_id))
  .toEqual(kind==='wrong-original'?[]:[original.id])
})

it('does not treat a service-bound Z18 without parsed metadata as TGT',async()=>{
 io.rpc.mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:{basis,intentId:id(6)},error:null})
 const message={...original,parsed_payload:{}} as unknown as EdielMessageRow
 await expect(loadRecoveryReportingValidationContext(message,scope.actorUserId)).rejects.toThrow('ediel_service_reporting_message_scope_invalid')
})
