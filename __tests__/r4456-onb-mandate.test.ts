// r4456: NY.53, NY.58
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { A as tenant, BRP, OTHER_GRID, approvedBrp } from './helpers/registeredSupplyBasisFixture'
import { createNewBusinessDatabase, APPROVER, seed } from './helpers/newBusinessGateDatabase'
import { CLIENT_A as A, CLIENT_B as B, GRIDEX, GRIDEX_ACTOR, REGISTRAR, approveFully, decide, refusal, setGate, uid } from './helpers/newBusinessGateDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

let db: PGlite
beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await db.exec('set check_function_bodies = on')
  for (const migration of ['20270110000000_agent_mandate','20270110001000_agent_notice','20270110002000_agent_evidence',
    '20270110010000_agent_handover','20270110040000_expected_areas']) await applyForwardMigration(db, migration)
}, 180000)
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

const save = (company: string, end: string | null = null) => db.query(
  'select gridex_admin_set_agent_mandate_v1($1,$2,$3,$4,$5,$6)',
  [company, uid(61), 'PUB-A', 'Leverantörsbyten', end, REGISTRAR])
const change = (enabled: boolean) => db.query('select gridex_admin_set_ediel_transport_agent_status_v1($1,$2,$3,$4,$5)', [A,uid(61),enabled,'Prov',REGISTRAR])

const close = (company: string, lastDay: string, notice: string) => db.query(
  "select gridex_admin_close_agent_mandate_v1($1,$2,$3,$4,'Överlämnat i provet',$5)",
  [company,uid(61),notice,lastDay,REGISTRAR])

it('avgränsar uppdrag och slut till bolaget', async () => {
  for (const other of [B, GRIDEX]) expect((await refusal(db, () => save(other)))?.message).toMatch(/not_found/)
  expect((await refusal(db, () => save(A,'2025-01-01')))?.message).toBe('agent_handover_required')
  expect((await refusal(db, () => close(A,'2024-12-31','2024-12-12')))?.message).toBe('agent_mandate_invalid_end')
  await save(A)
  for (const other of [B, GRIDEX]) expect((await refusal(db, () => close(other,'2030-01-01','2026-03-16')))?.message).toBe('agent_mandate_not_found')
  await close(A,'2030-01-01','2026-03-16')
  expect((await db.query('select valid_to from tenant_counterparty_relations where company_id=$1 and id=$2',[A,uid(61)])).rows)
    .toEqual([{valid_to:new Date('2030-01-01T23:00:00Z')}])
  expect((await db.query("select company_id, processing_reference, mandate_functions from tenant_counterparty_relations where relation_type='ediel_transport_agent' order by company_id")).rows).toEqual([
    {company_id:A,processing_reference:'PUB-A',mandate_functions:'Leverantörsbyten'},
    {company_id:B,processing_reference:null,mandate_functions:null},
  ])
})

it('stoppar självrepresentation även när rollens aktör saknas', async () => {
  await expect(db.query("select gridex_admin_create_ediel_transport_agent_v1($1,'production',$2,now(),$3)",[GRIDEX,GRIDEX_ACTOR,REGISTRAR])).rejects.toThrow(/not_distinct/)
})

it('kräver biträdesavtal och spärrar även komplett uppdrag i väntan på 2.2', async () => {
  expect((await refusal(db, () => db.query("select gridex_admin_set_agent_mandate_v1($1,$2,null,'Byten',null,$3)",
    [A,uid(61),REGISTRAR])))?.message).toBe('agent_mandate_incomplete')
  await change(false)
  expect((await refusal(db, () => change(true)))?.message).toBe('supplier_areas_incomplete')
  // Independent registration and review for both directions in the supplier's own area.
  await seed(db,`
    insert into platform_market_actors(id,name,status,match_status) values ('${GRIDEX_ACTOR}','Ombud','active','verified');
    insert into permissions(key,name,is_active) select k,k,true from unnest(array['communication.write','customers.write','contracts.write','ediel.source.review']) k on conflict do nothing;
    ${[REGISTRAR,APPROVER].map(user=>`insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
      values ('${A}','${user}','admin','active',true,now());
      insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select '${user}','${A}',id,key,'allow','active',true from permissions where key in ('communication.write','customers.write','contracts.write','ediel.source.review')`).join(';')};
    ${[OTHER_GRID,BRP].map(actor=>`insert into platform_market_actors(id,name,status,match_status) values ('${actor.actor}','Aktör ${actor.ediel}','active','verified');
      insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ('${actor.actor}','EdielId','${actor.ediel}',true);
      insert into platform_actor_roles(actor_id,actor_role,is_active) values ('${actor.actor}','${actor===BRP?'balance_responsible':'grid_owner'}',true)`).join(';')}`)
  for (const direction of ['consumption','production']) {
    await approvedBrp(db,{...tenant, company:A, registrar:REGISTRAR, reviewer:APPROVER},
      {environment:'production',gridAreaCode:OTHER_GRID.area,dsoEdielId:OTHER_GRID.ediel,direction})
  }
  await db.query("select gridex_admin_set_supplier_areas_v1($1,'production',$2,$3)", [A,REGISTRAR,JSON.stringify([OTHER_GRID.area])])
  expect((await refusal(db, () => change(true)))?.message).toBe('agent_evidence_incomplete')
  await db.query("update tenant_counterparty_relations set mandate_scope='Elhandel',agent_start_notice_on='2025-12-12',valid_from='2026-01-05' where company_id=$1 and id=$2",[A,uid(61)])
  await db.query('select gridex_admin_set_agent_evidence_v1($1,$2,$3,$4)',[A,uid(61),REGISTRAR,JSON.stringify({
    agent_edi_reference:'EDI',agent_edi_signed_on:'2025-12-01',svk_approval_reference:'Beslut',svk_approved_on:'2025-12-02',
    assignment_reference:'Uppdrag',assignment_signed_on:'2025-12-03',processing_signed_on:'2025-12-03',notice_reference:'Anmälan' })])
  expect((await refusal(db, () => change(true)))?.message).toBe('agent_evidence_incomplete')
  await save(A)
  expect((await refusal(db, () => change(true)))?.message).toMatch(/shared_ack_pending/)
  await expect(db.query('update tenant_counterparty_relations set is_enabled=true where company_id=$1',[A])).rejects.toThrow(/shared_ack_pending/)
})

it('stoppar nya affärer för det avslutade bolaget', async () => {
  await approveFully(db,[A,B,GRIDEX])
  await setGate(db,true)
  expect((await decide(db,A)).proceed).toBe(true)
  await close(A,'2026-03-29','2026-03-16')
  expect((await decide(db,A)).proceed).toBe(false)
  for (const other of [B,GRIDEX]) expect((await decide(db,other)).proceed).toBe(true)
})

it('nekar överlappande uppdrag i samma miljö', async () => {
  await expect(db.query("select gridex_admin_create_ediel_transport_agent_v1($1,'production',$2,now(),$3)",[A,GRIDEX_ACTOR,REGISTRAR])).rejects.toThrow(/overlap/)
})
