import { resolveUtiltsHeaderGuideIssues } from '@/lib/ediel/utilts/headerGuide'
import { evaluateRule, getRule, rulesForStage } from '@/lib/ediel/rules/registry'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { resolveUtiltsFieldConditions } from '@/lib/ediel/utilts/fieldMatrixConditions'
import { observeUtiltsFieldScopes, readUtiltsFieldOccurrences } from '@/lib/ediel/utilts/fieldMatrixOccurrences'
import { evaluateUtiltsFieldMatrix, selectUtiltsFieldRules } from '@/lib/ediel/utilts/fieldMatrixProjection'
import {
  isUtiltsCodeReceivable,
  isUtiltsCodeSendable,
  resolveUtiltsSupportStatus,
} from '@/lib/ediel/utilts/utiltsMessageSupportRegistry'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { validateUnsmGrammar } from '@/lib/ediel/core/unsmGrammar'
import { expect, it } from 'vitest'
import { s07ReceiptReview } from '@/lib/ediel/utilts/s07ReceiptReview'
import { energyHandoffMessage, observationHandoffMessage } from './helpers/utiltsObservationHandoff'
const referenceDate = '2026-12-13'
const at = referenceDate + 'T12:00:00Z'
function excerpt(...parts: string[]) {
  const body = ['UNH+1+UTILTS:D:02B:UN:E5SE5A', 'BGM+S07:SVK:260+D+9+AB', ...parts].filter(Boolean).join("'")
  return body + "'UNT+" + (body.split("'").length + 1) + "+1'"
}
const quarter = 'DTM+354:15:806'
const month = 'DTM+354:1:802'
const stamp = 'DTM+597:202611011200:203'
const origin = "CCI+++E22::260'CAV+E27::260"
it('AV09 D44 F530a receipt isolates each physical reading even with repeated IDE labels and no date', () => {
  const raw = excerpt(
    'IDE+24+PRIVATE', stamp, quarter, 'SEQ++1', 'RFF+AES:901', 'RFF+MG:METERX',
    'QTY+220:NULL', stamp, stamp, origin, 'QTY+136:123.456', stamp,
    'IDE+24+PRIVATE', stamp, quarter, 'SEQ++1', 'QTY+136:NULL', 'STS+8+46',
    'IDE+24+THIRD', stamp, quarter, 'SEQ++1', 'QTY+220:0', origin, 'QTY+136:99', stamp,
  )
  const report = s07ReceiptReview({ rawPayload: raw, at, selectedGuideRevision: '25-A-5' })!
  expect(report.transactions).toMatchObject([
    { transactionIndex: 0, readingCount: 1, energyCount: 1, readingDates: [
      { observationIndex: 0, reason: 'source_conflict', missingReading: true },
    ] },
    { transactionIndex: 1, readingCount: 0, energyCount: 1, readingDates: [] },
    { transactionIndex: 2, readingCount: 1, energyCount: 1, readingDates: [
      { observationIndex: 0, reason: 'source_conflict', missingReading: false, segmentIndexes: [] },
    ] },
  ])
  const [first] = report.transactions[0].readingDates
  expect(first.segmentIndexes).toEqual([first.quantitySegmentIndex + 1, first.quantitySegmentIndex + 2])
  expect(JSON.stringify(report)).not.toMatch(/PRIVATE|THIRD|METERX|123\.456|20261101|instant/)
  const custom = 'UNA*;,! ~' + raw.replaceAll("'", '~').replaceAll('+', ';').replaceAll(':', '*').replace('.', ',')
  expect(s07ReceiptReview({ rawPayload: custom, at, selectedGuideRevision: '25-A-5' })).toEqual(report)
})

it('AV09 D44 F530a receipt leaves energy-only fields available without a reading date conflict', () => {
  const rawPayload = energyHandoffMessage(referenceDate).raw_payload!
    .replace('BGM+E66::260', 'BGM+S07:SVK:260').replace('23-DDQ-E66-', '23-DDQ-S07-')
  const report = s07ReceiptReview({ rawPayload, at, selectedGuideRevision: '25-A-5' })
  expect(report?.transactions).toMatchObject([{
    transactionIndex: 0, energyCount: 1, readingDates: [], readingCount: 0,
    fields: { '209': 'present', '260a': 'present', '264': 'present', '513': 'present' },
  }])
  expect(JSON.stringify(report)).not.toMatch(/GRIDEX|735999260731000007|source_conflict/)
})

