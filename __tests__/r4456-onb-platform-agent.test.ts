// r4456: NY.53, NY.58
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import {
  createNewBusinessDatabase, CLIENT_A, CLIENT_B, GRIDEX, REGISTRAR, PLATFORM_ADMIN, seed, uid, refusal,
} from './helpers/newBusinessGateDatabase'

let db: PGlite
const companies = [GRIDEX, CLIENT_A, CLIENT_B]
const ids = ['22001','22002','22003']
beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await db.exec('SET check_function_bodies=on')
  for (const migration of ['20270110000000_agent_mandate','20270110020000_supplier_guide','20270110031000_supplier_agent_setting']) {
    await db.exec(readFileSync('supabase/migrations/'+migration+'.sql','utf8'))
  }
  for (const [i,c] of companies.entries()) {
    await seed(db,`
      UPDATE companies SET test_ediel_id='${ids[i]}' WHERE id='${c}';
      INSERT INTO platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) VALUES ('${uid(710+i)}','EdielId','${ids[i]}',true);
      INSERT INTO platform_actor_roles(actor_id,actor_role,is_active) VALUES ('${uid(710+i)}','electricity_supplier',true);
    `)
  }
},180000)
beforeEach(async () => { await db.exec('BEGIN; SET LOCAL ROLE service_role') })
afterEach(async () => { await db.exec('ROLLBACK') })
afterAll(async () => { await db?.close() })

const set = (env: string, edielId: string, actor = REGISTRAR) =>
  db.query('SELECT public.gridex_admin_set_platform_agent_v1($1,$2,$3)',[env,edielId,actor])
const read = (env: string) => db.query("SELECT * FROM public.gridex_platform_agent_v1($1,'2027-01-01')",[env])
const create = (i: number) => db.query('SELECT public.gridex_admin_prepare_supplier_v2($1,$2,$3)', [companies[i],{
  environment:'test',validFrom:'2027-01-01',actorId:uid(710+i),roles:['electricity_supplier'],path:'new',
  capabilities:[{messageFamily:'PRODAT',messageCode:'Z03',direction:'outbound'}],
},REGISTRAR])

it('stoppar utan inställning även när den andra miljön har ombud', async () => {
  await set('production','54321')
  await expect(create(0)).rejects.toThrow('platform_agent_missing')
})

it('använder vald aktör, skapar två uppdrag och låter ombudets egen elhandel stå utan ombud', async () => {
  await set('production','54321')
  await set('test',ids[1])
  await set('test',ids[0])
  expect((await read('test')).rows).toEqual([{actor_id:uid(710),ediel_id:ids[0]}])
  expect((await read('production')).rows).toMatchObject([{ediel_id:'54321'}])
  for (const i of companies.keys()) await create(i)
  expect((await db.query("SELECT company_id, counterparty_actor_id, is_enabled FROM tenant_counterparty_relations WHERE environment='test' ORDER BY company_id")).rows)
    .toEqual(companies.slice(1).map(company_id => ({company_id,counterparty_actor_id:uid(710),is_enabled:false})))
})

it('nekar okänd aktör, obehörig ändring och åtkomst för vanliga användare', async () => {
  expect((await refusal(db, () => set('test','99999')))?.message).toContain('platform_agent_invalid')
  expect((await refusal(db, () => set('test',ids[0],PLATFORM_ADMIN)))?.code).toBe('42501')
  await db.exec('SET LOCAL ROLE authenticated')
  expect((await refusal(db, () => set('test',ids[0])))?.code).toBe('42501')
  expect((await refusal(db, () => read('test')))?.code).toBe('42501')
})

it('avvisar ett id som inte längre är verifierat', async () => {
  await set('test',ids[0])
  await db.exec('RESET ROLE')
  await db.query('UPDATE platform_actor_identifiers SET is_verified=false WHERE actor_id=$1',[uid(710)])
  await expect(read('test')).rejects.toThrow('platform_agent_invalid')
})
