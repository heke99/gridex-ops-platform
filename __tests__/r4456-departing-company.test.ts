// r4456: NY.53, NY.58, B12, B13, B14, B15
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { CLIENT_A as A, CLIENT_B as B, GRIDEX, REGISTRAR, OUTSIDER, createNewBusinessDatabase, refusal, seed, uid } from './helpers/newBusinessGateDatabase'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { loadRetentionCatalogs } from './helpers/registeredSupplyBasisFixture'
import { applyForwardMigration } from './helpers/forwardMigration'

let db: PGlite
const companies = [A, B, GRIDEX]
const people = companies.map((company,i) => ({ company, actor: uid(710+i), customer: uid(720+i), client: uid(730+i) }))
const [a,b,own] = people
const ids: string[] = []
const relation = uid(61)
const ends = '2027-01-24T23:00:00Z' // Första måndagen efter sista dagen, svensk tid.
const at = (stamp: string) => vi.setSystemTime(new Date(stamp))
const rows = async <T>(sql: string, args: unknown[] = []) => (await db.query<T>(sql,args)).rows
const value = async <T>(sql: string, args: unknown[] = []) => (await rows<{v:T}>('select '+sql+' v',args))[0].v
// Återställ även misslyckade RPC-anrop innan nästa roll läser samma transaktion.
async function asRole<T>(role:'service_role'|'authenticated',run:()=>Promise<T>,sub?:string) {
  await db.exec('savepoint test_role')
  try {
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role,sub })])
    await db.exec(`set local role ${role}; set local row_security=on`)
    const result = await run()
    await db.exec('reset role; reset request.jwt.claims; release savepoint test_role')
    return result
  } catch (error) {
    await db.exec('rollback to savepoint test_role; release savepoint test_role')
    throw error
  }
}
const service = <T>(sql:string,args:unknown[]) => asRole('service_role',()=>value<T>(sql,args))
const handover = () => service<{can_complete:boolean;open_case_ids:string[]}>('gridex_current_agent_handover_v1($1,$2)', [A,relation])
const confirm = (ids: string[],actor=REGISTRAR) => service('gridex_complete_agent_handover_v2($1,$2,$3,$4)',[A,relation,actor,ids])
const followUp = (company=A,actor=REGISTRAR) => service('gridex_agent_handover_followup_v1($1,$2,$3)',[company,relation,actor])
const closeCompany = (actor = REGISTRAR) => service(
  "canonical_transition_tenant_lifecycle($1,'closed',0,'Prov av slutförd överlämning',$2,'synthetic-18-12')", [A,actor])
const createCase = (t:typeof a, key:string, actor=t.actor) => service<string>(
  "gridex_create_staff_support_case_v1($1,$2,$3,$4,'Prov',null,'support','normal',$5,'{}')#>>'{case,id}'",
  [t.company,t.customer,actor,t.client,key])
const history = (actor:string) => asRole('authenticated',()=>
  rows('select company_id,id,status from customer_cases order by company_id,id'),actor)
const operational = (company:string) => rows(`select allowed,reason_code from canonical_tenant_operation_decision($1,'api_client.execute')`,[company])
const clientState = () => rows('select company_id,status from integration_api_clients order by id')
const assignLastDay = () => service(`gridex_admin_close_agent_mandate_v1($1,$2,'2027-01-08','2027-01-24','Prov av överlämning',$3)`,[A,relation,REGISTRAR])