it('AV09 D44 F530a receipt rejects wrong versions and never borrows a neighbouring message', () => {
  const rawPayload = excerpt('IDE+24+T', quarter, 'SEQ++1', 'QTY+220:0', stamp)
  const selectedGuideRevision = '25-A-5'
  for (const raw of [rawPayload.replace('BGM+S07', 'BGM+E66'), rawPayload + rawPayload, rawPayload.replace('E5SE5A','E5SE4A')]) {
    expect(s07ReceiptReview({ rawPayload: raw, at, selectedGuideRevision })).toBeUndefined()
  }
  expect(s07ReceiptReview({ rawPayload, at, selectedGuideRevision: '25-A-4' })).toBeUndefined()
  expect(s07ReceiptReview({ rawPayload, at: '2026-09-30T12:00:00Z', selectedGuideRevision })).toBeUndefined()
})

it('AV09 D44 F224 F527 F520 receipt keeps agreement and settlement review separate from issues', () => {
  const rawPayload = excerpt(
    'IDE+24+PRIVATE', quarter, 'SEQ++1', 'RFF+AES:902', 'RFF+SE:ABC123', 'QTY+220:0', origin,
    'SEQ++2', 'QTY+136:2', 'STS+8+21', 'SEQ++3', 'QTY+136:NULL', 'STS+8+46',
    'IDE+24+SECOND', quarter, 'SEQ++1', 'QTY+136:1', 'STS+8+46',
  )
  const report = s07ReceiptReview({ rawPayload, at, selectedGuideRevision: '25-A-5' })!
  const [first, second] = report.transactions
  expect(first.readingDates).toMatchObject([{ observationIndex: 0, registerStatus: 'agreement_review', meterStatus: 'unresolved' }])
  expect(first.dailySettlementReview).toMatchObject([{ observationIndex: 1 }])
  expect(first.fieldIssues).toEqual([])
  expect(second.dailySettlementReview).toEqual([])
  expect(second.fieldIssues).toMatchObject([{ observationIndex: 0, fields: ['520'] }])
  expect(JSON.stringify(report)).not.toMatch(/PRIVATE|ABC123|SECOND/)
})
it.each([
  ['AES:101:X', 'MG:M1', 'present'],
  ['AES:101', 'MG:M1:EXTRA', 'present'],
  ['AES:101:1', 'SE:7300011000017:2', 'present'],
  ['AES:101:1', 'SE:7300011000018:2', 'invalid_check_digit'],
])('AV09 S07 F224 F527 qualified C506 preserves %s and %s for manual review', (aes, meter, status) => {
  const rawPayload = observationHandoffMessage(referenceDate).raw_payload!
    .replace('BGM+E66::260', 'BGM+S07:SVK:260').replace('23-DDQ-E66-', '23-DDQ-S07-')
    .replace('RFF+AES:101', 'RFF+' + aes).replace('RFF+MG:M-GRIDEX-2607-01', 'RFF+' + meter)
  expect(validateUnsmGrammar(rawPayload, { direction: 'inbound' })).toMatchObject({ syntaxOk: true, qualification: 'qualified' })
  const [tx] = s07ReceiptReview({ rawPayload, at, selectedGuideRevision: '25-A-5' })!.transactions
  expect(tx.readingDates[0]).toMatchObject({ meterStatus: status, registerStatus: 'present' })
  expect(tx.readingDates[1].meterStatus).toBe('omitted')
  expect(tx.fieldIssues.some(issue => issue.fields.includes('224'))).toBe(status !== 'present')
})

