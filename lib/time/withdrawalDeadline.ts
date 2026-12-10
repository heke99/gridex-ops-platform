import { shiftToBusinessDay } from '@/lib/ediel/rules/calendar/sfs1930_173'
import { stockholmWithdrawalDeadlineDate } from '@/lib/time/stockholm'

/**
 * Customer-facing last day (inclusive, Europe/Stockholm) of the 14-day
 * cooling-off period (ångerrätt). Day 14 after the Stockholm signing date
 * (stockholmWithdrawalDeadlineDate) moves to the next weekday when it is a
 * Saturday, Sunday, public holiday, midsommarafton, julafton or nyårsafton
 * (lag (1930:173) om beräkning av lagstadgad tid, 2 §).
 *
 * This is the single place the deadline is decided: the case engine, the
 * lifecycle notification and any customer display use it. The holiday calendar
 * is the dated SFS 1930:173 table and fails closed (throws) outside its years.
 * Kept outside lib/time/stockholm.ts, which is part of the Ediel rule edition hash.
 */
export function withdrawalLastDay(input: {
  acceptedAt?: string | Date | null
  storedDeadlineAt?: string | Date | null
}): string | null {
  const dayFourteen = stockholmWithdrawalDeadlineDate(input)
  return dayFourteen ? shiftToBusinessDay(dayFourteen) : null
}
