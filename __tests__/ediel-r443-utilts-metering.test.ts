import { createHash } from 'node:crypto'
import { beforeEach, describe } from 'vitest'
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import { readPeriodicReasonAuthority } from '@/lib/ediel/utilts/periodicReasonAuthority'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { receivedUtiltsOwnerFixture } from './helpers/utiltsCanonicalOwnerIo'
import { ingestUtiltsE66MeteringValues } from '@/lib/ediel/metering/meteringValueEngine'
import { utiltsDecimalGuideIssues } from '@/lib/ediel/utilts/quantityPrecision'
import { buildUtiltsTransactionPersistencePayload } from '@/lib/ediel/utilts/transactionPersistence'
import { evaluateEdielProductionSendLock } from '@/lib/ediel/core/productionGuards'
import { expect, it, vi } from 'vitest'
import { parseE66Observations } from '@/lib/ediel/utilts/e66'
import { preflightEdielMessageRow, preflightEdielPayload } from '@/lib/ediel/core/messageBuilder/payloadPreflight'
import { extractUtiltsMeteringSeries, totalQuantityFromMeteringSeries } from '@/lib/ediel/flows/utiltsDataRequest.part-1'
import { energyHandoffMessage, observationHandoffMessage } from './helpers/utiltsObservationHandoff'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'

const monthly = observationHandoffMessage('2026-10-21').raw_payload!
const quarter = energyHandoffMessage('2026-10-21').raw_payload!
const precision = 'utilts_quantity_precision_invalid'
it.each([
  [quarter, '136:500', '136:500.0000', precision],
  [monthly, '136:500', '136:500.0', precision],
  [monthly, '220:10000', '220:10000.0', precision],
  [monthly.replace('1:802', '1:801'), '220:10000', '220:10000.0', 'utilts_reading_precision_review'],
])('F516–517 inspect literal scale case %#', (raw, before, after, reason) => {
  expect(parseE66Observations(raw)).toHaveLength(1)
  const bad = raw.replace(before, after)
  expect(() => parseE66Observations(bad)).toThrow(reason)
  expect(() => parseE66Observations(bad.replace('UNA:+.', 'UNA:+,').replace(after, after.replace('.', ',')))).toThrow(reason)
})
it('keeps three decimals and does not apply the quarter rule to individual hours', () => {
  expect(parseE66Observations(quarter.replace('136:500', '136:500.123'))[0].quantity).toBe(500.123)
  const hour = quarter.replace('15:806','60:806').replace('202607010015:719','202607010100:719')
  expect(parseE66Observations(hour.replace('136:500', '136:500.0000'))[0].quantity).toBe(500)
})
it('holds F516 on send without introducing a parse acknowledgement', () => {
  const msg = energyHandoffMessage('2026-10-21','tenant-a','production','outbound')
  msg.raw_payload = msg.raw_payload!.replace('136:500', '136:500.0000')
  const code = 'UTILTS_QUANTITY_PRECISION_INVALID'
  expect(preflightEdielMessageRow(msg,'send').issues.some(i => i.code === code)).toBe(true)
  expect(preflightEdielMessageRow(msg,'parse').issues.some(i => i.code === code)).toBe(false)
})
it('never revives a held IDE via scalar totals and preserves a valid sibling', () => {
  const msg = energyHandoffMessage('2026-10-21')
  const invalid = quarter.replace('136:500', '136:500.0000')
  msg.raw_payload = invalid
  const payload = { quantity: 500, readAt: '2026-07-01T00:15:00Z' }
  expect(totalQuantityFromMeteringSeries(payload, msg)).toBeNull()
  expect(extractUtiltsMeteringSeries(payload, msg)).toEqual([])
  const second = quarter.slice(quarter.indexOf('IDE+24'), quarter.indexOf('UNT+')).replace('E66001','E66002')
  msg.raw_payload = recountEdifactUnt(invalid.replace('UNT+', second + 'UNT+'))
  const transactions = ['001', '002'].map(id => ({ transactionId: 'GRIDEX2607E66' + id, quantities: [{ quantity: 500 }] }))
  const conflicting = { ...transactions[0], transactionReference: transactions[1].transactionId }
  expect(extractUtiltsMeteringSeries({ ...payload, transactions: [conflicting] }, msg)).toEqual([])
  expect(extractUtiltsMeteringSeries({ ...payload, transactions }, msg).map(x => x.transactionReference)).toEqual(['GRIDEX2607E66002'])
})
it('preserves the existing 1:805 precision decision and handles decimal comma at the limit', () => {
  const hour = quarter.replace('15:806','1:805').replace('202607010015:719','202607010100:719')
  expect(() => parseE66Observations(hour.replace('136:500','136:500.0000'))).toThrow(precision)
  const comma = quarter.replace('UNA:+.', 'UNA:+,').replace('136:500','136:500,123')
  expect(parseE66Observations(comma)[0].quantity).toBe(500.123)
})
it('a second MEA after SEQ cannot erase the precision of the SG5 unit', () => {
  const msg = energyHandoffMessage('2026-10-21')
  msg.raw_payload = recountEdifactUnt(quarter.replace('QTY+136:500', "MEA+AAZ++KWH'QTY+136:500.0000"))
  expect(totalQuantityFromMeteringSeries({ quantity: 500 }, msg)).toBeNull()
})