it('F224 and F527 stay with the first reading of the same register in each physical IDE', () => {
  const reading = ['SEQ++1', 'RFF+AES:101', 'RFF+MG:M1', 'QTY+220:0', origin]
  const rawPayload = excerpt('IDE+24+X', month, ...reading, ...reading,
    'IDE+24+X', month, ...reading, 'SEQ++1', 'RFF+SE:7300011000018', 'QTY+220:0', origin)
  const [a, b] = s07ReceiptReview({ rawPayload, at, selectedGuideRevision: '25-A-5' })!.transactions
  expect(a.readingDates.map(r => r.meterStatus)).toEqual(['present', 'unexpected'])
  expect(b.readingDates.map(r => r.meterStatus)).toEqual(['present', 'invalid_check_digit'])
  expect(b.fieldIssues).toMatchObject([{ observationIndex: 1, fields: ['527','224'] }])
})
it.each([
  ['year', 'DTM+354:1:801', 'incompatible'],
  ['month', month, 'incompatible'],
  ['day', 'DTM+354:1:804', 'incompatible'],
  ['quarter', quarter, 'high'],
  ['hour', 'DTM+354:60:806', 'high'],
  ['absent', '', 'unknown'],
  ['duplicate', quarter + "'" + quarter, 'unknown'],
  ['conflict', month + "'" + quarter, 'unknown'],
  ['unsupported', 'DTM+354:1:805', 'unknown'],
  ['malformed', 'DTM+354:15:806:OTHER', 'unknown'],
])('S07 F520 temporary energy with %s resolution', (_, dtm, kind) => {
  const raw = excerpt(
    'IDE+24+PRIVATE', dtm, 'MEA+AAZ++KWH', 'SEQ++1', 'QTY+136:0', 'STS+8+21', 'QTY+136:2', 'STS+8+56',
    'IDE+24+SECOND', quarter, 'SEQ++1', 'QTY+136:0', 'STS+8+21',
  )
  const custom = 'UNA*;,! ~' + raw.replaceAll("'", '~').replaceAll('+', ';').replaceAll(':', '*')
  for (const rawPayload of [raw, custom]) {
    const [first, second] = s07ReceiptReview({ rawPayload, at, selectedGuideRevision: '25-A-5' })!.transactions
    const location = { observationIndex: 0, quantitySegmentIndex: tokenizeEdifact(rawPayload).segments.find(s => s.tag === 'QTY')!.index }
    expect(first.dailySettlementReview).toEqual(kind === 'high' ? [location] : [])
    expect(first.resolutionReview ?? []).toEqual(kind === 'unknown' ? [location] : [])
    expect(first.fieldIssues.filter(i => i.fields.includes('520'))).toEqual(kind === 'incompatible'
      ? [{ observationIndex: 0, segmentIndex: location.quantitySegmentIndex, fields: ['520'] }] : [])
    expect(second.dailySettlementReview).toMatchObject([{ observationIndex: 0 }])
    expect(second.resolutionReview ?? []).toEqual([])
    expect(second.fieldIssues).toEqual([])
    expect(JSON.stringify(first)).not.toContain('PRIVATE')
  }
})
it.each(['MG:M1+EXTRA', 'MG:M1:' + 'X'.repeat(34)])('AV09 S07 F224 F527 refuses unqualified C506 data %s', (ref) => {
  const rawPayload = observationHandoffMessage(referenceDate).raw_payload!
    .replace('BGM+E66::260', 'BGM+S07:SVK:260').replace('23-DDQ-E66-', '23-DDQ-S07-')
    .replace('RFF+MG:M-GRIDEX-2607-01', 'RFF+' + ref)
  expect(validateUnsmGrammar(rawPayload, { direction: 'inbound' }).syntaxOk).toBe(false)
  const [tx] = s07ReceiptReview({ rawPayload, at, selectedGuideRevision: '25-A-5' })!.transactions
  expect(tx.readingDates[0].meterStatus).toBe('invalid')
  expect(tx.fieldIssues.some(issue => issue.fields.includes('224'))).toBe(true)
})
const point = 'LOC+172+735999260731000007::9'
const regular = 'LOC+239+TES:SVK:260'
const source = 'LOC+232+AAA:SVK:260'
const sink = 'LOC+233+BBB:SVK:260'
const unit = 'MEA+AAZ++KWH'
const installation = (code: string) => "CCI+++E12::260'CAV+" + code + '::260'
const s07 = (rawPayload: string) => s07ReceiptReview({ rawPayload, at, selectedGuideRevision: '25-A-5' })!
const fields = (...items: string[]) => s07(excerpt('IDE+24+TEST', ...items)).transactions[0].fields
it('S07 F209 F260a F260b F260c F264 F513 report every physical IDE even without SEQ or a unique reference', () => {
  const raw = excerpt(
    'IDE+24+SAME', point, regular, unit, installation('E20'),
    'IDE+24+SAME', point, source, sink, unit, installation('E20'),
    'IDE+24+OTHER', 'LOC+172+ANLID33333::89', regular, unit, installation('E17'),
    'IDE+24+LAST',
  )
  const result = s07(raw)
  expect(result.transactions).toMatchObject([
    { transactionIndex: 0, fields: {
      '209': 'present', '260a': 'unexpected', '260b': 'missing', '260c': 'missing', '264': 'present', '513': 'present',
    } },
    { transactionIndex: 1, fields: {
      '209': 'present', '260a': 'omitted', '260b': 'present', '260c': 'present', '264': 'present', '513': 'present',
    } },
    { transactionIndex: 2, fields: {
      '209': 'present', '260a': 'present', '260b': 'omitted', '260c': 'omitted', '264': 'present', '513': 'present',
    } },
    { transactionIndex: 3, fields: {
      '209': 'missing', '260a': 'unresolved', '260b': 'unresolved', '260c': 'unresolved', '264': 'missing', '513': 'missing',
    } },
  ])
})
it('S07 F209 validates the agency, identifier and check digit only from the own SG5 LOC', () => {
  for (const bad of [point + ':extra', point.replace('007::', '008::'), point + '+EXTRA', point + "'" + point,
    'LOC+172+::89', 'LOC+172+AA::260', 'LOC+172+AA::9', 'LOC+172+AA::89 ', 'LOC+172+' + 'x'.repeat(36) + '::89']) {
    expect(fields(bad)['209'], bad).toBe('invalid')
  }
  expect(fields(unit, point)['209']).toBe('invalid')
  expect(fields('SEQ++1', point)['209']).toBe('missing')
  expect(fields('LOC+172+A?+B::89')['209']).toBe('present')
})

