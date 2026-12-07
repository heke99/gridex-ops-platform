// Gemensam fristberäkning för regler i registret. Ren: ingen klocka och ingen I/O.

import { addCalendarDays, stockholmDayEndUtc } from '@/lib/time/stockholm'
import { addBusinessDays, shiftToBusinessDay } from './calendar/sfs1930_173'
import { instant, stockholmDatum, toInstant, type Helgflytt, type Instant, type Tidpunkt, type Utfall } from './defineRule'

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
export function beraknaFrist(ankare: Tidpunkt, langd: number, enhet: FristEnhet, helgflytt: Helgflytt): Instant {
  if (!Number.isInteger(langd) || langd < 0) throw new Error(`ediel_rule_invalid_deadline_length:${langd}`)
  const start = toInstant(ankare)
  if (enhet === 'minuter') return instant(new Date(start.getTime() + langd * 60_000))
  if (enhet === 'timmar') return instant(new Date(start.getTime() + langd * 3_600_000))
  const datum = stockholmDatum(start)
  if (enhet === 'arbetsdagar') return instant(stockholmDayEndUtc(addBusinessDays(datum, langd)))
  const sista = addCalendarDays(datum, langd)
  return instant(stockholmDayEndUtc(helgflytt === 'sfs1930_173' ? shiftToBusinessDay(sista) : sista))
}

function satt(value: Tidpunkt | null | undefined): value is Tidpunkt {
  return value !== null && value !== undefined
}

/**
 * Utfall för en frist: pass om åtgärden gjordes i tid, fail om den gjordes för
 * sent eller saknas efter fristen, annars pending. En tom sträng är ett fel,
 * inte "saknas".
 */
export function fristUtfall(
  fristTill: Instant,
  utfordAt: Tidpunkt | null | undefined,
  kontrolleradAt: Tidpunkt | null | undefined,
): Utfall<FristDetalj> {
  const detalj = { fristTill: fristTill.iso }
  if (satt(utfordAt)) {
    return { status: instant(utfordAt).epochMs <= fristTill.epochMs ? 'pass' : 'fail', detalj }
  }
  if (satt(kontrolleradAt) && instant(kontrolleradAt).epochMs > fristTill.epochMs) return { status: 'fail', detalj }
  return { status: 'pending', detalj }
}
