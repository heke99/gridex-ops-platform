// r4456: F07, F19
import { expect, it } from 'vitest'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { canonicalUtiltsTransactions } from '@/lib/ediel/utilts/canonicalObservationScope'
import { utiltsCodeChecks } from '@/lib/ediel/utilts/codeChecks'

function check(body: string, header = '', code = 'E66', bgm = code + '::260', version = 'E5SE5A', decimal = '.') {
  const { segments, una } = tokenizeEdifact(`UNA:+${decimal}? 'UNH+1+UTILTS:D:02B:UN:${version}'BGM+${bgm}+DOC+9'${header}IDE+24+TX'${body}UNT+1+1'`)
  const start = segments.findIndex(s => s.tag === 'UNH')
  const transactions = canonicalUtiltsTransactions(segments.slice(start), una, 0)
    .map(tx => ({ transaktion: tx.transactionId, segment: tx.segments }))
  return utiltsCodeChecks({ messageCode: code, una, header: segments.slice(start, segments.findIndex(s => s.tag === 'IDE')),
    transactions, referenceDate: '2026-12-10' })
}

it.each([
  ['208', 'F07', 'NAD+MR+12345:SVK:260', 'NAD+MR+1234:SVK:260'],
  ['207', 'F19', 'NAD+MS+12345:SVK:260', 'NAD+MS+12345::260'],
  ['208', 'F07', 'NAD+MR+1234567890128::9', 'NAD+MR+1234567890129::305'],
  ['509', 'F19', 'NAD+DGG', 'NAD+SE'],
])('%s applies %s to header parties alone', (field, rule, valid, invalid) => {
  expect(check('', valid + "'")).toEqual([])
  expect(check('', invalid + "'")).toMatchObject([{ field, rule, transactionIndex: null, transactionId: null }])
})

it('uses the edition at the reference date and validates the supplied document list and agency', () => {
  expect(check('', '', 'S03', 'S03:SVK:260')).toEqual([])
  expect(check('', '', 'S03')).toMatchObject([{ field: '202', problem: 'list' }])
  expect(check('', '', 'E66', 'E66::999')).toMatchObject([{ field: '202', problem: 'agency' }])
  expect(check('', '', 'X01')).toMatchObject([{ field: '202', problem: 'code' }])
  expect(check('', '', 'E66', 'E66::260', 'BAD')).toMatchObject([{ field: '312', problem: 'code' }])
})

it.each([
  ['513', 'F07', "CCI+++E12::260'CAV+E20::260", "CCI+++E12::260'CAV+E21::260"],
  ['525', 'F07', 'NAD+SE+12345:SVK:260', 'NAD+SE+12345::260'],
  ['526', 'F07', 'NAD+EZ+12345:SVK:260', 'NAD+EZ+12345:SVK:9'],
  ['527', 'F07', "SEQ++1'RFF+AES:A?:B", "SEQ++1'RFF+AES:"],
  ['521', 'F07', "SEQ++1'QTY+42:0", "SEQ++1'QTY+42:BAD"],
  ['209', 'F19', 'LOC+172+123456789012345675::9', 'LOC+172+123456789012345676::9'],
  ['533', 'F19', 'LOC+175+STATION::89', 'LOC+175+STATION::100'],
  ['260a', 'F19', 'LOC+239+ABC:SVK:260', 'LOC+239+ABCD:SVK:260'],
  ['260b', 'F19', 'LOC+232+AAA:SVK:260', 'LOC+232+AAA::260'],
  ['260c', 'F19', 'LOC+233+BBB:SVK:260', 'LOC+233+BBB:SVK:10'],
  ['262', 'F19', 'NAD+DDK+12345:SVK:260', 'NAD+DDK+ABCDE:SVK:260'],
  ['510', 'F19', 'NAD+DDQ+12345:SVK:260', 'NAD+DDQ+123456:SVK:260'],
  ['524', 'F19', 'NAD+BY+12345:SVK:260', 'NAD+BY+12345::260'],
  ['511b', 'F19', 'PIA+1+X:PC:SVK:260+Y:PT:SVK:260', 'PIA+1+X:PC:SVK:260+Y:XX:SVK:260'],
  ['254', 'F19', "CCI+++E02::260'CAV+E01::260", "CCI+++E02::260'CAV+E17::260"],
  ['507a', 'F19', "CCI+++Z01:SVK:260'CAV+:::0", "CCI+++Z01:SVK:260'CAV+:::-1"],
  ['507b', 'F19', "SEQ++1'QTY+136:2'CCI+++Z01:SVK:260'CAV+:::3", "SEQ++1'QTY+136:2'CCI+++Z01:SVK:260'CAV+:::2.1"],
  ['259', 'F19', "SEQ++1'QTY+136:1'CCI+++E07::260'CAV+E12::260", "SEQ++1'QTY+136:1'CCI+++E07::260'CAV+E13::260"],
  ['224', 'F19', "SEQ++1'RFF+SE:1234567890128", "SEQ++1'RFF+SE:1234567890129"],
  ['515', 'F19', "SEQ++1'QTY+135:NULL", "SEQ++1'QTY+135:null"],
  ['516', 'F19', "SEQ++1'QTY+136:-2.3", "SEQ++1'QTY+136:2e3"],
  ['517', 'F19', "SEQ++1'QTY+220:0", "SEQ++1'QTY+220:12k"],
])('%s applies %s to the supplied transaction field', (field, rule, valid, invalid) => {
  expect(check(valid + "'")).toEqual([])
  expect(check(valid + "'IDE+24+T2'" + invalid + "'")).toMatchObject([
    { field, rule, transactionIndex: 1, transactionId: 'T2', segmentIndex: expect.any(Number) },
  ])
})

it('keeps reference checks local to ERR, requests and direct meter references', () => {
  expect(check("RFF+S07:DOC'RFF+TN:TX'", '', 'ERR')).toEqual([])
  expect(check("RFF+ERR:'RFF+TN:'", '', 'ERR')).toMatchObject([
    { field: '503', rule: 'F19' }, { field: '504', rule: 'F19' }, { field: '529', rule: 'F07' },
  ])
  expect(check("RFF+ABC:DOC'", '', 'E73')).toMatchObject([{ field: '503' }])
  expect(check("RFF+TN:TX'RFF+S07'", '', 'E73')).toEqual([])
  expect(check("RFF+TN:'SEQ++1'RFF+MG:ABC'")).toEqual([])
})

it('uses the declared decimal mark and does not infer a field number for unknown qualifiers', () => {
  expect(check("SEQ++1'QTY+194:0,1'QTY+195:NULL'", '', 'E66', 'E66::260', 'E5SE5A', ',')).toEqual([])
  expect(check("NAD+XXX+12345:SVK:260'SEQ++1'QTY+777:1'")).toMatchObject([{ field: 'NAD/3035' }, { field: 'QTY/6063' }])
})

it('retains the physical position of the wrong component or child', () => {
  expect(check("PIA+1+X:PC:SVK:260+Y:PC:SVK:260'")).toMatchObject([{ field: '511b', problem: 'code' }])
  const [parent, child] = check("CCI+++E12::123'CAV+E21::260'")
  expect(child.segmentIndex).toBe(parent.segmentIndex + 1)
  expect(check("SEQ++1'QTY+136:2'RFF+AES:'")).toEqual([])
})