it('S07 F260a F260b F260c depend on own F513 and an exact three-character SVK area pair', () => {
  expect(fields(source, installation('E20'))).toMatchObject({ '260b': 'present', '260c': 'missing' })
  expect(fields(sink, installation('E20'))).toMatchObject({ '260b': 'missing', '260c': 'present' })
  expect(fields(source, sink, installation('E18'))).toMatchObject({
    '260a': 'missing', '260b': 'unexpected', '260c': 'unexpected',
  })
  for (const bad of ['AA:SVK:260', 'AAAA:SVK:260', 'AAA::260', 'AAA:SVK:9', 'AAA:SVK:260:extra', 'AAA:SVK:260 ']) {
    expect(fields('LOC+232+' + bad, sink, installation('E20'))['260b'], bad).toBe('invalid')
  }
  expect(fields(regular, regular, installation('E17'))['260a']).toBe('invalid')
  expect(fields(source, sink, 'SEQ++1', installation('E20'))).toMatchObject({
    '513': 'missing', '260b': 'unresolved', '260c': 'unresolved',
  })
})

it('S07 F513 requires one adjacent SG7 CCI and CAV and reserves E19 for agreement review', () => {
  const pair = installation('E20')
  for (const bad of [
    pair + "'" + pair, pair + "'CAV+E17::260", pair.replace('::260', ':SVK:260'), pair + ' ',
    pair.replace('CAV+', "RFF+TN:A'CAV+"), pair + ':extra', pair + '+EXTRA', installation('E21'), 'CCI+++E12::260',
  ]) expect(fields(source, bad)).toMatchObject({ '513': 'invalid', '260b': 'unresolved' })
  expect(fields(pair, unit)['513']).toBe('invalid')
  expect(fields("CCI+++E02::260'CAV+E02::260", installation('E19'))['513']).toBe('agreement_review')
})

it('S07 F264 preserves U85 versus annex unit differences and rejects invalid placement or syntax', () => {
  for (const value of ['CEL', 'SEC']) expect(fields('MEA+AAZ++' + value)['264']).toBe('source_conflict')
  for (const bad of [unit + ':extra', unit + '+extra', unit + ' ', 'MEA+AAZ+X+KWH', 'MEA+AAZ++BAD',
    'MEA+AAX++KWH', 'MEA+AAZ:X++KWH', "CCI+++E12::260'CAV+E17::260'" + unit]) {
    expect(fields(bad)['264'], bad).toBe('invalid')
  }
  expect(fields(unit, unit)['264']).toBe('invalid')
  expect(fields('SEQ++1', unit)['264']).toBe('missing')
  const raw = excerpt('IDE+24+ONE', point, regular, unit, installation('E17'))
  const custom = 'UNA*;,! ~' + raw.replaceAll("'", '~').replaceAll('+', ';').replaceAll(':', '*')
  expect(s07(custom).transactions).toEqual(s07(raw).transactions)
})

