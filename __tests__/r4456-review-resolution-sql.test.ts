// r4456: SV.11, SV.02, KQ7, J10
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { ruleEditionBlock } from './helpers/smodeDb'

let db:PGlite
const id = (n:number) => '13900000-0000-4000-8000-'+String(n).padStart(12,'0')
const at = '2027-01-03T22:45:00Z'
const actor = id(10)
const call = async (n:number, offset:number, changes:Record<string,unknown>={}) => {
  const values = { company:n?id(n):null,item:id(n*100+offset+20),message:n?id(n*100+offset):null,
    version:at,actor,note:'Kontrollerat',cannot:false, ...changes }
  return (await db.query<{ok:boolean}>('select public.gridex_resolve_ediel_review_v1($1,$2,$3,$4,$5,$6,$7) ok',Object.values(values))).rows[0].ok
}
const states = async (n:number) => (await db.query<{status:string}>(`select status from ediel_manual_review_items
  where company_id=$1 order by id`,[id(n)])).rows.map(r=>r.status)
beforeAll(async()=>{
  db = await createFullCanonicalDatabase()
  await insertMigrationReferenceRows(db,['gridex_correction_process.epochs','gridex_ediel_retention.process_class_catalog'])
  await db.exec(ruleEditionBlock(readFileSync('supabase/migrations/20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql','utf8')))
  await applyForwardMigration(db,'20270120579001_ediel_review_resolution')
  await applyForwardMigration(db,'20270120579002_inbound_prodat_resolution')
  await db.exec(`begin;set local session_replication_role=replica;
    insert into auth.users(id,email_confirmed_at) values ('${actor}',now());
    insert into user_profiles(id,user_status) values ('${actor}','active');
    insert into admin_users(user_id,role,is_active) values ('${actor}','platform_admin',true);
    insert into ediel_unresolved_items(id,issue_type,message_family,extracted_identifiers,updated_at)
      values ('${id(20)}','ediel_unmatched_ack','CONTRL','{"wrongRecipientContrl":true}','${at}'),
        ('${id(21)}','ediel_unmatched_ack','CONTRL','{}','${at}');`)
  for (const n of [1,2,3]) {
    const key = (i:number)=>id(n*100+i)
    await db.exec(`insert into companies(id,name,status,is_active) values ('${id(n)}','Prov','active',true);
      insert into ediel_messages(id,company_id,direction,message_family,message_code,status,raw_payload,message_received_at,environment)
      values ('${key(0)}','${id(n)}','outbound','APERAK','APERAK','queued','fixture',null,'test'),
        ('${key(1)}','${id(n)}','inbound','PRODAT','Z04','received','fixture',now(),'test'),
        ('${key(2)}','${id(n)}','outbound','PRODAT','Z03','failed','fixture',null,'test'),
        ('${key(3)}','${id(n)}','outbound','APERAK','APERAK','queued','fixture',null,'test');
      update ediel_messages set customer_id='${key(6)}' where id='${key(2)}';
      insert into ediel_outbox(id,company_id,ediel_message_id,status,lock_key,environment)
        values ('${key(4)}','${id(n)}','${key(0)}','blocked_tenant_state','${key(4)}','test');
      insert into ediel_manual_review_items(id,company_id,ediel_message_id,issue_type,title,description,payload,updated_at)
      values ('${key(20)}','${id(n)}','${key(0)}','response_stopped_by_company_status','Prov','Prov','{"outboxId":"${key(4)}","environment":"test"}','${at}'),
        ('${key(21)}','${id(n)}','${key(1)}','ediel_prodat_311_unanswered','Prov','Prov','{}','${at}'),
        ('${key(22)}','${id(n)}','${key(2)}','ediel_prodat_edition_expired','Prov','Prov','{}','${at}');
      insert into customer_operation_tasks(id,company_id,customer_id,title,task_type,metadata)
        values ('${key(5)}','${id(n)}','${key(6)}','Prov','ediel_prodat_edition_expired','{"edielMessageId":"${key(2)}"}');`)
  }
  await db.exec('commit')
},120000)

