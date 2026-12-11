// ediel-defect: G2-ACKRAD-TEST (rättningsplanen steg 13)
// Rådmotorn i testverktyget: textmarkören 1.5.1 styr inte rådet, och en redan
// skickad negativ CONTRL ger avstämning i stället för passiv väntan.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const syntax = vi.hoisted(() => ({ ok: true }))
vi.mock('@/lib/ediel/core/syntaxValidator', () => ({ validateEdifactSyntax: () => ({ ok: syntax.ok, issues: syntax.ok ? [] : [{ code: 'x', severity: 'error', title: 'x', description: 'fel' }] }) }))
vi.mock('@/lib/ediel/core/edifactSegments', () => ({ parseEdifactMessageFacts: () => ({ messageType: 'PRODAT' }) }))
vi.mock('@/lib/ediel/testing/tgtAutoMatcher', () => ({ inferTgtTestCaseCodeForInboundTestData: () => null }))
vi.mock('@/lib/ediel/utiltsEngine', () => ({ runUtiltsRuntimeForMessage: vi.fn(), serializeUtiltsRuntimeUtiltsErrMessageText: vi.fn() }))

import { resolveRecommendedAckForInboundMessage } from '@/lib/ediel/testing/ackDecisionEngine'
import type { EdielMessageRow } from '@/lib/ediel/types'

const prodat = (text: string) => ({ id: 'm1', direction: 'inbound', message_family: 'PRODAT', message_code: 'Z04', raw_payload: `UNB+${text}'`, parsed_payload: {}, status: 'received' }) as unknown as EdielMessageRow
const contrl = { id: 'c1', message_family: 'CONTRL', status: 'sent' } as unknown as EdielMessageRow

beforeEach(() => { syntax.ok = true })

describe('rådmotorn följer Gridex-kravet', () => {
  it('Z04 med textmarkören 1.5.1 får ändå positiv CONTRL först', () => {
    const result = resolveRecommendedAckForInboundMessage({ message: prodat('TGT 1.5.1 omsändning'), relatedAcks: [] })
    expect(result.kind).toBe('send_positive_contrl')
    expect(result.matchedRule).toBe('PRODAT_SYNTAX_OK_POSITIVE_CONTRL')
  })
  it('negativ CONTRL redan skickad ger avstämning, inte väntan', () => {
    syntax.ok = false
    const result = resolveRecommendedAckForInboundMessage({ message: prodat('x'), relatedAcks: [contrl] })
    expect(result.kind).toBe('manual_review')
    expect(result.requiresManualReview).toBe(true)
    expect(result.action).toBeNull()
    expect(result.matchedRule).toBe('SYNTAX_ERROR_ALREADY_CONTRL_ACKED')
  })
})
