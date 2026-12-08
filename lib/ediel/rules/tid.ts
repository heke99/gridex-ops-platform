// Tidpunkter för Ediel-regelregistret. Betrodd infrastruktur: all Date-hantering
// i registret går genom den här filen. Regelfiler är data och ser aldrig Date.

import { dateObjectTimeMs, stockholmDateForInstant } from '@/lib/time/stockholm'

export type IsoDatum = `${number}-${number}-${number}`

declare const INSTANT: unique symbol
/** En tidpunkt som infrastrukturen har validerat. Skapas bara av `instant()`. */
export type Instant = { readonly epochMs: number; readonly iso: string; readonly [INSTANT]: true }
/** Tidpunkt i fakta: zonad ISO 8601-sträng eller Instant. */
export type Tidpunkt = string | Instant

// ISO 8601 med uttrycklig zon (Z eller ±hh:mm) och 1–6 decimaler (PostgREST ger mikrosekunder).
// Tider utan zon tolkas annars i värdens tidszon och avvisas därför.
const ISO_TIDPUNKT =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(?:Z|([+-])(\d{2}):(\d{2}))$/
const DAGAR_I_MANAD = Object.freeze([31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31])
// Tillåten zonförskjutning: −12:00 till +14:00.
const MINSTA_ZON_MINUTER = -12 * 60
const STORSTA_ZON_MINUTER = 14 * 60
const INSTANTER = new WeakSet<object>()

function ogiltig(value: unknown): never {
  throw new Error(`ediel_rule_invalid_instant:${typeof value === 'string' ? value : typeof value}`)
}

function dagarIManad(ar: number, manad: number): number {
  const skottar = (ar % 4 === 0 && ar % 100 !== 0) || ar % 400 === 0
  return manad === 2 && skottar ? 29 : (DAGAR_I_MANAD.at(manad - 1) ?? 0)
}

export function isInstant(value: unknown): value is Instant {
  return typeof value === 'object' && value !== null && INSTANTER.has(value)
}

/** Kastar om värdet inte är en Instant som instant() har skapat. */
export function assertInstant(value: unknown): Instant {
  if (!isInstant(value)) return ogiltig(value)
  return value
}

/**
 * Tolkar en tidpunkt strikt. Godtar Instant, äkta och giltiga Date-instanser
 * och zonade ISO 8601-strängar med giltigt datum och klockslag (timme högst 23,
 * minut och sekund högst 59, zon −12:00 till +14:00). Allt annat ger
 * ediel_rule_invalid_instant.
 */
export function toInstant(value: unknown): Date {
  if (isInstant(value)) return new Date(value.epochMs)
  if (typeof value === 'object' && value !== null) {
    // Bara äkta Date-instanser: Date.prototype.getTime kastar för allt annat.
    const time = dateObjectTimeMs(value)
    if (time === null) return ogiltig(value)
    return new Date(time)
  }
  if (typeof value !== 'string') return ogiltig(value)
  const m = ISO_TIDPUNKT.exec(value)
  if (!m) return ogiltig(value)
  const [ar, manad, dag, timme, minut] = [m[1], m[2], m[3], m[4], m[5]].map(Number)
  const sekund = Number(m[6] ?? '0')
  const zonTimme = Number(m[9] ?? '0')
  const zonMinut = Number(m[10] ?? '0')
  const zon = (m[8] === '-' ? -1 : 1) * (zonTimme * 60 + zonMinut)
  if (manad < 1 || manad > 12 || dag < 1 || dag > dagarIManad(ar, manad)) return ogiltig(value)
  if (timme > 23 || minut > 59 || sekund > 59 || zonMinut > 59) return ogiltig(value)
  if (zon < MINSTA_ZON_MINUTER || zon > STORSTA_ZON_MINUTER) return ogiltig(value)
  // Millisekunder är Date-precisionen; mikrosekunder trunkeras.
  const ms = (m[7] ?? '').padEnd(3, '0').slice(0, 3)
  const zonText = m[8] ? `${m[8]}${m[9]}:${m[10]}` : 'Z'
  const instantDate = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] ?? '00'}.${ms}${zonText}`)
  if (!Number.isFinite(instantDate.getTime())) return ogiltig(value)
  return instantDate
}

/** Validerar en tidpunkt (se toInstant) och ger en fryst Instant. */
export function instant(value: unknown): Instant {
  const date = toInstant(value)
  const result = Object.freeze({ epochMs: date.getTime(), iso: date.toISOString() }) as Instant
  INSTANTER.add(result)
  return result
}

/**
 * Kalenderdatumet i Stockholm för en tidpunkt. Strikt: går via toInstant, så en
 * zonlös sträng ger ediel_rule_invalid_instant i stället för värdens tidszon.
 */
export function stockholmDatum(value: unknown): IsoDatum {
  return stockholmDateForInstant(toInstant(value)) as IsoDatum
}