it('requires the marked platform case, actor, current version and a reason',async()=>{
  for (const change of [{actor:id(11)},{version:'2026-01-01'},{note:'  '},{company:id(1)}]) expect(await call(0,0,change)).toBe(false)
  expect(await call(0,1)).toBe(false)
  await db.exec('set role service_role')
  try { expect(await call(0,0)).toBe(true) } finally { await db.exec('reset role') }
  expect(await call(0,0)).toBe(false)
  expect((await db.query("select has_function_privilege('authenticated','public.gridex_resolve_ediel_review_v1(uuid,uuid,uuid,timestamptz,uuid,text,boolean)','execute') ok")).rows).toEqual([{ok:false}])
})
it('reads the locked outbox again and never changes the message or queue',async()=>{
  await db.exec("set session_replication_role=replica;update ediel_outbox set attempts=1 where company_id='"+id(2)+"';set session_replication_role=origin")
  expect(await call(1,0,{company:id(2)})).toBe(false)
  expect(await call(1,0,{version:'2026-01-01'})).toBe(false)
  for(const n of [1,2,3]) expect(await call(n,0)).toBe(n!==2)
  expect((await db.query('select attempts,status from ediel_outbox order by id')).rows).toEqual([0,1,0].map(attempts=>({attempts,status:'blocked_tenant_state'})))
})
it('keeps 311 open before its deadline unless a response is impossible',async()=>{
  expect(await call(1,1)).toBe(false)
  expect(await call(1,1,{cannot:true})).toBe(true)
  await db.exec(`set session_replication_role=replica;update ediel_messages set message_received_at=now()-interval '2 hours' where id='${id(201)}';set session_replication_role=origin`)
  expect(await call(2,1)).toBe(true)
  expect(await call(1,2,{note:''})).toBe(false)
  expect(await call(1,2)).toBe(true)
})
it('uses only the sent reply to that request and a proven replacement or cancellation',async()=>{
  // The transport events are fixtures. Exercise the installed trigger on its own table.
  await db.exec(`alter table ediel_messages enable always trigger ediel_resolve_review_event;
    set session_replication_role=replica;
    update ediel_messages set related_message_id='${id(301)}',message_sent_at=now(),status='sent' where id='${id(203)}';
    update ediel_messages set related_message_id='${id(301)}' where id='${id(303)}';
    update ediel_messages set requeue_of_message_id='${id(202)}' where id='${id(302)}';`)
  expect(await states(3)).toEqual(['resolved','open','open'])
  expect(await states(2)).toEqual(['open','resolved','open'])
  await db.exec(`update ediel_messages set message_sent_at=now(),status='sent' where id='${id(303)}';
    update ediel_messages set status='cancelled' where id='${id(302)}';
    insert into ediel_messages(id,company_id,message_family,message_code,environment,direction,requeue_of_message_id,status,raw_payload,customer_id)
      values ('${id(209)}','${id(2)}','PRODAT','Z03','test','outbound','${id(202)}','draft','fixture','${id(206)}');set session_replication_role=origin`)
  expect(await states(3)).toEqual(['resolved','resolved','resolved'])
  expect(await states(2)).toEqual(['open','resolved','resolved'])
  expect((await db.query("select status from customer_operation_tasks order by company_id")).rows).toEqual([{status:'open'},{status:'done'},{status:'done'}])
})


it('requires a current customer task, the operator session and a reason',async()=>{
  await db.exec(`begin;set local role authenticated;set local row_security=on;select set_config('request.jwt.claim.sub','${actor}',true),
    set_config('request.jwt.claims','{"sub":"${actor}","role":"authenticated"}',true);`)
  try {
    const decide = async (reason:string,tenant=1) => (await db.query<{ok:boolean}>(`
      select public.gridex_resolve_expired_prodat_task_v1($1,$2,(select updated_at from customer_operation_tasks where company_id=$1 and id=$2),$3) ok`,
      [id(tenant),id(105),reason])).rows[0].ok
    expect(await decide('')).toBe(false)
    expect(await decide('Beslut',2)).toBe(false)
    expect(await decide('Beslut')).toBe(true)
    expect(await decide('Beslut')).toBe(false)
  } finally { await db.exec('rollback') }
})

it('refuses the same decision to an operator without the permission',async()=>{
  await db.exec(`begin;set local role authenticated;set local row_security=on;
    select set_config('request.jwt.claim.sub','${id(11)}',true),
    set_config('request.jwt.claims','{"sub":"${id(11)}","role":"authenticated"}',true);`)
  try {
    expect((await db.query('select public.gridex_resolve_expired_prodat_task_v1($1,$2,now(),$3) ok',[id(1),id(105),'Prov'])).rows).toEqual([{ok:false}])
  } finally { await db.exec('rollback') }
})
afterAll(async()=>{ await db?.close() })

