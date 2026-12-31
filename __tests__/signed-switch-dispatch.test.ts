import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { applyForwardMigration } from './helpers/forwardMigration'
import { A, B, createRegisteredSupplyDatabase } from './helpers/registeredSupplyBasisFixture'

let db: PGlite
const source = '20000000-0000-4000-8000-000000000001'
const worker = 'signed-switch-20000000-0000-4000-8000-000000000002'
beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  await db.exec('set check_function_bodies=on')
  await applyForwardMigration(db,'20270120679289_first_z03_owner_consent.sql')
  await applyForwardMigration(db,'20270120679290_immediate_signed_switch.sql')
},180000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })

async function setup(link: boolean) {
  // Synthetic immutable evidence and the original trigger's existing job.
  // Resume normal triggers and permissions before calling any claim.
  const snapshot = {
    company_id:A.company,customer_id:A.customer,contract_id:A.contract,
    ...(link ? { schema:'gridex_online_contract_signature_v2', signature_request_id:source }
      : { schema:'gridex_website_contract_signature_v2', application_id:source }),
  }
  await db.exec('set local session_replication_role=replica')
  await db.query(`update public.customer_contracts set locked_at=signed_at, signature_snapshot=$1::jsonb,
    signature_snapshot_sha256=encode(sha256(convert_to(($1::jsonb)::text,'UTF8')),'hex') where id=$2`,[JSON.stringify(snapshot),A.contract])
  if (link) await db.query(`insert into public.customer_contract_signature_requests
    (id,company_id,customer_id,customer_contract_id,token_hash,recipient_email,created_at,expires_at,used_at)
    select $1,company_id,customer_id,id,repeat('1',64),'sign@example.invalid',signed_at-interval '1 hour',signed_at+interval '1 hour',signed_at
    from public.customer_contracts where id=$2`,[source,A.contract])
  const payload = {contract_id:A.contract,trigger:'contract_signed',...(link ? {signature_request_id:source} : {})}
  await db.query(`insert into public.customer_operation_jobs(company_id,customer_id,customer_site_id,metering_point_id,job_type,idempotency_key,payload)
    values ($1,$2,$3,$4,'start_supplier_switch',$5,$6)`,[A.company,A.customer,A.site,A.point,'contract-signed:'+A.contract,JSON.stringify(payload)])
  await db.exec('set local session_replication_role=origin')
}
const claim = (link:boolean,company=A.company,customer=A.customer,contract=A.contract,ref=source) => db.query(
  'select status,attempts,lock_token is not null as locked from public.gridex_claim_signed_switch_job_v1($1,$2,$3,$4,$5,$6)',
  [company,customer,contract,link?ref:null,link?null:ref,worker])

it.each([true,false])('ett jobb vid dubbelklick och omkörning, länk=%s',async link => {
  await setup(link)
  await db.exec('set local role service_role')
  for (const result of [await claim(!link),await claim(link,B.company),await claim(link,A.company,B.customer),
    await claim(link,A.company,A.customer,B.contract),await claim(link,A.company,A.customer,A.contract,B.contract)]) {
    expect(result.rows).toHaveLength(0)
  }
  const both = await Promise.all([claim(link),claim(link)])
  expect(both.flatMap(r=>r.rows)).toEqual([{status:'running',attempts:1,locked:true}])
  expect((await claim(link)).rows).toHaveLength(0)
})

it.each([true,false])('utan förhandsbeslut startar ingen automatisk produktionskörning, länk=%s', async link => {
  await setup(link)
  await db.exec(`set local session_replication_role=replica;
    update public.companies set operating_environment='production';
    update public.customers set is_test_data=false;
    set local session_replication_role=origin; set local role service_role`)
  expect((await claim(link)).rows).toEqual([])
})

it.each(["status='blocked'","attempts=1","review_reason_code='poa_archive_pending'","lifecycle_blocked_by_tenant=true",
  "run_after=now()+interval '1 day'"])('återstartar inte stoppade eller redan behandlade jobb, %s',async change => {
  await setup(true)
  await db.exec('update public.customer_operation_jobs set '+change)
  expect((await claim(true)).rows).toHaveLength(0)
})
it('ger aldrig besökare eller inloggade kunder exekveringsrätt', async()=>{
  const privileges=await db.query(`select rolname from pg_roles where rolname in ('anon','authenticated','service_role')
    and has_function_privilege(rolname,'public.gridex_claim_signed_switch_job_v1(uuid,uuid,uuid,uuid,uuid,text)','execute')`)
  expect(privileges.rows).toEqual([{rolname:'service_role'}])
})

