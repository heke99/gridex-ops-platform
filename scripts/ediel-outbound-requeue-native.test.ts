// Fel-ID: G2-A-OMSANDNING-UNB (rättningsplanen 2026-12-07, steg 4).
// Native: the operator action "köa om" on a genuine queued Z03 from the public normal-switch producer. The Z03 is
// bound to its switch, so the same message is queued again (NY.03): one row, the same UNB reference and the same
// consumed owner witness. The database refuses a copy with new references. Nothing is sent.
// The copy with new references for acknowledgements is proven in __tests__/ediel-s4-fingerprint-gates-sql.test.ts.
import {randomUUID} from 'node:crypto'
import {expect,it,vi} from 'vitest'
vi.mock('server-only',()=>({}))
vi.mock('@/lib/customer-notifications/notificationOrchestrator',()=>({enqueueCustomerLifecycleNotification:async()=>null}))
vi.mock('@/lib/website/customerApplicationWorkflowBridge',()=>({transitionCorrelatedCustomerApplicationWorkflow:async()=>null}))
import {supabaseService} from '@/lib/supabase/service'
import {seedNormalSwitchNativeFixture,nativeSql as sql,literal} from './helpers/ediel-normal-switch-native-fixture'
import {requeueEdielOutboundWithNewInterchange} from '@/lib/ediel/outbox/requeueOutbound'
import {readEdifactInterchangeReference,renewEdifactWireReferences} from '@/lib/ediel/outbox/interchangeReissue'

type Row={id:string;status:string;raw:string;interchange:string|null;witness:string|null;requeueOf:string|null;rulePack:string|null;sha:string}
const message=(id:string)=>sql<Row|null>(`SELECT (SELECT jsonb_build_object('id',m.id,'status',m.status,'raw',m.raw_payload,'interchange',m.interchange_reference,
 'witness',m.execution_context_snapshot->>'outboundOwnerWitnessId','requeueOf',m.requeue_of_message_id,'rulePack',m.canonical_rule_pack_id,
 'sha',encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')) FROM public.ediel_messages m WHERE m.id=${literal(id)})`)
const counts=(companyId:string)=>sql<{messages:number;outbox:number;requeues:number}>(`SELECT jsonb_build_object(
 'messages',(SELECT count(*) FROM public.ediel_messages WHERE company_id=${literal(companyId)}),
 'outbox',(SELECT count(*) FROM public.ediel_outbox WHERE company_id=${literal(companyId)}),
 'requeues',(SELECT count(*) FROM public.ediel_outbound_requeues WHERE company_id=${literal(companyId)}))`)

