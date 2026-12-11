// ediel-defect: G2-D-ACK-ERC-KATALOG, F-SG5-999, A-UNB-DUBBLETT
// Rättningsplanen steg 8 del 2 (inkommande kedja)
import { describe, expect, it } from 'vitest'
import { classifyCanonicalInboundAck } from '@/lib/ediel/ack/inboundAckOutcome'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
import {
  applyInboundServiceCheckModes, checkInboundInterchangeService, INBOUND_SERVICE_CHECK_MODES, UTILTS_SG5_MAX_REPETITIONS,
  withActiveInboundServiceRejections,
} from '@/lib/ediel/core/inboundServiceChecks'
import { planOmbudContrl } from '@/lib/ediel/ack/ombudContrl'
import { validateEdifactSyntax } from '@/lib/ediel/core/syntaxValidator'
import type { EdielMessageRow } from '@/lib/ediel/types'

const UNA = "UNA:+.? '"

describe('G2-D-ACK-ERC-KATALOG: a received PRODAT APERAK only knows ERC 40, 41, 42 and 100 (P 26.A Bilaga 4)', () => {
  const aperak = (erc: string, fn = '34') => parseEdifactPayload(`${UNA}UNB+UNOC:3+7350000000001:14+7365560000000:14+261210:1000+A1++23-DDQ-PRODAT'`
    + `UNH+1+APERAK:D:96A:UN:E2SE6A'BGM+414+DOC1+${fn}'DTM+137:202612101000:203'RFF+ACW:REF1'ERC+${erc}::260'UNT+6+1'UNZ+1+A1'`)

  it('ERC 43 is not a rejection of the own original: the APERAK is invalid and is held, never applied as negative', () => {
    expect(classifyCanonicalInboundAck(aperak('43'))).toMatchObject({ profile: 'PRODAT_16_B', outcome: 'invalid',
      reason: 'prodat_aperak_erc_outside_catalogue:43' })
    expect(classifyCanonicalInboundAck(aperak('99', '27'))).toMatchObject({ outcome: 'invalid' })
  })

  it('the catalogue codes keep their meaning', () => {
    expect(classifyCanonicalInboundAck(aperak('100'))).toMatchObject({ outcome: 'positive' })
    for (const code of ['40', '41', '42']) expect(classifyCanonicalInboundAck(aperak(code))).toMatchObject({ outcome: 'negative' })
  })
})

describe('F-SG5-999: more than 999 SG5 in a received UTILTS is a syntax error with a negative CONTRL', () => {
  const utilts = (count: number) => {
    const ide = Array.from({ length: count }, (_, index) => `IDE+24+T${index + 1}`)
    const body = ["UNH+1+UTILTS:D:02B:UN:E5SE1C", 'BGM+E31+DOC1+9', 'DTM+137:202612101000:203', ...ide]
    return `${UNA}UNB+UNOC:3+7350000000001:14+7365560000000:14+261210:1000+U1++23-DDK-E31'${body.join("'")}'UNT+${body.length + 1}+1'UNZ+1+U1'`
  }

  it('999 is accepted, 1000 is found and is active (rejecting) by default', () => {
    expect(UTILTS_SG5_MAX_REPETITIONS).toBe(999)
    expect(checkInboundInterchangeService(utilts(999)).map(item => item.defectId)).not.toContain('F-SG5-999')
    const findings = checkInboundInterchangeService(utilts(1000))
    expect(findings).toContainEqual(expect.objectContaining({ defectId: 'F-SG5-999', code: 'utilts_sg5_repetitions_exceed_999', syntaxErrorCode: '35' }))
    expect(INBOUND_SERVICE_CHECK_MODES['F-SG5-999']).toBe('aktiv')
    expect(applyInboundServiceCheckModes(findings).rejecting.map(item => item.defectId)).toContain('F-SG5-999')
  })

  it('the technical receipt and the ombud CONTRL become negative', () => {
    const raw = utilts(1000)
    const row = { id: 'm', direction: 'inbound', message_standard: 'edifact', message_family: 'UTILTS', message_code: 'E31',
      raw_payload: raw, status: 'received', validation_report: {} } as unknown as EdielMessageRow
    expect(withActiveInboundServiceRejections(validateEdifactSyntax(row), raw).ok).toBe(false)
    const plan = planOmbudContrl({ rawPayload: raw, serviceChecks: applyInboundServiceCheckModes(checkInboundInterchangeService(raw)),
      interchangeReference: 'GXC1', messageReference: '1', createdAt: new Date('2026-12-10T10:00:00Z') })
    expect(plan).toMatchObject({ status: 'planned', outcome: 'negative', rejectingDefectIds: ['F-SG5-999'] })
  })
})

