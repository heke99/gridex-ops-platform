import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const id = (n: number, i = 1) => n + '0000000-0000-4000-8000-00000000000' + i
const uuid = (n: number, i = 1) => "'" + id(n, i) + "'"
const confirm = (i = 1, tenant = 1, contract = i, yes = true) =>
  'select public.gridex_confirm_first_z03_v1(' + [uuid(1, tenant), uuid(3), uuid(4, i), uuid(5, contract), yes].join(',') + ')'
const sign = (i = 1) => "update public.customer_contracts set status='signed',signed_at=clock_timestamp() where id=" + uuid(5, i)
const route = (i = 1, manual = false) => `
  insert into public.ediel_message_intents(id,company_id,environment,message_family,message_code,business_process,
    sender_ediel_id,receiver_ediel_id,application_reference,customer_id,customer_site_id,supplier_switch_request_id,
    interchange_reference,message_reference,idempotency_key,created_by,validation_status,created_at)
  select ${uuid(7,i)},company_id,'production','PRODAT','Z03','supplier_switch',
    'SYN','TEST','TEST',customer_id,site_id,id,'I','M',${uuid(7,i)},${uuid(2)},'validated',clock_timestamp()
  from public.supplier_switch_requests where id=${uuid(6)};
  set local request.jwt.claims='${manual ? '{"role":"authenticated","sub":"' + id(2) + '"}' : '{"role":"service_role"}'}';
  select public.gridex_register_z03_origin_v1(${uuid(1)},${uuid(5)},${uuid(6)},${uuid(7,i)},${uuid(2)},${manual});
  set local request.jwt.claims='{"role":"authenticated","sub":"${id(2)}"}';
  update public.ediel_messages set intent_id=${uuid(7,i)} where id=${uuid(9,i)};
`
const change = (enable: boolean, version = uuid(3)) => 'select public.gridex_set_z03_automation_v1(' +
  [uuid(1),uuid(3),version,enable].join(',') + ')'
const enabled = 'public.gridex_z03_automation_enabled_v1(' + uuid(1) + ')'
const automatic = 'public.gridex_z03_automation_contract_v1(' + uuid(1) + ',' + uuid(5) + ')'
const latest = '(select version from gridex_first_z03.automation_choices order by seq desc limit 1)'
const queue = (i = 1) => "insert into public.ediel_outbox(company_id,ediel_message_id,lock_key,environment) values(" +
  uuid(1) + ',' + uuid(9, i) + ",'lock" + i + "','production')"
const start = (i: number) => "insert into gridex_ediel_transport.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding,entered_at) select " +
  uuid(6, i) + ",id,company_id,environment," + uuid(2) + ",'{}',jsonb_build_object('originalHash',immutable_payload_hash,'to','test@example.invalid'),clock_timestamp() from public.ediel_messages where id=" + uuid(9)
const observed = (i: number, outcome: string, address = 'test@example.invalid') =>
  "update gridex_ediel_transport.attempts set provider_result=jsonb_build_object('accepted',jsonb_build_array('" +
  address + "'),'rejected','[]'::jsonb),classification='" + outcome + "',observed_at=clock_timestamp() where id=" + uuid(6, i)

