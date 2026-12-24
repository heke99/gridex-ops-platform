// r4456: NY.53, NY.61, PB.03, PB.06
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { A, B, GRID, OTHER_GRID, approvedBrp, createRegisteredSupplyDatabase, revokeBrp } from './helpers/registeredSupplyBasisFixture'

let db: PGlite
const production = { environment: 'production', direction: 'production', validFrom:'2027-01-01', validThrough:'2027-01-05' }
const first = '2027-01-01', last = '2027-01-05'
const days = [first,'2027-01-02','2027-01-03','2027-01-04',last]

beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  for (const migration of [
    '20261229000000_ediel_production_direction_and_consumption_link','20261229100000_ediel_production_company_settings',
    '20261229400000_ediel_customer_vat_status','20270120390000_production_compensation',
    '20270120390001_production_term_notice','20270120390002_production_term_selection','20270120390003_production_daily_mandate',
    '20270120390004_production_vat_delivery_order','20270120390005_production_daily_registration',
  ]) await applyForwardMigration(db,migration)
}, 180_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec('begin; set local session_replication_role=replica')
  for (const t of [A,B]) {
    for (const table of ['tenant_actor_identifiers','tenant_actor_roles','tenant_ediel_profiles']) {
      await db.query(`update public.${table} set environment='production',valid_from='2027-01-01 00:00+01',
        valid_to='2027-01-06 00:00+01' where company_id=$1`,[t.company])
    }
    await db.query("update metering_points set product_direction='production',price_area_code='SE3' where company_id=$1 and id=$2",[t.company,t.point])
    await db.query(`insert into customer_supply_periods(company_id,customer_id,metering_point_id,start_date,end_date,source_process)
      values($1,$2,$3,$4,$5,'production_receipt_obligation')`,[t.company,t.customer,t.point,first,last])
  }
  await db.exec('set local session_replication_role=origin')
})
afterEach(async () => { await db.exec('rollback') })

async function agent(day: number) {
  await db.exec('set local session_replication_role=replica')
  const [{ id }] = (await db.query<{ id: string }>(`insert into tenant_counterparty_relations(
      company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from,valid_to)
    values ($1,'production',gen_random_uuid(),'ediel_transport_agent',true,$2,$3) returning id`,
  [A.company,days[day-1]+' 00:00+01',days[day]+' 00:00+01'])).rows
  await db.exec('set local session_replication_role=origin')
  return id
}

async function coverage(company = A.company) {
  const [row] = (await db.query<{ basis: { isAgent: boolean, agentCoverage: Record<string,string|null> } }>(
    "select gridex_production_settings.compensation_inputs_v1($1,'2027-01',null) basis",[company])).rows
  return { isAgent: row.basis.isAgent, coverage: days.map(day => row.basis.agentCoverage[day]) }
}

it('uses own registration before, between and after agent days, without borrowing another company’s BRP', async () => {
  const second = await agent(2), fourth = await agent(4)
  const approved = await approvedBrp(db,A,production)
  expect(await coverage()).toEqual({isAgent:true,coverage:['own',second,'own',fourth,'own']})
  expect((await coverage(B.company)).coverage).toEqual(days.map(() => null))
  await revokeBrp(db,A,approved.registrationId)
  expect((await coverage()).coverage).toEqual([null,second,null,fourth,null])
})

it('requires a valid production BRP for the point on the delivery day even with no agent history', async () => {
  await approvedBrp(db,A,{ ...production,direction:'consumption' })
  expect((await coverage()).coverage).toEqual(days.map(() => null))
  await approvedBrp(db,A,{ ...production,validThrough:'2027-01-03' })
  expect((await coverage()).coverage).toEqual(['own','own','own',null,null])
  await db.exec('set local session_replication_role=replica')
  await db.query("update metering_points set grid_owner_ediel_id='99999' where id=$1",[A.point])
  expect((await coverage()).coverage).toEqual(days.map(() => null))
})

it('uses historical supplier role and identifier on the same actor for the entire day', async () => {
  await approvedBrp(db,A,production)
  expect(await coverage()).toEqual({isAgent:false,coverage:days.map(() => 'own')})
  await db.exec('set local session_replication_role=replica')
  await db.query("update tenant_actor_identifiers set valid_from='2027-01-01 12:00+01' where company_id=$1",[A.company])
  await db.query("update tenant_actor_roles set valid_to='2027-01-05 00:00+01' where company_id=$1",[A.company])
  expect((await coverage()).coverage).toEqual([null,'own','own','own',null])
  await db.query('update tenant_actor_roles set actor_id=$1 where company_id=$2',[B.legalActor,A.company])
  expect((await coverage()).coverage).toEqual(days.map(() => null))
})

it('never fills an ambiguous appointment with own authority', async () => {
  await approvedBrp(db,A,production)
  await agent(2)
  await agent(2)
  expect((await coverage()).coverage).toEqual(['own',null,'own','own','own'])
})

it('checks ambiguity in the network register on the delivery date', async () => {
  await approvedBrp(db,A,production)
  // The competing identifier is valid on one delivery day only. Neither
  // the approved actor nor the registration snapshot is modified.
  await db.exec('set local session_replication_role=replica')
  await db.query(`insert into public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified,valid_from,valid_to)
    values ($1,'ediel_id',$2,true,'2027-01-03','2027-01-03')`,[OTHER_GRID.actor,GRID.ediel])
  expect((await coverage()).coverage).toEqual(['own','own',null,'own','own'])
})
