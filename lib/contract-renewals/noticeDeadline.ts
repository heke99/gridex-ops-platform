// The days a notice of a new price after the binding end may be sent (ellagen (1997:857) 9 kap.,
// from 2027-01-01 SFS 2026:1281 12 kap.):
// - 15 §: the information before the binding ends is given 90 to 60 days before;
// - 18 b §: the contract runs on tills vidare, so a new price is a change of terms and a consumer
//   is told at the latest two months before it applies.
// Both hold when the notice is sent on the earlier of the two last days. The same rule applies to
// private and business customers. Mirrored by gridex_contract_renewal_notice_last_day_v1
// (migration 20261231880000); the PGlite test runs the same days through both.
import { addCalendarMonths } from '@/lib/customer-contracts/contractTerm'
import { addCalendarDays } from '@/lib/time/stockholm'

/** The last day: the earlier of two calendar months and 60 days before the binding end (its first day after the binding). */
export function renewalNoticeLastDay(termEndOn: string): string {
  const sixtyDays = addCalendarDays(termEndOn, -60)
  const twoMonths = addCalendarMonths(termEndOn, -2)
  return twoMonths < sixtyDays ? twoMonths : sixtyDays
}

/** The first day: 90 days before the binding end. */
export function renewalNoticeFirstDay(termEndOn: string): string {
  return addCalendarDays(termEndOn, -90)
}

/** The rule in words, for staff texts. */
export const RENEWAL_NOTICE_RULE = 'senast två månader och minst 60 dagar före bindningstidens slut'