// U 25.A-5 pp.38,60,95–97,127–128. This check is independent of AV10.
// The synthetic route always stops before any connection or live lookup.
const route = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ediel/transport/acceptedProjection', () => ({ readAcceptedEdielTransportProjection: async () => null }))
vi.mock('@/lib/ediel/production/sendValidationSources', () => ({ readFreshEdielSendValidationSources: route }))
vi.mock('@/lib/ediel/transport/productionRecipient', () => ({ assertNoConfiguredPortalRecipient: vi.fn() }))

const timed = "DTM+597:202607010000:203'"
const calculated = "STS+8+56'"
const peakInvalid = 'UTILTS_OUTBOUND_E66_QUALITY_INVALID'
const peakReview = 'UTILTS_OUTBOUND_E66_PEAK_QUALITY_REVIEW'
function peakWire(detail: string, custom: boolean) {
  const template = energyHandoffMessage('2026-10-21', 'tenant-a', 'test', 'outbound').raw_payload!
  const raw = recountEdifactUnt(template.replace(/QTY\+136:500'[\s\S]*?UNT\+/, detail + "CCI+++E07::260'CAV+E12::260'UNT+")
    .replace('8716867000030', '8716867000016').replace('++KWH', '++KWT')).replace(/[\r\n]/g, '')
  if (!custom) return raw
  return 'UNA*;.! ~' + raw.slice(9).replaceAll('?', '!').replaceAll(':', '*').replaceAll('+', ';').replace('!;0200', '+0200').replaceAll("'", '~')
}

it.each([
  ["QTY+42:0'", null],
  ["QTY+42:12'" + calculated, null],
  ["QTY+42:12'" + timed + calculated, null],
  ["QTY+42:0'STS+8+46'", peakInvalid],
  ["QTY+42:12'STS+8+113'", peakInvalid],
  ["QTY+42:12'STS+8+56:X'", peakInvalid],
  ["QTY+42:12'STS+7++21::260'", peakInvalid],
  ["QTY+42:12'" + calculated + calculated, peakInvalid],
  ["QTY+42:12'" + calculated + timed, peakInvalid],
  ["QTY+42:12'" + timed + calculated + timed, peakInvalid],
  ["STS+8+56'QTY+42:12'", peakInvalid],
  ["QTY+42:12'CCI+++E07::260'" + calculated, peakInvalid],
  ["QTY+42:12'STS+8+56 '", peakInvalid],
  ["QTY+42:12'" + timed + "STS+8+21'", peakReview],
  ["QTY+42:NULL'", peakReview],
  ["QTY+42:NULL'STS+8+46'", peakReview],
  ["QTY+42:NULL'STS+8+56'", peakReview],
  ["QTY+42:NULL'STS+8+21'", peakReview],
] as const)('checks E66 F520 per peak before send and from the queued wire / %s', async (detail, expected) => {
  const { sendEdielMessageViaSmtp } = await import('@/lib/ediel/transport/index.part-2')
  for (const custom of [false, true]) {
    const rawPayload = peakWire(detail, custom)
    const preflight = (mode: 'send' | 'parse') => preflightEdielPayload({ rawPayload, messageStandard: 'edifact', mode })
    const relevant = (result: ReturnType<typeof preflight>) =>
      result.issues.filter(i => i.code === peakInvalid || i.code === peakReview)
    expect(relevant(preflight('parse'))).toEqual([])
    const result = preflight('send')
    expect(relevant(result).map(i => [i.code, i.severity])).toEqual(expected ? [[expected, 'error']] : [])
    expect(result.blocking).toBe(Boolean(expected))
    route.mockReset().mockRejectedValue(new Error('synthetic route boundary'))
    const message = energyHandoffMessage('2026-10-21', 'tenant-a', 'production', 'outbound')
    message.message_code = 'S03'
    message.receiver_email = 'route@example.invalid'
    message.raw_payload = rawPayload
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: 'staff' })).rejects.toThrow(
      expected === peakInvalid ? /E66.*kvalitets/ : expected ? /E66.*maxeffekt/ : 'synthetic route boundary',
    )
    expect(route).toHaveBeenCalledTimes(expected ? 0 : 1)
  }
})