it('F309, F516 and F517 are reported against the declaring quantity', () => {
  const raw = excerpt('IDE+24+T', month, unit, 'SEQ++1', 'RFF+AES:101',
    'QTY+220:1.0', origin, 'QTY+220:NULL', origin.replace('E27','E28'), 'QTY+136:-0')
  const [tx] = s07(raw).transactions
  expect(tx.fieldIssues.map(issue => issue.fields)).toEqual([['517'], ['309'], ['516']])
  expect(new Set(tx.fieldIssues.map(issue => issue.segmentIndex)).size).toBe(3)
})
const sourceSha256 = 'b76a61b9aa6f136771e5db4948296d1b632b8d775314eb6c93783595ae419db2'
const base = { family: 'UTILTS', messageCode: 'S07', referenceDate, applicationReference: '23-DDQ-S07-T' } as const

it('MSG-U-S07 requires a bilateral agreement for DDQ in both directions', () => {
  const rule = getRule('MSG-U-S07')
  expect(rule.kraverBilateral).toBe(true)
  for (const riktning of ['skickar', 'tar_emot'] as const) {
    const scope = { familj: 'UTILTS', meddelande: 'S07', riktning, ursprung: 'handskriven' } as const
    expect(rulesForStage('affarsbeslut', { ...scope, roll: 'DDQ' }, at)).toContain(rule)
    expect(rulesForStage('affarsbeslut', { ...scope, roll: 'DGI' }, at)).not.toContain(rule)
  }
})

it('AV09 leaves bilateral S07 for manual assessment without an automatic reply or send permission', () => {
  expect(resolveUtiltsSupportStatus('S07')).toBe('manual_review')
  expect(isUtiltsCodeReceivable('S07')).toBe(false)
  expect(isUtiltsCodeSendable('S07')).toBe(false)
  for (const bilateralCapabilityVerified of [true, false]) {
    expect(evaluateRule('MSG-U-S07', { bilateralCapabilityVerified }, at)).toMatchObject({
      period: { lage: 'manuell' },
      utfall: { status: 'pending' },
      vidFel: { typ: 'IGNORE' },
    })
    for (const applicationReference of ['23-DDQ-S07-S', '23-DDQ-S07-T']) {
      expect(() =>
        resolveCanonicalEdielPolicy({
          ...base,
          applicationReference,
          direction: 'outbound',
          mode: 'send',
          bilateralCapabilityVerified,
        }),
      ).toThrow('utilts_supplier_outbound_not_allowed:S07')
    }
  }
})

// Physical excerpts from the 13 rows under AV09. Catalog evidence is only
// field selection. Neither these snippets nor a matched field authorize use.
const rows = [
  ['054-1-15', '209', 'R', 'LOC+172+735999260731000007::9', '735999260731000007'],
  ['054-1-17', '260a', 'D', 'LOC+239+TES:SVK:260', 'TES'],
  ['055-1-04', '260b', 'D', 'LOC+232+AAA:SVK:260', 'AAA'],
  ['055-1-05', '260c', 'D', 'LOC+233+BBB:SVK:260', 'BBB'],
  ['057-1-04', '264', 'R', 'MEA+AAZ++KWH', 'KWH'],
  ['057-1-08', '513', 'R', "CCI+++E12::260'CAV+E20::260", 'E20'],
  ['057-1-11', '527', 'D', 'RFF+AES:901', '901'],
  ['058-1-04', '224', 'O', 'RFF+SE:735999260731000007', '735999260731000007'],
  ['059-2-05', '517', 'D', 'QTY+220:NULL', 'NULL'],
  ['059-2-06', '530a', 'D', 'DTM+597:202611011200:203', '202611011200', 'QTY+220:0'],
  ['059-2-08', '309', 'D', "CCI+++E22::260'CAV+E27::260", 'E27', 'QTY+220:NULL'],
  ['059-3-05', '516', 'D', 'QTY+136:0', '0'],
  ['059-3-06', '520', 'D', 'STS+8+56', '56', 'QTY+136:0'],
] as const