it('a failed genuine Z03 is requeued as the same message, and a copy with new wire references is refused',async()=>{
 const f=await seedNormalSwitchNativeFixture(),originalId=f.originalZ03.id
 const original=message(originalId)!
 expect(original.witness).toMatch(/^[0-9a-f-]{36}$/)
 const outbox=sql<{id:string;status:string}>(`SELECT jsonb_build_object('id',id,'status',status) FROM public.ediel_outbox WHERE company_id=${literal(f.companyId)} AND ediel_message_id=${literal(originalId)}`)
 expect(outbox.id).toMatch(/^[0-9a-f-]{36}$/)
 // A queued row is not requeueable; nothing is written.
 const before=counts(f.companyId)
 await expect(requeueEdielOutboundWithNewInterchange({companyId:f.companyId,outboxId:outbox.id,actorUserId:f.actorUserId,reason:'Synthetic requeue before failure'})).rejects.toThrow('ediel_requeue_status_not_requeueable')
 expect(counts(f.companyId)).toEqual(before)
 // The transport failed for this row (declared state; no SMTP was attempted).
 sql(`UPDATE public.ediel_outbox SET status='failed',last_error='synthetic transport failure',locked_at=NULL,locked_by=NULL WHERE id=${literal(outbox.id)} AND company_id=${literal(f.companyId)}`)
 // A foreign company or an unknown outbox row is refused before any write.
 await expect(requeueEdielOutboundWithNewInterchange({companyId:randomUUID(),outboxId:outbox.id,actorUserId:f.actorUserId,reason:'Synthetic foreign company'})).rejects.toThrow('ediel_requeue_outbox_not_found')
 expect(counts(f.companyId)).toEqual(before)

 // A copy with new references is another file and cannot carry the switch. The database refuses it and writes nothing.
 let serial=0
 const copy=renewEdifactWireReferences(original.raw,()=>`N${String(++serial).padStart(4,'0')}${Date.now().toString(36).slice(-6).toUpperCase()}`).rawPayload
 expect(readEdifactInterchangeReference(copy)).not.toBe(original.interchange)
 const {data:copied,error:refused}=await supabaseService.rpc('ediel_requeue_outbound_new_interchange_v1' as never,{p_company_id:f.companyId,p_outbox_id:outbox.id,p_actor_user_id:f.actorUserId,
  p_new_raw_payload:copy,p_new_interchange_reference:readEdifactInterchangeReference(copy),p_reason:'Synthetic copy',p_owner_witness_id:null} as never)
 expect({copied,message:refused?.message}).toEqual({copied:null,message:'ediel_requeue_keeps_message'})
 expect(counts(f.companyId)).toEqual(before)
 const bindings=()=>sql<{consumedBy:string;witnesses:number;references:unknown[];switches:unknown[];bound:boolean}>(`SELECT jsonb_build_object(
  'bound',gridex_ediel_transport.bound_to_origin_v1(${literal(f.companyId)},${literal(originalId)}),
  'consumedBy',(SELECT c.source_message_id FROM gridex_ediel_outbound_owner.consumptions c WHERE c.witness_id=${literal(original.witness)}),
  'witnesses',(SELECT count(*) FROM gridex_ediel_outbound_owner.witnesses WHERE company_id=${literal(f.companyId)}),
  'references',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.reference_kind,r.wire_reference),'[]') FROM gridex_ediel_wire_namespace.reservations r WHERE r.source_message_id=${literal(originalId)}),
  'switches',(SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.id),'[]') FROM public.supplier_switch_requests s WHERE s.company_id=${literal(f.companyId)}))`)
 const bound=bindings()
 expect(bound).toMatchObject({consumedBy:originalId,bound:true,switches:[{id:f.switchId}]})
 expect(bound.references).toEqual(expect.arrayContaining(['BGM','UNB','UNH'].map(reference_kind=>expect.objectContaining({reference_kind}))))

 const result=await requeueEdielOutboundWithNewInterchange({companyId:f.companyId,outboxId:outbox.id,actorUserId:f.actorUserId,reason:'Synthetic requeue after failure'})
 expect(result).toEqual({requeueId:expect.any(String),messageId:originalId,outboxId:outbox.id,interchangeReference:original.interchange,sameMessage:true})
 // The message, its witness, its reserved references and its switch are exactly as before.
 expect(message(originalId)).toEqual(original);expect(readEdifactInterchangeReference(original.raw)).toBe(original.interchange)
 expect(bindings()).toEqual(bound)
 expect(sql(`SELECT jsonb_agg(jsonb_build_object('id',id,'status',status,'message',ediel_message_id,'error',last_error)) FROM public.ediel_outbox WHERE company_id=${literal(f.companyId)}`))
  .toEqual([{id:outbox.id,status:'queued',message:originalId,error:null}])
 // The file never left us, and the journal names the operator once. No replacement is journalled.
 const journal=()=>sql(`SELECT jsonb_build_object(
  'requeues',(SELECT jsonb_agg(jsonb_build_object('message',message_id,'outbox',outbox_id,'left',may_have_left,'actor',actor_user_id)) FROM gridex_ediel_transport.same_file_requeues_v1 WHERE company_id=${literal(f.companyId)}),
  'log',(SELECT jsonb_agg(jsonb_build_object('id',id,'actor',actor_user_id,'status',old_values->>'status','reason',metadata->>'reason')) FROM public.audit_logs WHERE company_id=${literal(f.companyId)} AND action='ediel_outbox.requeue_same_message'))`)
 const once={requeues:[{message:originalId,outbox:outbox.id,left:false,actor:f.actorUserId}],log:[{id:result.requeueId,actor:f.actorUserId,status:'failed',reason:'Synthetic requeue after failure'}]}
 expect(journal()).toEqual(once);expect(counts(f.companyId)).toEqual(before)
 // A queued message is not queued again.
 await expect(requeueEdielOutboundWithNewInterchange({companyId:f.companyId,outboxId:outbox.id,actorUserId:f.actorUserId,reason:'Synthetic second requeue'})).rejects.toThrow('ediel_requeue_status_not_requeueable')
 expect(journal()).toEqual(once);expect(counts(f.companyId)).toEqual(before)
},300000)
