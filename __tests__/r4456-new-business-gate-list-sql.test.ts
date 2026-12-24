// r4456: NY.68, R5.18
//
// Listan som administratören bekräftar när spärren slås på ska vara exakt de bolag som spärren stoppar. Provet frågar
// spärren själv för varje bolag och jämför, både före och efter påslaget, i hela databasschemat.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { CLIENT_A, CLIENT_B, GRIDEX, OUTSIDER, PLATFORM_ADMIN, approveFully, begin, createNewBusinessDatabase, decideMessage, message, refusal, rollback, seed, setGate, uid } from './helpers/newBusinessGateDatabase'
import { DEFAULT_ROWS, PRODUCTION_TRACES, actorRole, actorSettings } from './helpers/newBusinessCompanyKinds'

let db: PGlite
const LIST = 'gridex_ediel_readiness.new_business_companies_v1()'
const role = actorRole
const test = (id: string) => actorSettings(id, 'test')
/** Namn, stoppas bolaget, och vad som skiljer det från ett bolag utan några uppgifter. */
const CASES: Array<[string, boolean, (id: string) => string]> = [
  ['inga Ediel-uppgifter alls', true, () => 'select 1'],
  ['bara en testroll', true, id => role(id, 'electricity_supplier', 'null', 'test')],
  ['testinställning utan Ediel-id', true, id => actorSettings(id, 'test').replaceAll(`'99${id.slice(-3)}'`, `' '`)],
  ...PRODUCTION_TRACES.map(([name, sql]): [string, boolean, (id: string) => string] => [`testuppgifter och ${name}`, true, id => `${test(id)}; ${sql(id)}`]),
  ['gällande roll, bolaget är pausat', true, id => `${role(id)}; update companies set status='paused' where id='${id}'`],
  ['gällande roll, bolaget är arkiverat', true, id => `${role(id)}; update companies set status='archived',is_active=false,archived_at=now() where id='${id}'`],
  ['bara energitjänst', true, id => role(id, 'energy_service_company')],
  ['okänd roll', true, id => role(id, 'balance_responsible')],
  ['testbolag', false, test],
  ['testbolag i registret över aktörer', false, id => `insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value) values('${id}','test','${uid(900)}','EdielId','99${id.slice(-3)}')`],
  ...DEFAULT_ROWS.map(([name, sql]): [string, boolean, (id: string) => string] => [`testbolag med ${name}`, false, id => `${test(id)}; ${sql(id)}`]),
]
const ids = CASES.map((_, n) => uid(800 + n))
const idOf = (name: string) => ids[CASES.findIndex(([x]) => x === name)]
const rows = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
type Listed = { company_id: string; actor_role: string; outcome: string }
const listed = () => rows<Listed>(`select company_id,actor_role,decision->>'outcome' as outcome from ${LIST}`)
const stoppedByList = async () => [...new Set((await listed()).filter(row => row.outcome !== 'tillåt').map(row => row.company_id))].sort()
/** Spärren på avtal och uppsägningar, frågad för varje bolag. Den svarar bara när inställningen är på. */
const stoppedByGate = async () => {
  const found = (await rows<{ id: string }>(`select id from companies where gridex_ediel_readiness.new_business_hold_v1(id,null,'contract_sign') is not null
    or gridex_ediel_readiness.new_business_hold_v1(id,null,'contract_terminate_by_company') is not null order by id`)).map(row => row.id)
  return found.sort()
}
const enabled = async () => (await rows<{ on: boolean }>('select enforcement_enabled as on from ediel_new_business_gate_settings'))[0].on

