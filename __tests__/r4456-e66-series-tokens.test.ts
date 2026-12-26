// r4456: 6.3, SV.04
// En stor fil prövas serie för serie. Utfallet är detsamma som när varje kontroll läser hela filen.
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyE66Series } from './helpers/e66SeriesMigrations'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
import { supportedUtiltsConsumptionIdentity } from '@/lib/ediel/utilts/consumptionIdentity'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

const CHECKS = ['gridex_utilts_binding.supported_point_v1(jsonb,text)', 'gridex_utilts_binding.validate_decimal_source_v2(jsonb,jsonb,text)',
  'gridex_utilts_binding.decimal_rules_v1(jsonb,text,text)', 'gridex_utilts_binding.missing_source_quality_v2(jsonb,jsonb)',
  'gridex_billing_source.observation_v1(jsonb,text,integer,text)']
type Token = { tag: string; index: number; elements: string[][] }
let db: PGlite
const row = async <T>(sql: string, params: unknown[]) => (await db.query<{ r: T }>(sql, params)).rows[0].r

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyE66Series(db)
  // Samma kontroller utan uppdelningen, som facit.
  for (const own of CHECKS) {
    const body = await row<string>('select pg_get_functiondef($1::regprocedure) r', [own])
    const whole = body.replace(/ IF jsonb_array_length\(tokens\)>500 THEN tokens:=gridex_utilts_binding\.series_tokens_v1\([^;]+; END IF;\n/, '')
    expect(whole).not.toBe(body)
    await db.exec(whole.replace(/(FUNCTION \w+\.\w+)_v(\d)\(/, '$1_v$2_whole('))
  }
}, 300_000)
afterAll(async () => { await db?.close() })

const HOURS = 24, SERIES = 12, MAX_SERIES = 999, MAX_BYTES = 1024 * 1024
const reference = (n: number) => `SERIE${n}`
const wire = (count = SERIES, hours = HOURS) => ["UNA:+.? '", "UNB+UNOC:3+91100:ZZ+91200:ZZ+261115:0900+PROV1++23-DDQ-E66-T'", "UNH+1+UTILTS:D:02B:UN:E5SE5A'",
  "BGM+E66::260+PROV1+9+AB'", "DTM+137:202611150900:203'", "DTM+735:?+0100:406'", "NAD+MS+91100:SVK:260'", "NAD+MR+91200:SVK:260'",
  ...Array.from({ length: count }, (_, n) => [`IDE+24+${reference(n)}'`, `LOC+172+7359998883000${String(n).padStart(5, '0')}::9'`, "LIN+++8716867000030:::9'",
    "DTM+324:202611140000202611150000:719'", "DTM+597:202611150800:203'", "DTM+354:1:805'", "MEA+AAZ++KWH'",
    ...Array.from({ length: hours }, (_, h) => `SEQ++${h + 1}'QTY+136:${n + h}.${h % 4}'` + (h % 5 === 0 ? "STS+8++21::260'" : ''))].join('')),
  "UNT+1+1'", "UNZ+1+PROV1'"].join('')
const compare = async (tokens: Token[], n: number) => {
  const tx = reference(n), json = JSON.stringify(tokens)
  const item = JSON.stringify({ disposition: 'accepted', transactionId: tx, unit: 'KWH',
    quantities: Array.from({ length: HOURS }, (_, h) => ({ qualifier: '136', value: h % 4 ? `${n + h}.${h % 4}` : String(n + h) })), consumptionContract: { observations: [] } })
  const both = async (name: string, args: string, params: unknown[]) => {
    const read = (suffix: string) => row<unknown>(`select to_jsonb(${name}${suffix}(${args})) r`, params).catch((error: Error) => 'fel: ' + error.message)
    const [now, whole] = [await read(''), await read('_whole')]
    expect(now, `${name} ${tx}`).toEqual(whole)
    return now
  }
  return [
    await both('gridex_utilts_binding.supported_point_v1', '$1::jsonb,$2', [json, tx]),
    await both('gridex_utilts_binding.validate_decimal_source_v2', "$1::jsonb,$2::jsonb,'.'", [json, item]),
    await both('gridex_utilts_binding.decimal_rules_v1', "$1::jsonb,$2,'.'", [json, tx]),
    await both('gridex_utilts_binding.missing_source_quality_v2', '$1::jsonb,$2::jsonb', [json, item]),
    await both('gridex_billing_source.observation_v1', "$1::jsonb,$2,7,'.'", [json, tx]),
  ]
}

