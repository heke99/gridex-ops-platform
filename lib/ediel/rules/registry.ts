// Ediel-regelregistret: enda läsvägen till regler, perioder och parametrar.
// Registret tar alltid emot en uttrycklig tidpunkt (`at`) och läser aldrig klockan.
// Perioden väljs efter kalenderdatumet i Stockholm för `at`.

import type { Familj, Kalla, Period, Regel, Riktning, Roll, Steg, Utfall, VidFel } from './defineRule'
import { ALL_RULES, EDIEL_RULE_EDITION_DATA_HASH, EDIEL_RULE_EDITION_HASH } from './index.generated'
import { instant, isInstant, stockholmDatum, type Instant, type IsoDatum } from './tid'
import { utvarderare } from './utvarderare/index'

type Regler = (typeof ALL_RULES)[number]
export type RuleId = Regler['id']
type RegelAv<I extends RuleId> = Extract<Regler, { id: I }>
export type ParamsAv<I extends RuleId> = RegelAv<I>['perioder'][number]['params']
type Tidpunkt = Date | string | Instant
/** Fakta till en regel. Kopieras och fryses innan utvärderaren anropas. */
export type Fakta = Readonly<Record<string, unknown>>

export type RegelResultat = {
  readonly ruleId: string
  readonly editionHash: string
  readonly at: string
  readonly datum: IsoDatum
  readonly utfall: Utfall
  readonly period: Pick<Period, 'giltigFran' | 'giltigTill' | 'sakerhet' | 'lage' | 'matrisId'>
  readonly vidFel: VidFel
}

export type ScopeFilter = {
  familj?: Familj
  meddelande?: string
  variant?: string
  roll?: Roll
  riktning?: Exclude<Riktning, 'bada'>
}

const byId = (a: Regel, b: Regel) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
// Interna strukturer: frysta och aldrig utlämnade (Map lämnas inte ut, listor kopieras).
const SORTERADE: readonly Regel[] = Object.freeze([...(ALL_RULES as readonly Regel[])].sort(byId))
const REGLER: ReadonlyMap<string, Regel> = new Map(SORTERADE.map((rule) => [rule.id, rule]))
const PER_STEG: ReadonlyMap<Steg, readonly Regel[]> = new Map(
  [...new Set(SORTERADE.map((rule) => rule.steg))].map((steg) => [
    steg,
    Object.freeze(SORTERADE.filter((rule) => rule.steg === steg)),
  ]),
)

/** Utgåvans hash: sha256 över regler, perioder och regelkällkod. Sparas med varje beslut. */
export function editionHash(): string {
  return EDIEL_RULE_EDITION_HASH
}

/**
 * Datahash: sha256 över det som publiceras till SQL (regel-id, kategori, steg, scope,
 * helgflytt, utvardering, vidFel, kraverBilateral,
 * perioder och parametrar). Beredskapen jämför den med databasens utgåva.
 */
export function editionDataHash(): string {
  return EDIEL_RULE_EDITION_DATA_HASH
}

export function allRuleIds(): readonly RuleId[] {
  return SORTERADE.map((rule) => rule.id as RuleId)
}

export function getRule<I extends RuleId>(id: I): RegelAv<I> {
  const rule = REGLER.get(id)
  if (!rule) throw new Error(`ediel_rule_unknown:${id}`)
  return rule as RegelAv<I>
}

function periodFor(perioder: readonly Period[], datum: IsoDatum): Period | null {
  return (
    perioder.find(
      (period) =>
        (period.giltigFran === null || period.giltigFran <= datum) &&
        (period.giltigTill === null || datum <= period.giltigTill),
    ) ?? null
  )
}

/** Perioden som gäller vid `at`. Fail closed: fel om ingen period gäller. */
export function periodAt(id: RuleId, at: Tidpunkt): Period {
  const datum = stockholmDatum(at)
  const period = periodFor((getRule(id) as Regel).perioder, datum)
  if (!period) throw new Error(`ediel_rule_not_valid:${id}:${datum}`)
  return period
}

