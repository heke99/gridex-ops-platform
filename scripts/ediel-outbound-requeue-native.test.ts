// Fel-ID: G2-A-OMSANDNING-UNB (rättningsplanen 2026-12-07, steg 4).
// Native: the operator action "köa om" against the whole insert trigger chain of
// public.ediel_messages. The original is a genuine queued Z03 from the public
// normal-switch producer. The replacement is a new outbound message with new
// wire references and its own owner witness, prepared through
// ediel_prepare_outbound_owner_witness_v1 and consumed by the insert trigger.
// Nothing is sent. A Z03 carries no RFF+DM; that renewal is proven against the
// namespace keys in __tests__/ediel-s4-fingerprint-gates-sql.test.ts.
import {randomUUID} from 'node:crypto'
import {expect,it,vi} from 'vitest'
vi.mock('server-only',()=>({}))
vi.mock('@/lib/customer-notifications/notificationOrchestrator',()=>({enqueueCustomerLifecycleNotification:async()=>null}))
vi.mock('@/lib/website/customerApplicationWorkflowBridge',()=>({transitionCorrelatedCustomerApplicationWorkflow:async()=>null}))
import {seedNormalSwitchNativeFixture,nativeSql as sql,literal} from './helpers/ediel-normal-switch-native-fixture'
import {requeueEdielOutboundWithNewInterchange} from '@/lib/ediel/outbox/requeueOutbound'
import {readEdifactInterchangeReference} from '@/lib/ediel/outbox/interchangeReissue'

type Row={id:string;status:string;raw:string;interchange:string|null;witness:string|null;requeueOf:string|null;rulePack:string|null;sha:string}
const message=(id:string)=>sql<Row|null>(`SELECT (SELECT jsonb_build_object('id',m.id,'status',m.status,'raw',m.raw_payload,'interchange',m.interchange_reference,
 'witness',m.execution_context_snapshot->>'outboundOwnerWitnessId','requeueOf',m.requeue_of_message_id,'rulePack',m.canonical_rule_pack_id,
 'sha',encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')) FROM public.ediel_messages m WHERE m.id=${literal(id)})`)
const counts=(companyId:string)=>sql<{messages:number;outbox:number;requeues:number}>(`SELECT jsonb_build_object(
 'messages',(SELECT count(*) FROM public.ediel_messages WHERE company_id=${literal(companyId)}),
 'outbox',(SELECT count(*) FROM public.ediel_outbox WHERE company_id=${literal(companyId)}),
 'requeues',(SELECT count(*) FROM public.ediel_outbound_requeues WHERE company_id=${literal(companyId)}))`)

it('a failed genuine Z03 is requeued as a new message through every insert trigger, with new wire references and its own consumed owner witness',async()=>{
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

 const result=await requeueEdielOutboundWithNewInterchange({companyId:f.companyId,outboxId:outbox.id,actorUserId:f.actorUserId,reason:'Synthetic requeue after failure'})
 const created=message(result.messageId)!
 expect(created).toMatchObject({status:'queued',requeueOf:originalId,rulePack:original.rulePack})
 expect(result.interchangeReference).toBe(readEdifactInterchangeReference(created.raw))
 expect(created.interchange).toBe(result.interchangeReference)
 expect(created.interchange).not.toBe(original.interchange)
 expect(created.raw).not.toBe(original.raw)
 // Its own witness, bound to the new payload and consumed by this message only.
 expect(created.witness).toMatch(/^[0-9a-f-]{36}$/)
 expect(created.witness).not.toBe(original.witness)
 expect(sql(`SELECT jsonb_build_object('payload',w.payload_sha256,'consumedBy',(SELECT c.source_message_id FROM gridex_ediel_outbound_owner.consumptions c WHERE c.witness_id=w.id),
  'company',w.company_id,'actor',w.actor_user_id) FROM gridex_ediel_outbound_owner.witnesses w WHERE w.id=${literal(created.witness)}`))
  .toEqual({payload:created.sha,consumedBy:result.messageId,company:f.companyId,actor:f.actorUserId})
 expect(sql(`SELECT to_jsonb((SELECT c.source_message_id FROM gridex_ediel_outbound_owner.consumptions c WHERE c.witness_id=${literal(original.witness)}))`)).toBe(originalId)
 // Every own wire reference of the replacement is reserved for it; none is shared with the original.
 const references=sql<{created:string[];shared:number}>(`SELECT jsonb_build_object(
  'created',(SELECT coalesce(jsonb_agg(reference_kind ORDER BY reference_kind),'[]') FROM gridex_ediel_wire_namespace.reservations WHERE source_message_id=${literal(result.messageId)}),
  'shared',(SELECT count(*) FROM gridex_ediel_wire_namespace.reservations a JOIN gridex_ediel_wire_namespace.reservations b
    ON a.environment=b.environment AND a.sender_namespace=b.sender_namespace AND a.application_namespace=b.application_namespace AND a.reference_kind=b.reference_kind AND a.wire_reference=b.wire_reference
   WHERE a.source_message_id=${literal(result.messageId)} AND b.source_message_id=${literal(originalId)}))`)
 expect(references.created).toEqual(expect.arrayContaining(['BGM','UNB','UNH']))
 expect(references.shared).toBe(0)
 // The original and its outbox row are untouched; the journal names both sides once.
 expect(message(originalId)).toEqual(original)
 expect(sql(`SELECT jsonb_build_object('status',status,'error',last_error) FROM public.ediel_outbox WHERE id=${literal(outbox.id)}`)).toEqual({status:'failed',error:'synthetic transport failure'})
 expect(sql(`SELECT jsonb_build_object('status',status,'message',ediel_message_id,'attempts',attempts) FROM public.ediel_outbox WHERE id=${literal(result.outboxId)}`)).toEqual({status:'queued',message:result.messageId,attempts:0})
 expect(sql(`SELECT coalesce(jsonb_agg(jsonb_build_object('original',original_message_id,'new',new_message_id,'actor',actor_user_id,'originalStatus',original_status)),'[]') FROM public.ediel_outbound_requeues WHERE company_id=${literal(f.companyId)}`))
  .toEqual([{original:originalId,new:result.messageId,actor:f.actorUserId,originalStatus:'failed'}])
 expect(counts(f.companyId)).toEqual({messages:before.messages+1,outbox:before.outbox+1,requeues:1})
 // An original is replaced once; a second attempt writes nothing.
 await expect(requeueEdielOutboundWithNewInterchange({companyId:f.companyId,outboxId:outbox.id,actorUserId:f.actorUserId,reason:'Synthetic second requeue'})).rejects.toThrow(/already_superseded/)
 expect(counts(f.companyId)).toEqual({messages:before.messages+1,outbox:before.outbox+1,requeues:1})
},300000)
