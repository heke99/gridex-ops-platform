// r4456: R5.23, NY.29, F34
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { buildAperakDraft, buildContrlDraft, buildUtiltsErrDraft } from '@/lib/ediel/ack'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { applyUtiltsEffectiveDatePolicyToRuntimeResult, rebuildUtiltsRuntimeResult, runUtiltsRuntimeForMessage,
  serializeUtiltsRuntimeUtiltsErrMessageText, type UtiltsRuntimeResult, type UtiltsValidationIssue } from '@/lib/ediel/utiltsEngine'
import { CLIENT_A, CLIENT_B, GRIDEX, uid } from './helpers/newBusinessGateDatabase'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'

// Only time and newly allocated reply references are fixed. The complete
// wire snapshots were recorded before changing the effective-date filter.
vi.mock('@/lib/ediel/core/referenceRegistry', async original => {
  const registry = await original<typeof import('@/lib/ediel/core/referenceRegistry')>()
  return { ...registry, buildEdielInterchangeReference: () => 'GRIDEX10000001', buildEdielTransactionReference: () => 'GRIDEXTX02',
    buildCanonicalAckReferences: (params: Parameters<typeof registry.buildCanonicalAckReferences>[0]) => ({
      ...registry.buildCanonicalAckReferences(params), externalReference: 'GRIDEXACK01', transactionReference: 'GRIDEXTX01',
    }) }
})
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2027-04-02T08:03:00Z')) })
afterEach(() => { vi.useRealTimers() })

const reference = 'GRIDEX2607E66001'
const point = '735999260731000007'
function peak(company = CLIENT_A, value = '0') {
  const message = energyHandoffMessage('2027-04-01', company)
  const raw_payload = recountEdifactUnt(message.raw_payload!.replace('QTY+136:500','QTY+42:' + value)
    .replace('MEA+AAZ++KWH','MEA+AAZ++KWT').replace('8716867000030','8716867000016')
    .replace("STS+7++21::260'", "CCI+++E07::260'CAV+E12::260'"))
  return { ...message, id: uid(71), raw_payload }
}

function evidence(message: ReturnType<typeof peak>) {
  return {
    companyId: message.company_id!, environment: message.environment, messageId: message.id,
    sourceSha256: createHash('sha256').update(message.raw_payload).digest('hex'),
    receivedAt: '2027-04-01T20:00:00.000Z', meterPointId: point, limit: '9',
    messageIndex: 0, transactionIndex: 0, observationIndex: 0,
    segmentIndex: tokenizeEdifact(message.raw_payload).segments.find(segment => segment.tag === 'QTY')!.index,
  }
}

function declared(message: ReturnType<typeof peak>, code = 'E97'): UtiltsValidationIssue {
  const { messageIndex, transactionIndex, observationIndex, segmentIndex } = evidence(message)
  return { kind: 'functional', severity: 'error', code, title: code, description: code, utiltsErrCode: code,
    referenceNumber: reference, lineItemReference: reference, segment: 'QTY+42',
    utiltsPeakPosition: { messageIndex, transactionIndex, observationIndex, segmentIndex } }
}

function render(message: ReturnType<typeof peak>, { ackPlan: plan }: UtiltsRuntimeResult) {
  const replies: (string | null | undefined)[] = []
  if (plan.shouldSendContrl) replies.push(buildContrlDraft({ sourceMessage: message, outcome: plan.contrlOutcome! }).rawPayload)
  if (plan.shouldSendAperak) replies.push(buildAperakDraft({ sourceMessage: message, outcome: plan.aperakOutcome!,
    utiltsHeaderRejected: !!plan.utiltsHeaderRejection, applicationErrors: plan.utiltsHeaderRejection?.applicationErrors ?? plan.aperakApplicationErrors,
    relatedTransactionReference: plan.utiltsHeaderRejection ? null : reference }).rawPayload)
  if (plan.shouldSendUtiltsErr) replies.push(buildUtiltsErrDraft({ sourceMessage: message, relatedTransactionReference: reference,
    messageText: serializeUtiltsRuntimeUtiltsErrMessageText(plan) }).rawPayload)
  expect(replies.length).toBeGreaterThan(0)
  expect(replies.every(raw => raw?.startsWith('UNA') || raw?.startsWith('UNB'))).toBe(true)
  return replies
}

