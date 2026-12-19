// Plan 13 row 18v (search for the rest of the class): two customer-facing
// dates were derived from the UTC date. Between 00:00 and 01:00 (winter) or
// 02:00 (summer) Stockholm time that is the day before, so
//  - the earliest start date the website application stores for "earliest
//    possible" start (14 weekdays from today) was one weekday early, and
//  - the closure date in the portal-access closure notice (access closes at
//    the earliest 14 days after the notice) was one day early.
// Both now start from the Stockholm day. Midnight boundaries and both 2026
// summer-time changes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => { throw new Error('no database in this test') }, rpc: () => { throw new Error('no database in this test') } } }))

import { calculatedEarliestStartDate } from '@/lib/website/customerApplicationShared'
import { accessClosureDate } from '@/lib/gdpr/portalRetentionCron'

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }) })
afterEach(() => { vi.useRealTimers() })

describe('earliest possible start date for a website application', () => {
  // [label, instant, Stockholm weekday at the instant, expected date]
  const cases: Array<[string, string, string]> = [
    ['00:30 on a winter Thursday (UTC still Wednesday)', '2026-12-16T23:30:00Z', '2027-01-06'],
    ['00:00:00 Stockholm, winter Thursday', '2026-12-16T23:00:00Z', '2027-01-06'],
    ['23:59:59 Stockholm the Wednesday before', '2026-12-16T22:59:59Z', '2027-01-05'],
    ['00:30 CEST on the first summer-time Monday (UTC still Sunday)', '2026-03-29T22:30:00Z', '2026-04-17'],
    ['23:59:59 CEST on the Sunday summer time starts', '2026-03-29T21:59:59Z', '2026-04-16'],
    ['00:30 CET on the first winter-time Monday (UTC still Sunday)', '2026-10-25T23:30:00Z', '2026-11-13'],
    ['23:59:59 CET on the Sunday summer time ends', '2026-10-25T22:59:59Z', '2026-11-12'],
  ]

  it.each(cases)('%s', (_label, instant, expected) => {
    vi.setSystemTime(new Date(instant))
    expect(calculatedEarliestStartDate()).toBe(expected)
  })
})

describe('closure date in the portal-access closure notice', () => {
  const cases: Array<[string, string, string]> = [
    ['00:30 on a winter night (UTC still the day before)', '2026-12-18T23:30:00Z', '2027-01-02'],
    ['23:59:59 the evening before', '2026-12-18T22:59:59Z', '2027-01-01'],
    ['00:30 CET the night summer time starts; 14 days later is 01:30 CEST', '2026-03-28T23:30:00Z', '2026-04-12'],
    ['23:30 CET a week before summer time starts; 14 days later is 00:30 CEST', '2026-03-22T22:30:00Z', '2026-04-06'],
    ['00:30 CEST the night summer time ends; 14 days later is 23:30 CET', '2026-10-24T22:30:00Z', '2026-11-07'],
    ['00:30 CET the first winter-time night', '2026-10-25T23:30:00Z', '2026-11-09'],
    ['midday', '2026-12-05T10:00:00Z', '2026-12-19'],
  ]

  it.each(cases)('%s', (_label, instant, expected) => {
    expect(accessClosureDate(new Date(instant))).toBe(expected)
  })
})
