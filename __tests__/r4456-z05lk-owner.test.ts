// r4456: PM.10, NY.63
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

let db:PGlite
const id=(n:number)=>`22500000-0000-4000-8000-${String(n).padStart(12,'0')}`
const point='735999000000000001'
const object={reason:'Z23',point,li:'LI-1',end:'202706302300',registerCount:1}
const own=async (source:number,recorded:boolean,entry:object=object)=>(await db.query<{own:boolean}>(
  'select gridex_bilateral_prodat.own_z05lk_v1(m,$2,$3) own from ediel_messages m where id=$1',
  [id(source),JSON.stringify(entry),recorded])).rows[0].own

beforeAll(async()=>{
  db=await createFullCanonicalDatabase()
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
    where t.tgname='e035_process_after_write' on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing`)
  await applyForwardMigration(db,'20270120250000_z05lk_independent_end')
  await db.exec(`set session_replication_role=replica;
    insert into public.ediel_messages(id,company_id,direction,message_family,message_code,environment,status) values
     ('${id(11)}','${id(1)}','inbound','PRODAT','Z05','test','received'),
     ('${id(12)}','${id(2)}','inbound','PRODAT','Z05','test','received'),
     ('${id(13)}','${id(3)}','inbound','PRODAT','Z05','test','received'),
     ('${id(14)}','${id(1)}','inbound','PRODAT','Z05','production','received'),
     ('${id(15)}','${id(1)}','inbound','PRODAT','Z05','test','received');
    insert into public.metering_points(id,company_id,customer_id,site_id,ediel_metering_point_id,metering_point_id)
     values('${id(21)}','${id(1)}','${id(22)}','${id(23)}','${point}','${point}');
    insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,start_date,source_process)
     values('${id(24)}','${id(1)}','${id(22)}','${id(21)}','2026-01-01','production_receipt_obligation');
    insert into gridex_bilateral_prodat.closure_operations(id,company_id,environment,actor_user_id,period_id,profile_id,
      effective_at,period_binding,supply_basis,profile_binding)
     values('${id(25)}','${id(1)}','test','${id(26)}','${id(24)}','${id(27)}','2027-06-30 22:00Z','{}','{}','{}');
    insert into public.ediel_messages(id,company_id,direction,message_family,message_code,environment,status,source_operation_id,message_sent_at)
     values('${id(28)}','${id(1)}','outbound','PRODAT','Z08','test','sent','${id(25)}',now());
    insert into gridex_bilateral_prodat.outbound_operations(message_id,company_id,environment,actor_user_id,payload_hash,capability,creation_txid)
     values('${id(28)}','${id(1)}','test','${id(26)}',repeat('0',64),'{"objects":[{"objectId":"${point}"}]}',1);
    set session_replication_role=origin`)
},300_000)
afterAll(async()=>{ await db?.close() })

it('PM.10 routes by sent question, independently of profile validity, reference and time',async()=>{
  await db.exec('begin read only')
  try {
    expect(await own(11,false,{...object,li:'other',end:'202707010000'})).toBe(true)
    expect(await own(11,false,{...object,point:'735999000000000002'})).toBe(false)
    expect(await own(11,false,{...object,reason:'Z22'})).toBe(false)
    for(const n of [12,13,14]) expect(await own(n,false)).toBe(false)
    expect(await own(11,true)).toBe(false)
  } finally { await db.exec('rollback') }
})
it('PM.10 ignores the unsent draft and limits the completed request to its own recorded source',async()=>{
  await db.exec('begin; set local session_replication_role=replica')
  try {
    await db.exec(`update ediel_messages set status='draft',message_sent_at=null where id='${id(28)}'`)
    expect(await own(11,false)).toBe(false)
    await db.exec(`update ediel_messages set status='sent',message_sent_at=now() where id='${id(28)}';
     insert into gridex_bilateral_prodat.closure_end_receipts(source_message_id,operation_id,company_id,environment,
       source_payload_hash,original_message_id,original_payload_hash,period_id,profile_id,source_object,transition_hash)
     values('${id(11)}','${id(25)}','${id(1)}','test',repeat('0',64),'${id(28)}',repeat('1',64),'${id(24)}',
       '${id(27)}','${JSON.stringify(object)}',repeat('2',64))`)
    expect(await own(15,false)).toBe(false)
    expect(await own(15,true)).toBe(false)
    expect(await own(11,true)).toBe(true)
    expect(await own(11,true,{...object,point:'735999000000000002'})).toBe(false)
  } finally { await db.exec('rollback') }
})
it('PM.10 distinguishes a recorded independent partition from a missing bilateral receipt',async()=>{
  await db.exec('begin; set local session_replication_role=replica')
  const current=async()=> (await db.query<{ok:boolean}>('select gridex_bilateral_prodat.recorded_closure_end_current_v1($1,$2) ok',
    [id(2),id(12)])).rows[0].ok
  try {
    await db.exec(`update ediel_messages set raw_payload='fixture' where id='${id(12)}';
      insert into gridex_received_sources.supply_source_transitions(source_message_id,company_id,payload_hash,source_code,
        source_objects,previous_states,resulting_states,qualified_switch_ids,actor_user_id)
      select id,company_id,encode(sha256(convert_to(raw_payload,'UTF8')),'hex'),'Z05','[${JSON.stringify(object)}]',
        '[]','[]','{}','${id(26)}' from ediel_messages where id='${id(12)}'`)
    expect(await current()).toBe(false)
    const effect = JSON.stringify({wire:object})
    const [{effect_hash}] = (await db.query<{effect_hash:string}>(`insert into gridex_received_sources.supply_object_effect_receipts(
      id,source_message_id,company_id,environment,payload_hash,canonical_assessment_id,first_line_index,object_scope,effect_text,effect_hash)
      select '${id(30)}',source_message_id,company_id,'test',payload_hash,'${id(29)}',1,'{}',$1,encode(sha256(convert_to($1,'UTF8')),'hex')
      from gridex_received_sources.supply_source_transitions where source_message_id='${id(12)}' returning effect_hash`,[effect])).rows
    const partition = JSON.stringify([{effectReceiptId:id(30),disposition:'applied',effectFactsHash:effect_hash}])
    await db.exec(`insert into gridex_received_sources.supply_object_partitions(source_message_id,company_id,environment,
      payload_hash,canonical_assessment_id,partition_text,partition_hash,result,actor_user_id)
      select source_message_id,company_id,'test',payload_hash,'${id(29)}','${partition}',encode(sha256(convert_to('${partition}','UTF8')),'hex'),
        '{"applied":true}',actor_user_id from gridex_received_sources.supply_source_transitions where source_message_id='${id(12)}'`)
    expect(await current()).toBe(true)
  } finally { await db.exec('rollback') }
})