// Only exercise the new triggers here. Install the entire exported database and its
// real permission and observation functions. No provider, web session or worker runs.
const seed = `
set session_replication_role=replica;
insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid where t.tgname='e035_process_after_write' on conflict do nothing;
insert into public.companies(id,name,operating_environment,live_ediel_enabled,ediel_production_enabled,ediel_production_status)
select ('10000000-0000-4000-8000-00000000000'||i)::uuid, 'Syntetiskt bolag '||i,'production',true,true,'live' from generate_series(1,2) i;
insert into auth.users(id,email_confirmed_at) select ('20000000-0000-4000-8000-00000000000'||i)::uuid, now()-interval '1 day' from generate_series(1,2) i;
insert into public.permissions(key,name) values('switching.write','synthetic'),('switching.read','synthetic') on conflict do nothing;
update public.companies set live_approved_at=now()-interval '2 minutes';
insert into public.admin_users(user_id,role) select id,'super_admin' from auth.users;
insert into public.user_profiles(id) select id from auth.users;
insert into public.company_memberships(company_id,user_id,membership_role,accepted_at)
  select c.id,u.id,'owner',now()-interval '30 minutes' from public.companies c cross join auth.users u;
insert into public.ediel_production_state(company_id,state,configuration_snapshot_id,readiness_check_id,first_live_send_approved_at,first_live_send_approved_by)
  select id,'live',gen_random_uuid(),gen_random_uuid(),now()-interval '1 minute','20000000-0000-4000-8000-000000000002' from public.companies;
insert into gridex_first_z03.owner_bindings(id,company_id,membership_id,owner_user_id,membership_accepted_at,live_approved_at,snapshot_id,readiness_id)
 select '30000000-0000-4000-8000-000000000001',m.company_id,m.id,m.user_id,m.accepted_at,s.first_live_send_approved_at,s.configuration_snapshot_id,s.readiness_check_id
 from public.company_memberships m join public.ediel_production_state s on s.company_id=m.company_id
 where m.company_id='10000000-0000-4000-8000-000000000001' and m.user_id='20000000-0000-4000-8000-000000000001';
insert into public.customers(id,company_id,first_name,identity_number)
 select ('40000000-0000-4000-8000-00000000000'||i)::uuid,'10000000-0000-4000-8000-000000000001','Testkund','SYNTHETIC-'||i from generate_series(1,2) i;
insert into public.customer_contracts(id,company_id,customer_id)
 select ('50000000-0000-4000-8000-00000000000'||i)::uuid,'10000000-0000-4000-8000-000000000001',('40000000-0000-4000-8000-00000000000'||i)::uuid from generate_series(1,2) i;
set request.jwt.claims='{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated"}';
alter table public.company_memberships enable always trigger first_z03_close_assignment;
alter table public.customer_contracts enable always trigger first_z03_before_contract;
alter table public.customer_contract_signature_requests enable always trigger first_z03_before_signature_request;
alter table public.ediel_outbox enable always trigger first_z03_before_queue;
alter table gridex_ediel_transport.attempts enable always trigger first_z03_before_transport;
alter table gridex_ediel_transport.attempts enable always trigger first_z03_record_success;
insert into public.supplier_switch_requests(id,company_id,customer_contract_id,customer_id,incoming_supplier_name,site_id,metering_point_id)
 select '60000000-0000-4000-8000-000000000001',company_id,id,customer_id,'Syntetisk','70000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001'
 from public.customer_contracts where id='50000000-0000-4000-8000-000000000001';
insert into public.ediel_messages(id,company_id,customer_id,switch_request_id,site_id,metering_point_id,message_code,message_family,direction,environment,
  raw_payload,immutable_payload_hash,immutable_rendered_at)
 select ('90000000-0000-4000-8000-00000000000'||i)::uuid,company_id,customer_id,id,site_id,metering_point_id,'Z03','PRODAT','outbound','production',
  'synthetic-'||i,encode(sha256(convert_to('synthetic-'||i,'UTF8')),'hex'),clock_timestamp()
 from public.supplier_switch_requests cross join generate_series(1,2) i;
`
let db: PGlite
const exec = (sql: string) => db.exec(sql)
async function value(sql: string) {
  return (await db.query<{ v: unknown }>('select ' + sql + ' as v')).rows[0].v
}
const status = () => value('public.gridex_first_z03_status_v1(' + uuid(1) + ')')
const count = (name: string) => value('(select count(*)::int from ' + name + ')')
const reset = 'rollback to savepoint fixture'
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  if (!await value("to_regnamespace('gridex_first_z03') is not null")) {
    await exec(readFileSync('supabase/migrations/20270120679289_first_z03_owner_consent.sql', 'utf8'))
  }
  expect(await count('gridex_first_z03.owner_bindings')).toBe(0)
  expect(await count('gridex_first_z03.decisions')).toBe(0)
  expect(await count('public.ediel_outbox')).toBe(0)
  await exec(seed)
  await exec('begin; savepoint fixture')
}, 120000)
beforeEach(async () => { await exec(reset) })
afterAll(async () => { await db?.close() })

