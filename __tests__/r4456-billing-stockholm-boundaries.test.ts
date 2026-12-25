// r4456: 18.2, OPS-1811B-13. Sweden's civil day for the contract and its price window.
import { expect, it } from 'vitest'
import { contractCoversSegment, stockholmCivilDate } from '@/lib/billing/underlayEngine'
import { lastIncludedBillingDate } from '@/lib/billing/underlayContractCoverage'
import { localDateBoundary } from '@/lib/billing/underlayIntervals'

it.each([
  ['2026-07-01', '2026-06-30T22:00:00.000Z', '2026-07-31', '2026-08-01', '2026-07-31T22:00:00.000Z'],
  ['2026-12-01', '2026-11-30T23:00:00.000Z', '2026-12-31', '2027-01-01', '2026-12-31T23:00:00.000Z'],
  ['2027-03-28', '2027-03-27T23:00:00.000Z', '2027-03-28', '2027-03-29', '2027-03-28T22:00:00.000Z'],
  ['2027-10-31', '2027-10-30T22:00:00.000Z', '2027-10-31', '2027-11-01', '2027-10-31T23:00:00.000Z'],
])('avtalet täcker från %s till sista svenska dygnets slut, aldrig nästa mikrosekund', (first, start, last, next, end) => {
  expect(localDateBoundary(first)).toBe(start)
  expect(localDateBoundary(next)).toBe(end)
  expect(stockholmCivilDate(start)).toBe(first)
  expect(stockholmCivilDate(end)).toBe(next)
  expect(lastIncludedBillingDate(end)).toBe(last)
  const after = end.replace('.000Z', '.000001Z')
  expect(lastIncludedBillingDate(after)).toBe(next)
  const contract = { confirmed_start_at: start, ends_at: last }
  expect(contractCoversSegment({ ...contract, starts_at: next }, start, end)).toBe(true)
  expect(contractCoversSegment(contract, start, after)).toBe(false)
  const earlier = new Date(Date.parse(start) - 1).toISOString()
  expect(contractCoversSegment({ ...contract, starts_at: earlier }, earlier, end)).toBe(false)
  expect(contractCoversSegment({ ...contract, actual_start_at: end }, start, end)).toBe(false)
})

it('utflytt som saknar verifierat marknadsfönster behåller svensk avtalsgräns', () => {
  const close = { status: 'terminated', termination_reason: 'move_out', ended_at: '2027-04-30' }
  const start = '2027-04-29T23:00:00Z'
  expect(contractCoversSegment(close, start, '2027-04-30T22:00:00Z')).toBe(true)
  expect(contractCoversSegment(close, start, '2027-04-30T23:00:00Z')).toBe(false)
})
