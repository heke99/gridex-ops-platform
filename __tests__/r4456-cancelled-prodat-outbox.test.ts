// r4456: 12.6
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

let db: Awaited<ReturnType<typeof createFullCanonicalDatabase>>
const companies = [randomUUID(),randomUUID(),randomUUID()]
const ask = async (sql:string, args:unknown[] = []) => (await db.query(sql,args)).rows
async function seed(sql:string,args:unknown[]) {
  await db.exec('set session_replication_role=replica')
  try { await ask(sql,args) } finally { await db.exec('set session_replication_role=origin') }
}

async function fixture(company:string, code:string, status='queued', queue='queued') {
  const message=randomUUID(), item=randomUUID()
  await seed(`insert into public.ediel_messages(id,company_id,direction,message_family,message_code,status,rule_profile_version_id,rule_pack_checksum,
    canonical_rule_pack_id,communication_route_id,route_profile_id,application_reference,source_operation_id)
    values ($1,$2,'outbound','PRODAT',$3,$4,gen_random_uuid(),repeat('a',64),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'23-DDQ-PRODAT',$1::uuid::text)`,[message,company,code,status])
  await seed(`insert into public.ediel_outbox(id,company_id,ediel_message_id,status,lock_key,message_family,message_code)
    values ($1,$2,$3,$4,$1::uuid::text,'PRODAT',$5)`,[item,company,message,queue,code])
  return { company, message, item }
}
const cancel = (message:string) => ask("update ediel_messages set status='cancelled' where id=$1",[message])
const row = async (item:string) => (await ask('select * from ediel_outbox where id=$1',[item]))[0]
const gate = (company:string,message:string) => ask("select gridex_ediel_readiness.require_new_business_v1($1,$2,'fixture@example.invalid')",[company,message])
const refusal = 'ediel_transport_prodat_cancelled'

beforeAll(async()=>{
  db=await createFullCanonicalDatabase()
  for (const id of companies) await seed("insert into companies(id,name,status) values($1,'Test','active')",[id])
  await db.exec(readFileSync('supabase/migrations/20270120565001_cancelled_prodat_outbox.sql','utf8'))
},120000)
afterAll(async()=>{ await db?.close() })

it.each(['Z01','Z03','Z08'])('refuses cancelled %s before provider entry even without the new business setting',async code=>{
  const company=companies[['Z01','Z03','Z08'].indexOf(code)]
  const {message}=await fixture(company,code,'cancelled')
  await expect(gate(company,message)).rejects.toMatchObject({code:'23514',message:refusal})
  await expect(gate(companies.find(id=>id!==company)!,message)).resolves.toBeDefined()
})
it('closes the own unsent row, preserves the other companies and refuses requeue',async()=>{
  const [a,b,c]=companies
  const own=await fixture(a,'Z03'), foreign=await fixture(b,'Z03'), third=await fixture(c,'Z03')
  await cancel(own.message)
  expect(await row(own.item)).toMatchObject({status:'superseded',locked_by:null,locked_at:null,last_error:refusal})
  const first=await row(own.item)
  await cancel(own.message)
  expect(await row(own.item)).toEqual(first)
  await ask("update ediel_outbox set status='queued' where id=$1",[own.item])
  expect(await row(own.item)).toMatchObject({status:'superseded'})
  for(const other of [foreign,third]){
    expect(await row(other.item)).toMatchObject({status:'queued'})
    await gate(other.company,other.message)
  }
})
it.each(['Z13','Z18'])('keeps the existing %s refusal and leaves its outbox to its own owner',async code=>{
  const {company,message,item}=await fixture(companies[0],code)
  await cancel(message)
  await expect(ask('select public.ediel_require_service_permission_origin_current_v1($1,$2)',[company,message]))
    .rejects.toThrow('ediel_service_permission_message_cancelled')
  expect(await row(item)).toMatchObject({status:'queued'})
})
it.each(['sent','delivery_uncertain','entered'])('cannot close a %s dispatch as unsent',async state=>{
  const {company,message,item}=await fixture(companies[0],'Z01','queued',state==='entered'?'sending':state)
  if(state==='entered')await seed(`insert into gridex_ediel_transport.attempts (id,message_id,company_id,environment,actor_user_id,owner,binding,entered_at)
   values(gen_random_uuid(),$1,$2,'test',gen_random_uuid(),'{}','{}',now())`,[message,company])
  const before=await row(item)
  await expect(cancel(message)).rejects.toThrow('ediel_prodat_cancellation_transport_started')
  expect(await row(item)).toEqual(before)
})

it.each([['gridex_ediel_transport','Z03'],['gridex_outbound_dispatch','Z08']])(
  'checks only fresh prepare/enter through %s for %s',async(schema,code)=>{
    const {company,message}=await fixture(companies[1],code,'cancelled')
    const call=(action:string,proceed=true)=>ask(`select ${schema}.mutate_v1($1::jsonb) as result`,
      [JSON.stringify({companyId:company,messageId:message,action,proceed})])
    // Isolate the actual journal wrapper and final guard from provider-specific admission.
    await db.exec('BEGIN')
    try {
      await db.exec(`CREATE OR REPLACE FUNCTION ${schema}.mutate_before_new_business_v1(p_input jsonb)
        RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object('proceed',p_input->'proceed') $$`)
      for(const action of ['prepare','enter']){
        await db.exec('SAVEPOINT blocked')
        await expect(call(action)).rejects.toMatchObject({code:'23514',message:refusal})
        await db.exec('ROLLBACK TO blocked')
        expect(await call(action,false)).toEqual([{result:{proceed:false}}])
      }
      for(const action of ['observe','release','witness']){
        expect(await call(action)).toEqual([{result:{proceed:true}}])
      }
    } finally { await db.exec('ROLLBACK') }
  })

it('preserves the leased attempt identifier for a worker racing cancellation',async()=>{
  const {message,item}=await fixture(companies[2],'Z08','queued','sending')
  const attempt=randomUUID()
  await seed("update ediel_outbox set current_send_attempt_id=$2, locked_by='worker',locked_at=now() where id=$1",[item,attempt])
  await cancel(message)
  expect(await row(item)).toMatchObject({status:'superseded',locked_by:null,locked_at:null,current_send_attempt_id:attempt,last_error:refusal})
})

it('rejects a stale worker closure when a prior dispatch has an uncertain outcome',async()=>{
  const {company,message,item}=await fixture(companies[2],'Z03','cancelled','sending')
  await seed(`insert into gridex_ediel_transport.attempts (id,message_id,company_id,environment,actor_user_id,owner,binding,entered_at)
   values(gen_random_uuid(),$1,$2,'test',gen_random_uuid(),'{}','{}',now())`,[message,company])
  const before=await row(item)
  await expect(ask("update ediel_outbox set status='superseded',last_error=$1 where id=$2",[refusal,item]))
    .rejects.toThrow('ediel_prodat_cancellation_transport_started')
  expect(await row(item)).toEqual(before)
})