describe('Ägarens beslut före första kundens signering', () => {
  it('inget uppdrag eller ja ärvs från det generella driftsbeslutet', async () => {
    expect(await status()).toEqual({ allowed: false, pending: false, companyId: id(1), bindingId: id(3), choice: { bindingId: id(3), version: id(3), enabled: true } })
    expect(await value('public.gridex_first_z03_status_v1(' + uuid(1, 2) + ')')).toMatchObject({ allowed: false, bindingId: null })
    await expect(exec(sign())).rejects.toThrow('first_z03_owner_consent_required')
  })
  it.each([confirm(1, 2), confirm(1, 1, 2), confirm(1, 1, 1, false)])('kräver rätt bolag, kund, avtal och aktivt ja %s', async sql => {
    await expect(exec(sql)).rejects.toThrow('first_z03')
  })
  it('även en annan superadmin med ägarroll stoppas', async () => {
    await exec('set request.jwt.claims=\'{"sub":"' + id(2, 2) + '","role":"authenticated"}\'')
    expect(await status()).toMatchObject({ bindingId: null })
    await expect(exec(confirm())).rejects.toThrow('first_z03_access_denied')
  })
  it('tjänsterollen har bara kontrollrätt och det finns inget direkt skrivgränssnitt', async () => {
    for (const role of ['anon', 'service_role', 'authenticated']) {
      expect(await value("has_table_privilege('" + role + "','gridex_first_z03.decisions','insert')")).toBe(false)
      expect(await value("has_function_privilege('" + role + "','public.gridex_confirm_first_z03_v1(uuid,uuid,uuid,uuid,boolean)','execute')")).toBe(role === 'authenticated')
      expect(await value("has_function_privilege('" + role + "','public.gridex_first_z03_allowed_v1(uuid,uuid,uuid)','execute')")).toBe(role === 'service_role')
    }
    await exec('set local role authenticated')
    await exec(confirm())
    expect(await status()).toMatchObject({ pending: true, bindingId: null })
  })
  it('ja skickar inget och kan inte användas av nästa kund eller dubbelklickas', async () => {
    await exec(confirm())
    expect(await count('public.ediel_outbox')).toBe(0)
    expect(await count('gridex_first_z03.decisions')).toBe(1)
    await expect(exec(confirm())).rejects.toThrow('first_z03_access_denied')
  })
  it('nekad före signeringslänk även när bolaget är i drift', async () => {
    await expect(exec("insert into public.customer_contract_signature_requests(company_id,customer_id,customer_contract_id,token_hash,recipient_email,expires_at) select company_id,customer_id,id,'synthetic','test@example.invalid',now()+interval '1 hour' from public.customer_contracts where id=" + uuid(5))).rejects.toThrow('first_z03_owner_consent_required')
  })
  it('produktion av el följer inte vägen för ett nytt förbrukningsavtal', async () => {
    await exec("update public.customer_contracts set energy_direction='production' where id=" + uuid(5))
    await exec(sign())
    expect(await count('gridex_first_z03.decisions')).toBe(0)
  })
  it.each([
    "update public.customers set identity_number='different'",
    "update public.company_memberships set is_active=false; update public.company_memberships set is_active=true",
    "update public.ediel_production_state set configuration_snapshot_id=gen_random_uuid()",
    "update public.user_profiles set user_status='disabled'",
    "update public.admin_users set is_active=false",
    "update public.customer_contracts set metering_point_id=gen_random_uuid()",
  ])('vid ändrat underlag stannar signeringen %s', async change => {
    await exec(confirm())
    await exec(change)
    await expect(exec(sign())).rejects.toThrow('first_z03_owner_consent_required')
  })
  it('kan inte signera två kunder i ett anrop', async () => {
    await exec(confirm())
    await expect(exec("update public.customer_contracts set status='signed',signed_at=clock_timestamp()")).rejects.toThrow('first_z03_owner_consent_required')
  })
  it('spärren följer kunden till transporten och respekterar ny tvist', async () => {
    await exec(confirm()); await exec(sign()); await exec(route()); await exec(queue())
    await exec("insert into public.customer_cases(company_id,customer_id,customer_contract_id,title,case_type) select company_id,customer_id,id,'Prov','contract_validity_disputed' from public.customer_contracts where id=" + uuid(5))
    await expect(exec(start(1))).rejects.toThrow('first_z03_owner_consent_required')
  })
  it('nytt meddelande för första avtalet får inte ta över medan ett redan är köat', async () => {
    await exec(confirm()); await exec(sign()); await exec(route()); await exec(queue())
    await exec(route(2))
    await expect(exec(queue(2))).rejects.toThrow('first_z03_owner_consent_required')
  })
  it.each([['unknown', 'test@example.invalid'], ['accepted', 'other@example.invalid']])('felaktigt kvitto öppnar aldrig, %s', async (outcome, address) => {
    await exec(confirm()); await exec(sign()); await exec(route()); await exec(queue()); await exec(start(1))
    await exec(observed(1, outcome, address))
    expect(await count('gridex_first_z03.receipts')).toBe(0)
    expect(await status()).toMatchObject({ allowed: false, pending: true })
    await expect(exec(sign(2))).rejects.toThrow('first_z03_owner_consent_required')
  })
  it('rätt transportkvitto öppnar nya avtal, men ingen ny sändning av det första', async () => {
    await exec(confirm()); await exec(sign()); await exec(route()); await exec(queue()); await exec(start(1))
    await exec(observed(1, 'accepted'))
    expect(await status()).toMatchObject({ allowed: true, pending: false })
    await exec(sign(2))
    expect(await count('gridex_first_z03.receipts')).toBe(1)
    expect(await count('public.ediel_outbox')).toBe(1)
    await expect(exec(start(2))).rejects.toThrow('first_z03_owner_consent_required')
  })
})