describe('A-UNB-DUBBLETT is active: a stored-state finding makes the technical receipt negative', () => {
  it('a reused UNB/0020 rejects; without it the receipt is unchanged', () => {
    const raw = `${UNA}UNB+UNOC:3+7350000000001:14+7365560000000:14+261210:1000+ICREF1++23-DDQ-PRODAT'UNH+1+PRODAT:D:96B:UN:E2SE6A'BGM+Z04+DOC1+9'DTM+137:202612101000:203'UNT+4+1'UNZ+1+ICREF1'`
    const syntax = { ok: true, issues: [] as Array<{ code: string; severity: 'error' | 'warning'; title: string; description: string }> }
    expect(INBOUND_SERVICE_CHECK_MODES['A-UNB-DUBBLETT']).toBe('aktiv')
    expect(withActiveInboundServiceRejections(syntax, raw).ok).toBe(true)
    const reuse = [{ defectId: 'A-UNB-DUBBLETT' as const, code: 'interchange_reference_reused', message: 'återanvänt', syntaxErrorCode: '26' }]
    const rejected = withActiveInboundServiceRejections(syntax, raw, undefined, reuse)
    expect(rejected.ok).toBe(false)
    expect(rejected.issues.map(issue => issue.code)).toContain('interchange_reference_reused')
  })
})

// ediel-defect: A-KVITTENSKLOCKOR
describe('A-KVITTENSKLOCKOR: CONTRL normally within 3 minutes of the EDI converter, at the latest 30 minutes from the sender', () => {
  const raw = `${UNA}UNB+UNOC:3+7350000000001:14+7365560000000:14+261210:1158+ICREF1++23-DDQ-PRODAT'UNH+1+PRODAT:D:96B:UN:E2SE6A'BGM+Z04+DOC1+9'DTM+137:202612101158:203'UNT+4+1'UNZ+1+ICREF1'`
  const message = (receivedAt: string | null) => ({ id: 'm1', company_id: 'c1', direction: 'inbound', message_standard: 'edifact',
    message_family: 'PRODAT', message_code: 'Z04', raw_payload: raw, message_received_at: receivedAt, created_at: '2026-12-10T11:00:30Z' }) as unknown as EdielMessageRow

  it('three clocks: normal 3 min from ingress (rule CONTRL-FRIST-3MIN), 30 min from ingress and 30 min from the sender UNB time', async () => {
    const { buildAckTimerPlan, unbSenderInstant, contrlNormalDeadlineMinutesAt } = await import('@/lib/ediel/sla/createAckTimers')
    expect(contrlNormalDeadlineMinutesAt('2026-12-10T11:00:00Z')).toBe(3)
    // 261210:1158 Swedish winter time is 10:58 UTC.
    expect(unbSenderInstant(raw)).toBe('2026-12-10T10:58:00.000Z')
    const plan = buildAckTimerPlan(message('2026-12-10T11:00:00Z'))
    expect(plan).toMatchObject({ contrlNormalMinutes: 3, contrlNormalDueAt: '2026-12-10T11:03:00.000Z',
      contrlDueAt: '2026-12-10T11:30:00.000Z', senderSentAt: '2026-12-10T10:58:00.000Z', contrlSenderDueAt: '2026-12-10T11:28:00.000Z' })
    expect(unbSenderInstant(raw.replace('261210:1158', '261310:1158'))).toBeNull()
  })

  it('a sent CONTRL completes every technical clock; without one each stays open for its own measurement', async () => {
    const { inboundAckTimerCompletion } = await import('@/lib/ediel/sla/ackTimerCompletion')
    const { TECHNICAL_CONTRL_TIMER_TYPES } = await import('@/lib/ediel/sla/ackTimerTypes')
    expect([...TECHNICAL_CONTRL_TIMER_TYPES]).toEqual(['contrl_due', 'contrl_normal_due', 'contrl_sender_due'])
    const source = { id: 'm1', company_id: 'c1', environment: 'production', message_family: 'PRODAT', raw_payload: raw } as unknown as EdielMessageRow
    const contrl = { company_id: 'c1', environment: 'production', related_message_id: 'm1', direction: 'outbound', status: 'sent',
      message_sent_at: '2026-12-10T11:04:00Z', message_family: 'CONTRL' }
    for (const timerType of TECHNICAL_CONTRL_TIMER_TYPES) {
      expect(inboundAckTimerCompletion({ source, timerType, acknowledgements: [contrl] })).toBe('resolved')
      expect(inboundAckTimerCompletion({ source, timerType, acknowledgements: [] })).toBeNull()
    }
  })
})
