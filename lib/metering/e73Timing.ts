// G2-E73-TIDPUNKT: saknade mätvärden efterlyses tidigast fem vardagar efter
// leveransperioden (regeln E73-TIDIGAST-FRIST, matrisrad UTILTS-E73-MONTH-NO-REPORT).

import { param } from '@/lib/ediel/rules/registry'
import { addBusinessDays } from '@/lib/ediel/rules/calendar/sfs1930_173'
import { addCalendarDays, stockholmDateForInstant } from '@/lib/time/stockholm'

/** Första dagen (Stockholm) då E73 får köas för en period med exklusivt slut `periodEnd`. */
export function earliestE73Date(periodEnd: string): string {
  const lastDay = addCalendarDays(stockholmDateForInstant(new Date(periodEnd)), -1)
  return addBusinessDays(lastDay, param('E73-TIDIGAST-FRIST', 'langd', periodEnd))
}

export function e73RequestAllowed(periodEnd: string, now: Date): boolean {
  return stockholmDateForInstant(now) >= earliestE73Date(periodEnd)
}
