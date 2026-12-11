import { addBusinessDays, isBusinessDay } from '@/lib/ediel/calendar/marketCalendar'
import { getRule, param } from '@/lib/ediel/rules/registry'

// AT-Z10M-SUPPLIER chronology helper: the send window is derived only from the
// Z10M-FRIST rule in the Ediel rule registry and the real market-calendar day stepping.
export function z10mSendDeadlineConstraint(replacementDate: string) {
  const at = `${replacementDate}T12:00:00Z`
  const rule = getRule('Z10M-FRIST')
  if (param('Z10M-FRIST', 'enhet', at) !== 'arbetsdagar' || param('Z10M-FRIST', 'ankare', at) !== 'MATARBYTESDAG')
    throw new Error('z10m_deadline_constraint_missing_or_ambiguous')
  return { rule, offset: param('Z10M-FRIST', 'langd', at) as number }
}

const day = (value: string) => new Date(`${value}T00:00:00Z`)
const iso = (value: Date) => value.toISOString().slice(0, 10)

/** Latest permitted send date (inclusive) for a meter replacement on `replacementDate`. */
export async function z10mLatestSendDate(replacementDate: string): Promise<string> {
  return iso(await addBusinessDays(day(replacementDate), z10mSendDeadlineConstraint(replacementDate).offset))
}

/** Business-day ordinal of `sentDate` after the replacement (0 = same day or a non-business day before day 1). */
export async function z10mBusinessDayOrdinal(replacementDate: string, sentDate: string): Promise<number> {
  let ordinal = 0
  for (const cursor = day(replacementDate); iso(cursor) < sentDate;) {
    cursor.setUTCDate(cursor.getUTCDate() + 1)
    if (await isBusinessDay(cursor)) ordinal += 1
  }
  return ordinal
}

export async function classifyZ10mSend(replacementDate: string, sentDate: string) {
  const latest = await z10mLatestSendDate(replacementDate)
  return { latest, ordinal: await z10mBusinessDayOrdinal(replacementDate, sentDate), late: sentDate > latest }
}
