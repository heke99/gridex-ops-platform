// r4456: NY.53, NY.58
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createNewBusinessDatabase, CLIENT_A, CLIENT_B, GRIDEX, REGISTRAR, seed, uid } from './helpers/newBusinessGateDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

let db: PGlite
const companies = [GRIDEX, CLIENT_A, CLIENT_B]
const ids = ['21660','11001','11002']
beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await db.exec('set check_function_bodies=on')
  for (const migration of ['20270110000000_agent_mandate','20270110020000_supplier_guide','20270110031000_supplier_agent_setting']) {
    await applyForwardMigration(db, migration)
  }
  for (const [i,c] of companies.entries()) {
    await seed(db,`
      update companies set test_ediel_id='${ids[i]}' where id='${c}';
      insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ('${uid(710+i)}','EdielId','${ids[i]}',true);
      insert into platform_actor_roles(actor_id,actor_role,is_active) values ('${uid(710+i)}','electricity_supplier',true);
    `)
  }
},180000)
afterAll(async () => { await db?.close() })
const create = (i:number,actor=i) => db.query('select gridex_admin_prepare_supplier_v2($1,$2,$3)',[companies[i],{
  environment:'test',validFrom:'2027-01-01',actorId:uid(710+actor),roles:['electricity_supplier'],path:'new',
  capabilities:[{messageFamily:'PRODAT',messageCode:'Z03',direction:'outbound'}],
},REGISTRAR])

it('avvisar ett annat bolags aktör', async () => {
  await expect(create(1,2)).rejects.toThrow(/identity_mismatch/)
})
it('skapar tre avstängda profiler utan förvald BRP, bara två ombud', async () => {
  await expect(create(0)).rejects.toThrow('platform_agent_missing')
  await db.query("select gridex_admin_set_platform_agent_v1('test',$1,$2)",[ids[0],REGISTRAR])
  for (const i of companies.keys()) await create(i)
  expect((await db.query("select company_id,is_enabled from tenant_ediel_profiles where environment='test' order by company_id")).rows).toEqual(companies.map(company_id=>({company_id,is_enabled:false})))
  expect((await db.query("select company_id,counterparty_actor_id,is_enabled from tenant_counterparty_relations where environment='test' order by company_id")).rows).toEqual(companies.slice(1).map(company_id=>({company_id,counterparty_actor_id:uid(710),is_enabled:false})))
  expect((await db.query("select id from ediel_brp_settings where environment='test'")).rows).toEqual([])
  await expect(create(1)).rejects.toThrow(/already_exists/)
})
