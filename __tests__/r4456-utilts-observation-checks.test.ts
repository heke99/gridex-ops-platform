// r4456: F04, F05, F08, NY.29
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
import { buildUtiltsErrDraft } from '@/lib/ediel/ack'
import { expect, it } from 'vitest'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { canonicalUtiltsTransactions } from '@/lib/ediel/utilts/canonicalObservationScope'
import { checkUtiltsObservations } from '@/lib/ediel/utilts/observationChecks'

function check(code: string, body: string, advice = '') {
  const { una, segments } = tokenizeEdifact(advice + "UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+" + code + ":SVK:260+D+9+AB'IDE+24+A'" + body + "'")
  return canonicalUtiltsTransactions(segments, una, 3).flatMap(tx => checkUtiltsObservations(code, tx, una))
}

it.each(['E31', 'E66', 'S03', 'S05', 'S07'])('F04 %s prövar 508 lokalt och skiljer timavtal från ogiltigt värde', code => {
  expect(check(code, "DTM+354:15:806'SEQ++1'QTY+136:1")).toEqual([])
  expect(check(code, "DTM+354:60:806'IDE+24+A'DTM+354:1519:806")).toMatchObject([
    { transactionIndex: 0, transactionId: 'A', messageIndex: 3, field: '508', status: 'review', observationIndex: null },
    { transactionIndex: 1, transactionId: 'A', messageIndex: 3, field: '508', status: 'error', observationIndex: null },
  ])
})

it('F04 tillåter inte tvetydig 508 eller upplösning i observationen', () => {
  for (const body of ["DTM+354:15:806'DTM+354:15:806", "SEQ++1'DTM+354:15:806", 'DTM+354:15:802']) {
    expect(check('E66', body)).toMatchObject([{ field: '508', status: 'error' }])
  }
})

it.each(['E66', 'S07'])('F05 %s prövar bara egen 527 vid ställning även i månadsrapporten', code => {
  const header = "DTM+354:1:802'SEQ++1'"
  expect(check(code, header + 'QTY+136:2')).toEqual([])
  expect(check(code, header + "RFF+AES:101:1'QTY+220:0'SEQ++1'QTY+220:1")).toMatchObject([
    { observationIndex: 1, field: '527', status: 'error', segmentIndex: expect.any(Number) },
  ])
  for (const body of ["RFF+AES: 'QTY+220:2", "QTY+220:2'RFF+AES:101", "RFF+AES:1'RFF+AES:2'QTY+220:1"]) {
    expect(check(code, header + body)).toMatchObject([{ observationIndex: 0, field: '527', status: 'error' }])
  }
})

it('F08 E31 godtar egen kvalitetsuppgift och håller isär kvantiteter', () => {
  const body = "SEQ++1'QTY+136:3'STS+8+56'QTY+136:2"
  expect(check('E31', body)).toEqual([])
  expect(check('E31', body + "'STS+8+56'STS+8+46")).toMatchObject([{ field: '520', status: 'error' }])
  expect(check('E31', "SEQ++1'STS+8+46'QTY+136:1")).toMatchObject([{ field: '520', status: 'error' }])
})

it('NY.29 E66 maxeffekt med och utan 508 kräver stöd för volymgränsen', () => {
  for (const header of ['', "DTM+354:15:806'"]) {
    expect(check('E66', header + "SEQ++1'QTY+42:99999999999999999")).toMatchObject([
      { field: '521', status: 'review', reason: 'quantity_limit_unverified' },
    ])
  }
})

it('NY.29 E97 avser exakt noll i 521 och aldrig E66 energi eller NULL', () => {
  expect(check('E66', "SEQ++1'QTY+136:0'SEQ++2'QTY+42:-00,000", "UNA:+,? '")).toMatchObject([
    { field: '521', observationIndex: 1, status: 'error', reason: 'E97' },
  ])
  expect(check('E66', "SEQ++1'QTY+42:NULL")).toMatchObject([{ field: '521', status: 'review', reason: 'missing_peak' }])
})

it('F04 S02 kräver månadsupplösning även om 15:806 är ett giltigt par för andra meddelanden', () => {
  expect(check('S02', 'DTM+354:1:802')).toEqual([])
  expect(check('S02', 'DTM+354:15:806')).toMatchObject([{ field: '508', status: 'error' }])
})

it('F05 S07 verklig diagnostik enbart månadsenergi', async () => {
  const { s07ReceiptReview } = await import('@/lib/ediel/utilts/s07ReceiptReview')
  const rawPayload = "UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+S07:SVK:260+D+9+AB'IDE+24+A'DTM+354:1:802'SEQ++1'QTY+136:2'UNT+7+1'"
  const result = s07ReceiptReview({ rawPayload, at: '2026-12-13T12:00:00Z', selectedGuideRevision: '25-A-5' })!
  expect(result.transactions[0].fieldIssues.flatMap(row => row.fields)).not.toContain('527')
})