let before: { acl: unknown; owner: unknown; config: unknown; on: boolean }
const properties = async () => (await rows<{ acl: unknown; owner: unknown; config: unknown }>(`select proacl::text as acl,proowner::regrole::text as owner,proconfig::text||prosecdef::text||provolatile::text as config from pg_proc where oid=$1::regprocedure`, [LIST]))[0]
beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await applyForwardMigration(db, '20270101100000_new_business_waits_for_actor_test')
  before = { ...await properties(), on: await enabled() }
  await applyForwardMigration(db, '20270101110000_new_business_gate_lists_every_stopped_company')
  for (const [n, [name, , sql]] of CASES.entries()) await seed(db, `insert into companies(id,name,status,is_active) values('${ids[n]}','${name}','active',true); ${sql(ids[n])}`)
}, 240_000)
afterAll(() => db.close())
beforeEach(() => begin(db))
afterEach(() => rollback(db))

const expected = () => [GRIDEX, CLIENT_A, CLIENT_B, ...ids.filter((_, n) => CASES[n][1])].sort()

it('migreringen behåller ägare, rättigheter och search_path, och slår inte på spärren', async () => {
  const { on, ...kept } = before
  expect(await properties()).toEqual(kept)
  expect([on, await enabled()]).toEqual([false, false])
  for (const name of ['anon', 'authenticated', 'service_role']) expect((await rows<{ may: boolean }>('select has_function_privilege($1,$2,$3) as may', [name, LIST, 'execute']))[0].may).toBe(false)
})

it('listan före påslaget är exakt de bolag som spärren sedan stoppar', async () => {
  const list = await stoppedByList()
  expect(list).toEqual(expected())
  expect(await stoppedByGate()).toEqual([])
  await setGate(db, true, list)
  expect(await stoppedByGate()).toEqual(list)
  expect(await stoppedByList()).toEqual(list)
})

it('påslaget nekas tills varje bolag är bekräftat, även de som tidigare saknades', async () => {
  const all = expected()
  for (const missing of all) {
    const refused = await refusal(db, () => setGate(db, true, all.filter(id => id !== missing)))
    expect(refused?.message).toBe('ediel_new_business_gate_unacknowledged_companies')
    expect(JSON.parse(refused!.detail!)).toEqual([missing])
  }
  expect(await enabled()).toBe(false)
  expect([...new Set((await setGate(db, true, all)).stopped.map(row => row.companyId))].sort()).toEqual(all)
})

it('ett godkänt bolag försvinner ur båda samtidigt', async () => {
  await approveFully(db, [CLIENT_A])
  const list = await stoppedByList()
  expect(list).toEqual(expected().filter(id => id !== CLIENT_A))
  await setGate(db, true, list)
  expect(await stoppedByGate()).toEqual(list)
})

it('bolag med energitjänst prövas för båda rollerna, eftersom avtal frågar efter elhandel och meddelanden efter energitjänst', async () => {
  const esco = idOf('bara energitjänst')
  expect((await listed()).filter(row => row.company_id === esco).map(row => row.actor_role).sort()).toEqual(['esco', 'supplier'])
  // Ett bolag med godkänd elhandel men utan godkänd energitjänst står kvar, för dess meddelanden stoppas. Bolagskortet skapar ingen roll.
  await seed(db, actorSettings(CLIENT_A, 'production', 'energy_service_company'))
  await approveFully(db, [CLIENT_A])
  const list = await stoppedByList()
  expect(list).toContain(CLIENT_A)
  await setGate(db, true, list)
  expect(await decideMessage(db, CLIENT_A, await message(db, 700, CLIENT_A, { code: 'Z13', variant: 'V', application: '23-DGI-PRODAT' }))).toMatchObject({ outcome: 'stoppa', actorRole: 'esco' })
})

it('adminvyn visar samma bolag, och bara för plattformens administratör', async () => {
  const [{ value }] = await rows<{ value: { companies: Array<{ companyId: string; families: Array<{ decision: { outcome: string } }> }> } }>('select ediel_new_business_overview_v1($1) as value', [PLATFORM_ADMIN])
  expect([...new Set(value.companies.filter(row => row.families[0].decision.outcome !== 'tillåt').map(row => row.companyId))].sort()).toEqual(expected())
  expect((await refusal(db, () => db.query('select ediel_new_business_overview_v1($1)', [OUTSIDER])))?.code).toBe('42501')
})
