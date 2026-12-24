// r4456: NY.24, R5.24, F11
// Databasens prövning av ett APERAK med fel 40 godtar den föreskrivna texten, ensam eller följd av
// kund-id, och inget annat. Alla identiteter är påhittade.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { CANONICAL_ACK_GUIDE_CONSTRAINTS } from '@/lib/ediel/rulebook/ackGuidePolicy'
import { PRODAT_APERAK_APPLICATION_TEXTS, prodatApplicationTextAllowed } from '@/lib/ediel/prodat/prodatAperakText'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const POINT = '735123456789012345'
const TEXT = PRODAT_APERAK_APPLICATION_TEXTS['105']
const wire = (rows: string[]) => rows.join("'") + "'"
const ORIGINAL = wire(['UNB+UNOC:3+91100:ZZ+12345:14+261101:1200+1++23-DDQ-PRODAT', 'UNH+1+PRODAT:D:97A:UN:E2SE6A', 'BGM+Z02+D+9+AB',
  'NAD+FR+91100:160:SVK+++++++SE', 'NAD+DO+12345:160:SVK+++++++SE', `LIN+1++${POINT}:::9`, 'CCI++Z04', 'CAV+Z12', 'CCI++Z13', 'CAV+Z22',
  'RFF+Z05:GRID', 'NAD+UD+KUND-TEST:SE2:260++Test Person+Testgatan 1+Teststad++12345+SE', 'UNT+12+1', 'UNZ+1+1'])
const answer = (text: string) => wire(['UNB+UNOC:3+12345:14+91100:ZZ+261101:1201+9++23-DDQ-PRODAT', 'UNH+1+APERAK:D:96A:UN:E2SE6A', 'BGM+++27',
  'DTM+137:202611011201:203', 'RFF+ACW:D', 'NAD+FR+12345:160:SVK+++++++SE', 'NAD+DO+91100:160:SVK+++++++SE', 'ERC+40::260',
  `FTX+AAO++105::260+${text}`, `RFF+Z07:${POINT}`, 'UNT+10+1', 'UNZ+1+9'])
const OBJECT = { id: POINT, li: null, lineIndex: 5, registerLineIndices: [5], outcome: 'negative' }
let db: PGlite

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20270103300000_ediel_application_error_customer_id')
}, 240_000)
afterAll(() => db?.close())

const accepted = async (text: string) => (await db.query<{ planned: boolean }>(
  'select gridex_ediel_ack_guide.validate_prodat_planned_v1($1,$2,$3::text::jsonb,$4::text::jsonb) planned',
  [answer(text), ORIGINAL, JSON.stringify({ constraints: CANONICAL_ACK_GUIDE_CONSTRAINTS }), JSON.stringify([OBJECT])])).rows[0].planned

it.each([
  ['bara den föreskrivna texten', TEXT, true],
  ['texten och kund-id', `${TEXT}, kundid=KUND-TEST`, true],
  ['tomt kund-id', `${TEXT}, kundid=`, false],
  ['annat tillägg', `${TEXT}, kund KUND-TEST`, false],
  ['fel text med kund-id', 'Anläggningen saknas, kundid=KUND-TEST', false],
  ['texten för en annan kod', PRODAT_APERAK_APPLICATION_TEXTS['107'], false],
  ['över 70 tecken', `${TEXT}, kundid=${'9'.repeat(40)}`, false],
])('fel 40/105: %s', async (_name, text, expected) => {
  expect(await accepted(text)).toBe(expected)
  if (Array.from(text).length <= 70) expect(prodatApplicationTextAllowed(text, TEXT)).toBe(expected)
})
