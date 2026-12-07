// Gemensam fristberäkning för regler i registret. Ren: ingen klocka och ingen I/O.

import { addBusinessDays, shiftToBusinessDay } from './calendar/sfs1930_173'
import { addDays, stockholmDatum, stockholmDygnSlut, toInstant } from './calendar/stockholm'
import type { Helgflytt, Utfall } from './defineRule'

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
  const datum = stockholmDatum(start)
  if (enhet === 'arbetsdagar') return stockholmDygnSlut(addBusinessDays(datum, langd))
  const sista = addDays(datum, langd)
  return stockholmDygnSlut(helgflytt === 'sfs1930_173' ? shiftToBusinessDay(sista) : sista)
}

/**
 * Utfall för en frist: pass om åtgärden gjordes i tid, fail om den gjordes för
 * sent eller saknas efter fristen, annars pending.
 */
export function fristUtfall(
  fristTill: Date,
  utfordAt: Date | string | null | undefined,
  kontrolleradAt: Date | string | null | undefined,
): Utfall<FristDetalj> {
  const detalj = { fristTill: fristTill.toISOString() }
  if (utfordAt) {
    return { status: toInstant(utfordAt) <= fristTill ? 'pass' : 'fail', detalj }
  }
  if (kontrolleradAt && toInstant(kontrolleradAt) > fristTill) return { status: 'fail', detalj }
  return { status: 'pending', detalj }
}
