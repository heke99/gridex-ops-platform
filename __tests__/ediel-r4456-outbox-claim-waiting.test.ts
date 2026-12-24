// r4456: TR.12, TR.15
// En post som väntar får inte stoppa kön. Hela schemat med riktig hämtning och riktiga triggrar.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { prepareServiceRole } from './helpers/pgliteServiceClient'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), waiting = id(100)
let db: PGlite
// Schemat före ändringen, så att provet gäller även när en senare fångst innehåller den.
const BEFORE = '2b32d0b18'
const migrate = () => db.exec(readFileSync('supabase/migrations/20261228900000_ediel_outbox_claim_skips_waiting_items.sql', 'utf8'))
const seed = (sql: string) => db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
const item = (n: number, company: string, priority: number, family: string) => `insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,rule_profile_version_id,rule_pack_checksum) values('${id(n + 1000)}','${company}','production','outbound','edifact','${family}','${family === 'PRODAT' ? 'Z03' : family}','queued','synthetic','${id(7)}','synthetic');
  insert into ediel_outbox(id,company_id,ediel_message_id,status,priority,lock_key,message_family,environment) values('${id(n)}','${company}','${id(n + 1000)}','queued',${priority},'k${n}','${family}','production');`
const wait = (interval: string) => seed(`insert into ediel_smtp_throttle_waits(outbox_id,company_id,environment,counterparty,not_before) values('${waiting}','${A}','production','ediel:22222',clock_timestamp()+interval '${interval}')`)
const claim = async (limit = 1) => db.transaction(async tx => {
  await tx.exec('set local role service_role')
  return (await tx.query<{ r: { items: Array<{ id: string }> | null } }>(`select to_jsonb(c) r from public.gridex_claim_ediel_outbox_progress_v1(null,null,${limit},'worker','10 minutes') c`)).rows
})
const claimed = async (limit?: number) => JSON.stringify(await claim(limit)).match(/"id":\s*"[0-9a-f-]+"/g)?.map(text => text.slice(-37, -1)) ?? []

beforeAll(async () => { db = await createFullCanonicalDatabase(BEFORE); await prepareServiceRole(db) }, 180_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await seed(`delete from ediel_smtp_throttle_waits; delete from ediel_outbox; delete from ediel_messages; delete from companies; insert into companies(id,name,status) values('${A}','Bolag A','active'),('${B}','Bolag B','active');
    ${item(100, A, 50, 'PRODAT')} ${item(101, B, 100, 'CONTRL')} ${item(102, B, 100, 'APERAK')}`)
})

it('före ändringen stoppar en väntande post hela kön, också för andra bolag', async () => {
  await wait('15 minutes')
  expect(await claimed()).toEqual([])
  await migrate()
})
it('en väntande post hoppas över, och nästa bolags post hämtas', async () => {
  await wait('15 minutes')
  expect([await claimed(), await claimed(), await claimed()]).toEqual([[id(101)], [id(102)], []])
  expect((await db.query('select status,attempts from ediel_outbox where id=$1', [waiting])).rows).toEqual([{ status: 'queued', attempts: 0 }])
})
it('när väntan är över hämtas posten först igen', async () => {
  await wait('-1 second')
  expect(await claimed()).toEqual([waiting])
})
it('hjälpfunktionen svarar inte en inloggad användare', async () => {
  await wait('15 minutes')
  const answer = (role: string) => db.transaction(async tx => { await tx.exec(`set local role ${role}`); return (await tx.query<{ w: boolean }>('select gridex_ediel_outbox_claim.waiting_v1($1) w', [waiting])).rows[0].w })
  expect([await answer('authenticated'), await answer('service_role')]).toEqual([false, true])
})
it('körs inte mot en annan version av hämtningen', async () => {
  await expect(migrate()).rejects.toThrow(/ediel_outbox_claim_prerequisite_changed/)
})
