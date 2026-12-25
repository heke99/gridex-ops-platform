// r4456: 4.2
// Both editions are read alike during the overlap. The edition locks come from the migrations.
// The same inbound fixture is tested twice during the overlap. Only UNH/0057
// changes. These private parsers do not choose a date, send or store a reply.
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { functionDdl } from './helpers/canonicalPgliteSchema'
import { applyProdatEditionLocks } from './helpers/prodatEditionLocks'

const db = new PGlite()
beforeAll(async () => {
  const routines = [
    'gridex_utilts_binding.wire_tokens_by_split_v1',
    'gridex_utilts_binding.wire_tokens_v1',
    'gridex_received_sources.wire_tokens_bounded_v1',
    'gridex_received_sources.closure_wire_tokens_v1',
    'gridex_received_sources.closure_wire_tokens_v2',
    'gridex_received_sources.z05_wire_structure_v1',
    'gridex_received_sources.rejected_z04h_raw_segment_v1',
    'gridex_ediel_technical_ack.envelope_segments_v1',
    'gridex_ediel_technical_ack.envelope',
    'gridex_received_sources.correction_wire_exact_v1',
    'gridex_received_sources.rejected_z04h_identity_scope_v1',
    'gridex_ediel_header_negative_birth.classify_v1',
  ]
  await db.exec(`
    create schema gridex_utilts_binding;
    create schema gridex_received_sources;
    create schema gridex_ediel_technical_ack;
    create schema gridex_ediel_header_negative_birth;
    ${routines.map(name => functionDdl(name)).join('\n')}
  `)
  await applyProdatEditionLocks(db)
  await db.exec('set default_transaction_read_only = on')
},30_000)
afterAll(async () => { await db.close() })

type Version = 'E2SE6A' | 'E2SE7A' | 'E2SE8A'
const point = '735999000000000001'
const scope = {
  messageIndex: 0, messageReference: 'T1', objectId: point, identityAgency: '9',
  registers: [{ lineIndex: 0, lineNumber: '1', registerIndex: null, registerPosition: 1, segmentIndex: 6 }],
}
function wire(version: Version, code: 'Z04' | 'Z05', objectId: string, reason?: string) {
  const parts = [
    'UNB+UNOC:3+99001:ZZ+99002:ZZ+270405:1200+TEST1++23-DDQ-PRODAT++++1',
    `UNH+T1+PRODAT:D:97A:UN:${version}`, `BGM+${code}+TESTDOC+9+AB`,
    'DTM+ZZZ:1:805', 'NAD+FR+99001:160:SVK', 'NAD+DO+99002:160:SVK', `LIN+1++${objectId}:::9`,
  ]
  if (code === 'Z05') parts.push('DTM+93:202704060000:203')
  if (reason) parts.push('CCI++Z13', `CAV+${reason}`)
  parts.push('RFF+LI:TESTCASE')
  return [...parts, `UNT+${parts.length}+T1`, 'UNZ+1+TEST1', ''].join("'")
}
async function probe(sql: string, raw: string, object?: object) {
  return (await db.query<{ actual: unknown }>(sql, object ? [raw,object] : [raw])).rows[0].actual
}

it('correction_wire_exact_v1 reads Z05C on both versions', async () => {
  const read = (v: Version) => probe('select gridex_received_sources.correction_wire_exact_v1($1,$2) actual',
    wire(v,'Z05',point,'Z24'),scope)
  const expected = { messageCode: 'Z05', subtype: 'C', reason: 'Z24', caseReference: 'TESTCASE', object: scope }
  expect(await read('E2SE6A')).toMatchObject(expected)
  expect(await read('E2SE7A')).toEqual(await read('E2SE6A'))
  expect(await read('E2SE8A')).toBeNull()
})

it('rejected_z04h_identity_scope_v1 is true on both versions', async () => {
  const read = (v: Version) => probe('select gridex_received_sources.rejected_z04h_identity_scope_v1($1,$2) actual',
    wire(v,'Z04','','Z25'),{ ...scope, disposition: 'rejected', objectId: null })
  expect(await read('E2SE6A')).toBe(true)
  expect(await read('E2SE7A')).toBe(true)
  expect(await read('E2SE8A')).toBe(false)
})

it('header_negative_birth.classify_v1 finds object field 223 on both versions',async()=>{
  const read = (v: Version) => probe('select gridex_ediel_header_negative_birth.classify_v1($1) actual',
    wire(v,'Z04',point))
  const expected = { fieldCode: '223', physicalCode: 'Z04', negativeScope: 'object',
    ownOccurrence: { objectId: point, lineItemReference: 'TESTCASE', firstLineIndex: 6 } }
  expect(await read('E2SE6A')).toMatchObject(expected)
  expect(await read('E2SE7A')).toEqual(await read('E2SE6A'))
  expect(await read('E2SE8A')).toBeNull()
})