it('does not borrow status between adjacent peaks or across SEQ', () => {
  for (const boundary of ['', "SEQ++2'"]) {
    const rawPayload = peakWire("QTY+42:12'" + timed + calculated + boundary + "QTY+42:33'STS+8+46'", false)
    const result = preflightEdielPayload({ rawPayload, messageStandard: 'edifact', mode: 'send' })
    expect(result.issues.filter(i => i.code === peakInvalid).map(i => i.segment)).toEqual(['QTY+42:33'])
  }
})

it.each(['DDQ', 'DGI'])('holds only the affected E66 peak in the production preflight for %s', profile => {
  const peak = peakWire("QTY+42:12'STS+8+46'", false)
  const detail = peak.slice(peak.indexOf('IDE+24'), peak.indexOf('UNT+')).replace('E66001', 'E66002')
  const message = energyHandoffMessage('2026-10-21', 'tenant-a', 'production', 'outbound')
  message.application_reference = '23-' + profile + '-E66-T'
  message.raw_payload = recountEdifactUnt(message.raw_payload!.replace("STS+7++21::260'", '')
    .replace('UNT+', detail + 'UNT+').replace('23-DDQ-E66-T', message.application_reference)
    .replace('NAD+DDQ', 'NAD+' + profile).replaceAll('E88::260', profile === 'DGI' ? 'E23::260' : 'E88::260'))
  const check = preflightEdielMessageRow(message, 'send')
  expect(check.issues.filter(i => i.code === peakInvalid).map(i => i.segment)).toEqual(['QTY+42:12'])
  expect(evaluateEdielProductionSendLock(message, check).issues).toContainEqual(
    expect.objectContaining({ severity: 'blocked', code: 'payload_preflight_' + peakInvalid }),
  )
  expect(preflightEdielMessageRow(message, 'parse').issues.some(i => i.code === peakInvalid)).toBe(false)
})

// FK-U-F-060-1-06/E66. F530b is optional, but a supplied time belongs
// to this QTY+42 and must use the timezone of the same original.
const peakTimeIssue = 'UTILTS_OUTBOUND_E66_READING_DETAIL_INVALID'
it.each([
  timed + timed,
  timed.replace('597', '137') + calculated,
  timed.replace('203', '204'),
  timed.replace('20260701', '20260230'),
  timed.replace('20260701', '20990701'),
  "CCI+++E07::260'" + timed,
  timed + calculated + timed,
])('holds malformed or future F530b before routing / %s', async date => {
  const { sendEdielMessageViaSmtp } = await import('@/lib/ediel/transport/index.part-2')
  const rawPayload = peakWire("QTY+42:12'" + date, false)
  const check = preflightEdielPayload({ rawPayload, mode: 'send', messageStandard: 'edifact' })
  expect(check.issues.filter(i => i.code === peakTimeIssue).map(i => i.segment)).toEqual(['QTY+42:12'])
  const message = energyHandoffMessage('2026-10-21', 'tenant-a', 'production', 'outbound')
  message.raw_payload = rawPayload
  message.receiver_email = 'route@example.invalid'
  route.mockReset().mockRejectedValue(new Error('synthetic route boundary'))
  await expect(sendEdielMessageViaSmtp(message, { actorUserId: 'staff' })).rejects.toThrow(/E66.*tidpunkt/)
  expect(route).not.toHaveBeenCalled()
})