describe('Nätägaren nekade bolagets första anmälan', () => {
  const resend = (sw = 1, tenant = 1, yes = true) => 'select public.gridex_confirm_first_z03_resend_v1(' + [uuid(1, tenant), uuid(6, sw), yes].join(',') + ')'
  const state = (sw = 1) => value('public.gridex_first_z03_resend_state_v1(' + uuid(1) + ',' + uuid(6, sw) + ')')
  const as = (user: number, role = 'authenticated') => `set local request.jwt.claims='{"role":"${role}","sub":"${id(2, user)}"}'`
  /** Första anmälan är skickad och nekad av nätägaren. */
  async function rejected() {
    await exec(confirm()); await exec(sign()); await exec(route()); await exec(queue()); await exec(start(1)); await exec(observed(1, 'accepted'))
    await exec("update public.ediel_messages set aperak_status='rejected' where id=" + uuid(9))
    await exec("update public.supplier_switch_requests set status='rejected',outbound_z03_message_id=" + uuid(9) + ' where id=' + uuid(6))
  }
  /** Nytt ärende nummer i för samma avtal med eget meddelande, registrerat på den vanliga vägen. */
  async function again(i: number, manual = true) {
    await exec(`insert into public.supplier_switch_requests(id,company_id,customer_contract_id,customer_id,incoming_supplier_name,site_id,metering_point_id,created_at)
      select ${uuid(6, i)},company_id,customer_contract_id,customer_id,'Syntetisk',site_id,metering_point_id,clock_timestamp() from public.supplier_switch_requests where id=${uuid(6)};
      insert into public.ediel_messages(id,company_id,customer_id,switch_request_id,site_id,metering_point_id,message_code,message_family,direction,environment,raw_payload,immutable_payload_hash,immutable_rendered_at)
      select ${uuid(9, i + 1)},company_id,customer_id,${uuid(6, i)},site_id,metering_point_id,'Z03','PRODAT','outbound','production','ny-${i}',encode(sha256(convert_to('ny-${i}','UTF8')),'hex'),clock_timestamp()
      from public.supplier_switch_requests where id=${uuid(6)};`)
    await exec(route(i + 1, manual).replaceAll(uuid(6), uuid(6, i)))
  }
  it('utan ett uttryckligt ja går ingen ny anmälan att köa', async () => {
    await rejected()
    expect(await state()).toBe('confirm')
    await again(2)
    await expect(exec(queue(3))).rejects.toThrow('first_z03_owner_consent_required')
  })
  it('ett ja ger exakt en ny anmälan för samma avtal och loggas', async () => {
    await rejected()
    await exec(resend())
    expect(await state()).toBe('confirmed')
    expect(await value(`(select count(*)::int from public.audit_logs where action='first_switch_resend_confirmed' and actor_user_id=${uuid(2)} and entity_id=${uuid(6)})`)).toBe(1)
    await again(2)
    await exec(queue(3))
    expect(await state()).toBe('used')
    await exec("update public.supplier_switch_requests set status='cancelled_before_start' where id=" + uuid(6, 2))
    await again(3)
    await expect(exec(queue(4))).rejects.toThrow('first_z03_owner_consent_required')
  })
  it('samma nekade svar kan inte godkännas igen när godkännandet är använt', async () => {
    await rejected(); await exec(resend()); await again(2); await exec(queue(3))
    await expect(exec(resend())).rejects.toThrow('first_z03_resend_not_available')
  })
  it('ett nytt nej från nätägaren kräver ett nytt ja', async () => {
    await rejected(); await exec(resend()); await again(2); await exec(queue(3))
    await exec("update public.ediel_messages set aperak_status='rejected' where id=" + uuid(9, 3))
    await exec("update public.supplier_switch_requests set status='rejected',outbound_z03_message_id=" + uuid(9, 3) + ' where id=' + uuid(6, 2))
    expect(await state(2)).toBe('confirm')
    await exec(resend(2))
    await again(3); await exec(queue(4))
    expect(await count('gridex_first_z03.resends')).toBe(2)
  })
  it('automatiken skickar aldrig en ny anmälan, inte ens efter ett ja', async () => {
    await rejected(); await exec(resend())
    expect(await value(automatic)).toBe(false)
    await again(2, false)
    await expect(exec(queue(3))).rejects.toThrow('first_z03_owner_consent_required')
  })
  it('bara en superadmin i egen session kan säga ja', async () => {
    await rejected()
    await exec('delete from public.admin_users where user_id=' + uuid(2, 2)); await exec(as(2)); await exec('savepoint nej')
    await expect(exec(resend())).rejects.toThrow('first_z03_resend_confirmation_required')
    await exec('rollback to savepoint nej'); await exec(as(1, 'service_role')); await exec('savepoint nej2')
    await expect(exec(resend())).rejects.toThrow('first_z03_resend_confirmation_required')
    await exec('rollback to savepoint nej2'); await exec(as(1)); await exec('savepoint nej3')
    await expect(exec(resend(1, 1, false))).rejects.toThrow('first_z03_resend_confirmation_required')
    await exec('rollback to savepoint nej3')
    await expect(exec(resend(1, 2))).rejects.toThrow('first_z03_resend_not_available')
  })
  it.each([["status='submitted'"], ['lifecycle_blocked=true'], ["status='cancellation_requested'"]])('ett byte som inte är nekat eller är stoppat kan inte godkännas, %s', async change => {
    await rejected()
    await exec('update public.supplier_switch_requests set ' + change + ' where id=' + uuid(6))
    await expect(exec(resend())).rejects.toThrow('first_z03_resend_not_available')
  })
  it('rättas kundens uppgifter efter godkännandet måste de rättade uppgifterna godkännas', async () => {
    await rejected(); await exec(resend())
    await exec("update public.customers set identity_number='RATTAD' where id=" + uuid(4))
    expect(await state()).toBe('confirm')
    await exec('savepoint gammal'); await again(2)
    await expect(exec(queue(3))).rejects.toThrow('first_z03_owner_consent_required')
    await exec('rollback to savepoint gammal')
    await exec(resend()); await again(2)
    await exec(queue(3))
    expect(await count('gridex_first_z03.resends')).toBe(1)
  })
  it('ett annat avtal behöver inget extra ja', async () => {
    await rejected(); await exec(sign(2))
    expect(await count('gridex_first_z03.resends')).toBe(0)
  })
})

