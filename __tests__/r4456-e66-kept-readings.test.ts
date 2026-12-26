// r4456: 6.3, NY.54, SV.04
// En stor fil läses en gång. Läsningen gäller bara exakt samma text och samma läsare, och ger samma utfall som en ny läsning.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyE66Series } from './helpers/e66SeriesMigrations'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

const SOURCE = '00000000-0000-4000-8000-000000000081', OTHER = '00000000-0000-4000-8000-000000000082'
const SERIES = 40
const wire = (sender: string) => ["UNA:+.? '", `UNB+UNOC:3+${sender}:ZZ+91200:ZZ+261115:0900+PROV1++23-DDQ-E66-T'`, "UNH+1+UTILTS:D:02B:UN:E5SE5A'",
  "BGM+E66::260+PROV1+9+AB'", "DTM+735:?+0100:406'",
  ...Array.from({ length: SERIES }, (_, n) => [`IDE+24+SERIE${n}'`, `LOC+172+7359998883000${String(n).padStart(5, '0')}::9'`,
    ...Array.from({ length: 24 }, (_, h) => `SEQ++${h + 1}'QTY+136:${n + h}.1'STS+8++21::260'`)].join('')), "UNT+1+1'", "UNZ+1+PROV1'"].join('')
const RAW = wire('91100')
let db: PGlite
const row = async <T>(sql: string, params: unknown[] = []) => (await db.query<{ r: T }>(sql, params)).rows[0].r
const put = async (id: string, raw: string) => {
  await db.exec('set session_replication_role=replica')
  await db.query(`insert into ediel_messages(id,environment,direction,message_standard,message_family,message_code,status,raw_payload)
    values($1,'test','inbound','edifact','UTILTS','E66','received',$2)`, [id, raw])
  await db.exec('set session_replication_role=origin')
}
const keep = () => db.query('select gridex_utilts_binding.keep_series_v1($1)', [SOURCE])
const kept = () => row<number>("select count(*)::int r from gridex_utilts_binding.kept_readings where reader='gridex_utilts_binding.series_tokens_v1'")
const own = (raw: string, series: string) => row<unknown>(`select gridex_utilts_binding.series_of_v1($1,encode(sha256(convert_to($1,'UTF8')),'hex'),$2) r`, [raw, series])

beforeAll(async () => { db = await createFullCanonicalDatabase(); await applyE66Series(db) }, 300_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec('set session_replication_role=replica; delete from gridex_utilts_binding.kept_readings; delete from ediel_messages; set session_replication_role=origin')
  await put(SOURCE, RAW)
})

it('varje serie är densamma i nästa transaktion som när hela filen läses, och inget annat blir kvar', async () => {
  await keep()
  expect(await kept()).toBe(SERIES)
  for (const n of [0, 1, SERIES - 1]) {
    expect(await own(RAW, `SERIE${n}`)).toEqual(await row('select gridex_utilts_binding.series_tokens_v1(gridex_utilts_binding.wire_tokens_v1($1),$2) r', [RAW, `SERIE${n}`]))
  }
  expect(await row('select count(*)::int r from gridex_utilts_binding.prepared_readings')).toBe(0)
  // En gång till skriver inget nytt.
  const before = await row("select max(created_at)::text r from gridex_utilts_binding.kept_readings")
  await keep()
  expect(await row("select max(created_at)::text r from gridex_utilts_binding.kept_readings")).toBe(before)
}, 120_000)

it('en annan fil med samma serier får aldrig den första filens läsning', async () => {
  await keep()
  const changed = wire('91300')
  await put(OTHER, changed)
  expect(JSON.stringify(await own(changed, 'SERIE1'))).toContain('91300')
  expect(JSON.stringify(await own(RAW, 'SERIE1'))).not.toContain('91300')
}, 120_000)

it('en ändrad läsare gör det sparade ogiltigt', async () => {
  await keep()
  await db.exec(`update gridex_utilts_binding.kept_readings set reading='[{"tag":"SPARAD"}]' where reader='gridex_utilts_binding.series_tokens_v1'`)
  expect(await own(RAW, 'SERIE1')).toEqual([{ tag: 'SPARAD' }])
  const reader = await row<string>("select pg_get_functiondef('gridex_utilts_binding.decimal_rules_v1(jsonb,text,text)'::regprocedure) r")
  await db.exec(reader)
  expect(JSON.stringify(await own(RAW, 'SERIE1'))).toContain('SERIE1')
  await keep()
  expect(await kept()).toBe(SERIES)
  expect(await row('select count(distinct version)::int r from gridex_utilts_binding.kept_readings')).toBe(1)
}, 120_000)