it('checks F530b against the original offset and the current minute', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date('2026-06-30T22:00:00Z'))
    const valid = peakWire("QTY+42:12'" + timed, false)
    const errors = (rawPayload: string) => preflightEdielPayload({ rawPayload, mode: 'send', messageStandard: 'edifact' })
      .issues.filter(i => i.code === peakTimeIssue)
    expect(errors(valid)).toHaveLength(0)
    expect(errors(valid.replace('202607010000:203', '202607010001:203'))).toHaveLength(1)
    expect(errors(valid.replace('?+0200', '?+0100'))).toHaveLength(1)
    expect(errors(recountEdifactUnt(valid.replace("DTM+735:?+0200:406'", '')))).toHaveLength(1)
  } finally {
    vi.useRealTimers()
  }
})

it('rejects an orphan peak instant but preserves a preceding reading time', async () => {
  const { sendEdielMessageViaSmtp } = await import('@/lib/ediel/transport/index.part-2')
  for (const orphan of [true, false]) {
    const rawPayload = peakWire((orphan ? '' : "QTY+220:100'") + timed + "QTY+42:12'" + calculated, false)
    const result = preflightEdielPayload({ rawPayload, mode: 'send', messageStandard: 'edifact' })
    expect(result.issues.filter(i => i.code === peakTimeIssue)).toHaveLength(orphan ? 1 : 0)
    const message = energyHandoffMessage('2026-10-21', 'tenant-a', 'production', 'outbound')
    message.receiver_email = 'route@example.invalid'
    message.raw_payload = rawPayload
    route.mockReset().mockRejectedValue(new Error('synthetic route boundary'))
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: 'staff' })).rejects.toThrow(
      orphan ? /E66.*tidpunkt/ : 'synthetic route boundary',
    )
    expect(route).toHaveBeenCalledTimes(orphan ? 0 : 1)
  }
})

