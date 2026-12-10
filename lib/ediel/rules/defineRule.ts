// Typer och defineRule för Ediel-regelregistret. Betrodd infrastruktur.
//
// Modell: en regel är data. En regelfil <kategori>/<ID>.ts innehåller bara
// `import { defineRule } from '../defineRule'` och
// `export default defineRule({...})` med literaler. Logiken ligger i granskade
// utvärderare i utvarderare/, som regeln väljer med `utvardering.typ`.
// Registerkontrollen underkänner allt annat i en regelfil.

import type { IsoDatum } from './tid'
import { utvarderare } from './utvarderare/index'

export type { Instant, IsoDatum, Tidpunkt } from './tid'

// Tillåtna värden finns både som typer och som frysta listor för validering vid körning.
// LUCKA: källan stöder inget val; en period med LUCKA måste ha läget manuell.
export const SAKERHETER = Object.freeze(['KÄLLA', 'HÄRLEDD', 'BESLUT', 'GRIDEX', 'LUCKA'] as const)
export type Sakerhet = (typeof SAKERHETER)[number]
export type Roll = 'DDQ' | 'DGI' | 'OMBUD'
export const RIKTNINGAR = Object.freeze(['skickar', 'tar_emot', 'bada'] as const)
export type Riktning = (typeof RIKTNINGAR)[number]
export const LAGEN = Object.freeze(['logg', 'aktiv', 'manuell'] as const)
export type Lage = (typeof LAGEN)[number]
export type VidFelTyp = 'ERC' | 'A903' | 'A904' | 'A905' | 'A902' | '531' | 'UCI' | 'IGNORE'
export const HELGFLYTTAR = Object.freeze(['sfs1930_173', 'ingen'] as const)
export type Helgflytt = (typeof HELGFLYTTAR)[number]
export type Familj = 'PRODAT' | 'UTILTS' | 'UTILTS_ERR' | 'APERAK' | 'CONTRL'
/** Kategori är också katalognamnet: lib/ediel/rules/<kategori>/<ID>.ts. */
export const KATEGORIER = Object.freeze(['kvittens', 'frist', 'falt', 'version', 'process', 'kodlista'] as const)
export type Kategori = (typeof KATEGORIER)[number]
export const STEG = Object.freeze(['mottagning', 'validering', 'kvittens', 'affarsbeslut', 'sandning', 'bevakning'] as const)
export type Steg = (typeof STEG)[number]

/** Värden som en regel får innehålla: bara data. */
export type Data = string | number | boolean | null | readonly Data[] | { readonly [key: string]: Data }

/** Källa med ordagrant citat. */
export type Kalla = {
  readonly dokument: string
  readonly avsnitt: string
  readonly citat: string
  /** Matrisradens `id` (kolumnen id i v54-exporten) som citatet är hämtat ur. */
  readonly matrisId?: string
  /** Matriskolumnen som citatet är hämtat ur; standard är kalla_citat. */
  readonly matrisFalt?: 'kalla_citat' | 'regel' | 'sakerhet_grund'
  /** Repo-relativ sökväg till dokumentet när källan inte är en matrisrad (t.ex. ägarbeslut i planen). */
  readonly fil?: string
}

/** En medveten avvikelse från en källa, med beslut och motivering. */
export type Avvikelse = {
  readonly vad: string
  readonly sakerhet: Sakerhet
  readonly beslut: string
  readonly motivering: string
  /** Källorna som avvikelsen gäller. */
  readonly kallor: readonly Kalla[]
}

export type Period<P = { readonly [key: string]: Data }> = {
  /** Första dagen (Stockholm) perioden gäller; null = ingen nedre gräns. */
  readonly giltigFran: IsoDatum | null
  /** Sista dagen (Stockholm, inklusive); null = tills vidare. */
  readonly giltigTill: IsoDatum | null
  readonly params: P
  readonly sakerhet: Sakerhet
  readonly kalla: Kalla
  readonly ovrigaKallor?: readonly Kalla[]
  readonly avvikelser?: readonly Avvikelse[]
  /** Matrisrader som belägger perioden: kolumnen `id` i v54-exporten (unik), inte `befintligt_id`. */
  readonly matrisId: readonly string[]
  readonly lage: Lage
}

export type RegelScope = {
  readonly familj: readonly Familj[]
  readonly meddelanden: readonly string[]
  readonly varianter?: readonly string[]
  readonly roller: readonly Roll[]
  readonly riktning: Riktning
}

export type VidFel = {
  readonly typ: VidFelTyp
  /** Kodvärdet, t.ex. '41' för ERC. Saknas för IGNORE. */
  readonly kod?: string
  readonly beskrivning: string
}

/** Vilken granskad utvärderare som kör regeln, och dess konfiguration som data. */
export type Utvardering = { readonly typ: string; readonly [key: string]: Data }

export type Utfall = {
  readonly status: 'pass' | 'fail' | 'pending' | 'not_applicable'
  readonly detalj?: Readonly<Record<string, string>>
}

export type Regel = {
  readonly id: string
  readonly namn: string
  readonly beskrivning: string
  readonly gor: string
  readonly kategori: Kategori
  readonly steg: Steg
  readonly scope: RegelScope
  readonly perioder: readonly Period[]
  readonly vidFel: VidFel
  readonly kraverBilateral?: boolean
  /** Krävs för regler med frister i dagar. */
  readonly helgflytt?: Helgflytt
  readonly utvardering: Utvardering
  /**
   * Alias med namnrymd: mp: (masterplanens ID), key:, err:, matris: (matrisradens id)
   * och befintligt: (matrisens befintligt_id). Ett alias kan peka på flera regler.
   */
  readonly alias?: readonly string[]
}

