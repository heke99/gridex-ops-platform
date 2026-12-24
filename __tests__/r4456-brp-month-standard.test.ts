// r4456: NY.25, T18, G2-Z09B-MANADSSTART
import { expect, it } from 'vitest'
import { isStockholmMonthStart } from '@/lib/ediel/rulebook/brpMonthStart'
import { provisionalBrpNotice } from '@/lib/ediel/operations/switchDeadlines'
import { requestedChangeInstant } from '@/app/admin/ediel/requested-changes/workspace'

it.each([
  ['2027-01-01', '2026-12-31', '2026-11-30'],
  ['2027-04-01', '2027-03-31', '2027-02-28'],
  ['2027-05-01', '2027-04-30', '2027-03-31'],
  ['2027-10-01', '2027-09-30', '2027-08-31'],
])('samma normaltid för ändring, månadsstart och T18 den %s', (day, previous, notice) => {
  const valid = previous + 'T23:00:00.000Z'
  expect(isStockholmMonthStart(valid)).toBe(true)
  expect(isStockholmMonthStart(previous + 'T22:00:00Z')).toBe(false)
  expect(isStockholmMonthStart(previous + 'T23:00:00.000001Z')).toBe(false)
  expect(provisionalBrpNotice(valid)).toMatchObject({brpNoticeWatch: {rule: 'T18', nominalDate: notice}})
  expect(provisionalBrpNotice(previous + 'T22:00:00Z')).toEqual({})
  expect(requestedChangeInstant(day + 'T00:00')).toBe(valid)
})

it.each(['', '2027-02-29T00:00', '2027-05-01T00:01', '2027-05-01T00:00Z'])('flyttar aldrig ett ogiltigt datum %s', value => {
  expect(() => requestedChangeInstant(value)).toThrow('00.00')
})