const io = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
const tx = 'GRIDEX2607E66001'
const point = '735999260731000007'
describe.each(['DDQ', 'DGI'])('E66 %s', (profile) => {
  const asRole = (payload: string) =>
    profile === 'DDQ'
      ? payload
      : payload
          .replace('23-DDQ-', '23-DGI-')
          .replace('NAD+DDQ', 'NAD+DGI')
          .replace('STS+7++E88::260', 'STS+7++E23::260')
  const raw = asRole(energyHandoffMessage('2026-10-21').raw_payload!)
  function body(detail: string) {
    return recountEdifactUnt(raw.slice(0, raw.indexOf('SEQ++1')) + detail + "'\n" + raw.slice(raw.indexOf('UNT+')))
  }
  beforeEach(() => { io.from.mockReset(); io.rpc.mockReset() })
  const batch = (rawPayload: string, persist = false) =>
    ingestUtiltsE66MeteringValues({
      companyId: 'tenant-a',
      meteringPointId: 'point-a',
      utiltsMessageId: 'message-a',
      rawPayload,
      persist,
    })
  const twoQuarters = (detail: string) => body(detail).replace('202607010015:719', '202607010030:719')
  describe('E66 receipt', () => {
    // Only the protected I/O is modeled. Bind the real periodic reason reader
    // to the synthetic original, its retained receipt and its actual IDE order.
    async function receive(payload: string, qualified = true, received = '2026-10-21') {
      const base = payload.includes('E66-S') ? observationHandoffMessage(received) : energyHandoffMessage(received)
      const message = receivedUtiltsOwnerFixture({ ...base, application_reference: asRole(base.application_reference!),
        raw_payload: recountEdifactUnt(payload) })
      const policy = resolveCanonicalMessagePolicy(message)!
      expect(policy.guide.guideRevision).toBe('25-A-5')
      if (profile === 'DGI' && qualified) {
        const ids = [...message.raw_payload!.matchAll(/IDE\+24\+([^']+)'/g)].map(match => match[1])
        io.rpc.mockResolvedValueOnce({ error: null, data: {
          version: 1, companyId: message.company_id, environment: message.environment, sourceMessageId: message.id,
          sourcePayloadHash: createHash('sha256').update(message.raw_payload!).digest('hex'),
          status: 'qualified', holdReason: null, expectedReasons: ids.map((transactionId, transactionIndex) => ({
            transactionIndex, transactionId, reasonCode: 'E23', receivedReasonCode: 'E23', scopeHash: 'a'.repeat(64),
            agreementReviewIds: ['33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444'],
          })),
        } })
      }
      const periodicReasonAuthority = qualified ? await readPeriodicReasonAuthority({ message, policy }) : undefined
      if (profile === 'DGI' && qualified) expect(periodicReasonAuthority).toBeDefined()
      const runtime = runUtiltsRuntimeForMessage(message, { canonicalPolicy: policy, periodicReasonAuthority })
      expect(runtime.validation.syntaxOk).toBe(true)
      return { message, policy, runtime, periodicReasonAuthority }
    }

    const halfHour = (content: string) => twoQuarters(content).replace('202607010020:203', '202607010035:203')
    const power = halfHour("SEQ++1'QTY+42:7.5'CCI+++E07::260'CAV+E12::260").replace('++KWH', '++KWT').replace('8716867000030', '8716867000016')
    const noStep = (wire: string) => wire.replace("DTM+354:15:806'", '')
    const missingPeak = noStep(power).replaceAll('20260701', '20261002').replace('42:7.5', '42:NULL')
    it('F521 mixed same SEQ keeps the energy out of an unqualified peak', async () => {
      const { message, policy } = await receive(missingPeak)
      const wire = recountEdifactUnt(message.raw_payload!.replace('42:NULL', "42:NULL'QTY+136:1"))
      const { runtime } = await receive(wire)
      expect(utiltsDecimalGuideIssues(wire, policy)).toEqual([])
      expect(runtime.transactionDispositions[0].disposition).not.toBe('accepted')
      expect(runtime.ackPlan.aperakApplicationErrors.some(i => i.fieldCode === '521')).toBe(false)
    })
    it('F521 mixed never persists energy under the peak product', async () => {
      const raw = body("SEQ++1'QTY+42:NULL'CCI+++E07::260'CAV+E12::260'SEQ++2'QTY+136:9")
        .replace('++KWH','++KWT').replace('8716867000030','8716867000016').replaceAll('20260701','20261002')
      const { runtime, message, policy } = await receive(raw)
      expect(runtime.transactionDispositions).toMatchObject([{disposition:'internal_review',responseType:'none'}])
      const guide = runUtiltsRuntimeForMessage(message,{canonicalPolicy:policy,guideOnly:true})
      expect(guide.transactionDispositions).toMatchObject([{disposition:'internal_review',responseType:'none'}])
      const rows = buildUtiltsTransactionPersistencePayload({
        messageCode:'E66',transactions:runtime.facts.transactions,dispositions:runtime.transactionDispositions,
        matches:[],rawPayload:message.raw_payload,
      })
      expect(rows).toMatchObject([{transactionId:tx,quantities:[],responseType:'none'}])
    })
  })
  function sibling() {
    const a = body("SEQ++1'RFF+AES:201'RFF+MG:OTHER'QTY+136:99'STS+8+56")
    const b = raw
      .slice(raw.indexOf('IDE+24'), raw.indexOf('UNT+'))
      .replace(tx, 'TWO')
      .replace(point, '735999260731000014')
      .replace("LOC+239+TES:SVK:260'", '')
    return recountEdifactUnt(a.replace('UNT+', b + 'UNT+'))
  }
  it('keeps metadata and quantities on their own IDE and refuses a combined single-point batch', async () => {
    const both = sibling()
    expect(parseE66Observations(both)[1]).toMatchObject({
      transactionReference: 'TWO',
      meteringPointExternalId: '735999260731000014',
      registerCode: null,
      meterNumber: null,
      gridAreaId: null,
      qualityStatus: null,
    })
    await expect(batch(both)).rejects.toThrow()
    await expect(batch(both, true)).rejects.toThrow()
    expect(io.from).not.toHaveBeenCalled()
  })
})
