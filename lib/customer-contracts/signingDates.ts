import { contractCalendarDate } from '@/lib/customer-contracts/operationalDates'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'

export type PassedSigningDate = { kind: 'end' | 'start'; date: string }

/** The chosen end or start day of an unsigned contract that lies before today in Sweden. The end day comes first. */
export function passedSigningDate(
  contract: { signed_at?: string | null; starts_at?: string | null; ends_at?: string | null },
  today: string = currentStockholmCalendarDate(),
): PassedSigningDate | null {
  if (contract.signed_at) return null
  const end = contractCalendarDate(contract.ends_at)
  if (end && end < today) return { kind: 'end', date: end }
  const start = contractCalendarDate(contract.starts_at)
  return start && start < today ? { kind: 'start', date: start } : null
}
