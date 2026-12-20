import { expect, it, vi } from 'vitest'
import { PRELIMINARY_BILLING_LIMIT_WARNING, trackPreliminaryBilling } from '@/lib/customer-legal/preliminaryBilling'
import { preliminarySettlementReview } from '@/lib/customer-legal/obligations'

const io = vi.hoisted(() => ({ select: vi.fn() }))
vi.mock('@/lib/customer-legal/db', () => ({ scopedSelect: io.select }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
it('A13 sends an operator to reconciliation, never to a kWh adjustment', () => {
  expect(PRELIMINARY_BILLING_LIMIT_WARNING).toContain('faktureringsskillnaden')
  expect(PRELIMINARY_BILLING_LIMIT_WARNING).not.toContain('sänk den preliminära förbrukningen')
})
const basis = { applicable: true, lastMeasuredInvoiceOn: '2026-01-31', reconciledOn: '2026-10-01',
  periodsPriced: true, directionVerified: true, finalOre: 10001, preliminaryOre: 5000 }
it('A13 preserves fractional öre with no instruction to round or to post', () => {
  expect(preliminarySettlementReview(basis)).toMatchObject({ status: 'review', differenceOre: 5001,
    reductionHundredthsOfOre: '75015', reviewInterestFreePlan: true, reviewFeeFreePlan: true, post: false })
  expect(preliminarySettlementReview({ ...basis, reconciledOn: '2026-09-30' }).status).toBe('threshold_not_exceeded')
})
it.each([{ applicable: null }, { lastMeasuredInvoiceOn: null }, { periodsPriced: false },
  { directionVerified: false }, { finalOre: 4999 }, { finalOre: 1.5 }, { finalOre: NaN },
  { finalOre: Number.MAX_SAFE_INTEGER + 1 }, { reconciledOn: '2026-01-01' }])('A13 holds incomplete or inconsistent evidence %j', patch => {
  expect(preliminarySettlementReview({ ...basis, ...patch })).toMatchObject({ status: 'unknown', post: false })
})
it('uses the Swedish day for an estimated period that starts on the preceding UTC date', async () => {
  const query = { eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(), maybeSingle: async () => ({ data: { id: 'W', occurred_on: '2027-01-01' } }) }
  io.select.mockReturnValue(query)
  const watch = await trackPreliminaryBilling({ companyId: 'A', customerId: 'customer', meteringPointId: 'P',
    periodStart: '2027-08-31T22:00:00.000Z' })
  expect(watch.warning).toBe(PRELIMINARY_BILLING_LIMIT_WARNING)
  expect(query.eq).toHaveBeenCalledWith('metering_point_id', 'P')
})

it('A13 excludes inapplicable terms and holds invalid dates without posting', () => {
  expect(preliminarySettlementReview({ ...basis, applicable: false })).toEqual({status:'not_applicable', post:false})
  expect(preliminarySettlementReview({ ...basis, lastMeasuredInvoiceOn:'2026-02-29' })).toEqual({status:'unknown', post:false})
})