const outboxId = '30000000-0000-4000-8000-000000000001'
async function pendingZ03(change = '') {
  await setup(true)
  expect((await claim(true)).rows).toEqual([{status:'running',attempts:1,locked:true}])
  const job = (await db.query<{id:string; token:string}>(
    'select id,lock_token as token from public.customer_operation_jobs where company_id=$1 and customer_id=$2 and locked_by=$3',
    [A.company,A.customer,worker])).rows[0]
  // Install only synthetic links. All original database checks run at claim time.
  await db.exec('set local session_replication_role=replica')
  await db.query('update public.customer_operation_jobs set created_by=$1 where id=$2',[A.registrar,job.id])
  await db.query(`with m as (
      insert into public.ediel_messages(company_id,customer_id,site_id,metering_point_id,switch_request_id,direction,
       message_family,message_code,status,rule_profile_version_id,rule_pack_checksum,canonical_rule_pack_id,
       communication_route_id,route_profile_id,application_reference,receiver_ediel_id)
      values ($1,$2,$3,$4,gen_random_uuid(),'outbound','PRODAT','Z03','queued',gen_random_uuid(),repeat('a',64),
        gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'23-DDQ-PRODAT','54321') returning *
    ), s as (
      insert into public.supplier_switch_requests(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,
        contract_id,customer_contract_id,outbound_z03_message_id,incoming_supplier_name,status)
      select switch_request_id,company_id,customer_id,site_id,site_id,metering_point_id,$5,$5,id,'Syntetisk','prepared' from m
    ) insert into public.ediel_outbox(id,company_id,ediel_message_id,status,lock_key,message_family,message_code,
        rule_profile_version_id,rule_pack_checksum,receiver_ediel_id)
      select $6,company_id,id,'queued',id::text,'PRODAT','Z03',rule_profile_version_id,rule_pack_checksum,receiver_ediel_id from m`,
    [A.company,A.customer,A.site,A.point,A.contract,outboxId])
  if (change) await db.exec(change)
  await db.exec('set local session_replication_role=origin;set local role service_role')
  const args=[A.company,job.id,job.token,outboxId,'signed-z03-'+job.id,A.registrar]
  return async(index=-1,value:string|null=null) => {
    const params:(string|null)[] = [...args]
    if(index>=0)params[index]=value
    return (await db.query(`select id,status,attempts,send_attempt_count from
      public.gridex_claim_signed_z03_v1($1,$2,$3,$4,$5,$6)`,params)).rows
  }
}

it('tar bara det nya Z03 en gång, även vid konkurrerande klick och omtag', async()=>{
  const privileges=await db.query(`select rolname from pg_roles where rolname in ('anon','authenticated','service_role')
    and has_function_privilege(rolname,'public.gridex_claim_signed_z03_v1(uuid,uuid,uuid,uuid,text,uuid)','execute')`)
  expect(privileges.rows).toEqual([{rolname:'service_role'}])
  const send=await pendingZ03()
  for (const [i,v] of [B.company,B.contract,B.site,B.point,'signed-z03-'+B.contract,B.registrar].entries()){
    expect(await send(i,v)).toEqual([])
    expect(await send(i,null)).toEqual([])
  }
  expect((await Promise.all([send(),send()])).flat()).toEqual([{id:outboxId,status:'sending',attempts:1,send_attempt_count:1}])
  expect(await send()).toEqual([])
})