it('varje serie i en stor fil får samma utfall som när hela filen läses', async () => {
  const tokens = await row<Token[]>('select gridex_utilts_binding.wire_tokens_v1($1) r', [wire()])
  expect(tokens.length).toBeGreaterThan(500)
  for (let n = 0; n < SERIES; n += 1) {
    const [point, decimal, rules, missing, observation] = await compare(tokens, n)
    expect(point).toBe(`7359998883000${String(n).padStart(5, '0')}`)
    expect(decimal).toBe(true)
    expect(rules).toEqual({ guide: [], functional: [] })
    // Provet anger ingen kvalitet i posten fast filen har en.
    expect(missing).toBe(true)
    expect(observation).toMatchObject({ quantityKwh: `${n + 7}.3`, messageCode: 'E66' })
  }
  const slice = await row<Token[]>('select gridex_utilts_binding.series_tokens_v1(gridex_utilts_binding.wire_tokens_v1($1),$2) r', [wire(), reference(3)])
  expect(slice.length).toBeLessThan(tokens.length / 5)
}, 120_000)

it('fel i filen ger samma utfall: segment som saknas, är dubbla eller hör till en annan serie', async () => {
  const tokens = await row<Token[]>('select gridex_utilts_binding.wire_tokens_v1($1) r', [wire()])
  const renumber = (list: Token[]) => list.map((token, index) => ({ ...token, index }))
  let seed = 7
  const next = (limit: number) => { seed = (seed * 48271) % 2147483647; return seed % limit }
  const heads = tokens.flatMap((token, at) => ['UNB', 'UNH', 'BGM', 'DTM', 'NAD', 'IDE', 'LOC', 'LIN', 'MEA', 'UNT', 'UNZ'].includes(token.tag) ? [at] : [])
  const outcomes = new Set<string>()
  for (let round = 0; round < 90; round += 1) {
    const at = round % 3 ? heads[next(heads.length)] : next(tokens.length), list = [...tokens]
    if (round % 4 === 0) list.splice(at, 1)
    else if (round % 4 === 1) list.splice(at, 0, tokens[at])
    else if (round % 4 === 2) list.splice(next(tokens.length), 0, tokens[at])
    else list[at] = { ...tokens[at], elements: tokens[at].elements.map((element, own) => own === 2 ? [reference(next(SERIES))] : element) }
    const hit = Math.max(0, list.slice(0, at + 1).filter(token => token.tag === 'IDE').length - 1)
    for (const n of new Set([Math.min(hit, SERIES - 1), next(SERIES)])) outcomes.add(JSON.stringify((await compare(renumber(list), n)).slice(0, 2)))
  }
  // Slumpen har träffat både godkända och avvisade fall.
  expect(outcomes.size).toBeGreaterThan(5)
}, 300_000)

