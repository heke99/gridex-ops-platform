// V2-Z13-21D: en Z13 som elanvändaren inte godkänt får begäras på nytt först
// efter 21 dagar (regeln Z13-UPPREPNING-FRIST, matrisrad TE-09).

import { param } from '@/lib/ediel/rules/registry'
import { addCalendarDays, stockholmDateForInstant } from '@/lib/time/stockholm'

/** Statusar för en tidigare begäran som skickats men inte godkänts. */
export const Z13_UNAPPROVED_STATUSES = Object.freeze(['z13_sent', 'waiting_for_customer_approval', 'rejected_active', 'rejected_passive_timeout'] as const)

/**
 * Första dagen (Stockholm) då en ny Z13 får sändas, eller null om ingen
 * tidigare ej godkänd begäran spärrar. `previousSentAt` är sändtiderna för
 * tidigare ej godkända Z13 för samma kund och nätföretag.
 */
export function z13RepeatEarliestDate(previousSentAt: readonly string[], now: Date): string | null {
  const dates = previousSentAt.map((sent) => {
    const date = stockholmDateForInstant(new Date(sent))
    return addCalendarDays(date, param('Z13-UPPREPNING-FRIST', 'langd', sent))
  })
  const earliest = dates.sort().at(-1) ?? null
  return earliest && stockholmDateForInstant(now) < earliest ? earliest : null
}