beforeAll(async()=>{
  at('2027-01-08T09:00:00Z')
  db = await createNewBusinessDatabase()
  await loadRetentionCatalogs(db)
  for(const name of ['20270110000000_agent_mandate','20270110001000_agent_notice','20270110003000_agent_handover_task',
    '20270110004000_current_handover','20270110010000_agent_handover','20270120542300_agent_handover_followup',
    '20270120170100_metering_archive_access','20270120170101_metering_archive_read']) await applyForwardMigration(db,name)
  await db.exec(addProductionConstraints(false))
  await seed(db,`
    insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
      where t.tgname='e035_process_after_write' on conflict do nothing;
    update auth.users set email_confirmed_at=now() where id='${REGISTRAR}';
    insert into permissions(key,name,is_active) values ('cases.write','Öppna ärenden',true) on conflict do nothing;
    ${people.map((t,i)=>`
      update companies set lifecycle_status='active' where id='${t.company}';
      insert into auth.users(id,email_confirmed_at) values ('${t.actor}',now());
      insert into user_profiles(id,user_status) values ('${t.actor}','active');
      insert into company_memberships(company_id,user_id,membership_role,role_key,status,is_active,accepted_at)
        values ('${t.company}','${t.actor}','company_admin','company_admin','active',true,now());
      insert into company_capabilities(company_id,capability_code,enabled,readiness_status) values ('${t.company}','api_sales',true,'ready');
      insert into integration_api_clients(id,company_id,name,key_prefix,secret_hash,scopes)
        values ('${t.client}','${t.company}','Lokalt prov','local-${i}','fixture',array['staff_cases.write']);
      insert into customers(id,company_id,customer_number) values ('${t.customer}','${t.company}','PROV${i}');
      insert into customer_portal_identities(company_id,customer_id,status,api_client_id)
        values ('${t.company}','${t.customer}','active','${t.client}');
      insert into customer_operation_jobs(company_id,customer_id,job_type,idempotency_key)
        values ('${t.company}','${t.customer}','supplier_switch','synthetic-${i}')`).join(';')}`)
  await db.exec('begin')
  await assignLastDay()
  await db.exec('commit')
  at('2027-01-24T22:59:59Z')
  await db.exec('begin')
  for (const t of people) ids.push(await createCase(t,'före'))
  expect(await handover()).toEqual({can_complete:false,open_case_ids:[ids[0]]})
  await expect(confirm([ids[0]])).rejects.toThrow('agent_handover_too_early')
  await db.exec('commit')
},240_000)
beforeEach(async()=>{ at(ends); await db.exec('begin') })
afterEach(async()=>{ await db.exec('rollback') })
afterAll(async()=>{ vi.useRealTimers(); await db?.close() })

it('prövar uppdragets sista sekund och gränsen samt överlämnar bara A:s öppna ärenden',async()=>{
  const active = await rows(`select r.company_id,gridex_ediel_responses.agent_at_receipt_v1(jsonb_build_object(
    'companyId',r.company_id,'environment',r.environment,'transportActorId',r.counterparty_actor_id,
    'transportEdielId',i.identifier_value,'facts',jsonb_build_object('transportRelation',to_jsonb(r)),
    'assignmentAt',$1::timestamptz-gap)) active
    from tenant_counterparty_relations r join platform_actor_identifiers i on i.actor_id=r.counterparty_actor_id and i.identifier_type='EdielId'
    cross join (values (interval '1 second'), (interval '0')) moments(gap)
    where r.company_id in ($2,$3) order by r.company_id,gap desc`,[ends,A,B])
  expect(active).toEqual([{company_id:A,active:true},{company_id:A,active:false},{company_id:B,active:true},{company_id:B,active:true}])
  expect(await handover()).toEqual({can_complete:true,open_case_ids:[ids[0]]})
})

