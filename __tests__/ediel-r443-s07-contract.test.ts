import { compareUtiltsStructure } from '@/lib/ediel/utilts/structuralComparison'
import { comparisonInput, structureVersion, utiltsStructureWire } from './helpers/structuralComparisonFixtures'
import { createHash } from 'node:crypto'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
import { validateUnsmGrammar } from '@/lib/ediel/core/unsmGrammar'
import { expect, it, vi } from 'vitest'
import { energyHandoffMessage, observationHandoffMessage } from './helpers/utiltsObservationHandoff'
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { runUtiltsOperationsEngine } from '@/lib/ediel/utilts/engine'
import { qualifyReceivedUtiltsStructure } from '@/lib/ediel/utilts/qualifyReceivedStructure'
import { prepareUtiltsConsumptionContracts } from '@/lib/ediel/utilts/consumptionPreparation'
import { bindingRpcRows, boundFixtureContract } from './helpers/utiltsBoundFixture'
import { buildUtiltsTransactionPersistencePayload, prepareUtiltsPersistenceRpcArguments, validateUtiltsPersistenceResults } from '@/lib/ediel/utilts/transactionPersistence'
import { extractUtiltsMeteringSeries, flattenUtiltsTransactionSeries, itemToUtiltsSeriesItem,
  linkInboundUtiltsMessageCanonically, maybeIngestMeteringValue, maybeCreateBillingUnderlay, totalQuantityFromMeteringSeries } from '@/lib/ediel/flows/utiltsDataRequest.part-1'
import type { GridOwnerDataRequestRow } from '@/lib/cis/types'
import { s07ReceiptReview, utiltsRegisterKontroll } from '@/lib/ediel/utilts/registerKontroll'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { canonicalUtiltsTransactions } from '@/lib/ediel/utilts/canonicalObservationScope'
import { reviewS07Observations } from '@/lib/ediel/utilts/e66ReadingReview'
import { evaluateRule, getRule, rulesForStage } from '@/lib/ediel/rules/registry'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { resolveUtiltsFieldConditions } from '@/lib/ediel/utilts/fieldMatrixConditions'
import { observeUtiltsFieldScopes, readUtiltsFieldOccurrences } from '@/lib/ediel/utilts/fieldMatrixOccurrences'
import { selectUtiltsFieldRules } from '@/lib/ediel/utilts/fieldMatrixProjection'
import {
  isUtiltsCodeReceivable,
  isUtiltsCodeSendable,
  resolveUtiltsSupportStatus,
} from '@/lib/ediel/utilts/utiltsMessageSupportRegistry'

const referenceDate = '2026-12-13'
const at = referenceDate + 'T12:00:00Z'
const sourceSha256 = 'b76a61b9aa6f136771e5db4948296d1b632b8d775314eb6c93783595ae419db2'
const base = { family: 'UTILTS', messageCode: 'S07', referenceDate, applicationReference: '23-DDQ-S07-T' } as const

