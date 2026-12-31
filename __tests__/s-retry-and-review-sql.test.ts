// PROD-84, PROD-153, AVT-084 och mätpunktens läge före bytet, mot hela schemat.
import { readFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createDatabaseBefore } from './helpers/signingChainDatabase'

let db: Awaited<ReturnType<typeof createDatabaseBefore>>
const company = randomUUID(), other = randomUUID(), customer = randomUUID(), actor = randomUUID(), outsider = randomUUID()
const ask = async (sql: string, args: unknown[] = []) => (await db.query<Record<string, unknown>>(sql, args).catch((e) => { e.message += ' ## ' + e.where; throw e })).rows
const one = async <T>(sql: string, args: unknown[] = []) => Object.values((await ask(sql, args))[0] ?? {})[0] as T
async function seed(sql: string, args: unknown[] = []) {
  await db.exec('set session_replication_role=replica')
  try { await ask(sql, args) } finally { await db.exec('set session_replication_role=origin') }
}

/** Ett accepterat byte. Själva aktiveringen är ersatt: provet gäller vad slutförandet läser före och efter den. */
async function finalize() {
  const site = randomUUID(), meter = randomUUID(), request = randomUUID(), message = randomUUID()
  await seed(`insert into customer_sites(id,company_id,customer_id,site_name,status) values($1,$2,$3,'Prov','draft')`, [site, company, customer])
  await seed(`insert into metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,status) values($1,$2,$3,$4,$4,$1::uuid::text,'pending_validation')`, [meter, company, customer, site])
  await seed(`insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,status,inbound_z04_message_id,incoming_supplier_name,incoming_supplier_org_number)
    values($1,$2,$3,$4,$5,'accepted',$6,'Nya Elbolaget','559999-0001')`, [request, company, customer, site, meter, message])
  await db.exec('set session_replication_role=replica')
  try {
    const result = await one<Record<string, Record<string, unknown>>>('select gridex_finalize_supplier_switch_v1($1,$2,$3,$4)', [company, request, actor, {}])
    const event = await one<Record<string, unknown>>('select payload from supplier_switch_events where switch_request_id=$1', [request])
    return { before: result.metering_point_before.status, after: result.metering_point_after.status, event }
  } finally { await db.exec('set session_replication_role=origin') }
}

async function confirmation(state: string) {
  const contract = randomUUID(), request = randomUUID()
  await seed(`insert into customer_contracts(id,company_id,customer_id,status,contract_name,contract_type,signed_at,signature_snapshot) values($1,$2,$3,'signed','Prov','fixed',now(),'{"schema":"gridex_online_contract_signature_v2"}')`, [contract, company, customer])
  await seed(`insert into customer_contract_signature_requests(id,company_id,customer_id,customer_contract_id,token_hash,expires_at,channel,recipient_email,used_at)
    values($1,$2,$3,$4,$5,now()+interval '1 day','internal','prov@example.invalid',now())`, [request, company, customer, contract, createHash('sha256').update(request).digest('hex')])
  await seed(`insert into customer_contract_confirmation_deliveries(company_id,customer_contract_id,signature_request_id,state,attempts,last_error) values($1,$2,$3,$4,8,'fel')`, [company, contract, request, state])
  return { contract, request, row: async () => (await ask('select state,attempts,next_attempt_at<=now() due from customer_contract_confirmation_deliveries where signature_request_id=$1', [request]))[0] }
}
const retry = (c: string, contract: string, request: string, by = actor) => one<boolean>('select gridex_retry_contract_confirmation_v1($1,$2,$3,$4)', [c, contract, request, by])

async function reviewedMail() {
  const id = randomUUID()
  await seed(`insert into manual_email_outbox(id,company_id,to_email,from_email,subject,body_html,status,attempts,delivery_review_id,idempotency_key) values($1,$2,'a@example.invalid','b@example.invalid','Prov','Prov','delivery_uncertain',1,gen_random_uuid(),$1::uuid::text)`, [id, company])
  return { id, attempts: () => one<Record<string, unknown>[]>('select reviewed_delivery_attempts from manual_email_outbox where id=$1', [id]) }
}