function prepared(message: ReturnType<typeof peak>, issues: UtiltsValidationIssue[] = [], referenceDate = '2027-04-01') {
  const result = runUtiltsRuntimeForMessage(message, { referenceDate })
  return { message, referenceDate, result: rebuildUtiltsRuntimeResult({
    message, result, issues: [...result.validation.issues, ...issues],
  }) }
}

it('bevarar kompletta svar från 17.3 tecken för tecken', () => {
  const source = peak()
  const aggregate = { ...source, raw_payload: source.raw_payload.replace('LOC+172+', 'LOC+175+') }
  const header = { ...source, raw_payload: source.raw_payload.replace('+9+AB', '+7+AB') }
  const energy = { ...source, raw_payload: energyHandoffMessage('2027-04-01').raw_payload! }
  const syntax = { ...source, raw_payload: source.raw_payload.replace('UNT+', 'UNT+9') }
  const samples = {
    positive: prepared(source), header: prepared(header), syntax: prepared(syntax),
    aggregate: prepared(aggregate, [declared(aggregate)]),
    previous: prepared(source, [declared(source)], '2026-09-30'),
    unverified: prepared(source, [declared(source)]),
    energy: prepared(energy, [{ ...declared(energy), segment: 'QTY+136' }]),
    E90: prepared(source, [declared(source, 'E90')]), E98: prepared(source, [declared(source, 'E98')]),
  }
  for (const [name, input] of Object.entries(samples)) {
    const filtered = applyUtiltsEffectiveDatePolicyToRuntimeResult(input)
    const original = render(input.message, filtered)
    expect(original).toMatchSnapshot(name)
    if (name !== 'unverified') {
      const provided = applyUtiltsEffectiveDatePolicyToRuntimeResult({ ...input, pointPeakLimit: () => evidence(input.message) })
      expect(render(input.message, provided)).toEqual(original)
    }
  }
})

it('behåller bara samma befintliga E97 med ett intyg för den enskilda anläggningen', () => {
  for (const company of [CLIENT_A, CLIENT_B, GRIDEX]) {
    const message = peak(company)
    const issue = declared(message)
    const input = prepared(message, [issue])
    const pointPeakLimit = vi.fn(() => evidence(message))
    const result = applyUtiltsEffectiveDatePolicyToRuntimeResult({ ...input, pointPeakLimit })
    expect(result.validation.issues).toContain(issue)
    expect(result.ackPlan.utiltsErrCodes).toEqual(['E97'])
    expect(render(message, result)).toEqual(render(message, input.result))
    expect(pointPeakLimit).toHaveBeenCalledOnce()
    const clean = prepared(message)
    expect(applyUtiltsEffectiveDatePolicyToRuntimeResult({ ...clean, pointPeakLimit })).toBe(clean.result)
    expect(pointPeakLimit).toHaveBeenCalledOnce()
  }
})