describe('Endast nya utskick får använda bolagets automatik', () => {
  it('inget ja vid installation och inga val för annat bolag eller annan ägare', async () => {
    expect(await value(enabled)).toBe(false)
    expect(await count('gridex_first_z03.automation_choices')).toBe(0)
    await exec(`set local request.jwt.claims='{"role":"authenticated","sub":"${id(2,2)}"}'`)
    await expect(exec(change(false))).rejects.toThrow('access_denied')
  })
  it('en ägares val och ja i ett bolag ändrar inte det andra bolaget', async () => {
    await exec(`insert into gridex_first_z03.owner_bindings(id,company_id,membership_id,owner_user_id,membership_accepted_at,live_approved_at,snapshot_id,readiness_id)
      select ${uuid(3,2)},m.company_id,m.id,m.user_id,m.accepted_at,s.first_live_send_approved_at,s.configuration_snapshot_id,s.readiness_check_id
      from public.company_memberships m join public.ediel_production_state s on s.company_id=m.company_id
      where m.company_id=${uuid(1,2)} and m.user_id=${uuid(2)}`)
    const second = 'public.gridex_first_z03_status_v1(' + uuid(1,2) + ')'
    const secondEnabled = 'public.gridex_z03_automation_enabled_v1(' + uuid(1,2) + ')'
    await exec(confirm())
    expect(await value(enabled)).toBe(true)
    expect(await value(secondEnabled)).toBe(false)
    await exec(change(false))
    expect(await value(enabled)).toBe(false)
    expect(await value(second)).toMatchObject({ allowed: false, choice: { bindingId: id(3,2), enabled: true } })
    await exec(change(true, latest))
    await exec('select public.gridex_set_z03_automation_v1(' + [uuid(1,2),uuid(3,2),uuid(3,2),false].join(',') + ')')
    expect(await value(second)).toMatchObject({ choice: { enabled: false } })
    expect(await value(enabled)).toBe(true)
  })
  it('samma knapptryckning kan inte tillämpas igen efter ändrat läge', async () => {
    await exec(change(false))
    expect(await count('gridex_first_z03.automation_choices')).toBe(1)
    await expect(exec(change(false))).rejects.toThrow('choice_changed')
  })
  it('hindrar gammal automatik även efter omstart', async () => {
    await exec(confirm()); await exec(sign()); await exec(route()); await exec(queue())
    expect(await value(automatic)).toBe(true)
    await exec(change(false)); expect(await value(enabled)).toBe(false)
    await exec(change(true, latest))
    expect(await value(enabled)).toBe(true)
    expect(await value(automatic)).toBe(false)
    await expect(exec(start(1))).rejects.toThrow('z03_automation_paused')
  })
  it('stoppar automatiken vid transportstart om ägaren stängt av efter köning', async () => {
    await exec(confirm()); await exec(sign()); await exec(route()); await exec(queue()); await exec(change(false))
    await expect(exec(start(1))).rejects.toThrow('z03_automation_paused')
  })
  it('automatik kan inte skapa en ny köpost under paus', async () => {
    await exec(change(false)); await exec(confirm()); await exec(sign()); await exec(route())
    expect(await count('gridex_first_z03.origins')).toBe(0)
    await expect(exec(queue())).rejects.toThrow('first_z03_owner_consent_required')
  })
  it('manuell handläggning med behörighet går vidare, utan att öppna automatiken', async () => {
    await exec(change(false)); await exec(confirm()); await exec(sign()); await exec(route(1,true))
    await exec(queue()); await exec(start(1)); await exec(observed(1,'accepted')); await exec(sign(2))
    expect(await status()).toMatchObject({ allowed: true, choice: { enabled: false } })
    expect(await value(enabled)).toBe(false)
  })
  it('kräver förhandsgodkännande även vid manuell handläggning och paus', async () => {
    await exec(change(false))
    await expect(exec(sign())).rejects.toThrow('first_z03_owner_consent_required')
  })
  it('saknat eller äldre ursprung får inte antas vara en manuell begäran', async () => {
    await exec(confirm()); await exec(sign())
    await expect(exec(queue())).rejects.toThrow('first_z03_owner_consent_required')
  })
  it.each([`metadata='{"test_only":true}'`,`metadata='{"e2e":true}'`,"operating_environment='test'"])('inget skarpt i test, %s', async expression => {
    await exec(confirm()); await exec(sign()); await exec(route())
    await exec('update public.companies set '+expression+' where id='+uuid(1))
    expect(await value(enabled)).toBe(false)
    await expect(exec(queue())).rejects.toThrow('first_z03_owner_consent_required')
  })
  it('testvägen får aldrig peka på en skarp rutt', async () => {
    await exec("update public.ediel_messages set environment='test',communication_route_id="+uuid(3))
    await exec("insert into public.communication_routes(id,company_id,route_name,environment_type,target_system) values("+uuid(3)+","+uuid(1)+" ,'Test','production','test')")
    await expect(exec(queue().replace('production','test'))).rejects.toThrow('z03_environment_mismatch')
  })
  it('ett provbolag får fortsätta i testläge utan skarpa beslut', async () => {
    await exec("update public.companies set operating_environment='test',ediel_production_enabled=false,live_ediel_enabled=false")
    await exec("insert into public.communication_routes(id,company_id,route_name,environment_type,target_system) values("+uuid(3)+","+uuid(1)+",'Test','agt_test','test')")
    await exec("update public.ediel_messages set environment='test',communication_route_id="+uuid(3))
    await exec(queue().replace('production','test'))
    expect(await count('gridex_first_z03.origins')).toBe(0)
    expect(await count('gridex_first_z03.first_messages')).toBe(0)
    expect(await count('gridex_first_z03.decisions')).toBe(0)
  })
})

