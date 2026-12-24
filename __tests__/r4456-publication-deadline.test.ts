// r4456: NY.58
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import {
  createNewBusinessDatabase, CLIENT_A as A, CLIENT_B as B, GRIDEX, REGISTRAR, OUTSIDER, approveFully, refusal,
} from './helpers/newBusinessGateDatabase'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { applyForwardMigration } from './helpers/forwardMigration'

let db: PGlite
beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await db.exec(addProductionConstraints(false))
  await db.exec("SET check_function_bodies=on; SET timezone='America/New_York'")
  await applyForwardMigration(db, '20270110006000_publication_deadline')
},180000)
beforeEach(async () => { await db.exec('BEGIN') })
afterEach(async () => { await db.exec('ROLLBACK') })
afterAll(async () => { await db?.close() })

const save = (company: string, elapsed: number, actor = REGISTRAR) => db.query(
  "SELECT gridex_admin_set_agent_publication_v1($1,(now() AT TIME ZONE 'Europe/Stockholm')::date - $2::integer,$3)",
  [company,elapsed,actor])
const read = async (company: string) => (await db.query<{ overview: Record<string, unknown> }>(
  'SELECT gridex_agent_publication_v1($1) AS overview',[company])).rows[0].overview

it('öppnar en enda uppgift vid 14 dagar och lånar inget godkännande från ett annat bolag', async () => {
  await approveFully(db,[GRIDEX])
  await db.exec('SET LOCAL ROLE service_role')
  await save(A,76)
  await save(A,76)
  await save(B,75)
  await save(GRIDEX,76)
  expect(await read(A)).toMatchObject({daysLeft:14,approved:false,taskOpen:true,assignedTo:REGISTRAR})
  expect(await read(B)).toMatchObject({daysLeft:15,approved:false,taskOpen:false})
  expect(await read(GRIDEX)).toMatchObject({daysLeft:14,approved:true,taskOpen:false})
  await db.exec('RESET ROLE')
  expect((await db.query('SELECT company_id FROM ediel_agent_publication_tasks WHERE company_id=$1',[A])).rows).toHaveLength(1)
  await approveFully(db,[A])
  expect(await read(A)).toMatchObject({approved:true,taskOpen:false})
})

it('visar en förfallen frist utan att stänga av bolaget och räknar inte från något förvalt datum', async () => {
  expect(await read(A)).toMatchObject({daysLeft:null,publishedOn:null,deadline:null,taskOpen:false})
  await save(A,91)
  expect(await read(A)).toMatchObject({daysLeft:-1,taskOpen:true})
  expect((await db.query('SELECT is_active FROM companies WHERE id=$1',[A])).rows).toEqual([{is_active:true}])
  expect((await db.query("SELECT is_enabled FROM tenant_counterparty_relations WHERE company_id=$1 AND relation_type='ediel_transport_agent'",[A])).rows)
    .toEqual([{is_enabled:true}])
})

it('avvisar framtida publicering och obehörig ändring', async () => {
  expect((await refusal(db, () => save(A,-1)))?.message).toContain('agent_publication_invalid')
  expect((await refusal(db, () => save(A,76,OUTSIDER)))?.code).toBe('42501')
  await db.exec('SET LOCAL ROLE authenticated')
  expect((await refusal(db, () => read(A)))?.code).toBe('42501')
  expect((await refusal(db, () => save(A,76)))?.code).toBe('42501')
})
