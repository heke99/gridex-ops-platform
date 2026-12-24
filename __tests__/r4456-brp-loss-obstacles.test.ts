// r4456: B01, J05
// ediel-rule: BRP-BORTFALL-FRIST
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { A, B, call, createRegisteredSupplyDatabase, must } from './helpers/registeredSupplyBasisFixture'
import { applyForwardMigration } from './helpers/forwardMigration'
import { addProductionConstraints, productionForm } from './helpers/r443ProductionForm'
import { GRIDEX, REGISTRAR, refusal, seed, uid } from './helpers/newBusinessGateDatabase'

let db: PGlite
const registered = '2027-07-01T10:00:00+02:00'
const due = '2027-07-15T23:59:59+02:00'
const actor = {p_company_id:A.company,p_actor_user_id:A.registrar}
const notice = { ...actor,p_environment:'test',p_metering_point_id:A.point,p_notified_at:registered,
  p_source_reference:'Nätföretagets besked 1',p_source_sha256:'a'.repeat(64),p_due_at:due,p_rule_id:'BRP-BORTFALL-FRIST',
  p_edition_hash:'b'.repeat(64),p_period_mode:'aktiv' }
const obstacle = {p_reason:'waiver',p_occurred_at:'2027-07-02T12:00:00+02:00',p_evidence_reference:'Dokumenterat hinder 1'}
type Result = {status:string;lossId:string;obstacleReason:string|null;dueAt:string|null}
const register = (patch = {}) => call<Result>(db,'service_role','ediel_register_brp_loss_v2',{...notice,...obstacle,...patch})
const original = () => must(call<Result>(db,'service_role','ediel_register_brp_loss_v1',notice))
const interrupt = (id: string, patch = {}) => call<Result>(db,'service_role','ediel_interrupt_brp_loss_v1',
  {...actor,p_loss_id:id,...obstacle,...patch})
const candidates = async () => (await db.query('select id from gridex_brp_loss_watch_candidates_v1(100)')).rows
const exemption = async () => (await db.query<{reason:string|null}>(`select gridex_brp_changes.notice_exemption_v1(
  $1,'test',$2,null,null,'2027-07-04T10:00Z','2027-07-03T08:00Z') reason`,[A.company,A.point])).rows[0].reason
const outcome = (id:string, restored:boolean) => must(call<string>(db,'service_role','gridex_record_brp_loss_outcome_v1',{
  p_company_id:A.company,p_loss_id:id,p_outcome:restored?'restored':'overdue',p_checked_at:'2027-07-16T10:00Z',
  p_restored_at:restored?'2027-07-04T10:00Z':null,p_restored_event_id:restored?uid(77):null,p_edition_hash:notice.p_edition_hash,
}))
beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  await db.exec('set check_function_bodies=on;set row_security=on')
  await db.exec(addProductionConstraints(false))
  for (const check of productionForm.checks.filter(row => row.table==='public.customer_operation_tasks')) {
    await db.exec(`alter table ${check.table} drop constraint if exists ${check.name},
      add constraint ${check.name} ${check.production}`)
  }
  await applyForwardMigration(db,'20270110150000_brp_loss_obstacles.sql')
},300000)
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

it.each(['liquidation','payments_suspended','bankruptcy','waiver'])('hinder redan vid första beskedet: %s', async reason => {
  const patch = {p_reason:reason,p_occurred_at:'2027-06-30T12:00:00+02:00'}
  const result = await must(register(patch))
  expect(result).toMatchObject({status:'registered',obstacleReason:reason,dueAt:null})
  expect(await must(register(patch))).toEqual({...result,status:'existing'})
  expect(await candidates()).toEqual([])
  expect(await exemption()).toBeNull()
  const row = (await db.query('select * from ediel_brp_loss_notices where id=$1',[result.lossId])).rows[0]
  expect(row).toMatchObject({status:'interrupted',obstacle_reason:reason,obstacle_reference:obstacle.p_evidence_reference,
    obstacle_by:A.registrar,restored_at:null,restored_event_id:null,restored_effective_from:null})
  const tasks = await db.query("select task_type,status,priority,description from customer_operation_tasks where metadata->>'sourceId'=$1 and status='open'",[result.lossId])
  expect(tasks.rows).toEqual([{task_type:'ediel_brp_loss_obstacle',status:'open',priority:'critical',
    description:'Kontrollera anmälan, nätområde och berörda parter omgående. Dokumentera besked och mottagning för anläggningen.'}])
  const logs = await db.query("select actor_user_id,new_status from audit_logs where entity_id=$1 and action='ediel_brp_loss_interrupted'",[result.lossId])
  expect(logs.rows).toEqual([{actor_user_id:A.registrar,new_status:'interrupted'}])
})