it('MSG-U-S07 cites the bilateral supplier flow in U §3.2.5 without borrowing footnote 7 from S06', () => {
  const rule = getRule('MSG-U-S07')
  expect(rule.perioder[0].kalla.citat).toBe(
    'S07-meddelanden skickas från leverantörer till andra aktörer efter bilateral överenskommelse.',
  )
  expect(rule.perioder[0].kalla.avsnitt).toContain('§3.2.5 s. 26')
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

function excerpt(...parts: string[]) {
  const body = ['UNH+1+UTILTS:D:02B:UN:E5SE5A', 'BGM+S07:SVK:260+D+9+AB', ...parts].filter(Boolean).join("'")
  return body + "'UNT+" + (body.split("'").length + 1) + "+1'"
}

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

// U 25.A-5 pp.36–38, 58–59, 91 and 95–99. AV09 keeps the whole path manual.
function inspectObservations(wire: string) {
  const { segments, una } = tokenizeEdifact(wire)
  return canonicalUtiltsTransactions(segments, una, 0).flatMap((tx) =>
    reviewS07Observations(tx.segments, tx.transactionIndex, una),
  )
}
const quarter = 'DTM+354:15:806'
const month = 'DTM+354:1:802'
const stamp = 'DTM+597:202611011200:203'
const origin = "CCI+++E22::260'CAV+E27::260"
const sample = (value: string, period = quarter) =>
  inspectObservations(excerpt('IDE+24+TEST', period, 'MEA+AAZ++KWH', 'SEQ++1', value))[0]

it('D37 S07 F527 and optional F224 stay at the first reading of each register in their own IDE', () => {
  const rows = inspectObservations(excerpt(
    'IDE+24+T', quarter,
    "SEQ++1'RFF+AES:901'RFF+SE:7300011000017'QTY+220:0", origin,
    "SEQ++2'RFF+AES:901'QTY+220:1", origin,
    "SEQ++3'RFF+AES:901'RFF+MG:M1'QTY+220:2", origin,
    "IDE+24+T", month,
    "SEQ++1'RFF+AES:901'RFF+MG:M?+1'QTY+220:3", origin,
    "SEQ++2'RFF+AES:202'QTY+220:4", origin,
    "SEQ++3'QTY+136:2",
  ))
  expect(rows.map(r => [r.transactionIndex, r.observationIndex, r.sequence, r.meter.status, r.issues])).toEqual([
    [0, 0, '1', 'present', []], [0, 1, '2', 'omitted', []], [0, 2, '3', 'unexpected', ['224']],
    [1, 0, '1', 'present', []], [1, 1, '2', 'omitted', []], [1, 2, '3', 'omitted', ['527']],
  ])
  expect(rows[0].meter).toMatchObject({ qualifier: 'SE', value: '7300011000017', registerId: '901' })
  expect(rows[1].meter.value).toBeNull()
  expect(rows[3].meter).toMatchObject({ qualifier: 'MG', value: 'M+1' })
  expect(sample("RFF+AES:901'QTY+136:2")).toMatchObject({ registerStatus: 'unexpected', issues: ['527'] })
  expect(sample('QTY+136:2')).toMatchObject({ registerStatus: 'omitted', issues: [] })
  expect(sample('QTY+220:2')).toMatchObject({ registerStatus: 'missing', issues: ['527'] })
  expect(sample("RFF+AES:902'QTY+220:2")).toMatchObject({ registerStatus: 'agreement_review', issues: [] })
  expect(sample('QTY+220:2', 'DTM+354:1:805').registerStatus).toBe('unresolved')
  expect(sample('QTY+220:2', quarter + "'" + quarter).registerStatus).toBe('unresolved')
  for (const refs of ["RFF+AES:901'RFF+AES:902", 'RFF+AES:901:EXTRA', "QTY+136:0'RFF+AES:901"]) {
    expect(sample(refs + "'QTY+220:1").registerStatus).toBe('invalid')
  }
  for (const refs of ["RFF+MG:M'RFF+SE:7300011000017", 'RFF+SE:7300011000018', "QTY+220:0'RFF+MG:M"]) {
    expect(sample("RFF+AES:901'" + refs + "'QTY+220:1").issues).toContain('224')
  }
})

it('PROV.A18 S07 F530a records the source conflict per F517, never a time or an SG5 fallback', () => {
  const rows = inspectObservations(excerpt(
    'IDE+24+T', stamp, quarter,
    "SEQ++1'RFF+AES:901'QTY+220:NULL", stamp, origin, 'QTY+136:0', stamp,
    "SEQ++2'RFF+AES:901'QTY+220:0", origin, 'MOA+9:10', stamp,
    "SEQ++3'RFF+AES:901'QTY+220:1", stamp, stamp, origin,
  ))
  const quantities = rows.flatMap(r => r.quantities)
  expect(quantities.map(q => q.readingDateReview?.reason)).toEqual([
    'source_conflict', undefined, 'source_conflict', 'source_conflict',
  ])
  expect(quantities.map(q => q.readingDateReview?.segmentIndexes)).toEqual([
    [quantities[0].segmentIndex + 1], undefined, [], [quantities[3].segmentIndex + 1, quantities[3].segmentIndex + 2],
  ])
  expect(quantities[0]).toMatchObject({ missing: true, value: null, characteristic: 'E27', issues: [] })
  expect(quantities[2]).toMatchObject({ missing: false, value: '0', issues: [] })
  for (const q of quantities) expect(q).not.toHaveProperty('instant')
})

it('D43 S07 F517 and F309 keep their own origin and avoid reading quality from STS', () => {
  const readings = sample("RFF+AES:901'QTY+220:NULL'QTY+220:2'" + origin.replace('E27', 'E28')).quantities
  expect(readings.map(q => [q.characteristic, q.issues])).toEqual([[null, ['309']], ['E28', []]])
  for (const other of ['E26', 'E28', 'BAD']) {
    expect(sample("QTY+220:NULL'" + origin.replace('E27', other)).quantities[0].issues).toContain('309')
  }
  expect(sample("QTY+220:999500'" + origin.replace('E27', 'E26')).quantities[0].issues).toEqual([])
  expect(sample("QTY+220:NULL'STS+8+46'" + origin).quantities[0].issues).toContain('520')
  for (const raw of ['BAD', '', '0:KWH', 'NULL+EXTRA', '0'.repeat(36)]) {
    expect(sample('QTY+220:' + raw + "'" + origin).quantities[0].issues).toContain('517')
  }
  expect(sample("QTY+220:1.0'" + origin, month).quantities[0].issues).toContain('517')
  expect(sample("QTY+220:1.12345'" + origin).quantities[0].issues).toEqual([])
})

it('D45–46 S07 F516/F520 never borrow quality from another observation, quantity or IDE', () => {
  const rows = inspectObservations(excerpt(
    'IDE+24+A', quarter, "SEQ++1'QTY+136:NULL'QTY+136:0'STS+8+56",
    "SEQ++2'QTY+136:NULL'STS+8+46", "SEQ++3'QTY+136:NULL",
    'IDE+24+B', quarter, "SEQ++1'QTY+136:0",
  ))
  expect(rows.flatMap(r => r.quantities.map(q => [q.value, q.missing, q.quality, q.issues]))).toEqual([
    [null, true, null, ['520']], ['0', false, '56', []], [null, true, '46', []],
    [null, true, null, ['520']], ['0', false, null, []],
  ])
  for (const raw of ['BAD', '', '0:KWH', '0+EXTRA', '1.1234']) {
    expect(sample('QTY+136:' + raw).quantities[0].issues).toContain('516')
  }
  expect(sample('QTY+136:1.001', month).quantities[0].issues).toContain('516')
  expect(sample('QTY+136:1.001').quantities[0].issues).toEqual([])
  for (const pair of [
    "NULL'STS+8+56", "0'STS+8+46", "0'STS+8+113", "0'STS+8+125", "0'STS+8+UNKNOWN",
    "NULL'STS+8+46'STS+8+46", "NULL'RFF+MG:M'STS+8+46", "NULL'STS+8+46:EXTRA", "NULL'MOA+9:2'STS+8+46",
  ]) {
    expect(sample('QTY+136:' + pair).quantities[0].issues, pair).toContain('520')
  }
  expect(sample("QTY+136:2'STS+8+21", month).quantities[0].issues).toContain('520')
  expect(sample("QTY+136:2'STS+8+21").quantities[0].quality).toBe('21')
})

it('S07 F224 flags malformed SE even when F527 is missing', () => {
  const malformed = sample("RFF+SE:7300011000018'QTY+220:0'" + origin)
  expect(malformed.issues).toEqual(['527', '224'])
  expect(malformed.meter.status).toBe('invalid_check_digit')
  expect(sample("RFF+SE:7300011000017'QTY+220:0'" + origin).meter.status).toBe('unresolved')
  expect(sample("RFF+AES:901'RFF+SE:ABC123'QTY+220:0'" + origin).meter.status).toBe('unresolved')
})

it('S07 F309 cannot come from a later reference group and F520 code 21 still needs daily settlement evidence', () => {
  const wrongGroup = sample("QTY+220:0'RFF+AES:901'" + origin)
  expect(wrongGroup.quantities[0]).toMatchObject({ characteristic: null, issues: ['309'] })
  expect(sample("QTY+136:1'STS+8+21").quantities[0]).toMatchObject({
    quality: '21',
    requiresDailySettlementReview: true,
  })
  const raw = excerpt('IDE+24+TEST', quarter, 'SEQ++1', 'QTY+136:0.100', 'STS+8+56')
  const custom = 'UNA*;,! ~' + raw.replaceAll("'", '~').replaceAll('+', ';').replaceAll(':', '*').replace('.', ',')
  expect(inspectObservations(custom)).toEqual(inspectObservations(raw))
  expect(inspectObservations(custom)[0].quantities[0]).toMatchObject({
    value: '0.1', quality: '56', issues: [], requiresDailySettlementReview: false,
  })
})

it('AV09 keeps the S07 manual review on its own edition and physical IDE without changing ACK decisions', () => {
  const raw = excerpt(
    'IDE+24+ONE', quarter, 'SEQ++1', 'RFF+AES:901', 'QTY+220:NULL', stamp, origin,
    'IDE+24+TWO', quarter, 'SEQ++1', 'QTY+136:NULL', 'STS+8+46',
  )
  const run = (rawPayload = raw, selectedGuideRevision?: string, when = at) =>
    utiltsRegisterKontroll({ messageCode: 'S07', rawPayload, at: when, selectedGuideRevision })
  const review = run()
  expect(review.s07Observations).toMatchObject([
    { transactionIndex: 0, transactionId: 'ONE', registerStatus: 'present', quantities: [
      { qualifier: '220', missing: true, characteristic: 'E27', readingDateReview: { reason: 'source_conflict' } },
    ] },
    { transactionIndex: 1, transactionId: 'TWO', registerStatus: 'omitted', quantities: [
      { qualifier: '136', missing: true, quality: '46', readingDateReview: null },
    ] },
  ])
  const previous = run(raw, '25.A-4')
  expect(previous.s07Observations).toBeUndefined()
  expect(run(raw, undefined, '2026-09-30T12:00:00Z').s07Observations).toBeUndefined()
  expect(run(raw.replace('BGM+S07', 'BGM+E66')).s07Observations).toBeUndefined()
  expect(run(raw + raw).s07Observations).toBeUndefined()
  expect(run(raw.replace('IDE+24+TWO', "UNZ+1+X'IDE+24+TWO")).s07Observations).toBeUndefined()
  expect(review.aktivaTransaktion).toEqual(previous.aktivaTransaktion)
  expect(review.aktivaHuvud).toEqual(previous.aktivaHuvud)
  expect(review.loggade).toEqual(previous.loggade)
  expect(review.e66Readings).toBeUndefined()
})

it('S07 F516 checks the original sign for individual energy only in the declaring IDE', () => {
  const raw = excerpt(
    'IDE+24+ENERGY', quarter, 'MEA+AAZ++KWH', "SEQ++1'QTY+136:-1'QTY+136:-0'QTY+136:0",
    "SEQ++2'QTY+136:-0.000'QTY+136:1'QTY+136:-1.2345",
    'IDE+24+TEMP', quarter, 'MEA+AAZ++CEL', "SEQ++1'QTY+136:-1'QTY+136:-1.2345",
    'IDE+24+UNKNOWN', quarter, "SEQ++1'QTY+136:-1",
    'IDE+24+AMBIGUOUS', quarter, 'MEA+AAZ++CEL', 'MEA+AAZ++KWH', "SEQ++1'QTY+136:-1",
  )
  const rows = utiltsRegisterKontroll({ messageCode: 'S07', rawPayload: raw, at }).s07Observations!
  expect(rows.map(r => r.quantities.map(q => q.issues))).toEqual([
    [['516'], ['516'], []], [['516'], [], ['516']], [[], []], [[]], [[]],
  ])
  expect(rows[0].quantities[1]).toMatchObject({ missing: false, value: '0' })
})

it('S07 F309 under energy cannot qualify its own or a neighbouring meter reading', () => {
  const rows = sample([
    'QTY+220:0', origin, 'QTY+136:NULL', 'STS+8+46', origin, 'QTY+220:1',
    'QTY+136:2', 'QTY+220:3', origin.replace('E27', 'E28'),
  ].join("'"))
  expect(rows.quantities.map(q => [q.characteristic, q.quality, q.issues])).toEqual([
    ['E27', null, []], [null, '46', ['309']], [null, null, ['309']], [null, null, []], ['E28', null, []],
  ])
  expect(sample("QTY+136:1'CCI+++E22::260").quantities[0].issues).toContain('309')
  expect(sample("QTY+136:1'CCI+++E07::260'CAV+E12::260").quantities[0].issues).not.toContain('309')
})

// U 25.A-5 pp.54–55, 57, 78, 85, 88–89 and 124–127. Physical evidence
// for AV09. None of these statuses grants access to a metering point.
const point = 'LOC+172+735999260731000007::9'
const regular = 'LOC+239+TES:SVK:260'
const source = 'LOC+232+AAA:SVK:260'
const sink = 'LOC+233+BBB:SVK:260'
const unit = 'MEA+AAZ++KWH'
const installation = (code: string) => "CCI+++E12::260'CAV+" + code + '::260'
const s07 = (rawPayload: string) => utiltsRegisterKontroll({ messageCode: 'S07', rawPayload, at })
const fields = (...items: string[]) => s07(excerpt('IDE+24+TEST', ...items)).s07Transactions![0].fields

it('S07 F209 F260a F260b F260c F264 F513 report every physical IDE even without SEQ or a unique reference', () => {
  const raw = excerpt(
    'IDE+24+SAME', point, regular, unit, installation('E20'),
    'IDE+24+SAME', point, source, sink, unit, installation('E20'),
    'IDE+24+OTHER', 'LOC+172+ANLID33333::89', regular, unit, installation('E17'),
    'IDE+24+LAST',
  )
  const result = s07(raw)
  expect(result.s07Observations).toEqual([])
  expect(result.s07Transactions).toMatchObject([
    { transactionIndex: 0, transactionId: 'SAME', fields: {
      '209': 'present', '260a': 'unexpected', '260b': 'missing', '260c': 'missing', '264': 'present', '513': 'present',
    } },
    { transactionIndex: 1, transactionId: 'SAME', fields: {
      '209': 'present', '260a': 'omitted', '260b': 'present', '260c': 'present', '264': 'present', '513': 'present',
    } },
    { transactionIndex: 2, transactionId: 'OTHER', fields: {
      '209': 'present', '260a': 'present', '260b': 'omitted', '260c': 'omitted', '264': 'present', '513': 'present',
    } },
    { transactionIndex: 3, transactionId: 'LAST', fields: {
      '209': 'missing', '260a': 'unresolved', '260b': 'unresolved', '260c': 'unresolved', '264': 'missing', '513': 'missing',
    } },
  ])
  const previous = utiltsRegisterKontroll({ messageCode: 'S07', rawPayload: raw, at, selectedGuideRevision: '25.A-4' })
  expect(previous.s07Transactions).toBeUndefined()
  expect(s07(raw + raw).s07Transactions).toBeUndefined()
  expect(s07(raw.replace('BGM+S07', 'BGM+E66')).s07Transactions).toBeUndefined()
  expect(result.aktivaTransaktion).toEqual(previous.aktivaTransaktion)
  expect(result.aktivaHuvud).toEqual(previous.aktivaHuvud)
  expect(result.loggade).toEqual(previous.loggade)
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
  expect(s07(custom).s07Transactions).toEqual(s07(raw).s07Transactions)
})

it('S07 F513 never uses an observation characteristic after a QTY without SEQ, including with count review', () => {
  const raw = excerpt(
    'IDE+24+TEST', point, source, sink, unit, 'QTY+136:1', installation('E20'),
    'IDE+24+TEST', point, regular, unit, installation('E17'),
  )
  const result = utiltsRegisterKontroll({
    messageCode: 'S07', rawPayload: raw, at,
    pointCountReview: { companyId: 'company', environment: 'test', sourceMessageId: 'message', rows: [] },
  })
  expect(result.pointCounts).toHaveLength(2)
  expect(result.s07Transactions).toEqual(s07(raw).s07Transactions)
  expect(result.s07Transactions).toMatchObject([
    { transactionIndex: 0, fields: { '513': 'invalid', '260b': 'unresolved', '260c': 'unresolved' } },
    { transactionIndex: 1, fields: { '513': 'present', '260a': 'present' } },
  ])
})

vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: effects.from } }))
const matching = vi.hoisted(() => ({
  findMatchingGridOwnerDataRequest: vi.fn().mockResolvedValue({ id: 'existing', request_scope: 'billing_underlay' }),
  matchMeteringPointForEdielMessage: vi.fn().mockResolvedValue('point'),
  matchMeteringPointIdByIdentifier: vi.fn().mockResolvedValue('point'),
  matchSiteAndCustomerForMeteringPoint: vi.fn().mockResolvedValue({ customerId: 'customer', siteId: 'site', gridOwnerId: 'owner' }),
}))
vi.mock('@/lib/ediel/matching', () => matching)