beforeAll(async () => {
  db = await createDatabaseBefore('20270120679704')
  await db.exec(`select set_config('request.jwt.claims','{"role":"service_role"}',false),set_config('request.jwt.claim.role','service_role',false)`)
  await seed(`insert into companies(id,name,status,is_active) values($1,'Prov','active',true),($2,'Annat','active',true)`, [company, other])
  await seed(`insert into customers(id,company_id,email) values($1,$2,'prov@example.invalid')`, [customer, company])
  await seed(`insert into permissions(key,name,is_active) values('contracts.write','contracts.write',true) on conflict do nothing`)
  for (const id of [actor, outsider]) {
    await seed(`insert into auth.users(id,email) values($1::uuid,$1::uuid::text)`, [id])
    await seed(`insert into user_profiles(id,user_status,email) values($1::uuid,'active',$1::uuid::text) on conflict do nothing`, [id])
  }
  await seed(`insert into admin_users(user_id,role,is_active) values($1,'super_admin',true)`, [actor])
  await db.exec(`create or replace function public.gridex_assert_switch_writer_v1(p_company_id uuid) returns void language sql as 'select';
    create or replace function public.activate_customer_supply_v1(p_company_id uuid,p_supplier_switch_request_id uuid,p_source_message_id uuid,p_actual_start_date date default null,p_actor_user_id uuid default null,p_idempotency_key text default null)
      returns table(supplier_switch_request_id uuid,supply_period_id uuid,contract_id uuid,customer_application_id uuid,workflow_id uuid,domain_event_id uuid,notification_job_id uuid) language plpgsql as $$
    declare p uuid:=gen_random_uuid(); s public.supplier_switch_requests; r jsonb; begin
      update public.supplier_switch_requests set status='completed' where id=p_supplier_switch_request_id returning * into s;
      update public.metering_points set status='active' where id=s.metering_point_id; -- kundkortet uppdateras av 20270120679700
      insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,status,source_switch_request_id,source_message_id,start_date)
        values(p,s.company_id,s.customer_id,s.metering_point_id,'active',s.id,p_source_message_id,current_date);
      r:=jsonb_build_object('supplier_switch_request_id',s.id,'supply_period_id',p,'contract_id',null,'customer_application_id',null,'workflow_id',null,'domain_event_id',null,'notification_job_id',null);
      insert into gridex_received_sources.normal_supply_activations(period_id,company_id,source_message_id,actor_user_id,previous_period,resulting_period,result)
        select p,s.company_id,p_source_message_id,p_actor_user_id,'{}',to_jsonb(c),r from public.customer_supply_periods c where c.id=p;
      insert into gridex_received_sources.normal_switch_confirmations(source_message_id,period_id,company_id,switch_id,original_message_id,original_payload_hash,contract_id,protected_contract_hash,source_object,legal_context,market_start_at,confirmed_period,confirmed_switch)
        values(p_source_message_id,p,s.company_id,s.id,gen_random_uuid(),'a',gen_random_uuid(),'a','{}','{}',now(),'{}','{}');
      return query select s.id,p,null::uuid,null::uuid,null::uuid,null::uuid,null::uuid;
    end $$;`)
}, 180000)
afterAll(async () => { await db?.close() })

it('visar felen före rättningen', async () => {
  expect(await finalize()).toMatchObject({ before: 'active', event: { meteringPointStatusBefore: 'active' } })
  const mail = await reviewedMail()
  await ask(`update manual_email_outbox set status='queued' where id=$1`, [mail.id])
  expect((await mail.attempts())[0]).not.toHaveProperty('reviewed_by')
  await db.exec(readFileSync('supabase/migrations/20270120679704_retry_and_review_evidence.sql', 'utf8'))
})
it('bytets händelse visar mätpunktens läge före aktiveringen', async () => {
  expect(await finalize()).toMatchObject({ before: 'pending_validation', after: 'active', event: { siteStatusBefore: 'draft', meteringPointStatusBefore: 'pending_validation', meteringPointStatusAfter: 'active' } })
})
it('AVT-084: mejlraden visar vem som granskade', async () => {
  const mail = await reviewedMail()
  await ask(`update manual_email_outbox set status='queued',delivery_reviewed_by=$2 where id=$1`, [mail.id, actor])
  expect((await mail.attempts())[0]).toMatchObject({ reviewed_by: actor, reviewed_at: expect.any(String) })
})
it('PROD-84: en bekräftelse som slutat försöka kan startas om och loggas, men bara i rätt bolag och läge', async () => {
  const a = await confirmation('failed')
  await expect(retry(other, a.contract, a.request)).rejects.toThrow('confirmation_binding_invalid')
  await expect(retry(company, a.contract, a.request, outsider)).rejects.toThrow('confirmation_retry_forbidden')
  await expect(retry(company, randomUUID(), a.request)).rejects.toThrow('confirmation_binding_invalid')
  expect(await a.row()).toMatchObject({ state: 'failed', attempts: 8 })
  expect(await retry(company, a.contract, a.request)).toBe(true)
  expect(await a.row()).toEqual({ state: 'pending', attempts: 0, due: true })
  expect(await ask(`select company_id,actor_user_id,previous_status,new_status from audit_logs where action='contract_confirmation_retry_requested' and entity_id=$1`, [a.contract]))
    .toEqual([{ company_id: company, actor_user_id: actor, previous_status: 'failed', new_status: 'pending' }])
  expect(await retry(company, a.contract, a.request)).toBe(false)
  // Andra ändringar av raden är fortfarande spärrade.
  await expect(ask(`update customer_contract_confirmation_deliveries set attempts=0 where signature_request_id=$1`, [(await confirmation('failed')).request])).rejects.toThrow('confirmation_v2_runtime_required')
  expect((await ask(`select has_function_privilege('authenticated','gridex_retry_contract_confirmation_v1(uuid,uuid,uuid,uuid)','execute') a`))[0].a).toBe(false)
})
it('bara plattformens administratör får skriva bolagets juridiska text och granska profilen', async () => {
  await seed(`insert into legal_templates(module_key,name,status) values('prov_modul','Prov','active')`)
  const text = (by: string | null) => one<string>(`select gridex_create_tenant_legal_override($1,'prov_modul','addendum','1','Titel','Text',false,$2)`, [company, by])
  const review = (by: string | null) => one<Record<string, unknown>>('select gridex_review_company_legal_profile_v2($1,$2,null)', [company, by])
  for (const by of [outsider, null]) {
    await expect(text(by)).rejects.toThrow('tenant_legal_actor_forbidden')
    await expect(review(by)).rejects.toThrow('tenant_legal_actor_forbidden')
  }
  expect(await text(actor)).toEqual(expect.any(String))
  expect(await review(actor)).toMatchObject({ changed_since_review: true })
})
it('PROD-153: samma nyckel ger ett ärende per bolag', async () => {
  const save = (c: string, key: string | null) => seed(`insert into customer_cases(company_id,customer_id,case_type,status,title,metadata) values($1,$2,'other','open','Prov',jsonb_build_object('operation_key',$3::text))`, [c, customer, key])
  await save(company, 'k'); await save(other, 'k'); await save(company, null); await save(company, null)
  await expect(save(company, 'k')).rejects.toThrow('customer_cases_operation_key_uidx')
})
