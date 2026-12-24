// r4456: NY.12, Z03L-SANDFONSTER, Z03LK-SANDFONSTER
import { afterEach, expect, it, vi } from 'vitest'
import { calculatedEarliestStartDate } from '@/lib/website/customerApplicationShared'
import { websiteSiteCanonicalFields } from '@/lib/website/customerApplicationCore'
import { calculateEarliestSwitchStartDate } from '@/lib/operations/switchStartDate'
import type { ApplicationInput } from '@/lib/website/customerApplicationSchemas'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
afterEach(() => { vi.useRealTimers() })
it.each([
  ['2027-03-19T23:15:00Z','2027-04-03'],
  ['2027-06-24T22:15:00Z','2027-07-09'],
  ['2027-12-23T23:30:00Z','2028-01-07'],
])('webb och byte räknar kalenderdagar från svensk dag vid %s', (instant, expected) => {
  vi.useFakeTimers({toFake:['Date']})
  vi.setSystemTime(new Date(instant))
  expect(calculatedEarliestStartDate()).toBe(expected)
  expect(calculateEarliestSwitchStartDate({requestType:'switch'}).effectiveStartDate).toBe(expected)
})
it('valt datum är inte en inflytt och inflytt får ha samma dag', () => {
  const request = {requested_start_mode:'specific_date', requested_start_date:'2027-05-01',site:{}}
  expect(websiteSiteCanonicalFields(request as ApplicationInput).move_in_date).toBeUndefined()
  expect(websiteSiteCanonicalFields({...request,site:{move_in_date:'2027-04-20'}} as ApplicationInput).move_in_date).toBe('2027-04-20')
  expect(calculateEarliestSwitchStartDate({requestType:'move_in',today:'2027-04-20',moveInDate:'2027-04-20'}).effectiveStartDate).toBe('2027-04-20')
})