it('tidigare oklar observation tillåter inte en ny automatisk transport', async () => {
  await exec(confirm()); await exec(sign()); await exec(route()); await exec(queue())
  await exec(start(1)); await exec(observed(1, 'unknown'))
  await expect(exec(start(2))).rejects.toThrow('first_z03_owner_consent_required')
})
it('en automatisk arbetare kan inte byta till manuell rätt när arbetet är pausat', async () => {
  await exec(confirm()); await exec(sign()); await exec(route()); await exec(change(false))
  await exec(`set local request.jwt.claims='{"role":"service_role"}'`)
  await expect(exec('select public.gridex_register_z03_origin_v1(' +
    [uuid(1),uuid(5),uuid(6),uuid(7),uuid(2),true].join(',') + ')')).rejects.toThrow('z03_origin_access_denied')
})


describe('Personligt ägaruppdrag och åtskilda bolag', () => {
  const localOwner = `
    delete from public.admin_users where user_id=${uuid(2)};
    insert into public.user_permissions(user_id,company_id,permission_id,permission_key)
      select ${uuid(2)},${uuid(1)},id,key from public.permissions where key in ('switching.read','switching.write');
  `
  const tenantOnly = 'update gridex_first_z03.owner_bindings set require_platform_owner=false'
  const protect = `insert into public.customer_protected_identities
    (company_id,customer_id,evidence_reference,evidence_date,registered_by)
    values (${uuid(1)},${uuid(4)},'synthetic',current_date,${uuid(2)})`
  it('status för bolaget röjer ingen skyddad kund och ett beslut om kunden nekas', async () => {
    await exec(protect)
    expect(await value('gridex_protected_customers.is_protected_v1(' + uuid(1) + ',' + uuid(4) + ')')).toBe(true)
    await exec('set local role authenticated')
    expect(await status()).toEqual({ allowed: false, pending: false, companyId: id(1), bindingId: id(3),
      choice: { bindingId: id(3), version: id(3), enabled: true } })
    await expect(exec(confirm())).rejects.toThrow('first_z03_unsigned_contract_required')
  })
  it.each([
    ['select public.gridex_first_z03_status_v1(' + uuid(1) + ')', 'first_z03_access_denied'],
    [confirm(), 'first_z03_access_denied'],
    [change(false), 'z03_automation_access_denied'],
  ])('skyddad kund och handläggare utan personligt uppdrag nekas %s', async (sql, reason) => {
    await exec(protect)
    await exec('delete from public.admin_users where user_id=' + uuid(2, 2))
    await exec(`set local request.jwt.claims='{"sub":"${id(2,2)}","role":"authenticated"}'; set local role authenticated`)
    await expect(exec(sql)).rejects.toThrow(reason)
  })
  it('det strikta förstavalet kräver fortfarande plattformens superadmin', async () => {
    await exec(localOwner)
    await expect(exec(confirm())).rejects.toThrow('first_z03_access_denied')
  })
  it('privat utsedd bolagsägare får besluta endast i det egna bolaget', async () => {
    await exec(localOwner); await exec(tenantOnly)
    expect(await value('gridex_ediel_readiness.actor_is_super_admin_v1('+uuid(2)+')')).toBe(false)
    await exec('set local role authenticated')
    expect(await status()).toMatchObject({ bindingId: id(3) })
    await exec(confirm()); await exec(change(false))
    expect(await status()).toMatchObject({ pending: true,choice:{enabled:false} })
    await expect(value('public.gridex_first_z03_status_v1(' + uuid(1,2) + ')')).rejects.toThrow('first_z03_access_denied')
  })
  it.each(['switching.read','switching.write'])('förlorad %s stoppar vid nästa kontroll', async permission => {
    await exec(localOwner); await exec(tenantOnly); await exec(confirm())
    await exec(`update public.user_permissions set is_active=false where permission_key='${permission}'`)
    expect(await value(enabled)).toBe(false)
    await expect(exec(sign())).rejects.toThrow('first_z03_owner_consent_required')
  })
  it.each(['signed','active'])('teknisk uppdatering av historisk %s med okänd signeringstid', async previous => {
    await exec('alter table public.customer_contracts disable trigger first_z03_before_contract')
    await exec(`update public.customer_contracts set status='${previous}',signed_at=null`)
    await exec('alter table public.customer_contracts enable always trigger first_z03_before_contract')
    await exec('update public.customer_contracts set updated_at=clock_timestamp()')
    expect(await count('gridex_first_z03.decisions')).toBe(0)
    await expect(exec(sign())).rejects.toThrow('first_z03_owner_consent_required')
  })
  it('energitjänsters Z13-behörighet omfattas inte av leverantörsbytet', async () => {
    await exec("insert into public.energy_service_permissions(company_id,customer_id) values("+uuid(1)+","+uuid(4)+")")
    expect(await count('gridex_first_z03.decisions')).toBe(0)
    expect(await count('public.ediel_outbox')).toBe(0)
  })
})