it.each(['15', '60', 'month', 'peak', 'S07', 'E31'])('F04 F05 F08 NY.29 mottagning %s', variant => {
  const message = energyHandoffMessage('2026-11-07')
  let raw = message.raw_payload!
  if (variant === '60') raw = raw.replace('15:806', '60:806').replace('202607010015:', '202607010100:').replace('202607010020:', '202607010105:')
  if (variant === 'peak') raw = raw.replace('++KWH', '++KWT').replace('8716867000030', '8716867000016')
    .replace("QTY+136:500'","QTY+42:7'").replace("STS+7++21::260'", "CCI+++E07::260'CAV+E12::260'")
  if (variant === 'month' || variant === 'S07') {
    message.application_reference = variant === 'S07' ? '23-DDQ-S07-S' : '23-DDQ-E66-S'
    message.message_code = variant === 'S07' ? 'S07' : 'E66'
    raw = raw.replace('23-DDQ-E66-T', message.application_reference).replace('15:806', '1:802')
      .replace('202607010015:', '202608010000:').replace('202607010020:', '202608010005:')
    if (variant === 'S07') raw = raw.replace('BGM+E66::260', 'BGM+S07:SVK:260')
  }
  if (variant === 'E31') {
    message.message_code = 'E31'
    message.application_reference = '23-DDQ-E31-S'
    message.metering_point_id = null
    message.grid_owner_id = '00000000-0000-4000-8000-000000000003'
    raw = raw.slice(0, raw.indexOf('IDE+24')).replace('23-DDQ-E66-T', '23-DDQ-E31-S').replace('BGM+E66', 'BGM+E31') + [
      'IDE+24+TEST', 'LOC+239+TES:SVK:260', 'NAD+DDK+77777:SVK:260', 'NAD+DDQ+21660:SVK:260',
      'LIN+++8716867000030:::9', 'PIA+1+Z04:PC:SVK:260+U85:PT:SVK:260+Z06:OT:SVK:260+Z58:LOD:SVK:260+Z04:BAP:SVK:260',
      'DTM+324:202610010000202611010000:719', 'DTM+354:1:802', 'DTM+368:202611010000:203',
      'STS+7++E43::260', 'MEA+AAZ++KWH', 'CCI+++E02::260', 'CAV+E01::260', 'CCI+++E12::260', 'CAV+E17::260',
      'CCI+++Z01:SVK:260', 'CAV+:::17', 'SEQ++1', 'QTY+136:12', 'STS+8+56', 'CCI+++Z01:SVK:260', 'CAV+:::12',
      'UNT+1+1', 'UNZ+1+260831181101', '',
    ].join("'")
  }
  const result = runUtiltsRuntimeForMessage({ ...message, raw_payload: recountEdifactUnt(raw) })
  expect(result.transactionDispositions).toMatchObject([{ disposition: 'accepted', responseType: 'positive_aperak', issueCodes: [] }])
  expect(result.ackPlan.shouldSendUtiltsErr).toBe(false)
  expect(result.ackPlan.aperakOutcome).toBe('positive')
})

// Both supported guide revisions use the same association assigned code.
it.each(['2026-09-10', '2026-10-01', '2026-11-07'])('NY.29 UTILTS-ERR följer originalets version %s', date => {
  const sourceMessage = energyHandoffMessage(date)
  const draft = buildUtiltsErrDraft({ sourceMessage, messageText: 'E51', relatedTransactionReference: 'GRIDEX2607E66001' })
  expect(draft.messageVersion).toBe(sourceMessage.message_version)
  expect(draft.rawPayload).toContain('UTILTS:D:02B:UN:' + sourceMessage.message_version)
})

it.each(['1:802', '15:806', null])('F05 S07 kontrollerar 527 enbart i egen observation vid %s', async resolution => {
  const { s07ReceiptReview } = await import('@/lib/ediel/utilts/s07ReceiptReview')
  const rawPayload = recountEdifactUnt([
    'UNH+1+UTILTS:D:02B:UN:E5SE5A', 'BGM+S07:SVK:260+D+9+AB', 'IDE+24+A',
    ...(resolution ? ['DTM+354:' + resolution] : []),
    'SEQ++1', 'RFF+AES:901', 'QTY+220:1', 'SEQ++2', 'QTY+220:2', 'SEQ++3', 'QTY+136:2', 'UNT+1+1', '',
  ].join("'"))
  const result = s07ReceiptReview({ rawPayload, at: '2026-12-13T12:00:00Z', selectedGuideRevision: '25-A-5' })!
  expect(result.transactions[0].fieldIssues.filter(row => row.fields.includes('527'))).toMatchObject([{ observationIndex: 1 }])
})
