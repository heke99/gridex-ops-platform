// Ediel-regelregistret: enda läsvägen till regler, perioder och parametrar.
// Registret tar alltid emot en uttrycklig tidpunkt (`at`) och läser aldrig klockan.
// Perioden väljs efter kalenderdatumet i Stockholm för `at`.
//
// Två slags regler: handskrivna (<kategori>/<ID>.ts, ALL_RULES) och genererade ur
// regelmatrisen (generated/*.json, scripts/generate-ediel-rules.cjs). De genererade
// importeras inte: de läses lat från filsystemet (generatedFs.ts), en fil i taget,
// första gången en regel i filen behövs, och valideras och fryses då. Vid ID-krock
// gäller den handskrivna regeln (krocken står i EDIEL_RULE_ID_COLLISIONS).

import { validateRule, type Familj, type Kategori, type Kalla, type Period, type Regel, type Riktning, type Roll, type Steg, type Utfall, type VidFel } from './defineRule'
import { expandera, INDEX_SCHEMA, KOMPAKT_SCHEMA, type GenereradIndex, type KompaktFil } from './generatedFormat'
import { lasGenereradJson } from './generatedFs'
import {
  ALL_RULES,
  EDIEL_RULE_EDITION_DATA_HASH,
  EDIEL_RULE_EDITION_HASH,
  EDIEL_RULE_FULL_DATA_HASH,
  EDIEL_RULE_GENERATED_DATA_HASH,
  EDIEL_RULE_ID_COLLISIONS,
} from './index.generated'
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

export type Ursprung = 'handskriven' | 'genererad'

export type ScopeFilter = {
  familj?: Familj
  meddelande?: string
  variant?: string
  roll?: Roll
  riktning?: Exclude<Riktning, 'bada'>
  /** Bara handskrivna eller bara genererade regler. Utan filter: båda. */
  ursprung?: Ursprung
  /** Bara regler i en kategori. De genererade filerna i andra kategorier läses då inte. */
  kategori?: Kategori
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

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child)
  }
  return value
}

type Index = {
  readonly data: GenereradIndex
  /** id → filens plats i data.filer (utan id som krockar med en handskriven regel) */
  readonly filFor: ReadonlyMap<string, number>
  readonly sorterade: readonly string[]
}

let INDEX: Index | null = null
const FILER = new Map<number, ReadonlyMap<string, Regel>>()
let ALIAS: ReadonlyMap<string, readonly string[]> | null = null

/** generated/index.json, läst en gång. Fail closed om den inte hör till koden (EDIEL_RULE_GENERATED_DATA_HASH). */
function index(): Index {
  if (INDEX) return INDEX
  const data = lasGenereradJson('index.json') as GenereradIndex
  if (data?.schema !== INDEX_SCHEMA || !Array.isArray(data.filer)) throw new Error('ediel_rule_generated_invalid:index.json')
  if (data.generatedDataHash !== EDIEL_RULE_GENERATED_DATA_HASH) {
    throw new Error(`ediel_rule_generated_mismatch:${String(data.generatedDataHash)}≠${EDIEL_RULE_GENERATED_DATA_HASH}`)
  }
  const filFor = new Map<string, number>()
  data.filer.forEach((fil, plats) => {
    for (const id of fil.ids) {
      if (REGLER.has(id)) continue // handskriven regel gäller (EDIEL_RULE_ID_COLLISIONS)
      if (filFor.has(id)) throw new Error(`ediel_rule_duplicate:${id}`)
      filFor.set(id, plats)
    }
  })
  INDEX = { data, filFor, sorterade: Object.freeze([...filFor.keys()].sort()) }
  return INDEX
}

/** Läser, expanderar, validerar och fryser en genererad fil en gång. */
function fil(plats: number): ReadonlyMap<string, Regel> {
  const cachad = FILER.get(plats)
  if (cachad) return cachad
  const { data } = index()
  const post = data.filer[plats]
  const kompakt = lasGenereradJson(post.fil) as KompaktFil
  if (kompakt?.schema !== KOMPAKT_SCHEMA || kompakt.kategori !== post.kategori || !Array.isArray(kompakt.regler)) {
    throw new Error(`ediel_rule_generated_invalid:${post.fil}`)
  }
  if (kompakt.regler.length !== post.ids.length || kompakt.regler.some((r, i) => r.i !== post.ids[i])) {
    throw new Error(`ediel_rule_generated_mismatch:${post.fil}`)
  }
  const regler = new Map<string, Regel>()
  for (const kompaktRegel of kompakt.regler) {
    if (REGLER.has(kompaktRegel.i)) continue
    const rule = expandera(kompaktRegel, kompakt, data.kalla)
    const fel = validateRule(rule)
    if (fel.length) throw new Error(`ediel_rule_invalid:${fel.join('; ')}`)
    regler.set(rule.id, deepFreeze(rule))
  }
  FILER.set(plats, regler)
  return regler
}

function genereradRegel(id: string): Regel | undefined {
  const plats = index().filFor.get(id)
  return plats === undefined ? undefined : fil(plats).get(id)
}

/** Regelns alias: de deklarerade och matris:<id> för varje matrisrad i perioderna. */
function laggTillAlias(alias: Map<string, string[]>, rule: Regel): void {
  const matris = rule.perioder.flatMap((period) => period.matrisId.map((id) => `matris:${id}`))
  for (const namn of [...(rule.alias ?? []), ...matris]) {
    const lista = alias.get(namn) ?? []
    if (!lista.includes(rule.id)) lista.push(rule.id)
    alias.set(namn, lista)
  }
}