for (const [key, field, requirement, segment, value, parent = ''] of rows) {
  it('FK-U-F-' + key + '/S07', ({ task }) => {
    const observation = ['527', '224', '517', '530a', '309', '516', '520'].includes(field)
    // Keep an unrelated 597 in SG5 and two distinct IDEs. A missing value
    // must not be borrowed from an earlier IDE, SEQ or the parent transaction.
    const wire = (sample: string, last = sample) =>
      excerpt(
        'IDE+24+FIRST',
        observation ? 'SEQ++1' : '',
        parent,
        sample,
        'IDE+24+SECOND',
        'DTM+597:202611011130:203',
        observation ? 'SEQ++1' : '',
        parent,
        observation ? 'SEQ++2' : '',
        parent,
        last,
      )
    for (const direction of ['inbound', 'outbound'] as const) {
      const mode = direction === 'inbound' ? 'parse' : 'catalog_evidence'
      const policy = resolveCanonicalEdielPolicy({ ...base, direction, mode })
      expect(policy).toMatchObject({ supplierUtiltsSupport: 'manual_review', bilateralRequired: true })
      const rule = selectUtiltsFieldRules(policy).find(
        (r) => r.fieldNo === field && (field !== '520' || r.semanticKey === 'quantity_quality'),
      )!
      expect(rule).toMatchObject({ requirement, sourceSha256, scope: observation ? 'observation' : 'transaction' })
      const inspect = (sample: string, last = sample) => {
        const { transactions, una } = observeUtiltsFieldScopes(wire(sample, last))
        return transactions.flatMap((tx) =>
          (observation ? tx.observations : [tx]).map((scope) =>
            readUtiltsFieldOccurrences(rule, scope, una).map((o) => o.value),
          ),
        )
      }
      const observed = inspect(segment)
      expect(observed).toEqual(observation ? [[value], [], [value]] : [[value], [value]])
      expect(inspect('')).toEqual(observation ? [[], [], []] : [[], []])
      expect(inspect(segment, '')).toEqual(observation ? [[value], [], []] : [[value], []])
      if (parent) {
        const sibling = field === '520' ? 'QTY+220:0' : 'QTY+136:0'
        expect(inspect(sibling + "'" + segment)).toEqual([[], [], []])
      }
      if (field === '224') expect(inspect('RFF+MG:M1')).toEqual([['M1'], [], ['M1']])
      if (field === '516') expect(inspect('QTY+136:NULL')).toEqual([['NULL'], [], ['NULL']])
      if (field === '517') expect(inspect('QTY+220:0')).toEqual([['0'], [], ['0']])
      if (field === '530a') {
        for (const sample of [segment, '']) {
          const result = resolveUtiltsFieldConditions({ policy, rawPayload: wire(sample) })
          expect(result.unresolved.filter((r) => r.fieldNo === field).map((r) => r.reason)).toEqual([
            'source_conflict',
            'source_conflict',
            'source_conflict',
          ])
          expect(result.issues.filter((r) => r.fieldNo === field)).toEqual([])
        }
      }
      Object.assign(task.meta, { field, requirement, [direction]: { mode, observed, sourceSha256 } })
    }
  })
}

it('F530a has one unresolved position per physical reading even for repeated NULL and no date', () => {
  const policy = resolveCanonicalEdielPolicy({ ...base, direction: 'inbound', mode: 'parse' })
  const rawPayload = excerpt('IDE+24+X', 'SEQ++1', 'QTY+220:NULL', stamp, 'QTY+220:NULL',
    'IDE+24+X', 'SEQ++1', 'QTY+136:1')
  const result = resolveUtiltsFieldConditions({ policy, rawPayload })
  const indices = tokenizeEdifact(rawPayload).segments.filter(s => s.raw.startsWith('QTY+220')).map(s => s.index)
  const conflicts = result.unresolved.filter(r => r.fieldNo === '530a')
  expect(conflicts.map(r => r.parentSegmentIndex)).toEqual(indices)
  expect(conflicts.map(r => r.reason)).toEqual(['source_conflict', 'source_conflict'])
  expect(result.issues.filter(r => r.fieldNo === '530a')).toEqual([])
})

// S07 physical excerpts, U 25.A-5. A readable value need not be allowed.
// Keep the two message headers separate even when their message numbers match.
const header = [
  ['053-1-04', '311', '23-DDQ-S07-T', '23-DDQ-S07-T'],
  ['053-1-05', '312', 'E5SE5A', 'E5SE5A'],
  ['053-1-06', '202', 'S07', 'S07:SVK:260'],
  ['053-1-07', '203', 'DOC', 'DOC'],
  ['054-1-03', '204', '9', '+9+'],
  ['054-1-04', '313', 'AB', 'AB'],
  ['054-1-05', '205', '202612131200', 'DTM+137:202612131200:203'],
  ['054-1-06', '206', '+01', "DTM+735:?+01:805"],
  ['054-1-07', '501', '23', 'MKS+23'],
  ['054-1-08', '502', 'E01', 'E01::260'],
  ['054-1-09', '207', '12345', 'NAD+MS+12345:SVK:260'],
  ['054-1-10', '208', '54321', 'NAD+MR+54321:SVK:260'],
] as const
const headWire = "UNB+UNOC:3+12345:ZZ+54321:ZZ+261213:1200+I++23-DDQ-S07-T'" +
  "UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+S07:SVK:260+DOC+9+AB'DTM+137:202612131200:203'DTM+735:?+01:805'" +
  "MKS+23+E01::260'NAD+MS+12345:SVK:260'NAD+MR+54321:SVK:260'IDE+24+T'UNT+9+1'UNZ+1+I'"

