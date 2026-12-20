import { invoiceInformation } from '@/lib/customer-legal/obligations'
import { expect, it } from 'vitest'
import { reviewAnnualOrigin, reviewFrequency, reviewOrigin, type FrequencyBasis, type EvidenceScope } from '@/lib/billing/invoiceCadence'

const scope: EvidenceScope = { role: 'DDQ', issuer: 'party1', company: 'A', customer: 'C', point: 'P', contract: 'K', environment: 'test' }
const basis: FrequencyBasis = { scope, source: 'review', assessedOn: '2027-03-31', remote: false, consumer: true,
  ek: false, monthlyOffered: false, monthlyChosen: false, requested: false, electronicInvoice: false,
  invoiceWindow: '2027-01-01', usageWindow: '2027-01-01', internet: false, maximumFrequencyVerified: false }
const invoice = { scope, source: 'receipt', on: '2027-01-31', kind: 'issued' } as const
const info = { scope, source: 'delivery', on: '2027-01-31', kind: 'actual_usage', free: true } as const
const check = (patch: Partial<FrequencyBasis> = {}) => reviewFrequency(scope, basis.assessedOn, { ...basis, ...patch }, [])
it('A06 A07 invoice and free actual usage are independent', () => {
  const p = { ...basis, remote: true }
  expect(reviewFrequency(scope, basis.assessedOn, p, [invoice])).toMatchObject({
    invoice: { months: 3, status: 'observed' }, usage: { months: 1, status: 'missing' } })
  expect(reviewFrequency(scope, basis.assessedOn, p, [info])).toMatchObject({
    invoice: { status: 'open' }, usage: { status: 'observed' } })
  expect(reviewFrequency(scope, basis.assessedOn, p, [{ ...info, free: false }])?.usage.status).toBe('missing')
  expect(reviewFrequency(scope, basis.assessedOn, { ...p, internet: true }, [info])?.usage.status).toBe('investigate')
  expect(reviewFrequency(scope, basis.assessedOn, { ...p, internet: true, maximumFrequencyVerified: true }, [info])?.usage.status).toBe('observed')
})
it('A08 six months or three on request OR e-invoice, with distinct invoice period', () => {
  expect(check()).toMatchObject({ invoice: { months: 12 }, usage: { months: 6 } })
  for (const change of [{ electronicInvoice: true }, { requested: true }]) {
    expect(check(change)).toMatchObject({ invoice: { months: 12 }, usage: { months: 3 } })
  }
})
it('A15 applies only under EK and respects the monthly choice independently of A08', () => {
  expect(check({ ek: true })).toMatchObject({ monthlyOfferMissing: true, invoice: { months: 3 } })
  expect(check({ ek: true, monthlyOffered: true, monthlyChosen: true })).toMatchObject({
    monthlyOfferMissing: false, invoice: { months: 1 }, usage: { months: 6 } })
  expect(check({ ek: true, consumer: false })).toBeNull()
})
it.each(Object.keys(scope))('does not count foreign evidence for %s', key => {
  const other = { ...scope, [key]: 'other' }
  expect(check({ scope: other })).toBeNull()
  expect(reviewFrequency(scope, basis.assessedOn, basis, [{ ...invoice, scope: other }])?.invoice.status).toBe('open')
})
it('FJAN uses event date and does not restart the documented window', () => {
  const p = { ...basis, remote: true, usageWindow: '2026-12-01', invoiceWindow: '2026-12-01' }
  expect(reviewFrequency(scope, basis.assessedOn, p, [info])?.usage.status).toBe('missing')
  expect(reviewFrequency(scope, basis.assessedOn, p, [{ ...info, on: '2026-12-31' }])?.usage)
    .toMatchObject({ status: 'observed', edition: 'FL', untilExclusive: '2027-01-01' })
  expect(reviewFrequency(scope, basis.assessedOn, basis, [invoice])?.invoice.edition).toBe('FJAN')
  expect(check({ usageWindow: '2027-02-29' })).toBeNull()
  expect(check({ assessedOn: '2026-12-31' })).toBeNull()
})
it('A09 A10 derive deadlines from disclosure year, not the current year', () => {
  const p = { scope, source: 'proof', year: 2025, usesGuarantee: true, cancelledInSwedenOn: '2026-03-31',
    publishedOn: '2026-07-01', invoiceOn: '2026-07-02', disclosedYear: 2025, disclosure: 'reference' as const }
  expect(reviewOrigin(scope, p)).toMatchObject({ cancellation: 'observed', publication: 'observed', invoice: 'observed' })
  expect(reviewOrigin(scope, { ...p, cancelledInSwedenOn: '2026-04-01' })?.cancellation).toBe('late')
  expect(reviewOrigin(scope, { ...p, usesGuarantee: false })?.cancellation).toBe('not_applicable')
  expect(reviewOrigin(scope, { ...p, publishedOn: '2026-07-02' })?.publication).toBe('late')
  expect(reviewOrigin(scope, { ...p, disclosure: null })?.invoice).toBe('investigate')
  expect(reviewOrigin(scope, { ...p, invoiceOn: '2026-07-01' })?.invoice).toBe('observed')
  expect(reviewOrigin(scope, { ...p, scope: { ...scope, company: 'other' } })).toBeNull()
})
it('A10 continues until the next July cutoff, including invoices in the following calendar year', () => {
  const p = { scope, source: 'record', year: 2025, usesGuarantee: false, cancelledInSwedenOn: null,
    publishedOn: '2026-07-01', invoiceOn: '2027-01-15', disclosedYear: 2025, disclosure: 'details' as const }
  expect(reviewOrigin(scope, p)?.invoice).toBe('observed')
  expect(reviewOrigin(scope, { ...p, invoiceOn: '2027-07-01' })?.invoice).toBe('observed')
  expect(reviewOrigin(scope, { ...p, invoiceOn: '2027-07-02' })).toBeNull()
})
it('A09 A10 never accepts evidence that predates the reference year', () => {
  const p = { scope, source: 'record', year: 2028, usesGuarantee: true, cancelledInSwedenOn: '2026-03-01',
    publishedOn: '2026-07-01', invoiceOn: '2029-07-02', disclosedYear: 2028, disclosure: 'details' as const }
  expect(reviewOrigin(scope, p)).toMatchObject({ publication: 'investigate', cancellation: 'investigate' })
  expect(reviewOrigin(scope, { ...p, publishedOn: '2028-07-01' })?.publication).toBe('investigate')
})