// R44.3 AV09. Even a structurally accepted transaction and a matching
// billing request do not activate automatic consumption of a manual series.
for (const receiver of ['21660', '82150']) {
  it.each(['T', 'S'])('AV09 S07-%s for receiver ' + receiver + ' keeps the series out of metering and billing', async (suffix) => {
    vi.clearAllMocks()
    const message = (suffix === 'S' ? observationHandoffMessage : energyHandoffMessage)(referenceDate, 'tenant-a')
    message.message_code = 'S07'
    message.application_reference = '23-DDQ-S07-' + suffix
    message.receiver_ediel_id = receiver
    message.sender_ediel_id = '91100'
    const rawPayload = message.raw_payload = message.raw_payload!
      .replace('BGM+E66::260', 'BGM+S07:SVK:260')
      .replace('23-DDQ-E66-', '23-DDQ-S07-')
      .replace('+21660:ZZ+', '+' + receiver + ':ZZ+')
    expect(rawPayload).toContain('NAD+MR+21660:SVK:260')
    const policy = resolveCanonicalMessagePolicy(message)!
    expect(policy.supplierUtiltsSupport).toBe('manual_review')
    const initial = runUtiltsRuntimeForMessage(message, { canonicalPolicy: policy })
    const { runtime } = await qualifyReceivedUtiltsStructure({ message, runtime: initial, canonicalPolicy: policy })
    const decisions = structuredClone(runtime.transactionDispositions)
    if (suffix === 'T') expect(decisions[0].disposition).toBe('accepted')
    const contracts = await prepareUtiltsConsumptionContracts({
      message, runtime, policy, matches: [], allowConsumption: true,
      dataRequest: { request_scope: 'billing_underlay', id: 'request' } as GridOwnerDataRequestRow,
      fallback: { customerId: 'customer', siteId: 'site', meteringPointId: 'point', gridOwnerId: 'owner' },
    })
    const args = prepareUtiltsPersistenceRpcArguments({
      actorUserId: '30000000-0000-4000-8000-000000000003', messageCode: 'S07', contracts,
      companyId: message.company_id!, environment: 'test', sourceMessageId: message.id, rawPayload,
      transactions: buildUtiltsTransactionPersistencePayload({
        messageCode: 'S07', transactions: runtime.facts.transactions, rawPayload,
        dispositions: runtime.transactionDispositions, matches: [],
      }),
    })
    expect(args.p_transactions).toMatchObject([{ consumptionContract: {
      messageCode: 'S07', observations: [], billingContributionOrdinals: [],
      metering: { capability: 'skip' }, billing: { capability: 'skip' },
    } }])
    expect(matching.matchMeteringPointIdByIdentifier).not.toHaveBeenCalled()
    expect(matching.matchSiteAndCustomerForMeteringPoint).not.toHaveBeenCalled()
    expect(runtime.transactionDispositions).toEqual(decisions)
    expect(runtime.facts.quantities.length).toBeGreaterThan(0)
    const preview = runUtiltsOperationsEngine({ rawPayload, companyId: message.company_id, evaluationAt: at })
    expect(preview.meteringPreview).toMatchObject({ ok: false, values: [] })
    expect(preview.meteringPreview.issues).toContainEqual(expect.objectContaining({ code: 'manual_review' }))
    expect(preview.facts.quantities).toEqual(initial.facts.quantities)
  })
}

it.each([['S07', 'E66'], ['E66', 'S07'], [' s07 ', 'S07']])(
  'AV09 does not fall back to a total or series for S07 (%s, %s)', (messageCode, projectedCode) => {
    const message = { ...energyHandoffMessage(referenceDate), message_code: messageCode }
    const item = { quantity: 500, readAt: at }
    const fallback = { messageCode: projectedCode, quantity: 500, series: [item] }
    expect(totalQuantityFromMeteringSeries(fallback, message)).toBeNull()
    expect(extractUtiltsMeteringSeries(fallback, message)).toEqual([])
    expect(itemToUtiltsSeriesItem({ item, index: 0, fallback, message })).toBeNull()
    const transaction = { quantities: [item], deliveryPeriodEnd: at }
    expect(flattenUtiltsTransactionSeries({ ...fallback, transactions: [transaction] }, message)).toEqual([])
  },
)

const effects = vi.hoisted(() => ({
  readiness: vi.fn(),
  from: vi.fn(),
  linkEdielMessage: vi.fn(),
  ingestBillingUnderlay: vi.fn().mockResolvedValue({ id: 'bill' }),
  normalizeAndStoreMeteringValue: vi.fn().mockResolvedValue({ status: 'stored', meteringValue: { id: 'meter' } }),
}))
vi.mock('@/lib/ediel/db', () => ({ linkEdielMessage: effects.linkEdielMessage }))
vi.mock('@/lib/cis/db', () => ({ ingestBillingUnderlay: effects.ingestBillingUnderlay }))
vi.mock('@/lib/metering/normalizeMeteringValues', () => ({ normalizeAndStoreMeteringValue: effects.normalizeAndStoreMeteringValue }))
vi.mock('@/lib/billing/meterValueBillingMatcher', () => ({ updateMeterValueBillingReadiness: effects.readiness }))

function s07Source() {
  const message = energyHandoffMessage(referenceDate)
  return {
    ...message, message_code: 'S07', application_reference: '23-DDQ-S07-T',
    raw_payload: message.raw_payload!.replace('BGM+E66::260', 'BGM+S07:SVK:260').replace('23-DDQ-E66-', '23-DDQ-S07-'),
  }
}

it.each([null, 'existing'])('AV09 does not complete or replace a grid request via S07 (prior link %s)', async (prior) => {
  vi.clearAllMocks()
  const message = { ...s07Source(), grid_owner_data_request_id: prior }
  const links = await linkInboundUtiltsMessageCanonically({ message, actorUserId: 'actor' })
  expect(links.matchedDataRequest).toBeNull()
  expect(matching.findMatchingGridOwnerDataRequest).not.toHaveBeenCalled()
  expect(effects.linkEdielMessage).not.toHaveBeenCalled()
  expect(message.grid_owner_data_request_id).toBe(prior)
})

