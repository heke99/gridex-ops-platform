// r4456: NY.53, NY.58
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createNewBusinessDatabase } from './helpers/newBusinessGateDatabase'
import { CLIENT_A as A, CLIENT_B as B, GRIDEX, GRIDEX_ACTOR, REGISTRAR, approveFully, decide, refusal, setGate, uid } from './helpers/newBusinessGateDatabase'

let db: PGlite
beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await db.exec('set check_function_bodies = on')
  await db.exec(readFileSync('supabase/migrations/20270110000000_agent_mandate.sql', 'utf8'))
}, 180000)
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

const save = (company: string, end: string | null = null) => db.query(
  'select gridex_admin_set_agent_mandate_v1($1,$2,$3,$4,$5,$6)',
  [company, uid(61), 'PUB-A', 'Leverantörsbyten', end, REGISTRAR])
const change = (enabled: boolean) => db.query('select gridex_admin_set_ediel_transport_agent_status_v1($1,$2,$3,$4,$5)', [A,uid(61),enabled,'Prov',REGISTRAR])

it('avgränsar uppdrag och slut till bolaget', async () => {
  for (const other of [B, GRIDEX]) expect((await refusal(db, () => save(other)))?.message).toMatch(/not_found/)
  expect((await refusal(db, () => save(A,'2025-01-01')))?.message).toMatch(/invalid_end/)
  await save(A,'2030-01-01')
  expect((await db.query("select company_id, processing_reference, mandate_functions from tenant_counterparty_relations where relation_type='ediel_transport_agent' order by company_id")).rows).toEqual([
    {company_id:A,processing_reference:'PUB-A',mandate_functions:'Leverantörsbyten'},
    {company_id:B,processing_reference:null,mandate_functions:null},
  ])
})

it('stoppar självrepresentation även när rollens aktör saknas', async () => {
  await expect(db.query("select gridex_admin_create_ediel_transport_agent_v1($1,'production',$2,now(),$3)",[GRIDEX,GRIDEX_ACTOR,REGISTRAR])).rejects.toThrow(/not_distinct/)
})

it('kräver biträdesavtal och spärrar även komplett uppdrag i väntan på 2.2', async () => {
  await change(false)
  expect((await refusal(db, () => change(true)))?.message).toMatch(/mandate_incomplete/)
  await save(A)
  expect((await refusal(db, () => change(true)))?.message).toMatch(/shared_ack_pending/)
  await expect(db.query('update tenant_counterparty_relations set is_enabled=true where company_id=$1',[A])).rejects.toThrow(/shared_ack_pending/)
})

it('stoppar nya affärer för det avslutade bolaget', async () => {
  await approveFully(db,[A,B,GRIDEX])
  await setGate(db,true)
  expect((await decide(db,A)).proceed).toBe(true)
  await save(A,'now')
  expect((await decide(db,A)).proceed).toBe(false)
  for (const other of [B,GRIDEX]) expect((await decide(db,other)).proceed).toBe(true)
})

it('nekar överlappande uppdrag i samma miljö', async () => {
  await expect(db.query("select gridex_admin_create_ediel_transport_agent_v1($1,'production',$2,now(),$3)",[A,GRIDEX_ACTOR,REGISTRAR])).rejects.toThrow(/overlap/)
})
