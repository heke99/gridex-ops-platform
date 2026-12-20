import { extractUtiltsMeteringSeries, flattenUtiltsTransactionSeries, itemToUtiltsSeriesItem,
  totalQuantityFromMeteringSeries, linkInboundUtiltsMessageCanonically } from '@/lib/ediel/flows/utiltsDataRequest.part-1'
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

const referenceDate = '2026-12-13'
const at = referenceDate + 'T12:00:00Z'
const matching = vi.hoisted(() => ({
  findMatchingGridOwnerDataRequest: vi.fn().mockResolvedValue({ id: 'existing', request_scope: 'billing_underlay' }),
  matchMeteringPointForEdielMessage: vi.fn().mockResolvedValue('point'),
  matchMeteringPointIdByIdentifier: vi.fn().mockResolvedValue('point'),
  matchSiteAndCustomerForMeteringPoint: vi.fn().mockResolvedValue({ customerId: 'customer', siteId: 'site', gridOwnerId: 'owner' }),
}))
vi.mock('@/lib/ediel/matching', () => matching)
it.each([['S07', 'E66'], ['E66', 'S07'], [' s07 ', 'S07'], ['S02', 'E66'], ['E66', 'S02']])(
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

it.each(['S07','S02'])('never projects a physical %s as E66 from a scalar fallback', code => {
  const message = energyHandoffMessage(referenceDate)
  message.raw_payload = message.raw_payload!.replace('BGM+E66::260', 'BGM+' + code + ':SVK:260')
  expect(totalQuantityFromMeteringSeries({ quantity: 500, messageCode: 'E66' }, message)).toBeNull()
})
