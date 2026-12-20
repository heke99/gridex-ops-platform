// Calendar dates of the GDPR staff forms and downloads (plan 13 row 19v).
// The SQL commands check received, instruction and reassessment dates against
// the Stockholm day (migration 20261219650000); the forms offer the same day.
import { addCalendarDays, currentStockholmCalendarDate } from '@/lib/time/stockholm'

/** Default reassessment date of a new restriction, in days from today. */
export const GDPR_REASSESSMENT_DEFAULT_DAYS = 30
/** Latest reassessment date gridex_customer_restriction_reassessment_v1 accepts, in days from today. */
export const GDPR_REASSESSMENT_MAX_DAYS = 730

export type GdprStaffDates = {
  /** The Stockholm calendar day: the latest received date and the earliest reassessment date. */
  today: string
  defaultReassessment: string
  maxReassessment: string
}

export function gdprStaffDates(now: Date = new Date()): GdprStaffDates {
  const today = currentStockholmCalendarDate(now)
  return {
    today,
    defaultReassessment: addCalendarDays(today, GDPR_REASSESSMENT_DEFAULT_DAYS),
    maxReassessment: addCalendarDays(today, GDPR_REASSESSMENT_MAX_DAYS),
  }
}

/** File name of the erasure ledger download, dated with the Stockholm day. */
export function gdprLedgerFileName(companyId: string, now: Date = new Date()): string {
  return `raderingslogg-${companyId}-${currentStockholmCalendarDate(now)}.json`
}
