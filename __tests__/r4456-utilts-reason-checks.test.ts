// r4456: NY.05, F19
import { expect, it } from 'vitest'
import { observeUtiltsFieldScopes } from '@/lib/ediel/utilts/fieldMatrixOccurrences'
import { utiltsReasonChecks } from '@/lib/ediel/utilts/reasonChecks'

const method = (value:string) => "CCI+++E02::260'CAV+" + value + "::260'"
const reason = (value:string) => 'STS+7++' + value + "'"

function review(messageCode:string, groups:string[], receiverRole:'DDQ'|'DGI'|null='DDQ') {
  const raw = "UNH+1+UTILTS:D:97A:UN:E5SE5A'BGM+" + messageCode + "+DOC+9'"
    + groups.map((group,i) => 'IDE+24+TX' + i + "'" + group).join('') + "UNT+1+1'"
  const {transactions,una} = observeUtiltsFieldScopes(raw)
  return utiltsReasonChecks({messageCode,receiverRole,una,transactions:transactions.map(tx => ({
    transaktion:tx.referenceNumber,segment:[...tx.segments,...tx.observations.flatMap(o=>o.segments)],
  }))})
}

it.each(['S02','S03'])('requires the planning reason with its list on %s', code => {
  expect(review(code,[reason('Z01:SVK:260')])).toEqual([])
  expect(review(code,[reason('E88::260')])).toMatchObject([{
    transactionId:'TX0',transactionIndex:0,field:'223',problem:'code',actual:'E88',expected:'Z01',segmentIndex:3,
  }])
  expect(review(code,[reason('Z01::260')])).toMatchObject([{problem:'list'}])
  expect(review(code,[reason('Z01:SVK:999')])).toMatchObject([{problem:'agency'}])
  expect(review(code,[reason('Z01:SVK:260')],'DGI')).toMatchObject([{problem:'role'}])
})

it.each(['E31','S05'])('uses each %s transaction’s own settlement method', code => {
  expect(review(code,[reason('E43::260')+method('E01')])).toEqual([])
  expect(review(code,[reason('E44::260')+method('E02')])).toEqual([])
  expect(review(code,[reason('E43::260')+method('E02')])).toMatchObject([{problem:'code',expected:'E44'}])
  expect(review(code,[reason('E44::260')+method('E01')])).toMatchObject([{problem:'code',expected:'E43'}])
  for (const ambiguous of ['',method('E01')+method('E02'),"SEQ++1'"+method('E01')]) {
    expect(review(code,[reason('E43::260')+method('E01'),reason('E43::260')+ambiguous]))
      .toMatchObject([{transactionIndex:1,transactionId:'TX1',problem:'settlement',expected:null}])
  }
})

it.each([
  ['E66','DDQ','E88','E23'],['E66','DGI','E23','E88'],['S07','DDQ','E23','E88'],
] as const)('leaves deviations for %s / %s to the agreement owner', (code,role,expected,other) => {
  expect(review(code,[reason(expected+'::260')],role)).toEqual([])
  expect(review(code,[reason(other+'::260')],role)).toMatchObject([{problem:'agreement',actual:other,expected}])
  expect(review(code,[reason(expected+'::260')],null)).toMatchObject([{problem:'role',expected:null}])
})

it('identifies all mixed reasons even where each method would match separately', () => {
  expect(review('E31',[reason('E44::260')+method('E02'),reason('E43::260')+method('E01')])).toMatchObject([
    {problem:'mixed',transactionIndex:0,transactionId:'TX0'}, {problem:'mixed',transactionIndex:1,transactionId:'TX1'},
  ])
})
it('never borrows from another IDE, an observation or an error qualifier', () => {
  expect(review('S03',[reason('Z01:SVK:260'),"STS+E01+41+E50::260'SEQ++1'"+reason('Z01:SVK:260')]))
    .toMatchObject([{problem:'missing',transactionId:'TX1',actual:null,segmentIndex:null}])
  expect(review('S03',[reason('Z01:SVK:260').repeat(2)])).toMatchObject([{problem:'duplicate'}])
  expect(review('S03',[reason('Z01:SVK:260')+"SEQ++1'STS+8+21'"+reason('E88::260')])).toEqual([])
})
it('does not impose a new request or error policy', () => {
  for (const code of ['E73','E74','ERR']) expect(review(code,[reason('E88::260')])).toEqual([])
})

it('does not trust an unqualified settlement characteristic when deciding the reason', () => {
  expect(review('E31',[reason('E43::260')+"CCI+++E02::999'CAV+E01::260'"]))
    .toMatchObject([{problem:'settlement',expected:null}])
})

it('handles local separators and uses only the supplied transaction identity', () => {
  const {transactions,una} = observeUtiltsFieldScopes('UNA*;.! ~UNH;1;UTILTS*D*97A*UN*E5SE5A~BGM;S03;D;9~IDE;24;REF!*X~STS;7;;E88**260~UNT;5;1~')
  expect(utiltsReasonChecks({messageCode:'S03',receiverRole:'DDQ',una,transactions:transactions.map(tx => ({
    transaktion:tx.referenceNumber,segment:tx.segments,
  }))})).toMatchObject([{problem:'code',transactionId:'REF*X',actual:'E88',expected:'Z01'}])
})
