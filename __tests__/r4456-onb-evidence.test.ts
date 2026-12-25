// r4456: NY.53
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { A, B, approvedBrp, call, createRegisteredSupplyDatabase, GRID, OTHER_GRID, must, registerBrp, reviewBrp, stockholmDay } from './helpers/registeredSupplyBasisFixture'
import { GRIDEX, GRIDEX_ACTOR, PLATFORM_ADMIN, uid } from './helpers/newBusinessGateDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

let db: PGlite
const scope = (company = A.company, relation = uid(61)) => ({ p_company_id: company, p_relation_id: relation })
const read = (company = A.company, relation = uid(61)) => call<{gaps:string[]}>(db, 'service_role', 'gridex_admin_agent_evidence_v1', scope(company, relation))
const save = (p_evidence: Record<string, unknown>, actor = PLATFORM_ADMIN) => call<{gaps:string[]}>(db, 'service_role', 'gridex_admin_set_agent_evidence_v1',
  { ...scope(), p_actor_user_id: actor, p_evidence })
const shared = { agent_edi_reference: 'ombud', agent_edi_signed_on: stockholmDay(-31), svk_approval_reference: 'beslut', svk_approved_on: stockholmDay(-30) }
const local = { assignment_reference: 'uppdrag A', assignment_signed_on: stockholmDay(-21), processing_signed_on: stockholmDay(-21), notice_reference: 'anmälan A' }

beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  await db.exec('set check_function_bodies = on')
  for (const migration of ['20270110000000_agent_mandate','20270110001000_agent_notice','20270110002000_agent_evidence','20270110040000_expected_areas','20270120543100_agent_activation']) {
    await applyForwardMigration(db, migration)
  }
  await db.exec(`set session_replication_role = replica;
    insert into auth.users(id) values ('${PLATFORM_ADMIN}');
    insert into user_profiles(id,user_status) values ('${PLATFORM_ADMIN}','active');
    insert into admin_users(user_id,role,is_active) values ('${PLATFORM_ADMIN}','platform_admin',true);
    insert into companies(id,name,status,is_active) values ('${GRIDEX}','Egen handel','active',true);
    insert into platform_market_actors(id,name,status,match_status) values ('${GRIDEX_ACTOR}','Ombud','active','verified');
    update metering_points set is_test_data=true where company_id in ('${A.company}','${B.company}');
    ${[A,B].map((t,n) => `insert into tenant_counterparty_relations(id, company_id, environment, counterparty_actor_id, relation_type, valid_from, mandate_roles,
      mandate_functions, mandate_scope, processing_reference, edi_agreement_reference, edi_agreement_signed_on, agent_start_notice_on)
      values ('${uid(61+n)}','${t.company}','test','${GRIDEX_ACTOR}','ediel_transport_agent',public.gridex_withdrawal_business_day_end_v1(now()+interval '20 days'),array['electricity_supplier'],
      'Registrera byten','Elhandel','PUB','EDI','${stockholmDay(-21)}','${stockholmDay(-2)}')`).join(';')};
    set session_replication_role = origin`)
}, 300000)
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

async function selectAreas() {
  await must(call(db,'service_role','gridex_admin_set_supplier_areas_v1',{
    p_company_id:A.company,p_environment:'test',p_actor_user_id:PLATFORM_ADMIN,p_codes:[GRID.area,OTHER_GRID.area],
  }))
}
async function approveAreas() {
  for (const direction of ['consumption','production']) {
    await approvedBrp(db,A,{ direction })
    await approvedBrp(db,A,{ gridAreaCode:OTHER_GRID.area,dsoEdielId:OTHER_GRID.ediel,direction })
  }
}

it('delar bara ombudets bevis, aldrig bolagsbevis', async () => {
  expect(await must(save({ ...shared, ...local }))).toMatchObject({ ...shared, ...local })
  expect(await must(read(B.company,uid(62)))).toMatchObject({ ...shared, assignment_reference:null, notice_reference:null, processing_signed_on:null })
  expect((await read(B.company)).error?.message).toBe('agent_mandate_not_found')
  expect((await read(GRIDEX)).error?.message).toBe('agent_mandate_not_found')
  expect((await save(shared,A.registrar)).error?.code).toBe('42501')
  expect((await call(db,'anon','gridex_admin_agent_evidence_v1',scope())).error?.code).toBe('42501')
  expect((await save({ ...local, p_company_id:B.company })).error?.message).toBe('agent_evidence_invalid')
})

it('kräver godkännande för varje område och riktning hos rätt bolag', async () => {
  await selectAreas()
  await approvedBrp(db,B,{ direction:'production' })
  await approvedBrp(db,A)
  const pending = await must(registerBrp(db,A,{ direction:'production' }))
  expect((await must(save({ ...shared, ...local }))).gaps).toEqual([expect.stringContaining(GRID.area)])
  await must(reviewBrp(db,A,pending))
  expect((await must(read())).gaps).toEqual([])
  await approvedBrp(db,A,{ gridAreaCode:OTHER_GRID.area,dsoEdielId:OTHER_GRID.ediel })
  expect((await must(read())).gaps).toEqual([expect.stringContaining(OTHER_GRID.area)])
  await approvedBrp(db,A,{ gridAreaCode:OTHER_GRID.area,dsoEdielId:OTHER_GRID.ediel,direction:'production' })
  expect((await must(read())).gaps).toEqual([])
  await expect(db.query('update tenant_counterparty_relations set is_enabled=true where company_id=$1',[A.company])).rejects.toThrow('agent_activation_requires_rpc')
})

it('stoppar när underlag saknas eller datumet inte har passerat', async () => {
  await selectAreas()
  await approveAreas()
  expect((await save({ processing_signed_on:stockholmDay(3) })).error?.message).toBe('agent_evidence_invalid')
  expect((await must(read())).gaps.length).toBeGreaterThan(2)
  await expect(db.query('update tenant_counterparty_relations set is_enabled=true where company_id=$1',[A.company])).rejects.toThrow('agent_evidence_incomplete')
})
