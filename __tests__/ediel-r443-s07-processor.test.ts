import { expect, it, vi } from 'vitest'
import { energyHandoffMessage, observationHandoffMessage } from './helpers/utiltsObservationHandoff'
import { applyInboundBusinessStateMachine } from '@/lib/ediel/flows/inboundBusinessStateMachine'

vi.mock('@/lib/ediel/flows/inboundBusinessStateMachineLegacy', () => ({
  applyInboundBusinessStateMachine: vi.fn(),
}))

for (const suffix of ['T', 'S']) {
  it.each([false, true])('AV09 S07-' + suffix + ' preserves bilateral review with internal flag %s', async (flag) => {
    const message = (suffix === 'S' ? observationHandoffMessage : energyHandoffMessage)('2026-12-10')
    message.message_code = 'S07'
    message.application_reference = '23-DDQ-S07-' + suffix
    message.raw_payload = message.raw_payload!.replace('BGM+E66::260', 'BGM+S07:SVK:260').replace('23-DDQ-E66-', '23-DDQ-S07-')
    const result = await applyInboundBusinessStateMachine({ actorUserId: 'actor', message, utiltsInternalReviewRequired: flag })
    expect(result).toMatchObject({
      outcome: 'manual_review_required', reviewRequired: true, updated: [],
      metadata: { reason: 'AV09', sideEffectsApplied: false, billingConsumptionAllowed: false },
    })
    expect(result.tenantMessage).toContain('bilateral')
  })
}

it('AV09 leaves the E66 structure hold unchanged', async () => {
  const message = energyHandoffMessage('2026-12-10')
  const result = await applyInboundBusinessStateMachine({ actorUserId: 'actor', message, utiltsInternalReviewRequired: true })
  expect(result).toMatchObject({ reviewRequired: true, metadata: { reason: 'structural_information_unavailable' } })
})