it('färdiga läsningar före låset är samma serier, och gäller bara exakt den prövade filen och serien', async () => {
  const hash = (text: string) => row<string>("select encode(sha256(convert_to($1,'UTF8')),'hex') r", [text])
  const LARGE = 50
  expect(Buffer.byteLength(wire(LARGE))).toBeGreaterThan(32_768)
  // En dubbel IDE och en serie som saknar egna värden finns med.
  const broken = recountEdifactUnt(wire(LARGE).replace(`IDE+24+${reference(5)}'`, `IDE+24+${reference(4)}'`).replace("UNT+1+1'", "IDE+24+TOM'UNT+1+1'"))
  for (const raw of [wire(LARGE), broken]) {
    const source = '00000000-0000-4000-8000-000000000071'
    await db.exec(`set session_replication_role=replica; delete from ediel_messages where id='${source}'`)
    await db.query(`insert into ediel_messages(id,environment,direction,message_standard,message_family,message_code,status,raw_payload)
      values($1,'test','inbound','edifact','UTILTS','E66','received',$2)`, [source, raw])
    await db.exec('set session_replication_role=origin')
    const rawHash = await hash(raw)
    await db.transaction(async tx => {
      const one = async <T>(sql: string, params: unknown[]) => (await tx.query<{ r: T }>(sql, params)).rows[0].r
      await tx.query('select gridex_utilts_binding.prepare_series_checks_v1($1,$2)', [source, JSON.stringify([{ transactionId: reference(2), disposition: 'accepted' }])])
      for (const own of [...Array.from({ length: LARGE }, (_, n) => reference(n)), 'TOM']) {
        const sql = (reader: string) => `select ${reader} r`
        const ready = await one<Token[]>(sql('gridex_utilts_binding.series_of_v1($1,$2,$3)'), [raw, rawHash, own])
        const whole = await one<Token[]>(sql('gridex_utilts_binding.series_tokens_v1(gridex_utilts_binding.wire_tokens_v1($1),$2)'), [raw, own])
        // Finns serien inte i filen läses hela filen, och kontrollen avgör själv.
        if (!raw.includes(`IDE+24+${own}'`)) expect(ready.length).toBeGreaterThan(500)
        else expect(ready).toEqual(whole)
      }
      // Ett ofullständigt beslut lämnar inget godkänt utfall.
      expect(await one('select count(*)::int r from gridex_utilts_binding.prepared_readings where reader=$1', ['gridex_utilts_binding.stored_contract_tokens_v1'])).toBe(0)
      await tx.query(`select gridex_utilts_binding.remember_reading_v1('gridex_utilts_binding.stored_contract_tokens_v1',gridex_utilts_binding.readings_key_v1('a',$1,'c','d'),'true')`, [rawHash])
      const known = (...key: string[]) => one('select gridex_utilts_binding.series_checked_v1($1,$2,$3,$4) r', key)
      expect(await known('a', rawHash, 'c', 'd')).toBe(true)
      for (const other of [['b', rawHash, 'c', 'd'], ['a', 'x', 'c', 'd'], ['a', rawHash, 'x', 'd'], ['a', rawHash, 'c', 'x']]) expect(await known(...other)).toBe(false)
    })
    expect(await row('select count(*)::int r from gridex_utilts_binding.prepared_readings', [])).toBe(0)
  }
}, 120_000)

// UTILTS 25-A-5 avsnitt 3.6.20: högst 1 MB och 999 serier i en överföring.
it('en fil med 999 serier läses, men inte en fil över 1 MB', () => {
  const largest = recountEdifactUnt(wire(MAX_SERIES))
  expect(Buffer.byteLength(largest)).toBeGreaterThan(256 * 1024)
  expect(Buffer.byteLength(largest)).toBeLessThan(MAX_BYTES)
  for (const n of [0, 500, MAX_SERIES - 1]) {
    expect(supportedUtiltsConsumptionIdentity(largest, n)).toEqual({ transactionId: reference(n), point: `7359998883000${String(n).padStart(5, '0')}` })
  }
  expect(supportedUtiltsConsumptionIdentity(largest, MAX_SERIES)).toBeNull()
  const over = recountEdifactUnt(wire(MAX_SERIES, HOURS * 3))
  expect(Buffer.byteLength(over)).toBeGreaterThan(MAX_BYTES)
  expect(supportedUtiltsConsumptionIdentity(over, 0)).toBeNull()
}, 120_000)
