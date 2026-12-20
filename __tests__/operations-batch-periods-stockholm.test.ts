// Plan 13 row 19v: the internal period defaults of the operations automation
// took the month from the UTC date. Between Stockholm midnight and 01:00 on the
// first day of a month (winter time; 02:00 in summer time) that was still the
// previous month, so batch 2B scanned the month before last and the batch 2C
// period motor ended one month early. Both now use the Stockholm month.
import { describe, expect, it, vi } from 'vitest'
import { stockholmLocalToUtc } from '@/lib/time/stockholm'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

import { previousMonthStart } from '@/lib/operations/batch2bAutomation'
import { defaultPeriodRange } from '@/lib/operations/batch2cAutomation'

const at = (year: number, month: number, day: number, hour = 0, minute = 0, second = 0) =>
  stockholmLocalToUtc({ year, month, day, hour, minute, second })

// [label, Stockholm midnight that starts the month, the month, previous month]
const monthStarts: Array<[string, Date, string, string]> = [
  ['January (new year, winter time)', at(2027, 1, 1), '2027-01', '2026-12'],
  ['April (first month start in summer time 2026)', at(2026, 4, 1), '2026-04', '2026-03'],
  ['November (first month start after summer time 2026)', at(2026, 11, 1), '2026-11', '2026-10'],
  ['December (winter time)', at(2026, 12, 1), '2026-12', '2026-11'],
]
const shift = (instant: Date, seconds: number) => new Date(instant.getTime() + seconds * 1000)
const monthsBefore = (month: string, count: number) => {
  const [year, value] = month.split('-').map(Number)
  const date = new Date(Date.UTC(year, value - 1 - count, 1))
  return date.toISOString().slice(0, 7)
}

describe('batch 2B previousMonthStart', () => {
  it.each(monthStarts)('%s: switches at Stockholm midnight', (_label, start, month, previous) => {
    expect(previousMonthStart(start)).toBe(`${previous}-01`)
    expect(previousMonthStart(shift(start, 30 * 60))).toBe(`${previous}-01`)
    expect(previousMonthStart(shift(start, -1))).toBe(`${monthsBefore(month, 2)}-01`)
  })

  it('is the previous month all through both 2026 summer-time change days', () => {
    for (const instant of [at(2026, 3, 29), at(2026, 3, 29, 3, 30), at(2026, 3, 29, 23, 59, 59)]) {
      expect(previousMonthStart(instant)).toBe('2026-02-01')
    }
    for (const instant of [at(2026, 10, 25), at(2026, 10, 25, 4), at(2026, 10, 25, 23, 59, 59)]) {
      expect(previousMonthStart(instant)).toBe('2026-09-01')
    }
  })
})

describe('batch 2C defaultPeriodRange', () => {
  it.each(monthStarts)('%s: ends with the Stockholm month from midnight', (_label, start, month, previous) => {
    expect(defaultPeriodRange(start)).toEqual({ startMonth: monthsBefore(month, 11), endMonth: month })
    expect(defaultPeriodRange(shift(start, 30 * 60))).toEqual({ startMonth: monthsBefore(month, 11), endMonth: month })
    expect(defaultPeriodRange(shift(start, -1))).toEqual({ startMonth: monthsBefore(previous, 11), endMonth: previous })
  })

  it('stays in the month on both 2026 summer-time change days', () => {
    expect(defaultPeriodRange(at(2026, 3, 29, 1, 30))).toEqual({ startMonth: '2025-04', endMonth: '2026-03' })
    expect(defaultPeriodRange(at(2026, 10, 25, 23, 59, 59))).toEqual({ startMonth: '2025-11', endMonth: '2026-10' })
  })
})
