// Typer och defineRule för Ediel-regelregistret. Betrodd infrastruktur.
//
// Två nivåer:
// - Infrastruktur (defineRule.ts, registry.ts, fristberakning.ts, calendar/*,
//   generated/*) sköter all Date-hantering och granskas som vanlig kod.
// - Regelfiler (<kategori>/<ID>.ts) ser aldrig Date. De får tidpunkter som
//   Instant och importerar bara från infrastrukturen. Registerkontrollen
//   upprätthåller detta med en strikt AST-analys.

import { dateObjectTimeMs, stockholmDateForInstant } from '@/lib/time/stockholm'

export type IsoDatum = `${number}-${number}-${number}`

declare const INSTANT: unique symbol
/** En tidpunkt som infrastrukturen har validerat. Skapas bara av `instant()`. */
export type Instant = { readonly epochMs: number; readonly iso: string; readonly [INSTANT]: true }
/** Tidpunkt som en regel kan få i sina fakta: zonad ISO 8601-sträng eller Instant. */
export type Tidpunkt = string | Instant
export type Sakerhet = 'KÄLLA' | 'HÄRLEDD' | 'BESLUT' | 'GRIDEX'
export type Roll = 'DDQ' | 'DGI' | 'OMBUD'
export type Riktning = 'skickar' | 'tar_emot' | 'bada'
export type Lage = 'logg' | 'aktiv' | 'manuell'
export type VidFelTyp = 'ERC' | 'A903' | 'A904' | 'A905' | 'A902' | '531' | 'UCI' | 'IGNORE'
export type Helgflytt = 'sfs1930_173' | 'ingen'
export type Familj = 'PRODAT' | 'UTILTS' | 'UTILTS_ERR' | 'APERAK' | 'CONTRL'
/** Kategori är också katalognamnet: lib/ediel/rules/<kategori>/<ID>.ts. */
export const KATEGORIER = ['kvittens', 'frist', 'falt', 'version', 'process', 'kodlista'] as const
export type Kategori = (typeof KATEGORIER)[number]
export const STEG = ['mottagning', 'validering', 'kvittens', 'affarsbeslut', 'sandning', 'bevakning'] as const
export type Steg = (typeof STEG)[number]

/** Källa med ordagrant citat. */
export type Kalla = {
  dokument: string
  avsnitt: string
  citat: string
  /** Matrisradens `id` (kolumnen id i v54-exporten) som citatet är hämtat ur. */
  matrisId?: string
  /** Matriskolumnen som citatet är hämtat ur; standard är kalla_citat. */
  matrisFalt?: 'kalla_citat' | 'regel'
  /** Repo-relativ sökväg till dokumentet när källan inte är en matrisrad (t.ex. ägarbeslut i planen). */
  fil?: string
}

/** En medveten avvikelse från en källa, med beslut och motivering. */
export type Avvikelse = {
  vad: string
  sakerhet: Sakerhet
  beslut: string
  motivering: string
  /** Källorna som avvikelsen gäller. */
  kallor: readonly Kalla[]
}

export type Period<P> = {
  /** Första dagen (Stockholm) perioden gäller; null = ingen nedre gräns. */
  giltigFran: IsoDatum | null
  /** Sista dagen (Stockholm, inklusive); null = tills vidare. */
  giltigTill: IsoDatum | null
  params: Readonly<P>
  sakerhet: Sakerhet
  kalla: Kalla
  ovrigaKallor?: readonly Kalla[]
  avvikelser?: readonly Avvikelse[]
  /** Matrisrader som belägger perioden: kolumnen `id` i v54-exporten (unik), inte `befintligt_id`. */
  matrisId: readonly string[]
  lage: Lage
}

export type RegelScope = {
  familj: readonly Familj[]
  meddelanden: readonly string[]
  varianter?: readonly string[]
  roller: readonly Roll[]
  riktning: Riktning
}

export type VidFel = {
  typ: VidFelTyp
  /** Kodvärdet, t.ex. '41' för ERC. Saknas för IGNORE. */
  kod?: string
  beskrivning: string
}

export type Utfall<D = unknown> = {
  status: 'pass' | 'fail' | 'pending' | 'not_applicable'
  detalj?: D
}

