// r4456: V03, A-BLANK-CRLF
// The server compares every stored segment number with the original before it is saved (receivedRegisterValidationBinding),
// and the database looks up the same LIN by that number. Both must therefore count the segments of an original alike.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { bindReceivedRegisterValidation } from '@/lib/ediel/core/receivedRegisterValidationBinding'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { projectProdatRegisterValidation } from '@/lib/ediel/prodat/prodatRegisterValidationEvidence'

let db: PGlite
beforeAll(async () => {
  db = new PGlite()
  const schema = readFileSync('supabase/schema.sql', 'utf8')
  const definition = (name: string) => {
    const start = schema.indexOf(`\nCREATE FUNCTION ${name}(`), quote = /\bAS (\$\w*\$)/.exec(schema.slice(start))!
    return schema.slice(start, schema.indexOf(`${quote[1]};`, start + quote.index + quote[0].length) + quote[1].length + 1)
  }
  await db.exec(`create schema gridex_utilts_binding; create schema gridex_received_sources;
    create function gridex_utilts_binding.prepared_reading_v1(text, text) returns jsonb language sql as 'select null::jsonb'`)
  for (const name of ['gridex_utilts_binding.wire_tokens_by_split_v1', 'gridex_utilts_binding.wire_tokens_v1', 'gridex_received_sources.wire_tokens_bounded_v1',
    'gridex_received_sources.closure_wire_tokens_v2', 'gridex_received_sources.received_prodat_spacing_v1', 'gridex_received_sources.z02_readable_wire_v1']) await db.exec(definition(name))
}, 120_000)
afterAll(() => db?.close())

type Shape = { code: string; objects: number; filler?: number; una?: string; line?: string; blank?: string; bare?: string; notes?: string }
function wire({ code, objects, filler = 0, una = '', line = '', blank = '', bare, notes = 'TEXT' }: Shape) {
  const own = (index: number) => [bare === undefined ? `LIN+${index + 1}++7359999${String(index).padStart(11, '0')}:::9` : `LIN+${index + 1}${bare}`, `RFF+LI:R${index}`,
    'CCI++Z13', 'CAV+Z96', ...Array.from({ length: filler }, () => `FTX+AAI+++${notes}`), `NAD+UD+USER::89++Test+Street+Town++12345+${blank}`]
  const body = ['UNB+UNOC:3+11111:14+22222:14+270401:0000+I', 'UNH+M+PRODAT:D:97A:UN:E2SE7A', `BGM+${code}+DOC+9`,
    'NAD+FR+11111:160:SVK', 'NAD+DO+22222:160:SVK', ...Array.from({ length: objects }, (_, index) => own(index)).flat()]
  const raw = [...body, `UNT+${body.length}+M`, 'UNZ+1+I'].map(segment => `${segment}'`).join(line) + line
  return una ? una + raw.replace(/[+:'?]/g, mark => ({ '+': una[4], ':': una[3], "'": una[8], '?': una[6] })[mark]!) : raw
}
const shapes: [string, Shape][] = [
  ['one line of text', { code: 'Z04', objects: 3 }],
  ['line breaks and advice', { code: 'Z04', objects: 3, line: '\r\n', una: "UNA:+.? '" }],
  ['its own separators', { code: 'Z04', objects: 3, una: 'UNA^|.\\ ~' }],
  ['released marks', { code: 'Z05', objects: 3, filler: 2, notes: "A?'B?+C??" }],
  ['a blank country in Z04', { code: 'Z04', objects: 3, blank: '  ' }],
  ['a blank country in Z02', { code: 'Z02', objects: 3, blank: '  ' }],
  ['Z14 lines without an identity, with blanks last', { code: 'Z14', objects: 3, bare: '++  ' }],
  ['line numbers above 8192', { code: 'Z04', objects: 999, filler: 6, blank: '  ' }],
]
const inDatabase = async (raw: string) => (await db.query<{ v: number[] | null }>(`select jsonb_agg(t->'index' order by (t->>'index')::int) v
  from jsonb_array_elements(gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.z02_readable_wire_v1(gridex_received_sources.received_prodat_spacing_v1($1)))) t
  where t->>'tag' = 'LIN'`, [raw])).rows[0].v

it.each(shapes)('counts segments as the database does, and refuses any other number: %s', async (name, shape) => {
  const raw = wire(shape), read = tokenizeEdifact(raw)
  const evidence = projectProdatRegisterValidation({ code: shape.code, rawSegments: read.segments.map(segment => segment.raw), una: read.una,
    registerIssues: [], fieldIssues: [], completeRuleSelection: true, handledFields: new Set(['314']) })
  const numbers = evidence.objects.flatMap(object => object.registers.map(register => register.segmentIndex))
  expect(numbers).toHaveLength(shape.objects)
  if (name.includes('8192')) expect(numbers.at(-1)).toBeGreaterThan(8192)
  expect(await inDatabase(raw)).toEqual(numbers)
  expect(bindReceivedRegisterValidation(evidence, raw)).toEqual(evidence)
  for (const wrong of [numbers.at(-1)! + 1, numbers.at(-1)! - 1, numbers[0]]) {
    const changed = structuredClone(evidence)
    changed.objects.at(-1)!.registers[0].segmentIndex = wrong
    expect(bindReceivedRegisterValidation(changed, raw)).toBeNull()
  }
}, 120_000)