// Regler som skapats med defineRule. Generatorn och registerkontrollen frågar
// isDefinedRule i samma laddade modul som regelfilerna använder.
const DEFINIERADE = new WeakSet<object>()

const ID_MONSTER = /^[A-Z0-9][A-Z0-9-]*$/
const DAGENHETER = new Set(['kalenderdagar', 'arbetsdagar'])
const ALIAS_MONSTER = /^(mp|key|err|matris|befintligt):\S+$/

export function isDefinedRule(value: unknown): value is Regel {
  return typeof value === 'object' && value !== null && DEFINIERADE.has(value)
}

function iLista(lista: readonly string[], value: unknown): boolean {
  return typeof value === 'string' && lista.includes(value)
}

function tom(value: unknown): boolean {
  return typeof value !== 'string' || value.trim() === ''
}

function kallaSaknas(kalla: Kalla | undefined): boolean {
  return !kalla || tom(kalla.dokument) || tom(kalla.avsnitt) || tom(kalla.citat)
}

/** Strukturkontroll av en regel. Tom lista betyder att regeln är giltig. */
export function validateRule(rule: Regel): string[] {
  const id = typeof rule?.id === 'string' ? rule.id : '<saknar id>'
  const fel: string[] = []
  if (!ID_MONSTER.test(id) || id.startsWith('R-')) fel.push(`${id}: ogiltigt id`)
  if (tom(rule.namn)) fel.push(`${id}: namn saknas`)
  if (tom(rule.beskrivning)) fel.push(`${id}: beskrivning saknas`)
  if (tom(rule.gor)) fel.push(`${id}: gor saknas`)
  if (!iLista(KATEGORIER, rule.kategori)) fel.push(`${id}: okänd kategori ${String(rule.kategori)}`)
  if (!iLista(STEG, rule.steg)) fel.push(`${id}: okänt steg ${String(rule.steg)}`)
  if (rule.helgflytt !== undefined && !iLista(HELGFLYTTAR, rule.helgflytt)) fel.push(`${id}: okänd helgflytt ${String(rule.helgflytt)}`)
  if (rule.scope && !iLista(RIKTNINGAR, rule.scope.riktning)) fel.push(`${id}: okänd riktning ${String(rule.scope.riktning)}`)
  if (!rule.vidFel || tom(rule.vidFel.typ) || tom(rule.vidFel.beskrivning)) fel.push(`${id}: vidFel saknas`)
  if (!rule.scope?.familj?.length || !rule.scope.roller?.length || !rule.scope.meddelanden?.length) {
    fel.push(`${id}: scope saknar familj, meddelanden eller roller`)
  }
  if (rule.alias !== undefined) {
    if (!Array.isArray(rule.alias) || rule.alias.some((a) => typeof a !== 'string' || !ALIAS_MONSTER.test(a))) {
      fel.push(`${id}: alias ska ha en namnrymd (mp:, key:, err:, matris: eller befintligt:)`)
    } else if (new Set(rule.alias).size !== rule.alias.length) fel.push(`${id}: alias förekommer flera gånger`)
  }
  const perioder = rule.perioder ?? []
  if (perioder.length === 0) fel.push(`${id}: perioder saknas`)
  const utv = rule.utvardering ? utvarderare(rule.utvardering.typ) : null
  if (!utv) fel.push(`${id}: okänd utvärderare ${String(rule.utvardering?.typ)}`)
  else fel.push(...utv.validera(rule).map((text) => `${id}: ${text}`))
  perioder.forEach((period, index) => {
    const namn = `${id}: period ${index + 1}`
    const kallor = [period.kalla, ...(period.ovrigaKallor ?? []), ...(period.avvikelser ?? []).flatMap((a) => a.kallor)]
    if (kallor.some(kallaSaknas)) fel.push(`${namn} saknar källa`)
    if (!iLista(SAKERHETER, period.sakerhet)) fel.push(`${namn} har okänd säkerhet ${String(period.sakerhet)}`)
    if (!iLista(LAGEN, period.lage)) fel.push(`${namn} har okänt läge ${String(period.lage)}`)
    if (period.sakerhet === 'LUCKA' && period.lage !== 'manuell') fel.push(`${namn} har säkerheten LUCKA men inte läget manuell`)
    for (const avvikelse of period.avvikelser ?? []) {
      if (tom(avvikelse.vad) || tom(avvikelse.beslut) || tom(avvikelse.motivering)) fel.push(`${namn} har en ofullständig avvikelse`)
      if (!avvikelse.kallor?.length) fel.push(`${namn} har en avvikelse utan källor`)
      if (!iLista(SAKERHETER, avvikelse.sakerhet)) fel.push(`${namn} har en avvikelse med okänd säkerhet`)
    }
    if (kallor.some((k) => k && !k.matrisId && tom(k.fil))) fel.push(`${namn} har en källa utan matrisId eller fil`)
    if (!period.matrisId?.length) fel.push(`${namn} saknar matrisId`)
    if (period.giltigFran && period.giltigTill && period.giltigFran > period.giltigTill) {
      fel.push(`${namn} slutar före den börjar`)
    }
    const enhet = period.params?.enhet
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

/** Validerar och fryser en regel. `const` behåller literaltyperna för param(). */
export function defineRule<const R extends Regel>(def: R): R {
  const fel = validateRule(def)
  if (fel.length) throw new Error(`ediel_rule_invalid:${fel.join('; ')}`)
  const fryst = deepFreeze(def)
  DEFINIERADE.add(fryst)
  return fryst
}