it.each([
  "update public.ediel_messages set customer_id=gen_random_uuid()",
  "update public.supplier_switch_requests set customer_id=gen_random_uuid()",
  "update public.supplier_switch_requests set customer_contract_id=gen_random_uuid()",
  "update public.ediel_outbox set company_id=gen_random_uuid()",
  "update public.companies set operating_environment='production';update public.ediel_messages set environment='production';update public.ediel_outbox set environment='production'",
  "update public.ediel_outbox set environment='production'",
  "update public.ediel_messages set message_code='Z09'",
  "update public.ediel_messages set metering_point_id=gen_random_uuid()",
  "update public.ediel_outbox set last_error='test'",
  "update public.ediel_outbox set send_attempt_count=1",
  "update public.customer_operation_jobs set review_reason_code='poa_archive_pending'",
  "update public.customer_operation_jobs set last_error='test'",
  "update public.ediel_outbox set message_family='UTILTS'",
  "update public.ediel_outbox set message_code='Z09'",
  "update public.supplier_switch_requests set status='cancelled_before_start'",
  "update public.supplier_switch_requests set status='manual_followup_required'",
  "update public.supplier_switch_requests set lifecycle_blocked=true",
  "update public.supplier_switch_requests set status='queued'",
  "update public.supplier_switch_requests set submitted_at=now()",
  "update public.supplier_switch_requests set completed_at=now()",
  "update public.supplier_switch_requests set rejection_reason_code='invalid'",
  "update public.customer_operation_jobs set last_error_code='failed'",
  "update public.customer_operation_jobs set last_error_message='blocked'",
  "update public.customer_operation_jobs set completed_at=now()",
  "update public.ediel_outbox set sent_at=now()",
  "update public.ediel_messages set message_sent_at=now()",
  "update public.ediel_messages set rule_profile_version_id=null",
  `insert into public.ediel_outbox(company_id,ediel_message_id,status,lock_key,message_family,message_code,priority)
    select company_id,gen_random_uuid(),'queued','earlier','PRODAT','Z03',0 from public.ediel_outbox`,
  `insert into public.ediel_outbox(company_id,ediel_message_id,status,lock_key,message_family,message_code,priority)
    select company_id,gen_random_uuid(),'queued','receipt','APERAK','APERAK',1000 from public.ediel_outbox`,
])('rör inte kön vid avvikelse eller tidigare arbete, %s',async change=>{
  const send=await pendingZ03(change)
  expect(await send()).toEqual([])
  await db.exec('reset role')
  expect((await db.query('select 1 from public.ediel_outbox where attempts>0 or status<>\'queued\'')).rows).toEqual([])
})

it('behåller en rad per sorts kundmejl vid två klick och senare omkörning', async () => {
  const requestId = '40000000-0000-4000-8000-000000000001'
  // Execute the real production mail queue RPC. Only the local database exists,
  // and delivery workers and providers are never started.
  const enqueue = async (sequence:number, kind:'confirmation'|'cooling_off') => {
    const event = 'contract.'+kind+'_sent'
    const suffix=kind==='confirmation'?'1':'2'
    const log = {id:'50000000-0000-4000-8000-0000000000'+sequence+suffix,company_id:A.company,
      customer_id:A.customer,contract_id:A.contract,recipient_email:'test@example.invalid',
      subject:'Prov',status:'queued',event_key:event,template_key:event,
      idempotency_key:[A.company,event,event,A.customer,'online_signature_'+requestId+'_'+kind].join(':')}
    const mail = {id:'60000000-0000-4000-8000-0000000000'+sequence+suffix,company_id:A.company,
      customer_id:A.customer,communication_log_id:log.id,to_email:log.recipient_email,
      from_email:'sender@example.invalid',email_type:event,subject:log.subject,status:'queued',html_body:'Prov'}
    return db.query('select public.gridex_queue_company_email_v1($1,$2,$3,null)',[A.company,JSON.stringify(log),JSON.stringify(mail)])
  }
  for(const kind of ['confirmation','cooling_off'] as const) {
    await Promise.all([enqueue(1,kind),enqueue(2,kind)])
    await enqueue(3,kind)
  }
  const queued=await db.query(`select q.email_type,count(*)::int as n from public.tenant_email_outbox q
    join public.communication_logs l on l.company_id=q.company_id and l.id=q.communication_log_id
    where q.company_id=$1 and q.customer_id=$2 and l.contract_id=$3 and q.status='queued'
    group by q.email_type order by q.email_type`,[A.company,A.customer,A.contract])
  expect(queued.rows).toEqual([{email_type:'contract.confirmation_sent',n:1},{email_type:'contract.cooling_off_sent',n:1}])
})