export function param<I extends RuleId, K extends keyof ParamsAv<I>>(id: I, key: K, at: Tidpunkt): ParamsAv<I>[K] {
  const params = periodAt(id, at).params as ParamsAv<I>
  const traff = Object.entries(params as object).find(([namn]) => namn === key)
  if (!traff) throw new Error(`ediel_rule_param_unknown:${id}:${String(key)}`)
  return traff[1] as ParamsAv<I>[K]
}

function matchar(rule: Regel, scope: ScopeFilter): boolean {
  const s = rule.scope
  if (scope.familj && !s.familj.includes(scope.familj)) return false
  if (scope.meddelande && !s.meddelanden.includes(scope.meddelande)) return false
  if (scope.variant && s.varianter && !s.varianter.includes(scope.variant)) return false
  if (scope.roll && !s.roller.includes(scope.roll)) return false
  if (scope.riktning && s.riktning !== 'bada' && s.riktning !== scope.riktning) return false
  return true
}

/** Regler för ett steg och scope som har en giltig period vid `at`, sorterade efter id. */
export function rulesForStage(steg: Steg, scope: ScopeFilter, at: Tidpunkt): readonly Regel[] {
  const datum = stockholmDatum(at)
  return (PER_STEG.get(steg) ?? []).filter((rule) => matchar(rule, scope) && periodFor(rule.perioder, datum) !== null)
}

/**
 * Kopierar fakta till frysta data. Date blir Instant, Instant behålls, och
 * vanliga objekt och listor kopieras djupt. Funktioner och andra objekt avvisas.
 */
function kopieraFakta(value: unknown, id: string): unknown {
  if (value === null || ['string', 'number', 'boolean', 'undefined'].includes(typeof value)) return value
  if (isInstant(value)) return value
  if (Object.prototype.toString.call(value) === '[object Date]') return instant(value)
  if (Array.isArray(value)) return Object.freeze(value.map((item) => kopieraFakta(item, id)))
  if (typeof value === 'object') {
    const proto = Object.getPrototypeOf(value)
    if (proto === Object.prototype || proto === null) {
      return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, item]) => [key, kopieraFakta(item, id)])))
    }
  }
  throw new Error(`ediel_rule_invalid_facts:${id}`)
}

export function evaluateRule(id: RuleId, fakta: Fakta, at: Tidpunkt): RegelResultat {
  const rule = getRule(id) as Regel
  if (fakta === null || typeof fakta !== 'object' || Array.isArray(fakta)) throw new Error(`ediel_rule_invalid_facts:${id}`)
  const kopia = kopieraFakta(fakta, id) as Fakta
  const tid = instant(at)
  const period = periodAt(id, tid)
  const utv = utvarderare(rule.utvardering.typ)
  if (!utv) throw new Error(`ediel_rule_unknown_evaluator:${id}:${rule.utvardering.typ}`)
  const utfall = Object.freeze(utv.utvardera(rule, kopia, period.params, tid))
  return {
    ruleId: rule.id,
    editionHash: EDIEL_RULE_EDITION_HASH,
    at: tid.iso,
    datum: stockholmDatum(tid),
    utfall,
    period: Object.freeze({
      giltigFran: period.giltigFran,
      giltigTill: period.giltigTill,
      sakerhet: period.sakerhet,
      lage: period.lage,
      matrisId: period.matrisId,
    }),
    vidFel: rule.vidFel,
  }
}

const RIKTNING = new Map<Riktning, string>([
  ['skickar', 'när Gridex skickar'],
  ['tar_emot', 'när Gridex tar emot'],
  ['bada', 'både när Gridex skickar och tar emot'],
])

const LAGE = new Map<Period['lage'], string>([
  ['logg', 'logg (utfallet loggas men styr inget)'],
  ['aktiv', 'aktiv (utfallet styr behandlingen)'],
  ['manuell', 'manuell (utfallet går till manuell hantering)'],
])