function s07Policies() {
  return [
    resolveCanonicalEdielPolicy({ ...base, direction: 'inbound', mode: 'parse' }),
    resolveCanonicalEdielPolicy({ ...base, direction: 'outbound', mode: 'catalog_evidence' }),
  ]
}
for (const [key, field, value, sample] of header) {
  it('FK-U-F-' + key + '/S07', () => {
    const encoded = value.replace('+', '?+')
    const empty = headWire.replace(sample, sample.replace(encoded, ''))
    const { headers, una } = observeUtiltsFieldScopes(headWire + empty)
    expect(headers).toHaveLength(2)
    for (const policy of s07Policies()) {
      const rule = selectUtiltsFieldRules(policy).find(r => r.fieldNo === field)!
      expect(rule).toMatchObject({ scope: 'header', requirement: 'R', sourceSha256 })
      expect(headers.map(h => readUtiltsFieldOccurrences(rule, h, una).map(o => o.value))).toEqual([[value], ['']])
    }
  })
}

it('FK-U-F-054-1-11/S07', () => {
  for (const policy of s07Policies()) {
    expect(selectUtiltsFieldRules(policy).find(r => r.fieldNo === '509')).toMatchObject({
      scope: 'header', requirement: 'R', sourceSha256,
    })
  }
  const issues = (role: string) => resolveUtiltsHeaderGuideIssues({
    raw_payload: excerpt('NAD+' + role + '+12345:SVK:260', 'IDE+24+T', 'NAD+DDQ+54321:SVK:260'),
    message_received_at: at, created_at: at,
  }, 'S07').filter(i => i.aperakFieldCode === '509')
  expect(issues('DDQ')).toEqual([])
  expect(issues('')).toMatchObject([{ code: 'UTILTS_ANCILLARY_ROLE_MISSING' }])
  expect(issues('BAD')).toMatchObject([{ code: 'UTILTS_ANCILLARY_ROLE_INVALID' }])
})

const transactionCases = [
  ['054-1-14', '505', 'R', 'IDE+24+T', 'T'],
  ['054-1-16', '533', 'X', 'LOC+175+735999260731000007::9', '735999260731000007'],
  ['055-1-06', '262', 'X', 'NAD+DDK+12345:SVK:260', '12345'],
  ['055-1-07', '510', 'X', 'NAD+DDQ+12345:SVK:260', '12345'],
  ['056-1-03', '524', 'X', 'NAD+BY+12345:SVK:260', '12345'],
  ['056-1-04', '525', 'X', 'NAD+SE+12345:SVK:260', '12345'],
  ['056-1-05', '526', 'X', 'NAD+EZ+12345:SVK:260', '12345'],
  ['056-1-06', '506', 'R', 'LIN+++8716867000030:::9', '8716867000030'],
  ['056-1-07', '511', 'X', 'PIA+1+5031', '5031'],
  ['056-1-08', '245', 'R', 'DTM+324:202611010000202611020000:719', '202611010000202611020000'],
  ['056-1-09', '512', 'R', stamp, '202611011200'],
  ['056-1-10', '532', 'X', 'DTM+368:202611011200:203', '202611011200'],
  ['056-1-11', '508', 'R', quarter, '15'],
  ['057-1-03', '223', 'R', 'STS+7++E01::260', 'E01'],
  ['057-1-05', '226', 'X', 'RFF+TN:REF', 'REF'],
  ['057-1-06', '254', 'X', "CCI+++E02::260'CAV+E14::260", 'E14'],
  ['057-1-07', '507a', 'X', "CCI+++Z01::260'CAV+:::12", '12'],
] as const
for (const [key, field, requirement, segment, value] of transactionCases) {
  it('FK-U-F-' + key + '/S07', () => {
    const rawPayload = field === '505' ? excerpt(segment, 'IDE+24+') : excerpt('IDE+24+T', segment, 'IDE+24+T')
    const { transactions, una } = observeUtiltsFieldScopes(rawPayload)
    for (const policy of s07Policies()) {
      const rule = selectUtiltsFieldRules(policy).find(r => r.fieldNo === field)!
      expect(rule).toMatchObject({ scope: 'transaction', requirement, sourceSha256 })
      expect(transactions.map(tx => readUtiltsFieldOccurrences(rule, tx, una).map(o => o.value)))
        .toEqual([[value], field === '505' ? [''] : []])
      const result = evaluateUtiltsFieldMatrix({ policy, rawPayload })
      expect(result.sourceQualified).toBe(true)
      const findings = result.issues.filter(i => i.ruleKey === rule.ruleKey)
      // T 24.A r7 §7.5: unused inbound information never causes a negative ACK here.
      if (requirement === 'X' && policy.direction === 'inbound') expect(findings).toEqual([])
      else expect(findings).toMatchObject(requirement === 'R'
        ? [{ kind: 'missing', transactionIndex: transactions[1].transactionIndex }]
        : [{ kind: 'forbidden', transactionIndex: transactions[0].transactionIndex }])
    }
  })
}