// VD-02, J10 och J11. En uppgift utan kund hamnar i bolagets granskningskö.
// Kontrollera också den kundbundna uppgiften mot samma inkommande original.
async function inbound(n:number) {
  const key=(offset:number)=>id(n*100+offset)
  await db.exec(`begin; alter table ediel_messages enable always trigger ediel_resolve_review_event;
    set local session_replication_role=replica;
    insert into ediel_messages(id,company_id,direction,message_family,message_code,status,raw_payload,message_received_at,customer_id,environment)
      values ('${key(30)}','${id(n)}','inbound','PRODAT','Z04','received','fixture','2027-03-31T21:59:30Z','${key(6)}','test');
    insert into ediel_manual_review_items(id,company_id,ediel_message_id,issue_type,title,description,payload,updated_at)
      values ('${key(50)}','${id(n)}','${key(30)}','ediel_prodat_edition_expired','Prov','Prov','{"sourceId":"ediel-header:${key(30)}","priority":"urgent"}','${at}');
    insert into customer_operation_tasks(id,company_id,customer_id,title,task_type,metadata,updated_at)
      values ('${key(31)}','${id(n)}','${key(6)}','Prov','ediel_prodat_edition_expired','{"edielMessageId":"${key(30)}","environment":"test"}','${at}');
    insert into ediel_messages(id,company_id,direction,message_family,message_code,status,raw_payload,related_message_id,environment,transaction_reference)
      values ('${key(32)}','${id(n)}','outbound','APERAK','APERAK','queued','fixture','${key(30)}','test','ACK-13-9');
    insert into ediel_outbox(id,company_id,ediel_message_id,status,lock_key,environment)
      values ('${key(33)}','${id(n)}','${key(32)}','queued','${key(33)}','test');`)
  return key
}

it.each([1,2,3])('kräver rätt bolag, version och motivering även vid inkommande utgåvefel %i',async n=>{
  const key=await inbound(n)
  try {
    const snapshot=async()=> (await db.query('select to_jsonb(m) message,to_jsonb(o) box from ediel_messages m join ediel_outbox o on o.ediel_message_id=m.id and m.company_id=o.company_id where m.company_id=$1 and m.id=$2',[id(n),key(32)])).rows
    const before=await snapshot()
    expect(before).toHaveLength(1)
    const wrong=id(n%3+1)
    for(const changes of [{company:wrong},{version:'2026-01-01'},{note:' '},{actor:id(11)}]) expect(await call(n,30,changes)).toBe(false)
    expect(await call(n,30)).toBe(true)
    await db.exec(`set local role authenticated;select set_config('request.jwt.claim.sub','${actor}',true),
      set_config('request.jwt.claims','{"sub":"${actor}","role":"authenticated"}',true)`)
    const decide=async(company=id(n),version=at,note='Kontrollerat')=>(await db.query<{ok:boolean}>('select gridex_resolve_expired_prodat_task_v1($1,$2,$3,$4) ok',[company,key(31),version,note])).rows[0].ok
    expect(await decide(wrong)).toBe(false)
    expect(await decide(id(n),'2026-01-01')).toBe(false)
    expect(await decide(id(n),at,' ')).toBe(false)
    expect(await decide()).toBe(true)
    expect(await decide()).toBe(false)
    await db.exec('reset role')
    expect(await snapshot()).toEqual(before)
  } finally { await db.exec('rollback') }
})

it.each([1,2,3])('stänger båda köerna i bolag %i först vid sänt svar i rätt utgåva på exakt begäran',async n=>{
  const key=await inbound(n)
  try {
    const status=async()=> (await db.query(`select i.status review,t.status task from ediel_manual_review_items i join customer_operation_tasks t on t.company_id=i.company_id
      where i.company_id=$1 and i.id=$2 and t.id=$3`,[id(n),key(50),key(31)])).rows[0]
    const open={review:'open',task:'open'}
    const reply=async(edition:string,link=key(30),company=id(n),environment='test',state='sent',date='270401')=>{
      const raw=`UNB+UNOC:3+11111:14+22222:14+${date}:0000+I++23-DDQ-PRODAT'UNH+M+APERAK:D:96A:UN:${edition}'BGM+++34'RFF+ACW:DOC'UNT+4+M'UNZ+1+I'`
      await db.query(`update ediel_messages set raw_payload=$1,related_message_id=$2,company_id=$3,environment=$4,status=$5,
        message_sent_at=case when $5='sent' then '2027-03-31T22:00Z'::timestamptz end where id=$6`,[raw,link,company,environment,state,key(32)])
      return status()
    }
    expect(await reply('E2SE7A',key(1))).toEqual(open)
    expect(await reply('E2SE7A',key(30),id(n%3+1))).toEqual(open)
    expect(await reply('E2SE7A',key(30),id(n),'production')).toEqual(open)
    expect(await reply('E2SE7A',key(30),id(n),'test','queued')).toEqual(open)
    expect(await reply('E2SE6A',key(30),id(n),'test','sent','270331')).toEqual(open)
    expect(await reply('E2SE7A')).toEqual({review:'resolved',task:'done'})
  } finally { await db.exec('rollback') }
})