it('bevarar historik, stoppar nya personalärenden när bolaget stängs och lämnar andra bolag orörda',async()=>{
  for (const [i,t] of people.entries()) expect(await history(t.actor)).toEqual([{company_id:t.company,id:ids[i],status:'open'}])
  expect(await history(OUTSIDER)).toEqual([])
  expect(await handover()).toEqual({can_complete:true,open_case_ids:[ids[0]]})
  expect((await refusal(db,()=>confirm([])))?.message).toContain('changed')
  await confirm([ids[0]])
  expect(await operational(A)).toMatchObject([{allowed:true}])
  expect((await refusal(db,()=>closeCompany(a.actor)))?.code).toBe('42501')
  expect(await closeCompany()).toMatchObject({changed:true,status:'closed',company_id:A})
  expect(await operational(A)).toEqual([{allowed:false,reason_code:'tenant_closed'}])
  expect(await history(a.actor)).toEqual([])
  expect(await history(OUTSIDER)).toEqual([])
  expect(await rows('select company_id,status from customer_portal_identities order by company_id')).toEqual([
    {company_id:GRIDEX,status:'active'},{company_id:A,status:'disabled'},{company_id:B,status:'active'},
  ])
  expect(await rows('select company_id,status from customer_operation_jobs order by company_id')).toEqual([
    {company_id:GRIDEX,status:'queued'},{company_id:A,status:'cancelled'},{company_id:B,status:'queued'},
  ])
  expect(await closeCompany()).toMatchObject({status:'closed',company_id:A,idempotent_replay:true})
  expect(await rows("select company_id from canonical_audit_events where event_type='TENANT_LIFECYCLE_CHANGED'")).toEqual([{company_id:A}])
  expect((await refusal(db,()=>createCase(a,'efter')))?.code).toBe('42501')
  expect(await clientState()).toEqual(people.map(t=>({company_id:t.company,status:t===a?'revoked':'active'})))
  for(const other of [b,own]) {
    expect(await operational(other.company)).toMatchObject([{allowed:true}])
    expect((await refusal(db,()=>createCase(other,'fel bolag',a.actor)))?.code).toBe('42501')
    expect(await createCase(other,'efter')).toBeTruthy()
    expect(await history(other.actor)).toMatchObject([{company_id:other.company},{company_id:other.company}])
  }
  const retained = await history(REGISTRAR)
  expect(retained).toHaveLength(5)
  expect(retained).toContainEqual({company_id:A,id:ids[0],status:'open'})
  expect(await rows('select id,status from customer_cases where company_id=$1',[A])).toEqual([{id:ids[0],status:'open'}])
  expect(await rows('select open_case_ids,status from ediel_agent_handover_tasks')).toEqual([{open_case_ids:[ids[0]],status:'done'}])
},60_000)

it('lämnar bolagets åtkomst orörd när öppna avtal hindrar stängningen',async()=>{
  await seed(db,`insert into customer_contracts(company_id,customer_id,status) values ('${A}','${a.customer}','active')`)
  expect(await closeCompany()).toMatchObject({changed:false,code:'tenant_closure_blocked',blocking_reasons:[{code:'tenant_has_active_customer_contracts'}]})
  expect(await clientState()).toEqual(people.map(t=>({company_id:t.company,status:'active'})))
  expect(await handover()).toEqual({can_complete:true,open_case_ids:[ids[0]]})
  expect(await rows("select id from canonical_audit_events where event_type='TENANT_LIFECYCLE_CHANGED'")).toEqual([])
})

it('behåller väntande mätvärdesfrågor i uppföljningen över både överlämning och bolagsavslut',async()=>{
  await seed(db,people.map((t,i)=>`
    insert into grid_owner_data_requests(id,company_id,customer_id,request_scope,status,sent_at)
      values ('${uid(740+i)}','${t.company}','${t.customer}','meter_values','sent','2027-01-24T21:00:00Z');
    insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,status,message_sent_at,grid_owner_data_request_id)
      values ('${uid(750+i)}','${t.company}','production','outbound','UTILTS','E73','sent','2027-01-24T21:00:00Z','${uid(740+i)}')
    `).join(';'))
  expect((await refusal(db,()=>confirm([ids[0]],a.actor)))?.message).toContain('forbidden')
  expect(await followUp(B)).toBeNull()
  expect(await followUp()).toMatchObject({readingRequests:1})
  await confirm([ids[0]])
  expect(await closeCompany()).toMatchObject({changed:true,status:'closed',company_id:A})
  expect(await followUp()).toMatchObject({readingRequests:1})
  expect((await refusal(db,()=>followUp(A,a.actor)))?.code).toBe('42501')
  expect(await rows('select company_id,status from grid_owner_data_requests order by id'))
    .toEqual(people.map(t=>({company_id:t.company,status:'sent'})))
})

it('låter det aktiva bolaget öppna egna ärenden efter att ombudsuppdraget har upphört',async()=>{
  const created = await createCase(a,'efter')
  expect(created).toBeTruthy()
  expect(await history(a.actor)).toEqual([ids[0],created].sort().map(id=>({company_id:A,id,status:'open'})))
  expect((await refusal(db,()=>confirm([ids[0]])))?.message).toContain('changed')
  expect(await handover()).toEqual({can_complete:true,open_case_ids:[ids[0],created].sort()})
  expect(await rows('select lifecycle_status from companies where id=$1',[A])).toEqual([{lifecycle_status:'active'}])
})