async function checkHeldReplay(code: 'S07' | 'E66', change?: 'missing' | 'replacement' | 'rewritten hash' | 'edition', defect?: '516' | '517' | 'annual' | '506' | '264' | '520') {
  vi.clearAllMocks()
  const message = code === 'S07' ? s07Source() : observationHandoffMessage(referenceDate)
  if (!message.raw_payload) throw new Error('Missing fixture original')
  if (defect === '516') message.raw_payload = message.raw_payload.replace('136:500', '136:500.0')
  else if (defect === 'annual') message.raw_payload = message.raw_payload.replace('1:802', '1:801').replace('220:10000', '220:10000.0')
  else if (defect === '517') message.raw_payload = message.raw_payload.replace('220:10000', '220:10000.0')
  else if (defect === '520') message.raw_payload = recountEdifactUnt(message.raw_payload.replace("136:500'", "136:500'STS+8+21'"))
  else if (defect === '506') message.raw_payload = message.raw_payload.replace('8716867000030', '8716867000047')
  else if (defect === '264') message.raw_payload = message.raw_payload.replace('++KWH', '++K3')
  else if (code === 'E66') message.raw_payload = message.raw_payload.replace('MG:M-GRIDEX-2607-01', 'SE:7300011000018')
  const runtime = runUtiltsRuntimeForMessage(message)
  const transactions = buildUtiltsTransactionPersistencePayload({
    messageCode: code, transactions: runtime.facts.transactions, dispositions: runtime.transactionDispositions,
    matches: [], rawPayload: message.raw_payload,
  })
  if (defect) {
    // Simulate an older, already accepted
    // write bound to the exact original bytes to exercise the replay guard.
    if (defect === '516' || defect === '517' || defect === 'annual') expect(runtime.ackPlan.utiltsErrCodes).toContain('E51')
    Object.assign(transactions[0], { disposition: 'accepted', responseType: 'positive_aperak', issueCodes: [] })
  }
  const transactionId = transactions[0].transactionId
  if (!transactionId) throw new Error('Missing fixture transaction')
  const contract = { ...boundFixtureContract(transactionId), messageCode: code, profileKey: code }
  // The GIAI replay must reach the immutable hash check. Its July energy
  // follows two physical readings and is expressed at UTC+02.
  if (code === 'E66') Object.assign(contract.observations[0], {
    sourceOrdinal: 2, resolution: defect === 'annual' ? 'P1Y' : 'P1M',
    periodStart: '2026-06-30T22:00:00.000Z', periodEnd: '2026-07-31T22:00:00.000Z', readAt: '2026-07-31T22:00:00.000Z',
  })
  const input = {
    companyId: message.company_id!, environment: message.environment, messageCode: code,
    sourceMessageId: message.id, rawPayload: message.raw_payload, contracts: [contract], transactions,
  }
  const boundOutcomes = validateUtiltsPersistenceResults(input, bindingRpcRows(input))
  const params = {
    actorUserId: 'actor', message, boundOutcomes, normalizedPayload: runtime.normalizedPayload,
    customerId: 'customer-a', siteId: 'site-a', meteringPointId: 'point-a', gridOwnerId: 'owner-a',
    dataRequestId: 'request-a', dataRequest: { id: 'request-a', request_scope: 'billing_underlay' } as GridOwnerDataRequestRow,
  }
  const original = message.raw_payload
  const sealed = createHash('sha256').update(original).digest('hex')
  const query = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: { immutable_payload_hash: sealed }, error: null }),
  }
  effects.from.mockReturnValue(query)
  if (change) {
    const replacement = change === 'edition' ? original.replace('E5SE5A', 'OTHER') : original.replace('SE:7300011000018', 'SE:7300011000017')
    if (change === 'rewritten hash') boundOutcomes[0].sourceBinding!.rawHash = createHash('sha256').update(replacement).digest('hex')
    const altered = { ...params, message: { ...message, raw_payload: change === 'missing' ? null : replacement } }
    await expect(maybeIngestMeteringValue(altered)).rejects.toThrow('utilts_consumption_binding_conflict:source_binding')
    await expect(maybeCreateBillingUnderlay(altered)).rejects.toThrow('utilts_consumption_binding_conflict:source_binding')
    expect(effects.normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
    expect(effects.ingestBillingUnderlay).not.toHaveBeenCalled()
    if (change === 'rewritten hash') {
      expect(query.eq.mock.calls).toEqual(expect.arrayContaining([
        ['company_id', message.company_id], ['id', message.id], ['environment', message.environment],
        ['message_family', 'UTILTS'], ['direction', 'inbound'], ['message_code', 'E66'],
      ]))
    }
    return
  }
  await expect(maybeIngestMeteringValue(params)).rejects.toThrow('utilts_consumption_binding_conflict:no_consumption')
  await expect(maybeCreateBillingUnderlay(params)).rejects.toThrow('utilts_consumption_binding_conflict:no_consumption')
  expect(effects.normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
  expect(effects.ingestBillingUnderlay).not.toHaveBeenCalled()
  if (defect) expect(effects.from).not.toHaveBeenCalled()
  await expect(maybeIngestMeteringValue({ ...params, boundOutcomes: structuredClone(boundOutcomes) }))
    .rejects.toThrow('utilts_consumption_binding_conflict:sink_unbound_outcome')
}

it('AV09 stops replay of a previously bound write at both consumption boundaries', () => checkHeldReplay('S07'))
it.each(['missing', 'replacement', 'rewritten hash', 'edition'] as const)(
  'E66 replay verifies the immutable original before writes for %s', change => checkHeldReplay('E66', change),
)
it.each(['516', '517'] as const)('E66 inbound precision F%s holds both previously bound writes', field =>
  checkHeldReplay('E66', undefined, field))
it('E66 inbound precision F517 holds annual reading replay pending review', () => checkHeldReplay('E66', undefined, 'annual'))
it('E66 reading identity stops replay of a previously bound write at both consumption boundaries', () => checkHeldReplay('E66'))

it.each([
  ['209', '::9\'', '::9:EXTRA\''],
  ['260b', 'AAA:SVK:260', 'AAA:SVK:260+EXTRA'],
  ['260c', 'BBB:SVK:260', 'BBB:SVK:260:EXTRA'],
  ['264', '++KWH', '++KWH:EXTRA'],
  ['513', 'E12::260', 'E12::260:EXTRA'],
  ['513', 'E20::260', 'E20::260:EXTRA'],
])('AV09 S07 F%s ignores unused directory data in a qualified SG5 (%s)', (field, from, to) => {
  const raw = recountEdifactUnt(s07Source().raw_payload
    .replace('E17::260', 'E20::260').replace(regular, source + "'" + sink)
    .replace('136:500', '136:1.1234'))
  const sample = raw.replace(from, to)
  expect(sample).not.toBe(raw)
  expect(validateUnsmGrammar(sample, { direction: 'inbound' })).toMatchObject({ syntaxOk: true, qualification: 'qualified' })
  const baseline = s07(raw)
  expect(baseline.s07Transactions![0].fields[field as '209' | '260b' | '260c' | '264' | '513']).toBe('present')
  const result = s07(sample)
  expect(result.s07Transactions).toEqual(baseline.s07Transactions)
  expect(result.s07Observations![0].quantities[0].issues).toContain('516')
  expect(s07(sample.replace('E5SE5A', 'OTHER')).s07Transactions).toBeUndefined()
})

it('AV09 S07 F260a F260b F260c distinguish too many SG5 locations from a valid exchange', () => {
  const raw = excerpt('IDE+24+A', point, source, sink, 'LOC+175+OTHER::89', installation('E20'),
    'IDE+24+A', point, source, sink, installation('E20'))
  const review = s07(raw)
  expect(review.s07Transactions!.map(row => row.locationLimitExceeded)).toEqual([true, false])
  expect(review.s07Transactions![1].fields).toMatchObject({ '260a': 'omitted', '260b': 'present', '260c': 'present' })
})

it('AV09 S07 F264 F516 assess active energy precision and units within the declaring IDE', () => {
  const active = 'LIN+++8716867000030:::9'
  const frequency = 'LIN+++7331507000051:::9'
  const year = 'DTM+354:1:801'
  const raw = excerpt(
    'IDE+24+A', active, year, unit, 'SEQ++1', 'QTY+136:1.1', 'QTY+136:10',
    'IDE+24+A', active, quarter, 'MEA+AAZ++HTZ', 'SEQ++1', 'QTY+136:1.1234',
    'IDE+24+B', frequency, month, unit, 'SEQ++1', 'QTY+136:1.1',
    'IDE+24+C', active, month, unit, 'SEQ++1', 'QTY+136:1.1',
    'IDE+24+D', active, active, month, unit, 'SEQ++1', 'QTY+136:1.1',
    'IDE+24+E', active, year, unit, 'SEQ++1', 'QTY+220:1.1', origin,
  )
  const review = s07(raw)
  expect(review.s07Transactions!.map(row => row.energyUnitReview)).toEqual([
    'kwh', 'agreement_review', 'unresolved', 'kwh', 'unresolved', 'kwh',
  ])
  expect(review.s07Observations!.map(row => row.quantities.map(q => q.issues))).toEqual([
    [['516'], []], [[]], [[]], [['516']], [[]], [[]],
  ])
  expect(review.s07Observations![5].registerStatus).toBe('unresolved')
  expect(review.s07Transactions![1].fields['264']).toBe('present')
})

it.each(['control', 'unknown', 'third'])('F224 F527 checks the physical source before consumption (%s)', async (variant) => {
  const message = observationHandoffMessage(referenceDate)
  if (variant !== 'control') message.raw_payload = recountEdifactUnt(message.raw_payload!.replace(
    "RFF+AES:101'", variant === 'third' ? "RFF+AES:101'RFF+ZZZ:X'" : "RFF+ZZZ:101'",
  ))
  const policy = resolveCanonicalMessagePolicy(message)!
  const runtime = runUtiltsRuntimeForMessage(message)
  const [contract] = await prepareUtiltsConsumptionContracts({
    message, runtime, policy, matches: [], allowConsumption: true,
    dataRequest: { request_scope: 'billing_underlay', id: 'request' } as GridOwnerDataRequestRow,
    fallback: { customerId: 'customer', siteId: 'site', meteringPointId: 'point', gridOwnerId: 'owner' },
  })
  const expected = variant === 'control' ? 'write' : 'skip'
  expect(contract.metering.capability).toBe(expected)
  expect(contract.billing.capability).toBe(expected)
  if (expected === 'skip') {
    expect(contract.observations).toEqual([])
    expect(extractUtiltsMeteringSeries({ quantity: 500 }, message)).toEqual([])
    expect(totalQuantityFromMeteringSeries({ quantity: 500 }, message)).toBeNull()
  }
})

it('F224 F527 preserves a healthy sibling and excludes unbound quantities beside a bad IDE', () => {
  const message = observationHandoffMessage(referenceDate)
  const raw = message.raw_payload!
  const start = raw.indexOf('IDE+24')
  const broken = raw.slice(start, raw.indexOf('UNT+')).replace('RFF+AES:101', 'RFF+ZZZ:101').replace('GRIDEX2607E66001', 'BROKEN')
  message.raw_payload = recountEdifactUnt(raw.slice(0, start) + broken + raw.slice(start))
  const transactions = ['BROKEN', 'GRIDEX2607E66001', 'UNKNOWN', null].map((transactionId, index) => ({
    transactionId, quantities: [{ quantity: 10 + index }],
  }))
  const values = flattenUtiltsTransactionSeries({ transactions }, message)
  expect(values).toMatchObject([{ transactionReference: 'GRIDEX2607E66001', quantity: 11, sourceOrder: 10000 }])
})

it.each([
  ['valid GIAI', "RFF+SE:7300011000017'", 'write'],
  ['qualified GIAI', "RFF+SE:7300011000017:2'", 'write'],
  ['bad check digit', "RFF+SE:7300011000018'", 'skip'],
  ['missing meter', '', 'skip'],
])('E66 reading identity gates metering and billing for %s', async (_, ref, expected) => {
  const message = observationHandoffMessage(referenceDate)
  message.raw_payload = recountEdifactUnt(message.raw_payload!.replace("RFF+MG:M-GRIDEX-2607-01'", ref))
  const policy = resolveCanonicalMessagePolicy(message)!
  const runtime = runUtiltsRuntimeForMessage(message)
  const [contract] = await prepareUtiltsConsumptionContracts({
    message, runtime, policy, matches: [], allowConsumption: true,
    dataRequest: { request_scope: 'billing_underlay', id: 'request' } as GridOwnerDataRequestRow,
    fallback: { customerId: 'customer', siteId: 'site', meteringPointId: 'point', gridOwnerId: 'owner' },
  })
  expect(contract.metering.capability).toBe(expected)
  expect(contract.billing.capability).toBe(expected)
  if (expected === 'skip') {
    expect(contract.observations).toEqual([])
    expect(extractUtiltsMeteringSeries({ quantity: 500 }, message)).toEqual([])
    expect(totalQuantityFromMeteringSeries({ quantity: 500 }, message)).toBeNull()
  }
})

// The billing database compares the whole context of every current,
// accepted contract before a source can contribute to one underlay.
async function billingSeries(
  order: string, options: { meterOnly?: boolean; otherCustomer?: boolean; historical?: number[] } = {},
) {
  vi.clearAllMocks()
  const message = observationHandoffMessage(referenceDate)
  const raw = message.raw_payload!
  const start = raw.indexOf('IDE+24')
  const template = raw.slice(start, raw.indexOf('UNT+'))
  const products = order.split('-')
  const series = products.map((kind, index) => {
    const source = template.replace('GRIDEX2607E66001', 'GRIDEX2607E6600' + (index + 1))
    if (kind === 'temporary') return source.replace("136:500'", "136:500'STS+8+21'")
    return kind === 'active' ? source : source.replace('8716867000030', '8716867000047').replace('++KWH', '++K3')
  })
  message.raw_payload = recountEdifactUnt(raw.slice(0, start) + series.join('') + raw.slice(raw.indexOf('UNT+')))
  const runtime = runUtiltsRuntimeForMessage(message)
  const policy = resolveCanonicalMessagePolicy(message)!
  const dataRequest = { id: 'request', request_scope: options.meterOnly ? 'meter_values' : 'billing_underlay' } as GridOwnerDataRequestRow
  const fallback = { customerId: 'customer', siteId: 'site', meteringPointId: 'point', gridOwnerId: 'owner' }
  const contracts = await prepareUtiltsConsumptionContracts({
    message, runtime, policy, matches: [], allowConsumption: true, dataRequest, fallback,
  })
  expect(runtime.transactionDispositions.map(d => d.disposition)).toEqual(products.map(() => 'accepted'))
  expect(contracts.map(c => c.billing.capability)).toEqual(products.map(kind =>
    kind === 'active' && !options.meterOnly ? 'write' : 'skip'))
  if (options.otherCustomer) contracts[1].billing.customerId = 'different-customer'
  const transactions = buildUtiltsTransactionPersistencePayload({
    messageCode: 'E66', transactions: runtime.facts.transactions, dispositions: runtime.transactionDispositions,
    matches: [], rawPayload: message.raw_payload,
  })
  const input = {
    companyId: message.company_id!, environment: message.environment, messageCode: 'E66',
    sourceMessageId: message.id, rawPayload: message.raw_payload, contracts, transactions,
  }
  const rows = bindingRpcRows(input).map((row, i) => ({
    ...(row as object), versionState: options.historical?.includes(i) ? 'late_older_history' : 'current',
  }))
  const boundOutcomes = validateUtiltsPersistenceResults(input, rows)
  const sealed = createHash('sha256').update(message.raw_payload).digest('hex')
  effects.from.mockReturnValue({
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: { immutable_payload_hash: sealed }, error: null }),
  })
  return { actorUserId: 'actor', message, boundOutcomes, normalizedPayload: runtime.normalizedPayload,
    ...fallback, dataRequestId: 'request', dataRequest }
}