export type RegelDef<I extends string = string, P = unknown, F = never, D = unknown> = {
  id: I
  namn: string
  beskrivning: string
  gor: string
  kategori: Kategori
  steg: Steg
  scope: RegelScope
  perioder: readonly Period<P>[]
  vidFel: VidFel
  kraverBilateral?: boolean
  /** Krävs för regler med frister i dagar. */
  helgflytt?: Helgflytt
  /** Ren funktion: samma indata ger samma utfall, ingen I/O och ingen klocka. */
  evaluate: (fakta: F, params: Readonly<P>, at: Instant) => Utfall<D>
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyRegel = RegelDef<string, any, any, any>

// Regler som skapats med defineRule. Generatorn och registerkontrollen frågar
// isDefinedRule i samma laddade modul som regelfilerna använder.
const DEFINIERADE = new Set<object>()

const ID_MONSTER = /^[A-Z0-9][A-Z0-9-]*$/
const DAGENHETER = new Set(['kalenderdagar', 'arbetsdagar'])
// ISO 8601 med uttrycklig zon (Z eller ±hh:mm) och 1–6 decimaler (PostgREST ger mikrosekunder).
// Tider utan zon tolkas annars i värdens tidszon och avvisas därför.
const ISO_TIDPUNKT =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(?:Z|([+-])(\d{2}):(\d{2}))$/
const DAGAR_I_MANAD = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
// Tillåten zonförskjutning: −12:00 till +14:00.
const MINSTA_ZON_MINUTER = -12 * 60
const STORSTA_ZON_MINUTER = 14 * 60

function ogiltig(value: unknown): never {
  throw new Error(`ediel_rule_invalid_instant:${typeof value === 'string' ? value : typeof value}`)
}

function dagarIManad(ar: number, manad: number): number {
  const skottar = (ar % 4 === 0 && ar % 100 !== 0) || ar % 400 === 0
  return manad === 2 && skottar ? 29 : (DAGAR_I_MANAD.at(manad - 1) ?? 0)
}

/**
 * Tolkar en tidpunkt strikt. Godtar bara giltiga Date-instanser och zonade
 * ISO 8601-strängar med giltigt datum och klockslag (timme högst 23, minut och
 * sekund högst 59). Allt annat ger ediel_rule_invalid_instant.
 */
export function toInstant(value: unknown): Date {
  if (typeof value === 'object' && value !== null && INSTANTER.has(value)) {
    return new Date((value as Instant).epochMs)
  }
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
  const normaliserad = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] ?? '00'}.${ms}${zonText}`
  const instant = new Date(normaliserad)
  if (!Number.isFinite(instant.getTime())) return ogiltig(value)
  return instant
}

const INSTANTER = new WeakSet<object>()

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

export function isDefinedRule(value: unknown): value is AnyRegel {
  return typeof value === 'object' && value !== null && DEFINIERADE.has(value)
}

function tom(value: unknown): boolean {
  return typeof value !== 'string' || value.trim() === ''
}

function kallaSaknas(kalla: Kalla | undefined): boolean {
  return !kalla || tom(kalla.dokument) || tom(kalla.avsnitt) || tom(kalla.citat)
}

/** Strukturkontroll av en regel. Tom lista betyder att regeln är giltig. */
export function validateRule(rule: AnyRegel): string[] {
  const id = typeof rule?.id === 'string' ? rule.id : '<saknar id>'
  const fel: string[] = []
  if (!ID_MONSTER.test(id) || id.startsWith('R-')) fel.push(`${id}: ogiltigt id`)
  if (tom(rule.namn)) fel.push(`${id}: namn saknas`)
  if (tom(rule.beskrivning)) fel.push(`${id}: beskrivning saknas`)
  if (tom(rule.gor)) fel.push(`${id}: gor saknas`)
  if (!(KATEGORIER as readonly string[]).includes(rule.kategori)) fel.push(`${id}: okänd kategori ${String(rule.kategori)}`)
  if (!(STEG as readonly string[]).includes(rule.steg)) fel.push(`${id}: okänt steg ${String(rule.steg)}`)
  if (typeof rule.evaluate !== 'function') fel.push(`${id}: evaluate saknas`)
  if (!rule.vidFel || tom(rule.vidFel.typ) || tom(rule.vidFel.beskrivning)) fel.push(`${id}: vidFel saknas`)
  if (!rule.scope?.familj?.length || !rule.scope.roller?.length || !rule.scope.meddelanden?.length) {
    fel.push(`${id}: scope saknar familj, meddelanden eller roller`)
  }
  const perioder = rule.perioder ?? []
  if (perioder.length === 0) fel.push(`${id}: perioder saknas`)
  perioder.forEach((period, index) => {
    const namn = `${id}: period ${index + 1}`
    const kallor = [period.kalla, ...(period.ovrigaKallor ?? []), ...(period.avvikelser ?? []).flatMap((a) => a.kallor)]
    if (kallor.some(kallaSaknas)) fel.push(`${namn} saknar källa`)
    for (const avvikelse of period.avvikelser ?? []) {
      if (tom(avvikelse.vad) || tom(avvikelse.beslut) || tom(avvikelse.motivering)) fel.push(`${namn} har en ofullständig avvikelse`)
      if (!avvikelse.kallor?.length) fel.push(`${namn} har en avvikelse utan källor`)
    }
    if (kallor.some((k) => k && !k.matrisId && tom(k.fil))) fel.push(`${namn} har en källa utan matrisId eller fil`)
    if (!period.matrisId?.length) fel.push(`${namn} saknar matrisId`)
    if (period.giltigFran && period.giltigTill && period.giltigFran > period.giltigTill) {
      fel.push(`${namn} slutar före den börjar`)
    }
    const enhet = (period.params as { enhet?: unknown } | null)?.enhet
    if (typeof enhet === 'string' && DAGENHETER.has(enhet) && !rule.helgflytt) {
      fel.push(`${namn} har frist i dagar men regeln anger inte helgflytt`)
    }
    const foregaende = index > 0 ? perioder.at(index - 1) : undefined
    if (foregaende) {
      const slut = foregaende.giltigTill
      if (slut === null || period.giltigFran === null || period.giltigFran <= slut) {
        fel.push(`${id}: period ${index} och ${index + 1} överlappar eller är osorterade`)
      }
    }
  })
  return fel
}

function deepFreeze<T>(value: T, besokta = new Set<object>()): T {
  if (value && typeof value === 'object' && !besokta.has(value)) {
    besokta.add(value)
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child, besokta)
  }
  return value
}

export function defineRule<I extends string, P, F = never, D = unknown>(
  def: RegelDef<I, P, F, D>,
): Readonly<RegelDef<I, P, F, D>> {
  const fel = validateRule(def)
  if (fel.length) throw new Error(`ediel_rule_invalid:${fel.join('; ')}`)
  const fryst = deepFreeze(def)
  DEFINIERADE.add(fryst)
  return fryst
}