/** Aliasen för alla regler. Läser alla genererade filer första gången. */
function aliasKarta(): ReadonlyMap<string, readonly string[]> {
  if (ALIAS) return ALIAS
  const alias = new Map<string, string[]>()
  for (const rule of SORTERADE) laggTillAlias(alias, rule)
  index().data.filer.forEach((_post, plats) => {
    for (const rule of fil(plats).values()) laggTillAlias(alias, rule)
  })
  for (const lista of alias.values()) Object.freeze(lista.sort())
  ALIAS = alias
  return ALIAS
}

/** Utgåvans hash: sha256 över regler, perioder och regelkällkod. Sparas med varje beslut. */
export function editionHash(): string {
  return EDIEL_RULE_EDITION_HASH
}

/**
 * Datahash för utgåvan (schema gridex-ediel-rule-edition-data-v2): sha256 över
 * - SQL-delmängden: regler som SQL kan läsa med param(), det vill säga regler med
 *   en körbar utvärdering (inte matrisrad); i dag de handskrivna. Per regel: id,
 *   kategori, steg, scope, helgflytt, utvardering, vidFel, kraverBilateral,
 *   perioder och parametrar;
 * - helhetens hash (fullDataHash): samma data för alla regler, också de genererade.
 * Bara delmängden och helhetens hash publiceras i databasen. Beredskapen jämför
 * databasens datahash med denna.
 */
export function editionDataHash(): string {
  return EDIEL_RULE_EDITION_DATA_HASH
}

/** Helhetens hash: utgåvedata för alla regler, handskrivna och genererade (schema gridex-ediel-rule-full-data-v1). */
export function editionFullDataHash(): string {
  return EDIEL_RULE_FULL_DATA_HASH
}

/** De handskrivna reglernas id (typade). Genererade id: allGeneratedRuleIds(). */
export function allRuleIds(): readonly RuleId[] {
  return SORTERADE.map((rule) => rule.id as RuleId)
}

/** De genererade reglernas id, sorterade (utan id som krockar med en handskriven regel). */
export function allGeneratedRuleIds(): readonly string[] {
  return index().sorterade
}

/** Var regeln kommer ifrån. Kastar för okänt id. */
export function ruleOrigin(id: string): Ursprung {
  if (REGLER.has(id)) return 'handskriven'
  if (index().filFor.has(id)) return 'genererad'
  throw new Error(`ediel_rule_unknown:${id}`)
}

/** Id som finns både handskrivet och genererat. Den handskrivna regeln gäller. */
export function ruleIdCollisions(): typeof EDIEL_RULE_ID_COLLISIONS {
  return EDIEL_RULE_ID_COLLISIONS
}

/**
 * Regel-id för ett alias med namnrymd (mp:, key:, err:, matris:, befintligt:).
 * Ett alias kan peka på flera regler; tom lista betyder okänt alias.
 */
export function resolveRuleAlias(alias: string): readonly string[] {
  return aliasKarta().get(alias) ?? []
}

export function getRule<I extends RuleId>(id: I): RegelAv<I>
export function getRule(id: string): Regel
export function getRule(id: string): Regel {
  const rule = REGLER.get(id) ?? genereradRegel(id)
  if (!rule) throw new Error(`ediel_rule_unknown:${id}`)
  return rule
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
export function periodAt(id: string, at: Tidpunkt): Period {
  const datum = stockholmDatum(at)
  const period = periodFor(getRule(id).perioder, datum)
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
  if (scope.ursprung && (REGLER.get(rule.id) === rule ? 'handskriven' : 'genererad') !== scope.ursprung) return false
  if (scope.kategori && rule.kategori !== scope.kategori) return false
  if (scope.familj && !s.familj.includes(scope.familj)) return false
  if (scope.meddelande && !s.meddelanden.includes(scope.meddelande)) return false
  if (scope.variant && s.varianter && !s.varianter.includes(scope.variant)) return false
  if (scope.roll && !s.roller.includes(scope.roll)) return false
  if (scope.riktning && s.riktning !== 'bada' && s.riktning !== scope.riktning) return false
  return true
}

/**
 * Regler (handskrivna och genererade) för ett steg och scope som har en giltig
 * period vid `at`, sorterade efter id.
 */
export function rulesForStage(steg: Steg, scope: ScopeFilter, at: Tidpunkt): readonly Regel[] {
  const datum = stockholmDatum(at)
  const handskrivna = scope.ursprung === 'genererad' ? [] : (PER_STEG.get(steg) ?? [])
  const genererad =
    scope.ursprung === 'handskriven'
      ? []
      : index().data.filer.flatMap((post, plats) => (post.steg.includes(steg) && (!scope.kategori || post.kategori === scope.kategori) && (!scope.familj || !post.familj || post.familj.includes(scope.familj)) ? [...fil(plats).values()].filter((rule) => rule.steg === steg) : []))
  return [...handskrivna, ...genererad]
    .filter((rule) => matchar(rule, scope) && periodFor(rule.perioder, datum) !== null)
    .sort(byId)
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

export function evaluateRule(id: string, fakta: Fakta, at: Tidpunkt): RegelResultat {
  const rule = getRule(id)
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
export function explainRule(id: string, at: Tidpunkt): string {
  const rule = getRule(id)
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
  if (!REGLER.has(rule.id)) {
    rader.push('Ursprung: genererad ur regelmatrisen (lib/ediel/rules/generated, scripts/generate-ediel-rules.cjs).')
  }
  if (rule.alias?.length) rader.push(`Alias: ${rule.alias.join(', ')}.`)
  rader.push(`Utgåva: ${EDIEL_RULE_EDITION_HASH}.`)
  return rader.join('\n')
}