it('A10 rejects future years and expired disclosures after the July boundary', () => {
  const input = { dynamicPrice: false, intervalCosts: [], consumptionKwh: 10, sameMonthLastYearKwh: null,
    energyMix: [{ source: 'vind', percent: 100 }], energyMixYear: 2025, invoiceYear: 2027, history: [] }
  expect(invoiceInformation({ ...input, invoiceOn: '2027-06-30' }).sections.energyMix).toBe(true)
  expect(invoiceInformation({ ...input, invoiceOn: '2027-07-02' }).sections.energyMix).toBe(false)
  expect(invoiceInformation({ ...input, invoiceOn: '2027-07-02', energyMixYear: 2026 }).sections.energyMix).toBe(true)
  expect(invoiceInformation({ ...input, energyMixYear: 2028 }).sections.energyMix).toBe(false)
  expect(invoiceInformation({ ...input, invoiceOn: '2026-06-30' }).sections.energyMix).toBe(false)
  expect(invoiceInformation(input).sections.energyMix).toBe(false)
})
it('A09 assesses cancellation without an invoice and never counts future proof', () => {
  const annual = { scope, source: 'register', year: 2026, usesGuarantee: true,
    cancelledInSwedenOn: '2027-03-31', publishedOn: '2027-07-01' }
  expect(reviewAnnualOrigin(scope, '2027-03-31', annual)).toMatchObject({
    cancellation: 'observed', publication: 'investigate' })
  expect(reviewAnnualOrigin(scope, '2027-07-01', annual)?.publication).toBe('observed')
  expect(reviewAnnualOrigin(scope, '2027-07-01', { ...annual, scope: { ...scope, issuer: 'other' } })).toBeNull()
})
it('A10 does not suppress the previous July obligation when the next year is pending', () => {
  const p = { scope, source: 'record', year: 2026, usesGuarantee: false, cancelledInSwedenOn: null,
    publishedOn: null, invoiceOn: '2027-01-15', disclosedYear: null, disclosure: null }
  expect(reviewOrigin(scope, p)?.invoice).toBe('investigate')
  expect(reviewOrigin(scope, { ...p, disclosedYear: 2025, disclosure: 'reference' })?.invoice).toBe('observed')
})
it('A15 distinguishes a contractual monthly choice from the A06 statutory minimum', () => {
  expect(check({ monthlyChosen: true })).toMatchObject({ invoice: { months: 1 }, minimumFrequencyMonths: 12, monthlyOfferMissing: false })
  expect(check({ scope: { ...scope, role: 'DGI' } })).toBeNull()
})
it('limits E54 to its effective period and requires DDQ even if both parties match', () => {
  const dgi = { ...scope, role: 'DGI' }
  expect(reviewFrequency(dgi, basis.assessedOn, { ...basis, scope: dgi }, [])).toBeNull()
  const p = { scope, source: 'record', year: 2025, usesGuarantee: false, cancelledInSwedenOn: null,
    publishedOn: null, invoiceOn: '2026-01-31', disclosedYear: 2025, disclosure: 'details' as const }
  expect(reviewOrigin(scope, p)).toBeNull()
  expect(reviewAnnualOrigin(scope, '2026-01-31', p)).toBeNull()
  expect(reviewOrigin(scope, { ...p, invoiceOn: '2026-02-01' })?.invoice).toBe('observed')
})
it('A10 requires the invoice day in the year E54 took effect', () => {
  const input = { dynamicPrice: false, intervalCosts: [], consumptionKwh: 10, sameMonthLastYearKwh: null,
    energyMix: [{ source: 'vind', percent: 100 }], energyMixYear: 2025, invoiceYear: 2026, history: [] }
  expect(invoiceInformation(input).sections.energyMix).toBe(false)
  expect(invoiceInformation({ ...input, invoiceOn: '2026-01-31' }).sections.energyMix).toBe(false)
  expect(invoiceInformation({ ...input, invoiceOn: '2026-02-01' }).sections.energyMix).toBe(true)
})
