// Gemensam fristberäkning för regler i registret. Ren: ingen klocka och ingen I/O.

import { addCalendarDays, stockholmDateForInstant, stockholmDayEndUtc } from '@/lib/time/stockholm'
import { addBusinessDays, shiftToBusinessDay } from './calendar/sfs1930_173'
import { toInstant, type Helgflytt, type Utfall } from './defineRule'

export type FristEnhet = 'minuter' | 'timmar' | 'kalenderdagar' | 'arbetsdagar'

export type FristDetalj = {
  /** Sista tillåtna tidpunkt (inklusive), ISO 8601 i UTC. */
  fristTill: string
}

/**
 * Räknar fram fristens sista tidpunkt från ankaret. Minuter och timmar är löpande
 * tid utan helguppehåll. Dagsfrister slutar vid dygnets slut i Stockholm, och
 * flyttas enligt SFS 1930:173 när regeln anger det.
 */
export function beraknaFrist(ankare: Date | string, langd: number, enhet: FristEnhet, helgflytt: Helgflytt): Date {
  if (!Number.isInteger(langd) || langd < 0) throw new Error(`ediel_rule_invalid_deadline_length:${langd}`)
  const start = toInstant(ankare)
  if (enhet === 'minuter') return new Date(start.getTime() + langd * 60_000)
  if (enhet === 'timmar') return new Date(start.getTime() + langd * 3_600_000)
  const datum = stockholmDateForInstant(start)
  if (enhet === 'arbetsdagar') return stockholmDayEndUtc(addBusinessDays(datum, langd))
  const sista = addCalendarDays(datum, langd)
  return stockholmDayEndUtc(helgflytt === 'sfs1930_173' ? shiftToBusinessDay(sista) : sista)
}

function satt(value: Date | string | null | undefined): value is Date | string {
  return value !== null && value !== undefined
}

/**
 * Utfall för en frist: pass om åtgärden gjordes i tid, fail om den gjordes för
 * sent eller saknas efter fristen, annars pending. En tom sträng är ett fel,
 * inte "saknas".
 */
export function fristUtfall(
  fristTill: Date,
  utfordAt: Date | string | null | undefined,
  kontrolleradAt: Date | string | null | undefined,
): Utfall<FristDetalj> {
  const detalj = { fristTill: fristTill.toISOString() }
  if (satt(utfordAt)) {
    return { status: toInstant(utfordAt) <= fristTill ? 'pass' : 'fail', detalj }
  }
  if (satt(kontrolleradAt) && toInstant(kontrolleradAt) > fristTill) return { status: 'fail', detalj }
  return { status: 'pending', detalj }
}