it.each(['active-reactive', 'reactive-active', 'active-reactive-active'])(
  'E66 billing F506 holds %s before the first active write', async order => {
    const params = await billingSeries(order)
    const conflict = 'utilts_consumption_binding_conflict:billing_context_mismatch'
    await expect(maybeIngestMeteringValue(params)).rejects.toThrow(conflict)
    await expect(maybeCreateBillingUnderlay(params)).rejects.toThrow(conflict)
    expect(effects.normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
    expect(effects.readiness).not.toHaveBeenCalled()
    expect(effects.ingestBillingUnderlay).not.toHaveBeenCalled()
  },
)

it('E66 billing F506 compares the complete current context using immutable outcomes', async () => {
  const params = await billingSeries('active-active', { otherCustomer: true })
  const second = params.boundOutcomes[1]
  Object.assign(second, { versionState: 'late_older_history' })
  Object.assign(second.consumptionContract!.billing, { customerId: 'customer' })
  await expect(maybeIngestMeteringValue(params)).rejects.toThrow('billing_context_mismatch')
  await expect(maybeCreateBillingUnderlay(params)).rejects.toThrow('billing_context_mismatch')
  expect(effects.normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
  expect(effects.readiness).not.toHaveBeenCalled()
  expect(effects.ingestBillingUnderlay).not.toHaveBeenCalled()
})

// The source-wide billing RPC checks every accepted/persisted IDE.
// An old version must neither contribute nor be silently omitted from
// a current billing request that would reach that RPC after meter writes.
it.each([
  ['active-active', 0], ['active-active', 1], ['reactive-active', 0], ['active-reactive', 1],
] as const)('E66 billing F506 holds %s with historical IDE %s before either write', async (order, index) => {
  const params = await billingSeries(order, { historical: [index] })
  Object.assign(params.boundOutcomes[index], { versionState: 'current' })
  await expect(maybeIngestMeteringValue(params)).rejects.toThrow('billing_context_mismatch')
  await expect(maybeCreateBillingUnderlay(params)).rejects.toThrow('billing_context_mismatch')
  expect(effects.normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
  expect(effects.readiness).not.toHaveBeenCalled()
  expect(effects.ingestBillingUnderlay).not.toHaveBeenCalled()
})

it.each([
  ['active', false, [], 1, '500'],
  ['reactive', false, [], 0, null],
  ['active-active', false, [], 2, '1000'],
  ['active-reactive', true, [], 1, null],
  ['reactive-active', true, [], 1, null],
  ['active-reactive', true, [1], 1, null],
  ['active-active', true, [0], 1, null],
  ['active-active', false, [0, 1], 0, null],
  ['reactive-active', false, [1], 0, null],
] as const)('E66 billing F506 keeps %s meterOnly=%s historical=%j', async (order, meterOnly, historical, count, total) => {
  const params = await billingSeries(order, { meterOnly, historical: [...historical] })
  expect(await maybeIngestMeteringValue(params)).toHaveLength(count)
  expect(effects.normalizeAndStoreMeteringValue).toHaveBeenCalledTimes(count)
  expect(effects.readiness).toHaveBeenCalledTimes(count)
  for (const [value] of effects.normalizeAndStoreMeteringValue.mock.calls) {
    expect(value).toMatchObject({ companyId: params.message.company_id, productCode: '8716867000030', quantityKwh: '500' })
  }
  await maybeCreateBillingUnderlay(params)
  if (total === null) expect(effects.ingestBillingUnderlay).not.toHaveBeenCalled()
  else expect(effects.ingestBillingUnderlay).toHaveBeenCalledWith(
    expect.objectContaining({ expectedCompanyId: params.message.company_id, totalKwh: total }),
  )
})


function assertE66SiblingFilter(id: string, before: string, after: string) {
  const message = observationHandoffMessage(referenceDate)
  const raw = message.raw_payload!
  const start = raw.indexOf('IDE+24')
  const broken = raw.slice(start, raw.indexOf('UNT+')).replace(before, after).replace('GRIDEX2607E66001', id)
  message.raw_payload = recountEdifactUnt(raw.slice(0, start) + broken + raw.slice(start))
  const transactions = ['BROKEN', 'GRIDEX2607E66001', 'UNKNOWN', null].map((transactionId, index) => ({
    transactionId, quantities: [{ quantity: 10 + index }],
  }))
  const values = flattenUtiltsTransactionSeries({ transactions }, message)
  if (id === 'GRIDEX2607E66001') expect(values).toEqual([])
  else expect(values).toMatchObject([{ transactionReference: 'GRIDEX2607E66001', quantity: 11, sourceOrder: 10000 }])
}

it.each(['active-temporary', 'temporary-active'])('E66 inbound F520 F508 holds mixed billing for %s', async order => {
  const params = await billingSeries(order)
  await expect(maybeIngestMeteringValue(params)).rejects.toThrow('billing_context_mismatch')
  await expect(maybeCreateBillingUnderlay(params)).rejects.toThrow('billing_context_mismatch')
  expect(effects.normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
  expect(effects.readiness).not.toHaveBeenCalled()
  expect(effects.ingestBillingUnderlay).not.toHaveBeenCalled()
})

it.each(['active-temporary', 'temporary-active'])('E66 inbound F520 F508 permits only the active meter for %s', async order => {
  const params = await billingSeries(order, { meterOnly: true })
  expect(params.boundOutcomes.map(row => row.consumptionContract!.metering.capability))
    .toEqual(order.split('-').map(kind => kind === 'active' ? 'write' : 'skip'))
  expect(await maybeIngestMeteringValue(params)).toHaveLength(1)
  expect(effects.normalizeAndStoreMeteringValue).toHaveBeenCalledTimes(1)
  expect(effects.readiness).toHaveBeenCalledTimes(1)
  expect(await maybeCreateBillingUnderlay(params)).toBeNull()
  expect(effects.ingestBillingUnderlay).not.toHaveBeenCalled()
})

it.each([
  ["ABC'STS+8+56", 'invalid'], ['500,0', 'wrong decimal mark'], ['500:EXTRA', 'unit'],
])('E66 inbound F516 F520 isolates a malformed sibling with %s (%s)', (value) => {
  for (const id of ['BROKEN', 'GRIDEX2607E66001']) assertE66SiblingFilter(id, '136:500', '136:' + value)
})

// H 26B p.138. Temporary measurements may be recorded as such, but
// cannot supply a billing total, even if a sibling is already final.
async function temporarySeries(qualities: (string | null)[], overwrite?: string | null, hourly = false, change?: 'interval' | 'readAt' | 'resolution') {
  vi.clearAllMocks()
  const message = energyHandoffMessage(referenceDate)
  const raw = message.raw_payload!
  const start = raw.indexOf('IDE+24')
  const template = raw.slice(start, raw.indexOf('UNT+'))
  const details = qualities.map((quality, i) => {
    const ide = template.replace('GRIDEX2607E66001', 'GRIDEX2607E6600' + (i + 1))
      .replace("STS+7++21::260'", quality ? "STS+8+" + quality + "'" : '')
    return hourly ? ide.replace('15:806', '60:806').replace('202607010015:719', '202607010100:719')
      .replace('202607010020:203', '202607010105:203') : ide
  })
  message.raw_payload = recountEdifactUnt(raw.slice(0, start) + details.join('') + raw.slice(raw.indexOf('UNT+')))
  const runtime = runUtiltsRuntimeForMessage(message)
  const policy = resolveCanonicalMessagePolicy(message)!
  const dataRequest = { id: 'request', request_scope: 'billing_underlay' } as GridOwnerDataRequestRow
  const fallback = { customerId: 'customer', siteId: 'site', meteringPointId: 'point', gridOwnerId: 'owner' }
  const contracts = await prepareUtiltsConsumptionContracts({
    message, runtime, policy, matches: [], allowConsumption: true, dataRequest, fallback,
  })
  expect(contracts.map(c => c.observations.map(o => o.quality))).toEqual(qualities.map(q => [q]))
  // The second contract is already persisted. The first is still valid.
  const second = contracts[1]?.observations[0]
  if (change === 'interval') Object.assign(second, { periodStart: '2026-06-30T21:59:00.000Z' })
  if (change === 'readAt') second.readAt = '2026-06-30T22:16:00.000Z'
  if (change === 'resolution') second.resolution = 'PT60M'
  if (overwrite !== undefined) contracts[0].observations[0].quality = overwrite
  const transactions = buildUtiltsTransactionPersistencePayload({
    messageCode: 'E66', transactions: runtime.facts.transactions, dispositions: runtime.transactionDispositions,
    matches: [], rawPayload: message.raw_payload,
  })
  const input = {
    companyId: message.company_id!, environment: message.environment, messageCode: 'E66',
    sourceMessageId: message.id, rawPayload: message.raw_payload, contracts, transactions,
  }
  const boundOutcomes = validateUtiltsPersistenceResults(input, bindingRpcRows(input))
  const sealed = createHash('sha256').update(message.raw_payload).digest('hex')
  effects.from.mockReturnValue({
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: { immutable_payload_hash: sealed }, error: null }),
  })
  return { actorUserId: 'actor', message, boundOutcomes, normalizedPayload: runtime.normalizedPayload,
    ...fallback, dataRequestId: 'request', dataRequest }
}

it.each([
  { qualities: ['21'], hourly: false }, { qualities: ['21'], hourly: true },
  { qualities: ['21', null], hourly: false }, { qualities: ['56', '21'], hourly: false },
])('E66 temporary F520 keeps marks but holds the entire billing total $qualities hourly=$hourly', async ({ qualities, hourly }) => {
  const params = await temporarySeries(qualities, undefined, hourly)
  for (const row of params.boundOutcomes) row.consumptionContract!.observations[0].quality = null
  expect(await maybeIngestMeteringValue(params)).toHaveLength(qualities.length)
  qualities.forEach((qualityStatus, index) => {
    expect(effects.normalizeAndStoreMeteringValue).toHaveBeenNthCalledWith(index + 1, expect.objectContaining({ qualityStatus }))
  })
  expect(await maybeCreateBillingUnderlay(params)).toBeNull()
  expect(effects.ingestBillingUnderlay).not.toHaveBeenCalled()
})

it.each([null, '56'])('E66 temporary F520 preserves the existing billing decision for %s', async quality => {
  const params = await temporarySeries([quality])
  params.boundOutcomes[0].consumptionContract!.observations[0].quality = '21'
  expect(await maybeCreateBillingUnderlay(params)).toEqual({ id: 'bill' })
  expect(effects.ingestBillingUnderlay).toHaveBeenCalledWith(expect.objectContaining({ totalKwh: '500' }))
})

it.each([['21', null], ['21', '56'], ['56', '21']])(
  'E66 temporary F520 refuses replay when original %s differs from stored %s', async (quality, stored) => {
    const params = await temporarySeries([quality], stored)
    await expect(maybeIngestMeteringValue(params)).rejects.toThrow('no_consumption')
    await expect(maybeCreateBillingUnderlay(params)).rejects.toThrow('no_consumption')
    expect(effects.normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
    expect(effects.ingestBillingUnderlay).not.toHaveBeenCalled()
  },
)

it('E66 inbound F520 F508 stops a sealed monthly replay at both sinks', () =>
  checkHeldReplay('E66', undefined, '520'))

it.each(['first', 'last'])('E66 inbound F520 F508 isolates a low-resolution IDE placed %s', position => {
  const message = observationHandoffMessage(referenceDate)
  const raw = message.raw_payload!
  const start = raw.indexOf('IDE+24')
  const end = raw.indexOf('UNT+')
  const ide = raw.slice(start, end)
  const temporary = ide.replace("136:500'", "136:500'STS+8+21'")
  for (const id of ['BROKEN', 'GRIDEX2607E66001']) {
    const held = temporary.replace('GRIDEX2607E66001', id)
    const quarter = energyHandoffMessage(referenceDate).raw_payload!
    const good = quarter.slice(quarter.indexOf('IDE+24'), quarter.indexOf('UNT+')).replace('STS+7++21::260', 'STS+8+21')
    const pair = position === 'first' ? held + good : good + held
    message.raw_payload = recountEdifactUnt(raw.slice(0, start) + pair + raw.slice(end))
    const transactions = ['BROKEN', 'GRIDEX2607E66001', 'UNKNOWN', null].map(transactionId => ({
      transactionId, quantities: [{ quantity: 50 }],
    }))
    const values = flattenUtiltsTransactionSeries({ transactions }, message)
    if (id === 'BROKEN') expect(values).toMatchObject([{ transactionReference: 'GRIDEX2607E66001', quantity: 50 }])
    else expect(values).toEqual([])
  }
})

it.each(['506', '264'] as const)('E66 consumption F%s rejects both prior write permissions', field =>
  checkHeldReplay('E66', undefined, field))

it.each([
  ['506', '8716867000030', '8716867000047'],
  ['264', '++KWH', '++K3'],
])('E66 consumption F%s keeps only a unique active sibling', (_, before, after) => {
  for (const id of ['BROKEN', 'GRIDEX2607E66001']) assertE66SiblingFilter(id, before, after)
})

it.each([
  ['506', '8716867000030', '8716867000047'],
  ['264', '++KWH', '++K3'],
  ['520', "136:500'", "136:500'STS+8+21'"],
])('E66 consumption F%s prevents a new active write decision', async (_, before, after) => {
  const message = observationHandoffMessage(referenceDate)
  message.raw_payload = recountEdifactUnt(message.raw_payload!.replace(before, after))
  const policy = resolveCanonicalMessagePolicy(message)!
  const runtime = runUtiltsRuntimeForMessage(message)
  const [contract] = await prepareUtiltsConsumptionContracts({
    message, runtime, policy, matches: [], allowConsumption: true,
    dataRequest: { request_scope: 'billing_underlay', id: 'request' } as GridOwnerDataRequestRow,
    fallback: { customerId: 'customer', siteId: 'site', meteringPointId: 'point', gridOwnerId: 'owner' },
  })
  expect(contract.metering.capability).toBe('skip')
  expect(contract.billing.capability).toBe('skip')
  expect(contract.observations).toEqual([])
  expect(extractUtiltsMeteringSeries({ quantity: 500 }, message)).toEqual([])
  expect(totalQuantityFromMeteringSeries({ quantity: 500 }, message)).toBeNull()
})

it.each(['BROKEN', 'GRIDEX2607E66001'])('E66 inbound precision F517 filters unsafe IDE with reference %s', (id) =>
  assertE66SiblingFilter(id, '220:10000', '220:10000.0'))

it.each(['BROKEN', 'GRIDEX2607E66001'])('E66 reading identity filters unsafe IDE with reference %s', (id) =>
  assertE66SiblingFilter(id, 'MG:M-GRIDEX-2607-01', 'SE:7300011000018'))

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
  const rows = utiltsRegisterKontroll({ at, mottagenAt: at, rawPayload, messageCode: 'S07' }).s07Observations!
  expect(rows[0].meter).toMatchObject({ registerId: '101', value: meter.split(':')[1], status })
  expect(rows[0].issues).toEqual(status === 'present' ? [] : ['224'])
  expect(rows[1].meter).toMatchObject({ registerId: '101', value: null, status: 'omitted' })
  expect(resolveUtiltsSupportStatus('S07')).toBe('manual_review')
})

it.each(['MG:M1+EXTRA', 'MG:M1:' + 'X'.repeat(34)])('AV09 S07 F224 F527 refuses unqualified C506 data %s', (ref) => {
  const rawPayload = observationHandoffMessage(referenceDate).raw_payload!
    .replace('BGM+E66::260', 'BGM+S07:SVK:260').replace('23-DDQ-E66-', '23-DDQ-S07-')
    .replace('RFF+MG:M-GRIDEX-2607-01', 'RFF+' + ref)
  expect(validateUnsmGrammar(rawPayload, { direction: 'inbound' }).syntaxOk).toBe(false)
  const rows = utiltsRegisterKontroll({ at, mottagenAt: at, rawPayload, messageCode: 'S07' }).s07Observations!
  expect(rows[0].meter.status).toBe('invalid')
  expect(rows[0].issues).toContain('224')
})

// V.D44 / B.U530. U pp.59 and 96 disagree on the SG11 date for S07.
it.each(['T', 'S'])('D44 F530a S07-%s only flags physical readings for manual review', (suffix) => {
  const policy = resolveCanonicalEdielPolicy({
    ...base, applicationReference: '23-DDQ-S07-' + suffix, direction: 'inbound', mode: 'parse',
  })
  const rawPayload = (suffix === 'S' ? observationHandoffMessage : energyHandoffMessage)(referenceDate).raw_payload!
    .replace('BGM+E66::260', 'BGM+S07:SVK:260').replace('23-DDQ-E66-', '23-DDQ-S07-')
  expect(validateUnsmGrammar(rawPayload, { direction: 'inbound' })).toMatchObject({ syntaxOk: true, qualification: 'qualified' })
  const result = resolveUtiltsFieldConditions({ policy, rawPayload })
  const conflicts = result.unresolved.filter(r => r.fieldNo === '530a')
  const review = s07ReceiptReview({ rawPayload, at, selectedGuideRevision: '25-A-5' })!
  const dates = review.transactions[0].readingDates
  expect(dates.map(d => d.observationIndex)).toEqual(suffix === 'T' ? [] : [0, 1])
  expect(conflicts).toMatchObject(dates.map(d => ({
    messageIndex: 0, transactionIndex: 0, observationIndex: d.observationIndex,
    parentSegmentIndex: d.quantitySegmentIndex, reason: 'source_conflict',
  })))
  expect(result.issues.filter(r => r.fieldNo === '530a')).toEqual([])
  expect(result.decisions.filter(r => r.fieldNo === '530a')).toEqual([])
  expect(policy.supplierUtiltsSupport).toBe('manual_review')
})

it('D44 F530a keeps repeated labels, sibling readings, NULL and SG5 dates separate', () => {
  const raw = excerpt(
    'IDE+24+SAME', stamp, 'SEQ++1', 'QTY+220:NULL', stamp, stamp, 'QTY+136:1', stamp, 'QTY+220:0',
    'SEQ++1', 'QTY+136:0',
    'IDE+24+SAME', stamp, 'SEQ++1', 'QTY+136:0', stamp, 'SEQ++1', 'QTY+220:2',
  )
  const custom = 'UNA*;,! ~' + raw.replaceAll("'", '~').replaceAll('+', ';').replaceAll(':', '*')
  for (const direction of ['inbound', 'outbound'] as const) {
    const mode = direction === 'inbound' ? 'parse' : 'catalog_evidence'
    const policy = resolveCanonicalEdielPolicy({ ...base, direction, mode })
    for (const rawPayload of [raw, custom]) {
      const result = resolveUtiltsFieldConditions({ policy, rawPayload })
      expect(result.unresolved.filter(r => r.fieldNo === '530a')).toMatchObject([
        { transactionIndex: 0, observationIndex: 0, parentSegmentIndex: 5, reason: 'source_conflict' },
        { transactionIndex: 0, observationIndex: 0, parentSegmentIndex: 10, reason: 'source_conflict' },
        { transactionIndex: 1, observationIndex: 1, parentSegmentIndex: 19, reason: 'source_conflict' },
      ])
      expect(result.issues.filter(r => r.fieldNo === '530a')).toEqual([])
      expect(result.decisions.filter(r => r.fieldNo === '530a')).toEqual([])
    }
  }
})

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

// U pp.19,38,82,97. The IDE's own interval can rule out status 21.
// It cannot prove daily settlement or a bilateral permission.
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
    const [row] = inspectObservations(rawPayload)
    expect(row.registerStatus).toBe(dtm === quarter ? 'omitted' : dtm === month ? 'missing' : 'unresolved')
    expect(row.quantities[0]).toMatchObject({
      value: '0', quality: kind === 'incompatible' ? null : '21', requiresDailySettlementReview: kind === 'high',
      issues: kind === 'incompatible' ? ['520'] : [],
    })
    expect(row.quantities[1]).toMatchObject({ quality: '56', issues: [], requiresDailySettlementReview: false })
    const [first, second] = s07ReceiptReview({ rawPayload, at, selectedGuideRevision: '25-A-5' })!.transactions
    const location = { observationIndex: 0, quantitySegmentIndex: row.quantities[0].segmentIndex }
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

it('S07 F520 temporary energy does not borrow a misplaced 354 after SEQ', () => {
  const rawPayload = excerpt('IDE+24+PRIVATE', 'SEQ++1', quarter, 'QTY+136:2', 'STS+8+21')
  const [tx] = s07ReceiptReview({ rawPayload, at, selectedGuideRevision: '25-A-5' })!.transactions
  expect(tx.dailySettlementReview).toEqual([])
  expect(tx.resolutionReview).toMatchObject([{ observationIndex: 0 }])
  expect(tx.fieldIssues).toEqual([])
})

it.each([
  ["NULL'STS+8+21", '520'], ["BAD'STS+8+21", '516'], ["0'STS+8+21'STS+8+21", '520'],
  ["1.0000'STS+8+21", '516'],
])('S07 F520 temporary energy excludes %s from settlement review', (detail, field) => {
  const rawPayload = excerpt('IDE+24+T', quarter, 'MEA+AAZ++KWH', 'SEQ++1', 'QTY+136:' + detail)
  const [tx] = s07ReceiptReview({ rawPayload, at, selectedGuideRevision: '25-A-5' })!.transactions
  expect(tx.fieldIssues.some(issue => issue.fields.includes(field))).toBe(true)
  expect(tx.dailySettlementReview).toEqual([])
  expect(tx.resolutionReview ?? []).toEqual([])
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

it.each(['interval', 'readAt', 'resolution'] as const)(
  'E66 interval binding refuses a changed second %s before either sink', async change => {
    const params = await temporarySeries([null, '21'], undefined, false, change)
    await expect(maybeIngestMeteringValue(params)).rejects.toThrow('no_consumption')
    await expect(maybeCreateBillingUnderlay(params)).rejects.toThrow('no_consumption')
    expect(effects.normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
    expect(effects.ingestBillingUnderlay).not.toHaveBeenCalled()
  },
)


// Synthetic structure comparisons only. AV09, B.U530 and V.D44 permit no
// automatic interpretation of the disputed SG11/DTM as an effective date.
// The comparator does not establish a right to process or acknowledge a wire.
function s07ComparisonFixture() {
  const objectId = '735999260731000007'
  const baseline = structureVersion(1, 'OLD', ['201'])
  const versions = [{ ...baseline, wire: { ...baseline.wire, object: { ...baseline.wire.object, objectId } } }]
  const raw = utiltsStructureWire({ point: objectId, ids: ['201'], before: ['CCI+++E12::260', 'CAV+E17::260'] })
  const reading = recountEdifactUnt(raw
    .replace("DTM+597:202610010000:203'", "DTM+597:202610010000:203'" + origin + "'")
    .replace("DTM+597:202611010000:203'", "DTM+597:202611010000:203'" + origin + "'"))
  const s07 = reading.replace('23-DDQ-E66-S', '23-DDQ-S07-S').replace('BGM+E66::260', 'BGM+S07:SVK:260')
  function compare(input: string) {
    const wire = recountEdifactUnt(input)
    expect(validateUnsmGrammar(wire, { direction: 'inbound' })).toMatchObject({ syntaxOk: true, qualification: 'qualified' })
    return compareUtiltsStructure(comparisonInput(wire, versions))
  }
  return { reading, s07, compare }
}

it('D44 F530a structural control retains the independent E66 meter and register evidence', () => {
  const { reading, compare } = s07ComparisonFixture()
  expect(compare(reading)).toMatchObject({ status: 'matched', codes: [], selected: [{ meterNumber: 'OLD', registerIds: ['201'] }] })
  expect(compare(reading.replace('RFF+MG:OLD', 'RFF+MG:OTHER'))).toMatchObject({ status: 'mismatch', codes: ['E61'] })
  expect(compare(reading.replaceAll('RFF+AES:201', 'RFF+AES:202'))).toMatchObject({ status: 'mismatch', codes: ['E62'] })
})

it.each(['100', 'NULL'])('D44 F530a S07 cannot select structure from SG11 alone for QTY+220:%s', value => {
  const { s07, compare } = s07ComparisonFixture()
  // With no independent delivery period, neither F512 nor a disputed
  // reading time can establish the time at which to choose a structure.
  const source = s07.slice(0, s07.indexOf('SEQ++2'))
    .replace("DTM+324:202610010000202611010000:719'", '')
    .replace('QTY+220:100', 'QTY+220:' + value)
    .replace('DTM+597:202610010000:203', 'DTM+597:202610120000:203') + s07.slice(s07.indexOf('UNT+'))
  const date = "DTM+597:202610120000:203'"
  expect(source).toContain("DTM+597:202611021200:203'")
  expect(source).toContain(date)
  for (const raw of [source.replace(date, ''), source, source.replace('RFF+MG:OLD', 'RFF+MG:OTHER')]) {
    expect(compare(raw)).toMatchObject({ status: 'unavailable', selected: [], codes: [] })
  }
})

it('D44 F530a S07 does not switch structural outcomes when only the disputed time changes', () => {
  const { s07, compare } = s07ComparisonFixture()
  // A separate SG5 period is present. Do not prescribe a positive match
  // or a new error for it. Changing F530a alone must not decide the result.
  const first = "DTM+597:202610010000:203'"
  expect(s07).toContain(first)
  const outcome = (raw: string) => {
    const { status, codes, selected } = compare(raw)
    return { status, codes, selected }
  }
  const withoutDate = outcome(s07.replace(first, ''))
  expect(outcome(s07)).toEqual(withoutDate)
  expect(outcome(s07.replace(first, "DTM+597:202609300000:203'"))).toEqual(withoutDate)
})

it('D37 F527 S07 does not report a missing register for matching monthly energy with its own AES', () => {
  const { s07, compare } = s07ComparisonFixture()
  const energy = s07.slice(0, s07.indexOf('SEQ++1')) +
    s07.slice(s07.indexOf('SEQ++3')).replace("SEQ++3'", "SEQ++1'RFF+AES:201'")
  expect(energy).not.toContain('QTY+220')
  expect(energy).toContain('RFF+AES:201')
  const result = compare(energy)
  // Matching identity is no proof of a bilateral agreement or entitlement.
  expect(result.codes).not.toContain('E62')
})


// U 25.A-5 pp.58,91,127,129,132,134. An E66 SE on a reading identifies
// a meter only after the GIAI and the physical reference slot are qualified.
it.each([
  ['incorrect check digit', '7300011000018'],
  ['unresolved alphabetic identity', 'ABC123'],
  ['overlong numeric identity', '1'.repeat(31)],
  ['empty identity', ''],
  ['two meters', "7300011000017'RFF+MG:OLD"],
])('F224 E66 structure holds SE with %s without asserting E61 or E62', (_case, value) => {
  const { reading, compare } = s07ComparisonFixture()
  const raw = reading.replace('RFF+MG:OLD', 'RFF+SE:' + value)
  expect(raw).toContain("QTY+220:100'")
  expect(compare(raw)).toMatchObject({ status: 'unavailable', selected: [], codes: [] })
})

it('F224 E66 structure compares a qualified GIAI on the first reading despite an unused component', () => {
  const { reading } = s07ComparisonFixture()
  const meter = '7300011000017'
  const baseline = structureVersion(1, meter, ['201'])
  const versions = [{ ...baseline, wire: { ...baseline.wire, object: { ...baseline.wire.object, objectId: '735999260731000007' } } }]
  const raw = reading.replace('RFF+MG:OLD', 'RFF+SE:' + meter + ':2')
  expect(validateUnsmGrammar(raw, { direction: 'inbound' })).toMatchObject({ syntaxOk: true, qualification: 'qualified' })
  expect(compareUtiltsStructure(comparisonInput(raw, versions))).toMatchObject({
    status: 'matched', codes: [], selected: [{ meterNumber: meter, registerIds: ['201'] }],
  })
})

it('F224 E66 structure cannot take SE from a quantity with energy alone', () => {
  const wire = utiltsStructureWire({ highResolution: true, noReadings: true, period: '202610010000202610010015' })
  const raw = recountEdifactUnt(wire.replace("QTY+136:10'", "RFF+AES:201'RFF+SE:7300011000017'QTY+136:10'"))
  expect(raw).not.toContain('QTY+220')
  expect(validateUnsmGrammar(raw, { direction: 'inbound' })).toMatchObject({ syntaxOk: true, qualification: 'qualified' })
  expect(compareUtiltsStructure(comparisonInput(raw, [structureVersion(1, '7300011000017', ['201'])])))
    .toMatchObject({ status: 'unavailable', selected: [], codes: [] })
})

// FK-U-F-058-1-04/S07, FK-U-F-057-1-11/S07. U pp.58,91,132.
// An omitted optional meter cannot suppress the separate register check.
// Only the synthetic Z04 fixture supplies the expected inventory.
it.each([
  ['201', 'matched', []],
  ['202', 'mismatch', ['E62']],
] as const)('S07 F224 omission still compares F527 AES %s to independent inventory', (id, status, codes) => {
  const { s07, reading, compare } = s07ComparisonFixture()
  const omit = (source: string) => source.replace("RFF+MG:OLD'", '').replaceAll('RFF+AES:201', 'RFF+AES:' + id)
  const raw = omit(s07)
  expect(raw).not.toContain('RFF+MG')
  expect(raw).toContain('QTY+220:100')
  expect(compare(raw)).toMatchObject({ status, codes, selected: [{ meterNumber: 'OLD', registerIds: ['201'] }] })
  expect(compare(omit(reading))).toMatchObject({ status: 'unavailable', codes: [], selected: [] })
  expect(compare(raw.replace("DTM+324:202610010000202611010000:719'", '')))
    .toMatchObject({ status: 'unavailable', codes: [], selected: [] })
  expect(resolveUtiltsSupportStatus('S07')).toBe('manual_review')
  expect(isUtiltsCodeSendable('S07')).toBe(false)
})

it.each(['MG:OTHER', 'SE:7300011000017'])('S07 F224 cannot replace an omission with a later %s', ref => {
  const { s07, compare } = s07ComparisonFixture()
  const omitted = s07.replace("RFF+MG:OLD'", '')
  for (const later of ['QTY+220:110', 'QTY+136:10']) {
    expect(omitted).toContain(later)
    const raw = omitted.replace(later, 'RFF+' + ref + "'" + later)
    expect(compare(raw)).toMatchObject({ status: 'unavailable', codes: [], selected: [] })
  }
})

it('S07 F224 retains a supplied meter and holds a malformed one', () => {
  const { s07, compare } = s07ComparisonFixture()
  expect(compare(s07.replace('MG:OLD', 'MG:OTHER'))).toMatchObject({ status: 'mismatch', codes: ['E61'] })
  for (const ref of ['MG:', 'SE:7300011000018', 'SE:ABC123']) {
    expect(compare(s07.replace('MG:OLD', ref))).toMatchObject({ status: 'unavailable', codes: [], selected: [] })
  }
})

it('S07 F224 omission cannot qualify an unresolved D37 register method or a quarter exception', () => {
  const { s07, compare } = s07ComparisonFixture()
  const raw = s07.replace("RFF+MG:OLD'", '')
  for (const interval of ['1:805', '15:806']) {
    const source = raw.replace('DTM+354:1:802', 'DTM+354:' + interval)
    expect(source).toContain('RFF+AES:201')
    expect(compare(source)).toMatchObject({ status: 'unavailable', codes: [], selected: [] })
  }
})
