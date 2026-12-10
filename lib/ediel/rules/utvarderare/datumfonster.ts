// Utvärderaren `datumfonster`: avgör om ett datum ligger i ett fönster som räknas
// från ett referensdatum (till exempel dagens datum vid sändning). Betrodd
// infrastruktur; regler väljer den som data:
//
//   utvardering: {
//     typ: 'datumfonster',
//     datum: '<faktafält med datumet som prövas (ÅÅÅÅ-MM-DD)>',
//     referens: '<faktafält med referensdatumet (ÅÅÅÅ-MM-DD)>',
//   }
//   params per period: { fran: Grans | null, till: Grans | null, ... }
//   Grans = { antal: heltal (negativt = bakåt), enhet: 'kalenderdagar' | 'manader' | 'ar' }
//
// Fönstret är [referens + fran, referens + till], båda gränserna inklusive. null
// betyder att gränsen saknas. Månader och år räknas på kalendern; finns inte dagen
// i målmånaden blir det månadens sista dag. Ingen helgflytt: datumen är kalenderdatum.
//
// Ren: ingen klocka och ingen I/O. Fakta är kopierade och frysta av registret.

import { addCalendarDays, strictIsoDate } from '@/lib/time/stockholm'
import type { Period, Regel, Utfall } from '../defineRule'

export type FonsterEnhet = 'kalenderdagar' | 'manader' | 'ar'
export type Grans = { readonly antal: number; readonly enhet: FonsterEnhet }

// Övre gräns för |antal| per enhet (ungefär tio år). Större värden är fel i regeln.
const MAX_ANTAL: Readonly<Record<FonsterEnhet, number>> = Object.freeze({ kalenderdagar: 3_700, manader: 120, ar: 10 })
const ENHETER: readonly string[] = Object.freeze(Object.keys(MAX_ANTAL))

function kontrolleraGrans(namn: string, grans: unknown): string | null {
  if (grans === null) return null
  if (typeof grans !== 'object' || Array.isArray(grans)) return `${namn} ska vara null eller { antal, enhet }`
  const { antal, enhet } = grans as { antal?: unknown; enhet?: unknown }
  const nycklar = Object.keys(grans as object).filter((key) => key !== 'antal' && key !== 'enhet')
  if (nycklar.length) return `${namn} har okända nycklar (${nycklar.join(', ')})`
  if (typeof enhet !== 'string' || !ENHETER.includes(enhet)) return `${namn}: okänd enhet ${String(enhet)}`
  const max = MAX_ANTAL[enhet as FonsterEnhet]
  if (!Number.isInteger(antal) || Math.abs(antal as number) > max) return `${namn}: antal ska vara ett heltal mellan -${max} och ${max}`
  return null
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function addManader(datum: string, manader: number): string {
  const [year, month, day] = strictIsoDate(datum, 'datumfonster').split('-').map(Number)
  const index = year * 12 + (month - 1) + manader
  const malAr = Math.floor(index / 12)
  const malManad = (((index % 12) + 12) % 12) + 1
  const malDag = Math.min(day, daysInMonth(malAr, malManad))
  return `${String(malAr).padStart(4, '0')}-${String(malManad).padStart(2, '0')}-${String(malDag).padStart(2, '0')}`
}

/** referens + grans som kalenderdatum. */
export function flyttaDatum(referens: string, grans: Grans): string {
  const fel = kontrolleraGrans('grans', grans)
  if (fel) throw new Error(`ediel_rule_invalid_window:${fel}`)
  const datum = strictIsoDate(referens, 'datumfonster')
  if (grans.enhet === 'kalenderdagar') return addCalendarDays(datum, grans.antal)
  return addManader(datum, grans.enhet === 'ar' ? grans.antal * 12 : grans.antal)
}

/** Fönstrets gränser för ett referensdatum (inklusive). null = gränsen saknas. */
export function fonster(referens: string, params: Period['params']): { tidigast: string | null; senast: string | null } {
  const fran = params.fran as Grans | null
  const till = params.till as Grans | null
  return {
    tidigast: fran === null ? null : flyttaDatum(referens, fran),
    senast: till === null ? null : flyttaDatum(referens, till),
  }
}

/** Läser ett faktafält bara om det är fältets eget värde (aldrig via prototypen). */
function faktum(fakta: Readonly<Record<string, unknown>>, falt: string): unknown {
  return Object.hasOwn(fakta, falt) ? fakta[falt] : undefined
}

export function validera(rule: Regel): string[] {
  const fel: string[] = []
  const u = rule.utvardering
  if (typeof u.datum !== 'string' || typeof u.referens !== 'string') fel.push('datumfonster kräver datum och referens')
  const nycklar = Object.keys(u).filter((key) => !['typ', 'datum', 'referens'].includes(key))
  if (nycklar.length) fel.push(`datumfonster tar inga andra inställningar (${nycklar.join(', ')})`)
  rule.perioder.forEach((period, index) => {
    const p = period.params
    if (!Object.hasOwn(p, 'fran') || !Object.hasOwn(p, 'till')) {
      fel.push(`period ${index + 1}: fran och till ska anges (null om gränsen saknas)`)
      return
    }
    if (p.fran === null && p.till === null) fel.push(`period ${index + 1}: fönstret saknar båda gränserna`)
    for (const namn of ['fran', 'till'] as const) {
      const granFel = kontrolleraGrans(namn, p[namn])
      if (granFel) fel.push(`period ${index + 1}: ${granFel}`)
    }
  })
  return fel
}

/** pass om datumet ligger i fönstret, fail om utanför, pending om datum eller referens saknas. */
export function utvardera(rule: Regel, fakta: Readonly<Record<string, unknown>>, params: Period['params']): Utfall {
  const datum = faktum(fakta, rule.utvardering.datum as string)
  const referens = faktum(fakta, rule.utvardering.referens as string)
  if (typeof referens !== 'string' || typeof datum !== 'string') return { status: 'pending' }
  const { tidigast, senast } = fonster(referens, params)
  const provat = strictIsoDate(datum, 'datumfonster')
  const detalj: Record<string, string> = {}
  if (tidigast !== null) detalj.tidigast = tidigast
  if (senast !== null) detalj.senast = senast
  const inom = (tidigast === null || provat >= tidigast) && (senast === null || provat <= senast)
  return { status: inom ? 'pass' : 'fail', detalj: Object.freeze(detalj) }
}
