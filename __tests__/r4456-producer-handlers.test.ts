// r4456: B.Q20
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { A, B, call, createRegisteredSupplyDatabase, must, type Tenant } from './helpers/registeredSupplyBasisFixture'
import { GRIDEX, seed, uid } from './helpers/newBusinessGateDatabase'
import { callRpc } from './helpers/ruleReviewDb'
import { applyForwardMigration } from './helpers/forwardMigration'

let db: PGlite
let mandate: string
const existing = uid(80)
const own = uid(81)
type View = {users:{id:string,name:string}[],assignments:{mandateId:string,handlers:string[]}[],alerts:{mandateId:string,reviewId:string,status:string}[]}
const read = (user:string,company=A.company) => call<View>(db,{user},'gridex_producer_handlers_v1',{p_company_id:company})
const set = (handlers:string[],actor=A.registrar,id=mandate) => callRpc(db,'gridex_set_producer_handlers_v1',{
  p_company_id:A.company,p_actor_user_id:actor,p_mandate_id:id,p_handlers:handlers,
})
const register = (t:Tenant) => must(call<{id:string}>(db,'service_role','gridex_producer_mandate_register_v1',{
  p_company_id:t.company,p_actor_user_id:t.registrar,p_input:{
    environment:'test',producerCustomerId:t.customer,meteringPointId:t.point,operations:['start','end'],
    scopeDescription:'Provuppdrag',documentReference:'Underlag',validFrom:'2026-01-01',
  },
}))
const review = (subjectType:string,status:string,id=mandate) => must(call<{id:string}>(db,'service_role','gridex_ediel_rule_review_record_v1',{
  p_company_id:A.company,p_actor_user_id:A.registrar,p_review:{
    environment:'test',ruleId:'B.Q20',subjectType,subjectKey:subjectType+'-'+id,meteringPointId:A.point,status,
    inputRefs:{mandateId:id},outcome:{canSend:false},lockedFacts:{mandateId:id},ruleEdition:'Prov',responsibleUserId:A.reviewer,
  },
}))

beforeAll(async()=>{
  db=await createRegisteredSupplyDatabase()
  await db.exec('set check_function_bodies=on; set row_security=on; grant usage on schema auth to authenticated')
  await seed(db,`
    insert into companies(id,name,status,is_active) values ('${GRIDEX}','Egen handel','active',true);
    insert into auth.users(id,email_confirmed_at) values ('${own}',now());
    insert into user_profiles(id,user_status) values ('${own}','active');
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
      values ('${GRIDEX}','${own}','admin','active',true,now());
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select '${own}','${GRIDEX}',p.id,p.key,'allow','active',true from permissions p where p.key in ('metering.read','metering.write');
    update customers set customer_type='business',org_number='5560000001' where company_id in ('${A.company}','${B.company}');
    update metering_points set product_direction='production' where company_id in ('${A.company}','${B.company}');
    insert into ediel_producer_mandates(id,company_id,environment,producer_customer_id,metering_point_id,operations,
      scope_description,document_reference,valid_from,recorded_by)
      values ('${existing}','${B.company}','test','${B.customer}','${B.point}',array['end'],'Provuppdrag','B','2026-01-01','${B.registrar}');
  `)
  await applyForwardMigration(db, '20270110100000_producer_handlers')
},300000)
beforeEach(async()=>{ await db.exec('begin'); mandate=(await register(A)).id })
afterEach(async()=>{ await db.exec('rollback') })
afterAll(async()=>{ await db?.close() })

it('registrerat och befintligt mandat får registreraren, varje bolag läser sitt',async()=>{
  expect((await must(read(A.registrar))).users.map(u=>u.id).sort()).toEqual([A.registrar,A.reviewer].sort())
  expect((await must(read(A.registrar))).assignments).toEqual([{mandateId:mandate,handlers:[A.registrar]}])
  expect((await must(read(B.registrar,B.company))).assignments).toEqual([{mandateId:existing,handlers:[B.registrar]}])
  expect((await must(read(own,GRIDEX))).assignments).toEqual([])
  for (const actor of [B.registrar,own]) expect((await read(actor)).error?.code).toBe('42501')
})

it('båda ser prövning och bevakning, ingen ändring av huvudansvarig',async()=>{
  await review('producer_application','action_required')
  await review('producer_mandate_end','watch')
  await review('producer_application','late',existing)
  expect((await must(read(A.reviewer))).alerts).toEqual([])
  expect((await set([A.reviewer,A.registrar])).error).toBeNull()
  for (const actor of [A.registrar,A.reviewer]) {
    const alerts = (await must(read(actor))).alerts
    expect(alerts.map(a=>a.status).sort()).toEqual(['action_required','watch'])
    expect(alerts.every(a=>a.mandateId===mandate)).toBe(true)
  }
  expect((await set([A.registrar])).error).toBeNull()
  expect((await must(read(A.reviewer))).alerts).toEqual([])
  expect((await db.query('select distinct responsible_user_id from ediel_rule_reviews where company_id=$1',[A.company])).rows)
    .toEqual([{responsible_user_id:A.reviewer}])
})

it('nekar tom eller obehörig ändring utan att förlora den sista handläggaren',async()=>{
  expect((await set([])).error?.message).toBe('producer_mandate_handlers_required')
  for (const foreign of [B.registrar,own]) {
    expect((await set([A.reviewer,foreign])).error?.message).toBe('producer_mandate_handler_forbidden')
    expect((await set([A.reviewer],foreign)).error?.code).toBe('42501')
  }
  expect((await set([A.registrar],A.registrar,existing)).error?.message).toBe('producer_mandate_not_found')
  expect((await must(read(A.registrar))).assignments[0].handlers).toEqual([A.registrar])
  expect((await set([A.reviewer])).error).toBeNull()
  expect((await must(read(A.reviewer))).assignments[0].handlers).toEqual([A.reviewer])
  expect((await db.query("select actor_user_id from audit_logs where company_id=$1 and entity_id=$2 and action='ediel_producer_mandate.handlers_changed'",[A.company,mandate])).rows)
    .toEqual([{actor_user_id:A.registrar}])
})
