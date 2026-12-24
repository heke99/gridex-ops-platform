// r4456: NY.58
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import {
  CLIENT_A as A, CLIENT_B as B, GRIDEX, REGISTRAR, createNewBusinessDatabase, refusal, uid,
} from './helpers/newBusinessGateDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

let db: PGlite
beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await db.exec("SET check_function_bodies = on; SET timezone = 'America/New_York'")
  for (const migration of ['20270110000000_agent_mandate','20270110001000_agent_notice','20270110010000_agent_handover']) {
    await applyForwardMigration(db, migration)
  }
}, 180000)
beforeEach(async () => {
  await db.exec('BEGIN')
  await db.query("SELECT gridex_admin_set_ediel_transport_agent_status_v1($1,$2,false,'Prov',$3)", [A,uid(61),REGISTRAR])
})
afterEach(async () => { await db.exec('ROLLBACK') })
afterAll(async () => { await db?.close() })

const start = (company: string, notice: string, day: string) => db.query(
  'SELECT gridex_admin_set_agent_start_notice_v1($1,$2,$3,$4,$5)',[company,uid(61),notice,REGISTRAR,day])

it('sparar datum på enbart valt utkast, fjorton kalenderdagar även vid sommartid', async () => {
  for (const other of [B,GRIDEX]) {
    expect((await refusal(db, () => start(other,'2026-03-16','2026-03-30')))?.message).toMatch(/not_found/)
  }
  await start(A,'2026-03-16','2026-03-30')
  expect((await db.query(`SELECT company_id, agent_start_notice_on::text AS notice, is_enabled, valid_from
    FROM tenant_counterparty_relations WHERE company_id=$1 AND id=$2`,[A,uid(61)])).rows).toEqual([
    {company_id:A,notice:'2026-03-16',is_enabled:false,valid_from:new Date('2026-03-29T22:00:00Z')},
  ])
  expect((await db.query('SELECT agent_start_notice_on FROM tenant_counterparty_relations WHERE company_id=$1 AND id=$2',
    [B,uid(62)])).rows).toEqual([{agent_start_notice_on:null}])
})

it.each([
  ['2026-03-17','2026-03-30','2026-03-31'],
  ['2026-03-20','2026-04-03','2026-04-07'],
  ['2026-03-16','2026-04-11','2026-04-13'],
])('visar nästa möjliga byte vid start anmäld %s till %s', async (notice,day,next) => {
  await expect(start(A,notice,day)).rejects.toThrow('agent_first_possible_day '+next)
})

it('avslut kräver anmälan och bedöms på första dagen utan uppdrag', async () => {
  // 20270110010000 checks the handover before checking its notice.
  const close = (day: string, notice: string | null = '2026-03-17') => db.query(`UPDATE tenant_counterparty_relations
    SET valid_to=$3::date::timestamp AT TIME ZONE 'Europe/Stockholm', agent_notice_on=$4,
        agent_handover='Överlämnat i provet',agent_closed_at=now(),agent_closed_by=$5,agreement_updated_by=$5
    WHERE company_id=$1 AND id=$2`,[A,uid(61),day,notice,REGISTRAR])
  await expect(refusal(db, () => db.query("UPDATE tenant_counterparty_relations SET valid_to='2026-03-31' WHERE company_id=$1 AND id=$2",
    [A,uid(61)]))).resolves.toMatchObject({message:'agent_handover_required'})
  await expect(refusal(db, () => close('2026-03-31', null))).resolves.toMatchObject({message:'agent_invalid_notice'})
  expect((await refusal(db, () => close('2026-03-30')))?.message).toContain('2026-03-31')
  expect((await refusal(db, () => close('2026-04-06')))?.message).toContain('2026-04-07')
  expect((await close('2026-03-31')).affectedRows).toBe(1)
})