it('provar det tidigare personliga arkivbeslutet före och efter stängning',async()=>{
  const owner=uid(761),reader=uid(762),permission=uid(763),site=uid(764),point=uid(765),message=uid(766)
  const raw=uid(767),normal=uid(768),source=uid(769),facility='735999000000000001'
  const start='2027-01-02T10:00:00Z',end='2027-01-02T10:15:00Z'
  await seed(db,`
    ${[owner,reader].map(user=>`
      insert into auth.users(id,email_confirmed_at) values ('${user}',now());
      insert into user_profiles(id,user_status) values ('${user}','active');
      insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
        values ('${A}','${user}','${user===owner?'owner':'member'}','active',true,now())`).join(';')};
    insert into metering_points(id,company_id,customer_id,site_id,metering_point_id)
      values ('${point}','${A}','${a.customer}','${uid(770)}','${facility}');
    insert into metering_permissions(id,company_id,customer_id,status) values ('${permission}','${A}','${a.customer}','ended');
    insert into metering_permission_sites(id,company_id,metering_permission_id,customer_id,metering_point_id,facility_id,status,start_at,end_at)
      values ('${site}','${A}','${permission}','${a.customer}','${point}','${facility}','ended','2026-12-01','2027-01-10');
    insert into gridex_ediel_ack_replay.metering_permission_limits(company_id,permission_id,permission_site_id,facility_id,history_delivered)
      values ('${A}','${permission}','${site}','${facility}',false);
    insert into gridex_ediel_ack_replay.metering_permission_data_locks(company_id,permission_id,permission_site_id,facility_id,reason,locked_from)
      values ('${A}','${permission}','${site}','${facility}','z15v',now());
    insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,application_reference,status)
      values ('${message}','${A}','production','inbound','UTILTS','E66','23-DGI-E66-S','received');
    insert into customer_data_purge_policies(company_id,category,retention_months,basis,source)
      values ('${A}','metering_values_other',36,'end_of_metering_calendar_year','Prov');
    insert into metering_values(id,company_id,customer_id,metering_point_id,source_message_id,read_at,period_start,period_end,quantity_kwh)
      values ('${raw}','${A}','${a.customer}','${point}','${message}',now(),'${start}','${end}',12.345);
    insert into normalized_metering_values(id,company_id,customer_id,metering_point_id,facility_id,period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id)
      values ('${normal}','${A}','${a.customer}','${point}','${facility}','${start}','${end}',12.345,'ediel_utilts','${message}','${raw}');
    insert into metering_value_sources(id,company_id,metering_value_id,normalized_metering_value_id,source_ediel_message_id)
      values ('${source}','${A}','${raw}','${normal}','${message}');
    insert into gridex_ediel_ack_replay.metering_value_permission_links(company_id,source_id,metering_value_id,normalized_metering_value_id,permission_id,permission_site_id,facility_id)
      values ('${A}','${source}','${raw}','${normal}','${permission}','${site}','${facility}')`)
  const archive = (actor:string) => asRole('authenticated',()=>value(
    "gridex_read_metering_archive_v1($1,$2,$3,'2027-01-02','2027-01-02','Prov av överlämning')",[A,permission,site]),actor)
  await asRole('authenticated',()=>value('gridex_set_metering_archive_access_v1($1,$2,true)',[A,reader]),owner)
  const expected = {companyId:A,rows:[{kwh:'12.345'}]}
  expect(await archive(reader)).toMatchObject(expected)
  expect((await refusal(db,()=>archive(a.actor)))?.code).toBe('42501')
  expect((await refusal(db,()=>archive(b.actor)))?.code).toBe('42501')
  expect(await closeCompany()).toMatchObject({changed:true,status:'closed',company_id:A})
  // Ett befintligt beslut finns kvar. Nuvarande arkivfunktion kräver även ett aktivt bolag.
  for (const actor of [reader,REGISTRAR,a.actor,b.actor]) {
    expect(await refusal(db,()=>archive(actor))).toMatchObject({code:'42501',message:'metering_archive_forbidden'})
  }
  expect(await rows('select user_id,enabled from gridex_ediel_ack_replay.metering_archive_decisions where company_id=$1',[A]))
    .toEqual([{user_id:reader,enabled:true}])
  expect(await rows('select actor_user_id,value_count from gridex_ediel_ack_replay.metering_archive_reads where company_id=$1',[A]))
    .toEqual([{actor_user_id:reader,value_count:1}])
})