it('avbruten frist ger inte längre undantag, bevakning eller återställning via äldre anrop',async () => {
  const {lossId} = await original()
  expect(await candidates()).toEqual([{id:lossId}])
  expect(await exemption()).toBe('brp_loss_restoration')
  expect(await must(interrupt(lossId))).toMatchObject({status:'interrupted',lossId,dueAt:null})
  expect(await must(interrupt(lossId))).toMatchObject({status:'existing',lossId})
  expect((await interrupt(lossId,{p_reason:'bankruptcy'})).error?.message).toBe('brp_loss_obstacle_conflict')
  expect(await candidates()).toEqual([])
  expect(await exemption()).toBeNull()
  expect(await outcome(lossId,true)).toBe('skipped')
  expect(await outcome(lossId,false)).toBe('skipped')
  expect((await refusal(db,()=>db.query("update ediel_brp_loss_notices set status='open' where id=$1",[lossId])))?.code).toBe('23514')
})

it('ogiltigt hinder lämnar varken besked, uppgift eller avbrott',async () => {
  for (const patch of [{p_reason:'other'},{p_occurred_at:null},{p_occurred_at:'infinity'},
    {p_occurred_at:'2027-08-01T00:00Z'},{p_evidence_reference:'  '},{p_reason:null}])
    expect((await register(patch)).error?.message).toBe('brp_loss_obstacle_invalid')
  expect((await db.query('select id from ediel_brp_loss_notices')).rows).toEqual([])
  expect((await db.query("select id from customer_operation_tasks where task_type like 'ediel_brp_loss%'")).rows).toEqual([])
})

it('binder handläggare och anläggning till bolaget', async () => {
  expect((await register({p_metering_point_id:B.point})).error?.code).toBe('42501')
  const {lossId} = await original()
  expect((await interrupt(lossId,{p_actor_user_id:B.registrar})).error?.code).toBe('42501')
  expect((await interrupt(lossId,{p_actor_user_id:B.registrar,p_company_id:B.company})).error?.message).toBe('brp_loss_not_open')
  expect((await call(db,{user:A.registrar},'ediel_interrupt_brp_loss_v1',{...actor,p_loss_id:lossId,...obstacle})).error?.code).toBe('42501')
  expect(await candidates()).toEqual([{id:lossId}])
})

it('utan hinder gäller ordinarie kvittenskrav och passerad frist kan inte avbrytas i efterhand',async () => {
  const {lossId} = await must(register({p_reason:null,p_occurred_at:null,p_evidence_reference:null}))
  expect(await exemption()).toBe('brp_loss_restoration')
  await expect(outcome(lossId,true)).rejects.toThrow('brp_loss_restoration_event_mismatch')
  expect(await outcome(lossId,false)).toBe('updated')
  expect((await interrupt(lossId)).error?.message).toBe('brp_loss_not_open')
})

it('ett framtida hinder kan inte avbryta en frist i produktion',async () => {
  const future = {p_environment:'production',p_notified_at:'2999-07-01T10:00Z',p_due_at:'2999-07-15T10:00Z',
    p_occurred_at:'2999-07-02T10:00Z'}
  expect((await register(future)).error?.message).toBe('brp_loss_obstacle_invalid')
  expect(await candidates()).toEqual([])
})

it('hinder för egen handel 21660 påverkar inte bolag A eller B',async () => {
  const customer = uid(61), site = uid(62), point = uid(63)
  await seed(db,`
    insert into auth.users(id,email_confirmed_at) values ('${REGISTRAR}',now());
    insert into user_profiles(id,user_status) values ('${REGISTRAR}','active');
    insert into companies(id,name,status,is_active,test_ediel_id) values ('${GRIDEX}','Egen handel','active',true,'21660');
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
      values ('${GRIDEX}','${REGISTRAR}','admin','active',true,now());
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select '${REGISTRAR}','${GRIDEX}',p.id,p.key,'allow','active',true from permissions p where p.key='communication.write';
    insert into customers(id,company_id,customer_type,full_name) values ('${customer}','${GRIDEX}','private','Testkund');
    insert into customer_sites(id,company_id,customer_id) values ('${site}','${GRIDEX}','${customer}');
    insert into metering_points(id,company_id,customer_id,site_id,metering_point_id)
      values ('${point}','${GRIDEX}','${customer}','${site}','735999888000000031')`)
  const a = await original()
  const b = await must(call<Result>(db,'service_role','ediel_register_brp_loss_v1',
    {...notice,p_company_id:B.company,p_actor_user_id:B.registrar,p_metering_point_id:B.point}))
  const own = {p_actor_user_id:REGISTRAR,p_company_id:GRIDEX,p_metering_point_id:point}
  const {lossId} = await must(register(own))
  expect((await interrupt(lossId)).error?.message).toBe('brp_loss_not_open')
  expect(await candidates()).toEqual(expect.arrayContaining([{id:a.lossId},{id:b.lossId}]))
  expect(await candidates()).toHaveLength(2)
  expect(await exemption()).toBe('brp_loss_restoration')
})
