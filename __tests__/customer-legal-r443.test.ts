import { beforeEach, expect, it, vi } from 'vitest'
import { socialServicesGaps } from '@/lib/customer-legal/gates'
import { PRELIMINARY_BILLING_LIMIT_WARNING, trackPreliminaryBilling } from '@/lib/customer-legal/preliminaryBilling'
import { preliminarySettlementReview, socialServicesNoticeGaps } from '@/lib/customer-legal/obligations'

const io = vi.hoisted(() => ({ select: vi.fn() }))
vi.mock('@/lib/customer-legal/db', () => ({ scopedSelect: io.select }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
const demand = { municipalityCode: '0180', paymentDemandReference: 'D1', paymentDemandSentOn: '2027-01-05',
  protectedCustomer: false, chosenMeasure: 'avbrott' as const }
const scope = { contractId: 'contract', pointId: 'P', demand: {
  reference: 'D1', sentOn: '2027-01-05', noticeId: 'notice', simultaneousDispatchVerified: true,
} }
const notice = { contract_id: 'contract', metering_point_id: 'P', id: 'notice', occurred_on: '2027-01-05', closed_at: null, details: demand }
const records = (rows: unknown[]) => {
  io.select.mockImplementation((company, table) => {
    expect(company).toBe('A')
    const customer = table === 'customers'
    return {
      eq(key: string, value: string) {
        expect(value).toBe(key === 'kind' ? 'social_services_notice' : 'customer')
        return this
      },
      is() { return this }, order() { return this },
      maybeSingle: async () => ({ data: { customer_type: 'private' }, error: null }),
      limit: async () => ({ data: customer ? [] : rows, error: null }),
    }
  })
}
beforeEach(() => { io.select.mockReset() })
it.each(['2027-01-04', '2027-01-06', '2027-02-29', ''])('C04 C08 cannot infer simultaneous notice for %s', notifiedOn => {
  expect(socialServicesNoticeGaps({ consumer: true, notice: { ...demand, notifiedOn } })).toContain('underrattelse_ej_samtidig')
})
it('rejects equal but impossible dates', () => {
  expect(socialServicesNoticeGaps({ consumer: true, notice: {
    ...demand, paymentDemandSentOn: '2027-02-29', notifiedOn: '2027-02-29',
  } })).toContain('underrattelse_ej_samtidig')
})
it.each([{ paymentDemandSentOn: null }, { paymentDemandSentOn: '2027-01-05garbage' },
  { paymentDemandReference: '' }, { protectedCustomer: 'false' }])('missing or malformed demand evidence is held %j', async patch => {
  records([{ ...notice, details: { ...demand, ...patch } }])
  expect((await socialServicesGaps('A', 'customer', scope)).length).toBeGreaterThan(0)
})
it('does not silently choose another open notice for the same customer', async () => {
  records([notice, { ...notice, id: 'other', details: { ...demand, paymentDemandReference: 'D2' } }])
  expect((await socialServicesGaps('A', 'customer', scope)).length).toBeGreaterThan(0)
  records([notice])
  expect(await socialServicesGaps('A', 'customer', scope)).toEqual([])
})
it('A13 sends an operator to reconciliation, never to a kWh adjustment', () => {
  expect(PRELIMINARY_BILLING_LIMIT_WARNING).toContain('faktureringsskillnaden')
  expect(PRELIMINARY_BILLING_LIMIT_WARNING).not.toContain('sänk den preliminära förbrukningen')
})
const basis = { applicable: true, lastMeasuredInvoiceOn: '2026-01-31', reconciledOn: '2026-10-01',
  periodsPriced: true, directionVerified: true, finalOre: 10001, preliminaryOre: 5000 }
it('A13 preserves fractional öre with no instruction to round or to post', () => {
  expect(preliminarySettlementReview(basis)).toMatchObject({ status: 'review', differenceOre: 5001,
    reductionHundredthsOfOre: '75015', reviewInterestFreePlan: true, post: false })
  expect(preliminarySettlementReview({ ...basis, reconciledOn: '2026-09-30' }).status).toBe('threshold_not_exceeded')
})
it.each([{ applicable: null }, { lastMeasuredInvoiceOn: null }, { periodsPriced: false },
  { directionVerified: false }, { finalOre: 4999 }, { finalOre: 1.5 }, { finalOre: NaN },
  { finalOre: Number.MAX_SAFE_INTEGER + 1 }, { reconciledOn: '2026-01-01' }])('A13 holds incomplete or inconsistent evidence %j', patch => {
  expect(preliminarySettlementReview({ ...basis, ...patch })).toMatchObject({ status: 'unknown', post: false })
})
it('recognizes the UTC midnight serialization of a database date without accepting arbitrary suffixes', async () => {
  records([{ ...notice, occurred_on: '2027-01-05T00:00:00.000Z' }])
  expect(await socialServicesGaps('A', 'customer', scope)).toEqual([])
  records([{ ...notice, occurred_on: '2027-01-05xyz' }])
  expect(await socialServicesGaps('A', 'customer', scope)).toContain('underrattelse_ej_samtidig')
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
it.each([{ contract_id: 'other' }, { metering_point_id: 'other' }, { contract_id: null }, { id: 'other' },
  { details: { ...demand, paymentDemandReference: 'D2' } }])('C04 C08 rejects a different obligation for the same customer %j', async patch => {
  records([{ ...notice, ...patch }])
  expect((await socialServicesGaps('A', 'customer', scope)).length).toBeGreaterThan(0)
})
it('a shared calendar day cannot by itself prove simultaneous dispatch', async () => {
  records([notice])
  for (const proof of [null, { ...scope.demand, simultaneousDispatchVerified: false }, { ...scope.demand, sentOn: '2027-01-04' }]) {
    expect(await socialServicesGaps('A', 'customer', { ...scope, demand: proof })).toContain('betalningsuppmaning_ej_styrkt')
  }
})