it('läsningen försvinner med filen, efter ett dygn och kan inte nås av någon roll', async () => {
  await put(OTHER, wire('91300')); await keep()
  await db.query("update gridex_utilts_binding.kept_readings set created_at=now()-interval '25 hours'")
  await db.query('select gridex_utilts_binding.keep_series_v1($1)', [OTHER])
  expect(await row('select array_agg(distinct source_id::text) r from gridex_utilts_binding.kept_readings')).toEqual([OTHER])
  expect(await row("select confdeltype::text r from pg_constraint where conrelid='gridex_utilts_binding.kept_readings'::regclass and contype='f'")).toBe('c')
  for (const role of ['anon', 'authenticated', 'service_role']) {
    expect(await row("select has_table_privilege($1,'gridex_utilts_binding.kept_readings','select,insert,update,delete') r", [role])).toBe(false)
    for (const name of ['kept_version_v1()', 'use_kept_reading_v1(text,bytea)', 'kept_reading_v1(text,text)', 'keep_readings_v1(uuid,text[])', 'keep_series_v1(uuid)']) {
      expect(await row("select has_function_privilege($1,'gridex_utilts_binding.'||$2,'execute') r", [role, name])).toBe(false)
    }
  }
}, 120_000)

it.each([['timvärden', false], ['timvärden med ett register per serie', true]])('faktureringens läsning av serien är densamma som ur hela filen: %s', async (_name, register) => {
  const raw = RAW.replace(/(LOC\+172\+(\d+)::9')/g, (_, location: string, point: string) => `${location}LIN+++8716867000030:::9'DTM+324:202611140000202611150000:719'DTM+354:60:806'MEA+AAZ++KWH'${register ? `@${point}@` : ''}`)
    .replace(/STS\+8\+\+21/g, 'STS+8+21')
    // Med register: ett SEQ för hela serien, som är den form snabbläsningen gäller.
    .replace(/@(\d+)@SEQ\+\+1'(.*?)(?=IDE|UNT)/g, (_, point: string, rest: string) => `SEQ++1'RFF+AES:R${point}'${rest.replace(/SEQ\+\+\d+'/g, '')}`)
  await put(OTHER, raw)
  await db.query('select gridex_utilts_binding.keep_series_v1($1)', [OTHER])
  for (const n of [0, 7, SERIES - 1]) {
    const slice = JSON.stringify(await own(raw, `SERIE${n}`)), series = `SERIE${n}`
    const day = await row<unknown[]>("select gridex_billing_source.observations_e66_quarter_v1($1::jsonb,$2,'.') r", [slice, series])
    expect(day).toHaveLength(24)
    for (const hour of [0, 11, 23]) {
      expect(day[hour]).toEqual(await row("select gridex_billing_source.observation_v1(gridex_utilts_binding.wire_tokens_v1($1),$2,$3,'.') r", [raw, series, hour]))
    }
    expect(day[0]).toMatchObject({ quantityKwh: `${n}.1`, registerCode: register ? expect.stringMatching(/^R7359/) : null })
  }
}, 120_000)

it('en väntad avläsning prövas bara mot serier för samma mätpunkt', async () => {
  const company = '00000000-0000-4000-8000-000000000001', sql = 'select gridex_received_reading_expectations.consider_utilts_source_v1($1,$2,$3)'
  const expected = (point: string) => db.query(`insert into gridex_received_reading_expectations.expectations(company_id,environment,source_message_id,first_line_index,contract,contract_hash)
    values($1,'test',$2,(select count(*) from gridex_received_reading_expectations.expectations),$3,'x')`, [company, OTHER, JSON.stringify({ object: { objectId: point } })])
  const original = await row<string>("select pg_get_functiondef('gridex_utilts_binding.stored_contract_v1(uuid,uuid,text)'::regprocedure) r")
  await db.exec(`set session_replication_role=replica; create table public.prov_seen(tx text);
    create or replace function gridex_utilts_binding.stored_contract_v1(p_company uuid,p_source uuid,p_transaction text) returns jsonb language plpgsql as
      $$ begin insert into public.prov_seen values(p_transaction); return null; end $$`)
  try {
    await db.query('update ediel_messages set company_id=$1 where id=$2', [company, SOURCE])
    await db.query(`insert into gridex_utilts_binding.receipts(source_message_id,company_id,environment,message_code,raw_hash,source_context,membership,contract_version)
      values($1,$2,'test','E66',repeat('0',64),'{}',$3,2)`, [SOURCE, company, JSON.stringify(Array.from({ length: SERIES }, (_, n) => `SERIE${n}`))])
    await db.query(sql, [company, 'test', SOURCE])
    expect((await db.query('select * from prov_seen')).rows).toEqual([])
    await expected('735999888300000007')
    await expected('735999888300099999')
    await db.query(sql, [company, 'test', SOURCE])
    expect((await db.query('select * from prov_seen')).rows).toEqual([{ tx: 'SERIE7' }])
  } finally {
    await db.exec(original)
    await db.exec(`drop table public.prov_seen; delete from gridex_utilts_binding.receipts; delete from gridex_received_reading_expectations.expectations; set session_replication_role=origin`)
  }
}, 120_000)