const HELGFLYTT_SFS =
  'sista dagen flyttas enligt lag (1930:173) 2 § till nästa vardag när den är lördag, söndag, allmän helgdag, midsommarafton, julafton eller nyårsafton'

function intervall(period: Period): string {
  const fran = period.giltigFran ? `från och med ${period.giltigFran}` : 'utan startdatum'
  const till = period.giltigTill ? `till och med ${period.giltigTill}` : 'tills vidare'
  return `${fran} ${till}`
}

function parametrar(params: unknown): string {
  return Object.entries(params as Record<string, unknown>)
    .map(([key, value]) => `${key} = ${Array.isArray(value) ? value.join(', ') : String(value)}`)
    .join('; ')
}

function kalla(k: Kalla): string {
  return `${k.dokument} (avsnitt: ${k.avsnitt}${k.matrisId ? `; matrisrad ${k.matrisId}` : ''}). Citat: ${k.citat}`
}

function helgflyttFor(rule: Regel, period: Period): string {
  const enhet = (period.params as { enhet?: unknown } | null)?.enhet
  const dagar = enhet === 'kalenderdagar' || enhet === 'arbetsdagar'
  return rule.helgflytt === 'sfs1930_173' && dagar ? HELGFLYTT_SFS : 'ingen (löpande tid)'
}

/**
 * Svensk, läsbar förklaring av regeln vid `at`. Kastar för okänt id och för en
 * ogiltig tidpunkt. Ett datum utan giltig period ger en förklaring, inte ett fel.
 */
export function explainRule(id: RuleId, at: Tidpunkt): string {
  const rule = getRule(id) as Regel
  const datum = stockholmDatum(at)
  const period = periodFor(rule.perioder, datum)
  const s = rule.scope
  const rader = [
    `Regel ${rule.id}: ${rule.namn}`,
    `Vad regeln är: ${rule.beskrivning}`,
    `Vad den gör: ${rule.gor}`,
    `Omfattning: ${s.meddelanden.join(', ')}${s.varianter ? ` (varianter ${s.varianter.join(', ')})` : ''}; roller ${s.roller.join(', ')}; ${RIKTNING.get(s.riktning)}; steg ${rule.steg}; kategori ${rule.kategori}.`,
  ]
  if (period) {
    rader.push(
      `När den gäller ${datum}: perioden ${intervall(period)}, läge ${LAGE.get(period.lage)}, säkerhet ${period.sakerhet}.`,
      `Parametrar: ${parametrar(period.params)}.`,
      `Helgflytt: ${helgflyttFor(rule, period)}.`,
      `Källa: ${kalla(period.kalla)}`,
      ...(period.ovrigaKallor ?? []).map((k) => `Övrig källa: ${kalla(k)}`),
      ...(period.avvikelser ?? []).map(
        (a) =>
          `Medveten avvikelse (${a.sakerhet}): ${a.vad} Beslut: ${a.beslut} Motivering: ${a.motivering}` +
          ` Källor: ${a.kallor.map((k) => k.matrisId ?? k.dokument).join(', ')}.`,
      ),
      `Matris-ID: ${period.matrisId.join(', ')}.`,
    )
  } else {
    rader.push(`När den gäller ${datum}: ingen period gäller detta datum, så regeln kan inte tillämpas (fail closed).`)
  }
  rader.push(
    `Vid fel: ${rule.vidFel.typ}${rule.vidFel.kod ? ` ${rule.vidFel.kod}` : ''}. ${rule.vidFel.beskrivning}`,
    `Alla perioder: ${rule.perioder.map((p) => `${intervall(p)} (${p.sakerhet}, ${parametrar(p.params)})`).join(' | ')}.`,
  )
  if (rule.kraverBilateral) rader.push('Kräver bilateral överenskommelse med motparten.')
  rader.push(`Utgåva: ${EDIEL_RULE_EDITION_HASH}.`)
  return rader.join('\n')
}
