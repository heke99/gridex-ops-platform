// Utvärderaren `frist`: räknar en frist från en tidpunkt och avgör om en
// åtgärd gjordes i tid. Betrodd infrastruktur; regler väljer den som data:
//
//   utvardering: {
//     typ: 'frist',
//     utford: '<faktafält med tidpunkten då åtgärden gjordes>',
//     kontroll: '<faktafält med tidpunkten för kontrollen>',
//     villkor: [{ falt, iParam } | { falt, lika }],  // annars not_applicable
//   }
//   params per period: { langd, enhet, takLangd?, takEnhet?, ... }
//   takLangd/takEnhet anger en yttre gräns i dagar (t.ex. "tio vardagar, dock
//   högst femton kalenderdagar"). Fristen blir den tidigaste av de två, och
//   taket flyttas inte vid helg (det tidigare slutet gäller).
//
// Ren: ingen klocka och ingen I/O. Fakta är kopierade och frysta av registret.

import { addCalendarDays, stockholmDayEndUtc } from '@/lib/time/stockholm'
import { addBusinessDays, shiftToBusinessDay } from '../calendar/sfs1930_173'
import type { Data, Helgflytt, Period, Regel, Utfall } from '../defineRule'
import { assertInstant, instant, stockholmDatum, toInstant, type Instant } from '../tid'

export type FristEnhet = 'minuter' | 'timmar' | 'kalenderdagar' | 'arbetsdagar'
// Övre gräns för langd per enhet (ungefär 400 dagar). Större värden är fel i regeln.
const MAX_LANGD: Readonly<Record<FristEnhet, number>> = Object.freeze({
  minuter: 10_000,
  timmar: 9_600,
  kalenderdagar: 400,
  arbetsdagar: 280,
})
const ENHETER: readonly string[] = Object.freeze(Object.keys(MAX_LANGD))

function kontrolleraLangd(langd: unknown, enhet: unknown): string | null {
  if (typeof enhet !== 'string' || !ENHETER.includes(enhet)) return `okänd enhet ${String(enhet)}`
  const max = MAX_LANGD[enhet as FristEnhet]
  if (!Number.isInteger(langd) || (langd as number) < 0 || (langd as number) > max) {
    return `langd ska vara ett heltal mellan 0 och ${max} ${enhet}`
  }
  return null
}

/** Läser ett faktafält bara om det är fältets eget värde (aldrig via prototypen). */
function faktum(fakta: Readonly<Record<string, unknown>>, falt: string): unknown {
  return Object.hasOwn(fakta, falt) ? fakta[falt] : undefined
}

type Villkor = { readonly falt: string; readonly iParam?: string; readonly lika?: Data }

/**
 * Fristens sista tidpunkt (inklusive). Minuter och timmar är löpande tid utan
 * helguppehåll. Dagsfrister slutar vid dygnets slut i Stockholm och flyttas
 * enligt SFS 1930:173 när regeln anger det.
 */
export function beraknaFrist(ankare: unknown, langd: number, enhet: FristEnhet, helgflytt: Helgflytt): Instant {
  const fel = kontrolleraLangd(langd, enhet)
  if (fel) throw new Error(`ediel_rule_invalid_deadline:${fel}`)
  const start = toInstant(ankare)
  if (enhet === 'minuter') return instant(new Date(start.getTime() + langd * 60_000))
  if (enhet === 'timmar') return instant(new Date(start.getTime() + langd * 3_600_000))
  const datum = stockholmDatum(start)
  if (enhet === 'arbetsdagar') return instant(stockholmDayEndUtc(addBusinessDays(datum, langd)))
  const sista = addCalendarDays(datum, langd)
  if (enhet === 'kalenderdagar') {
    return instant(stockholmDayEndUtc(helgflytt === 'sfs1930_173' ? shiftToBusinessDay(sista) : sista))
  }
  throw new Error(`ediel_rule_invalid_deadline:okänd enhet ${String(enhet)}`)
}

const DAGENHETER: readonly string[] = Object.freeze(['kalenderdagar', 'arbetsdagar'])

