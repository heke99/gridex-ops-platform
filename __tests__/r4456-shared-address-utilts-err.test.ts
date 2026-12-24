// r4456: NY.54, NY.53, NY.58
// UTILTS-ERR per bolag när ombudet, bolag A och bolag B delar Ediel-id 54321 i UNB. Den riktiga mottagningen i
// databasen avgör vems originalet är, och kontrollen före sändning prövar svaret. Hela schemat, inget sänds.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { begin, CLIENT_A, CLIENT_B, EDIEL_ID, GRIDEX, refusal, rollback, seed, uid } from './helpers/newBusinessGateDatabase'
import { createResponseDatabase, original, response } from './helpers/responseStatusDatabase'

const SHARED = '54321', COMPANIES = [GRIDEX, CLIENT_A, CLIENT_B]
let db: PGlite
beforeAll(async () => {
  db = await createResponseDatabase()
  await applyForwardMigration(db, '20270103110000_ediel_shared_address_file_contrl')
  await applyForwardMigration(db, '20270103120000_ediel_answers_after_agent_end')
}, 240_000)
afterAll(() => db?.close())
beforeEach(() => begin(db))
afterEach(() => rollback(db))

const check = (company: string, message: string) => refusal(db, () => db.query('select public.ediel_require_scoped_capability_for_message_v1($1,$2)', [company, message]))
const endpoint = (source: string) => refusal(db, () => db.query('select gridex_ediel_technical_ack.require_current_endpoint_v1(evidence) from gridex_ediel_technical_ack.sources where source_message_id=$1', [source]))
const endA = () => seed(db, `update tenant_counterparty_relations set valid_to=now()-interval '1 second' where id='${uid(61)}'`)

/** Ett E66 till bolaget, med den delade adressen i UNB och bolagets eget id i meddelandet. */
async function received(id: number, company: string) {
  await original(db, id, 'E66', { company, custody: false })
  const raw = (await db.query<{ raw: string }>('select raw_payload as raw from ediel_messages where id=$1', [uid(id)])).rows[0].raw.replace(`+${EDIEL_ID[company]}:14+`, `+${SHARED}:14+`)
  await seed(db, `delete from ediel_messages where id='${uid(id)}'`)
  await db.exec('alter table ediel_messages disable trigger all; alter table ediel_messages enable trigger ediel_capture_technical_source')
  await db.query(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,application_reference,raw_payload,status,immutable_payload_hash)
    values ($1,$2,'production','inbound','edifact','UTILTS','E66','23-DDQ-UTILTS',$3,'received',encode(sha256(convert_to($3::text,'UTF8')),'hex'))`, [uid(id), company, raw])
  await db.exec('alter table ediel_messages enable trigger all')
  return uid(id)
}
/** Bolagets UTILTS-ERR, från den delade adressen. */
async function err(id: number, kind: 'UTILTS_ERR' | 'UTILTS/ERR', source: number, company: string) {
  const message = await response(db, id, kind, source, { company })
  await seed(db, `update ediel_messages set raw_payload=replace(raw_payload,'UNB+UNOC:3+${EDIEL_ID[company]}:14','UNB+UNOC:3+${SHARED}:14') where id='${message}'`)
  return message
}
const all = async (kind: 'UTILTS_ERR' | 'UTILTS/ERR') => {
  const rows = []
  for (const [n, company] of COMPANIES.entries()) rows.push({ company, source: await received(100 + n, company), message: await err(110 + n, kind, 100 + n, company) })
  return rows
}

describe.each(['UTILTS_ERR', 'UTILTS/ERR'] as const)('%s på den delade adressen', kind => {
  it('går från vart och ett av bolagen, på bolagets eget original', async () => {
    for (const { company, source, message } of await all(kind)) {
      expect((await db.query('select status,company_id from gridex_ediel_technical_ack.sources where source_message_id=$1', [source])).rows).toEqual([{ status: 'ready', company_id: company }])
      expect((await db.query<{ id: string }>(`select gridex_ediel_responses.response_original_v1($1,'production',$2) as id`, [company, message])).rows[0].id).toBe(source)
      expect(await endpoint(source)).toBeNull()
      expect(await check(company, message)).toBeNull()
    }
  })
  it('går från alla tre också när uppdraget för A har tagit slut', async () => {
    const rows = await all(kind)
    await endA()
    for (const { company, source, message } of rows) { expect(await endpoint(source)).toBeNull(); expect(await check(company, message)).toBeNull() }
  })
  it('kan inte sändas av A på B:s original när uppdraget för A har tagit slut', async () => {
    const [, , other] = await all(kind)
    const message = await err(120, kind, 102, CLIENT_A)
    await endA()
    expect(other.company).toBe(CLIENT_B)
    expect(await check(CLIENT_A, message)).toMatchObject({ message: 'ediel_transport_agent_not_current' })
    expect(await check(CLIENT_B, message)).not.toBeNull()
  })
})
