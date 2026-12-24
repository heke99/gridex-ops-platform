// r4456: TR.21, TR.22, TR.25, TR.38
import { observationHandoffMessage } from './helpers/utiltsObservationHandoff'
import { checkInboundInterchangeService } from '@/lib/ediel/core/inboundServiceChecks'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { expect, it } from 'vitest'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { edielPayloadSizeRecommendation, preflightEdielPayload } from '@/lib/ediel/core/messageBuilder/payloadPreflight'

function payload(instant: string, count = 1) {
  return EdifactEnvelopeCodec.encode({
    sender: '11111', receiver: '22222', interchangeReference: 'I64',
    applicationReference: '23-DDQ-E66-T', environment: 'test',
    acknowledgementRequest: true, createdAt: new Date(instant),
    messages: [{
      messageReference: 'M1', messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A',
      businessSegments: ['BGM+E66+DOC+9', 'DTM+137:202603270900:203',
        ...Array.from({ length: count }, (_, i) => [`IDE+24+T${i}`, 'SEQ+Z01+1', 'QTY+136:1:KWH']).flat()],
    }],
  })
}

it.each([
  ['2026-03-29T00:59Z', '260329:0159'],
  ['2026-03-29T01:00Z', '260329:0300'],
  ['2026-06-30T22:00Z', '260701:0000'],
  ['2026-10-25T01:00Z', '261025:0200'],
])('TR.25 lokal kuverttid vid %s utan att skriva om DTM', (instant, expected) => {
  const wire = payload(instant)
  expect(wire.split("'").find(s => s.startsWith('UNB'))?.split('+')[4]).toBe(expected)
  expect(wire).toContain("'DTM+137:202603270900:203'")
})

it('TR.21 och TR.22 gränsvärde för storleksvarning', () => {
  expect(edielPayloadSizeRecommendation(10 * 1024 ** 2)).toBeNull()
  expect(edielPayloadSizeRecommendation(10 * 1024 ** 2 + 1)).toMatchObject({ severity: 'warning' })
})

it.each([999, 1000])('TR.21 och TR.22 prövar samma %i transaktioner i båda riktningarna', count => {
  const rawPayload = payload('2026-03-29T01:00Z', count)
  for (const mode of ['parse', 'send'] as const) {
    const result = preflightEdielPayload({ mode, rawPayload, messageStandard: 'edifact' })
    const packing = result.issues.filter(issue => issue.code === 'UTILTS_CONSERVATIVE_PACKING_LIMIT')
    expect(packing.map(issue => issue.severity)).toEqual(count === 999 ? [] : [mode === 'parse' ? 'warning' : 'error'])
  }
  const repetitions = checkInboundInterchangeService(rawPayload).filter(item => item.defectId === 'F-SG5-999')
  expect(repetitions).toHaveLength(count === 999 ? 0 : 1)
})

it('TR.22 och TR.38 stor fil med samma innehåll får ett svar som beror på räknaren', () => {
  const rawPayload = payload('2026-03-29T01:00Z', 3).replace("UNH+", '\r\n'.repeat(500001) + 'UNH+')
  const result = preflightEdielPayload({ mode: 'parse', rawPayload, messageStandard: 'edifact' })
  expect(result.issues).toContainEqual(expect.objectContaining({ code: 'UTILTS_CONSERVATIVE_PACKING_LIMIT', severity: 'warning' }))
  for (const valid of [true, false]) {
    const row = { ...observationHandoffMessage(), application_reference: '23-DDQ-E66-T',
      raw_payload: valid ? rawPayload : rawPayload.replace('UNZ+1+', 'UNZ+2+') }
    const replies = resolveCanonicalRuntimeDecision(row).responsePlan.filter(item => item.family === 'CONTRL')
    expect(replies.map(item => item.outcome)).toEqual([valid ? 'positive' : 'negative'])
  }
}, 30000)