function kontrolleraTak(params: Period['params']): string | null {
  const harLangd = params.takLangd !== undefined
  if (harLangd !== (params.takEnhet !== undefined)) return 'takLangd och takEnhet anges tillsammans'
  if (!harLangd) return null
  if (typeof params.takEnhet !== 'string' || !DAGENHETER.includes(params.takEnhet)) return 'takEnhet ska vara kalenderdagar eller arbetsdagar'
  if (!DAGENHETER.includes(String(params.enhet))) return 'tak kräver en frist i dagar'
  return kontrolleraLangd(params.takLangd, params.takEnhet)
}

/** Fristen med eventuellt tak: den tidigaste av fristen och taket (taket utan helgflytt). */
export function beraknaFristMedTak(ankare: unknown, params: Period['params'], helgflytt: Helgflytt): Instant {
  const fel = kontrolleraTak(params)
  if (fel) throw new Error(`ediel_rule_invalid_deadline:${fel}`)
  const frist = beraknaFrist(ankare, params.langd as number, params.enhet as FristEnhet, helgflytt)
  if (params.takLangd === undefined) return frist
  const tak = beraknaFrist(ankare, params.takLangd as number, params.takEnhet as FristEnhet, 'ingen')
  return tak.epochMs < frist.epochMs ? tak : frist
}

const satt = (value: unknown) => value !== null && value !== undefined

/** pass om åtgärden gjordes i tid, fail om för sent eller saknas efter fristen, annars pending. */
export function fristUtfall(fristTill: Instant, utfordAt: unknown, kontrolleradAt: unknown): Utfall {
  const frist = assertInstant(fristTill)
  const detalj = Object.freeze({ fristTill: frist.iso })
  if (satt(utfordAt)) return { status: instant(utfordAt).epochMs <= frist.epochMs ? 'pass' : 'fail', detalj }
  if (satt(kontrolleradAt) && instant(kontrolleradAt).epochMs > frist.epochMs) return { status: 'fail', detalj }
  return { status: 'pending', detalj }
}

function villkorFor(rule: Regel): readonly Villkor[] {
  return (rule.utvardering.villkor ?? []) as readonly Villkor[]
}

export function validera(rule: Regel): string[] {
  const fel: string[] = []
  const u = rule.utvardering
  if (typeof u.utford !== 'string' || typeof u.kontroll !== 'string') fel.push('frist kräver utford och kontroll')
  const villkor = u.villkor ?? []
  if (!Array.isArray(villkor)) fel.push('frist: villkor ska vara en lista')
  for (const v of Array.isArray(villkor) ? (villkor as readonly Villkor[]) : []) {
    if (typeof v?.falt !== 'string' || (v.iParam === undefined) === (v.lika === undefined)) {
      fel.push('frist: varje villkor ska ha falt och antingen iParam eller lika')
    }
  }
  rule.perioder.forEach((period: Period, index) => {
    const p = period.params
    const langdFel = kontrolleraLangd(p.langd, p.enhet)
    if (langdFel) fel.push(`period ${index + 1}: ${langdFel}`)
    const takFel = kontrolleraTak(p)
    if (takFel) fel.push(`period ${index + 1}: ${takFel}`)
    for (const v of Array.isArray(villkor) ? (villkor as readonly Villkor[]) : []) {
      if (v?.iParam !== undefined && !Array.isArray(p[v.iParam])) fel.push(`period ${index + 1}: param ${v.iParam} saknas`)
    }
  })
  return fel
}

export function utvardera(rule: Regel, fakta: Readonly<Record<string, unknown>>, params: Period['params'], at: Instant): Utfall {
  for (const v of villkorFor(rule)) {
    const varde = faktum(fakta, v.falt)
    if (v.iParam !== undefined) {
      const tillatna = params[v.iParam]
      if (!Array.isArray(tillatna) || !tillatna.includes(varde as Data)) return { status: 'not_applicable' }
    } else if (varde !== v.lika) {
      return { status: 'not_applicable' }
    }
  }
  const fristTill = beraknaFristMedTak(at, params, rule.helgflytt ?? 'ingen')
  return fristUtfall(fristTill, faktum(fakta, rule.utvardering.utford as string), faktum(fakta, rule.utvardering.kontroll as string))
}