it('avvisar intyg för annan anläggning eller förekomst och godtar aldrig ett påstående i filen', () => {
  const message = peak()
  const proof = evidence(message)
  message.parsed_payload = { pointPeakLimit: proof }
  const input = prepared(message, [declared(message)])
  const baseline = applyUtiltsEffectiveDatePolicyToRuntimeResult(input)
  expect(baseline.ackPlan.utiltsErrCodes).toEqual([])
  const changes = [
    { meterPointId: '' }, { meterPointId: '735999260731000008' }, { companyId: CLIENT_B }, { companyId: GRIDEX },
    { environment: 'production' as const }, { messageId: uid(72) }, { sourceSha256: 'a'.repeat(64) },
    { receivedAt: '2027-04-01T21:00:00.000Z' }, { messageIndex: 1 }, { transactionIndex: 1 },
    { observationIndex: 1 }, { segmentIndex: proof.segmentIndex + 1 }, { limit: 'okänd' },
  ]
  const { meterPointId, ...productOnly } = proof
  expect(meterPointId).toBe(point)
  // @ts-expect-error A product-only attestation does not cover the point.
  expect(applyUtiltsEffectiveDatePolicyToRuntimeResult({ ...input, pointPeakLimit: () => productOnly })).toEqual(baseline)
  for (const pointPeakLimit of [() => null, () => { throw Error('offline') }, ...changes.map(change => () => ({ ...proof, ...change }))]) {
    const result = applyUtiltsEffectiveDatePolicyToRuntimeResult({ ...input, pointPeakLimit })
    expect(result).toEqual(baseline)
    expect(render(message, result)).toEqual(render(message, baseline))
  }
})

it('behåller inte E97 för annan uppgift eller felaktig koppling till transaktion eller observation', () => {
  const message = peak()
  const issue = declared(message)
  const wrongPoint = { ...message, raw_payload: message.raw_payload.replace(point, '735999260731000008') }
  const duplicate = { ...message, raw_payload: recountEdifactUnt(message.raw_payload.replace('LOC+172+', "LOC+172+735999260731000007::9'LOC+172+")) }
  const two = { ...message, raw_payload: recountEdifactUnt(message.raw_payload.replace('UNT+', "SEQ++2'QTY+42:0'UNT+")) }
  const inputs = [
    prepared(peak(CLIENT_A, '500'), [issue]), prepared(peak(CLIENT_A, 'NULL'), [issue]),
    prepared(wrongPoint, [issue]), prepared(duplicate, [issue]),
    prepared(message, [{ ...issue, segment: 'QTY+136' }]), prepared(message, [{ ...issue, referenceNumber: 'OTHER' }]),
    prepared(message, [{ ...issue, lineItemReference: 'OTHER' }]), prepared(message, [{ ...issue, utiltsPeakPosition: undefined }]),
    prepared(two, [{ ...issue, utiltsPeakPosition: { ...issue.utiltsPeakPosition!, observationIndex: 1 } }]),
  ]
  for (const input of inputs) {
    const pointPeakLimit = () => evidence(input.message)
    const baseline = applyUtiltsEffectiveDatePolicyToRuntimeResult(input)
    const result = applyUtiltsEffectiveDatePolicyToRuntimeResult({ ...input, pointPeakLimit })
    expect(result).toEqual(baseline)
    expect(result.ackPlan.utiltsErrCodes).not.toContain('E97')
  }
})

it('bevarar E97 bara för den egna transaktionen fast två anläggningar i filen har samma maxeffekt', () => {
  const message = peak()
  const raw = message.raw_payload
  const other = 'GRIDEX2607E66002'
  const sibling = raw.slice(raw.indexOf('IDE+'), raw.indexOf('UNT+')).replace(reference, other).replace(point, '735999260731000014')
  message.raw_payload = recountEdifactUnt(raw.replace('UNT+', sibling + 'UNT+'))
  const first = declared(message)
  const second = { ...first, referenceNumber: other, lineItemReference: other, utiltsPeakPosition: {
    ...first.utiltsPeakPosition!, transactionIndex: 1,
    segmentIndex: tokenizeEdifact(message.raw_payload).segments.filter(s => s.tag === 'QTY')[1].index,
  } }
  const input = prepared(message, [first, second])
  const result = applyUtiltsEffectiveDatePolicyToRuntimeResult({ ...input, pointPeakLimit: () => evidence(message) })
  expect(result.validation.issues.filter(issue => issue.utiltsErrCode === 'E97')).toEqual([first])
  expect(result.ackPlan.utiltsErrDetails.filter(detail => detail.code === 'E97')).toMatchObject([{ referenceNumber: reference }])
})
