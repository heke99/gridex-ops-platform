// r4456: NY.56, NY.57
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import {
  createNewBusinessDatabase, CLIENT_A, CLIENT_B, GRIDEX, GRIDEX_ACTOR, REGISTRAR, PLATFORM_ADMIN, seed, uid, refusal,
} from './helpers/newBusinessGateDatabase'

let db: PGlite
beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await db.exec('SET check_function_bodies=on')
  for (const migration of ['20270110020000_supplier_guide','20270110030000_agent_contacts','20270110031000_supplier_agent_setting','20270110050000_contact_channels']) {
    await db.exec(readFileSync('supabase/migrations/'+migration+'.sql','utf8'))
  }
  await seed(db,`INSERT INTO platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified)
    VALUES ('${uid(710)}','EdielId','22001',true)`)
},180000)
beforeEach(async () => {
  await db.exec('BEGIN; SET LOCAL ROLE service_role')
  await setAgent('test','54321')
  await setAgent('production','54321')
})
afterEach(async () => { await db.exec('ROLLBACK') })
afterAll(async () => { await db?.close() })

const setAgent = (env: string, id: string) => db.query('SELECT gridex_admin_set_platform_agent_v1($1,$2,$3)',[env,id,REGISTRAR])
const saveNetwork = (actor = GRIDEX_ACTOR, user = REGISTRAR, phone = '123') =>
  db.query("SELECT gridex_admin_save_network_contact_v1('test',$1,'Ombud','agent@example.test',$2,$3)", [actor,phone,user])
const readNetwork = (env: string) => db.query('SELECT * FROM gridex_network_contact_v1($1)',[env])
const saveLocal = (company: string, type: string, phone: string) =>
  db.query("SELECT gridex_admin_save_ediel_contact_v2($1,$2,'Bolag','bolag@example.test',$3,$4,'retur@example.test')", [company,type,phone,REGISTRAR])

it('byter aldrig till den andra miljöns uppgifter eller en tidigare aktör', async () => {
  await saveNetwork()
  expect((await readNetwork('test')).rows).toEqual([{actor_id:GRIDEX_ACTOR,contact_name:'Ombud',contact_email:'agent@example.test',contact_phone:'123'}])
  expect((await readNetwork('production')).rows).toEqual([])
  await setAgent('test','22001')
  expect((await readNetwork('test')).rows).toEqual([])
  expect((await refusal(db, () => saveNetwork()))?.message).toContain('platform_agent_mismatch')
  await saveNetwork(uid(710),REGISTRAR,'456')
  expect((await readNetwork('test')).rows).toMatchObject([{actor_id:uid(710),contact_phone:'456'}])
})

it('nekar ändring utan superadmin och kräver telefon', async () => {
  expect((await refusal(db, () => saveNetwork(GRIDEX_ACTOR,PLATFORM_ADMIN)))?.code).toBe('42501')
  for (const phone of [' ', '123\n456']) {
    expect(await refusal(db, () => saveNetwork(GRIDEX_ACTOR,REGISTRAR,phone))).not.toBeNull()
    expect(await refusal(db, () => saveLocal(CLIENT_A,'Kund',phone))).not.toBeNull()
  }
  await db.exec('SET LOCAL ROLE authenticated')
  expect((await refusal(db, () => readNetwork('test')))?.code).toBe('42501')
  expect((await refusal(db, () => saveNetwork()))?.code).toBe('42501')
})

it('låter inget bolag registrera nätkontakten, inte heller via den tidigare funktionen', async () => {
  for (const c of [CLIENT_A, CLIENT_B, GRIDEX]) {
    expect((await refusal(db, () => saveLocal(c,' Nätföretag ','123')))?.message).toContain('network_contact_shared')
    expect((await refusal(db, () => db.query(
      "SELECT gridex_admin_save_ediel_contact_v1($1,'Nätföretag','Nät','bolag@example.test',$2)",[c,REGISTRAR])))?.message)
      .toContain('network_contact_shared')
  }
})

it('kundens kontaktuppgifter är bolagets egna även när nätkontakten är ifylld', async () => {
  await saveNetwork()
  const read = async (c: string) => (await db.query(
    "SELECT contact_phone FROM ediel_contact_profiles WHERE company_id=$1 AND recipient_type='Kund'",[c])).rows
  expect((await refusal(db, () => db.query(
    "SELECT gridex_admin_save_ediel_contact_v2($1,'Kund','A','a@example.test','333',$2)",[CLIENT_A,REGISTRAR])))?.code)
    .toBe('23514')
  await saveLocal(GRIDEX,'Kund','111')
  await saveLocal(CLIENT_B,'Kund','222')
  expect(await read(CLIENT_A)).toEqual([])
  await saveLocal(CLIENT_A,'Kund','333')
  await saveLocal(CLIENT_A,'Kund','444')
  expect(await read(CLIENT_A)).toEqual([{contact_phone:'444'}])
  expect(await read(CLIENT_B)).toEqual([{contact_phone:'222'}])
  expect(await read(GRIDEX)).toEqual([{contact_phone:'111'}])
})