const observationCases = [
  ['057-1-10', '514', 'R', 'SEQ++1', '1'],
  ['058-1-05', '522', 'X', 'MOA+9:12:SEK', '12'],
  ['058-1-06', '269a', 'X', 'MOA+9:12:SEK', 'SEK'],
  ['058-1-07', '523', 'X', 'PRI+CAL:17', '17'],
  ['058-1-08', '269b', 'X', "PRI+CAL:17'CUX+2:SEK", 'SEK'],
  ['059-2-07', '520', 'X', "QTY+220:0'STS+8+56", '56', 'meter_reading_quality'],
  ['060-1-05', '521', 'X', 'QTY+42:12', '12'],
  ['060-1-06', '530b', 'X', "QTY+42:12'" + stamp, '202611011200'],
  ['060-1-07', '520', 'X', "QTY+42:12'STS+8+56", '56', 'maximum_power_quality'],
  ['060-1-08', '259', 'X', "QTY+42:12'CCI+++E07::260'CAV+ABC::260", 'ABC'],
] as const
for (const [key, field, requirement, segment, value, semantic] of observationCases) {
  it('FK-U-F-' + key + '/S07', () => {
    const rawPayload = excerpt('IDE+24+T', field === '514' ? '' : 'SEQ++1', segment,
      field === '514' ? 'SEQ++' : 'SEQ++2', 'QTY+136:0', 'STS+8+46', stamp)
    const { transactions, una } = observeUtiltsFieldScopes(rawPayload)
    for (const policy of s07Policies()) {
      const rule = selectUtiltsFieldRules(policy).find(r => r.fieldNo === field && (!semantic || r.semanticKey === semantic))!
      expect(rule).toMatchObject({ scope: 'observation', requirement, sourceSha256 })
      expect(transactions[0].observations.map(obs => readUtiltsFieldOccurrences(rule, obs, una).map(o => o.value)))
        .toEqual([[value], field === '514' ? [''] : []])
      expect(policy.supplierUtiltsSupport).toBe('manual_review')
    }
  })
}

it('PROV.A18 S07 F530a records the source conflict per F517, never a time or an SG5 fallback', () => {
  const rawPayload = excerpt(
    'IDE+24+T', stamp, quarter,
    "SEQ++1'RFF+AES:901'QTY+220:NULL", stamp, origin, 'QTY+136:0', stamp,
    "SEQ++2'RFF+AES:901'QTY+220:0", origin, 'MOA+9:10', stamp,
    "SEQ++3'RFF+AES:901'QTY+220:1", stamp, stamp, origin,
  )
  const report = s07ReceiptReview({ rawPayload, at, selectedGuideRevision: '25-A-5' })!
  expect(report.transactions).toHaveLength(1)
  const [tx] = report.transactions
  const rows = tokenizeEdifact(rawPayload).segments.filter(s => s.raw.startsWith('QTY+220'))
  expect(rows).toHaveLength(3)
  expect(tx).toMatchObject({ readingCount: 3, energyCount: 1 })
  expect(tx.readingDates).toMatchObject(rows.map(({ index }, i) => ({
    observationIndex: i, quantitySegmentIndex: index, reason: 'source_conflict',
    missingReading: i === 0, segmentIndexes: [[index + 1], [], [index + 1, index + 2]][i],
  })))
  expect(JSON.stringify(report)).not.toMatch(/instant|202611011200/)
})
