import { describe, expect, it } from 'vitest'
import { evaluateBillingReadinessCore, type BillingReadinessInput } from '@/lib/billing/billingReadiness'

// Underlagets slutdag är exklusiv, leveransperiodens slutdag är den sista dagen med leverans.
const COMPANY = 'company-1', CUSTOMER = 'customer-1', CONTRACT = 'contract-1', METER = 'meter-1'
type Period = NonNullable<BillingReadinessInput['supplyPeriods']>[number]
const period = (id: string, start_date: string, end_date: string | null, extra: Partial<Period> = {}): Period =>
  ({ id, company_id: COMPANY, customer_id: CUSTOMER, contract_id: CONTRACT, metering_point_id: METER, status: 'active', start_date, end_date, ...extra })
const codes = (supplyPeriods: Period[], start: string, end: string) => evaluateBillingReadinessCore({
  companyId: COMPANY, customerId: CUSTOMER, contract: { id: CONTRACT, company_id: COMPANY, customer_id: CUSTOMER, status: 'active' },
  meteringPoint: { id: METER, company_id: COMPANY, customer_id: CUSTOMER }, supplyPeriods, billingPeriod: { start, end },
}).blockers.map(({ code }) => code).filter((code) => ['supply_period_ambiguous', 'delivery_not_started'].includes(code))

describe('leveransperioden i fakturaberedskapen', () => {
  const approved = period('approved', '2027-01-23', '2027-01-24'), continued = period('continued', '2027-01-25', null)

  it('godkänd ersättning före ångern stannar inte på leveransen som börjar underlagets slutdag', () => {
    expect(codes([approved, continued], '2027-01-23', '2027-01-25')).toEqual([])
    expect(codes([approved, continued], '2027-01-25', '2027-02-01')).toEqual([])
  })
  it('en leverans som börjar först på slutdagen räcker inte för att fakturera', () => {
    expect(codes([continued], '2027-01-23', '2027-01-25')).toEqual(['delivery_not_started'])
  })
  it('ett underlag på mindre än ett dygn har samma start- och slutdag', () => {
    expect(codes([period('hour', '2027-01-01', null)], '2027-01-01', '2027-01-01')).toEqual([])
  })
  it('verklig tvetydighet stoppar: samma dagar i två perioder, eller ett underlag över båda', () => {
    expect(codes([period('a', '2027-01-01', '2027-01-24'), period('b', '2027-01-24', null)], '2027-01-01', '2027-01-25')).toEqual(['supply_period_ambiguous'])
    expect(codes([approved, continued], '2027-01-23', '2027-02-01')).toEqual(['supply_period_ambiguous'])
  })
})
