// Ediel-regelregistret: enda läsvägen till regler, perioder och parametrar.
// Registret tar alltid emot en uttrycklig tidpunkt (`at`) och läser aldrig klockan.
// Perioden väljs efter kalenderdatumet i Stockholm för `at`.

import { stockholmDateForInstant } from '@/lib/time/stockholm'
import {
  toInstant,
  type AnyRegel,
  type Familj,
  type IsoDatum,
  type Kalla,
  type Period,
  type Riktning,
  type Roll,
  type Steg,
  type Utfall,
  type VidFel,
} from './defineRule'
import { ALL_RULES, EDIEL_RULE_EDITION_HASH } from './index.generated'

type Regler = (typeof ALL_RULES)[number]
export type RuleId = Regler['id']
type RegelAv<I extends RuleId> = Extract<Regler, { id: I }>
export type ParamsAv<I extends RuleId> = RegelAv<I>['perioder'][number]['params']
type FaktaAv<I extends RuleId> = Parameters<RegelAv<I>['evaluate']>[0]
type DetaljAv<I extends RuleId> = NonNullable<ReturnType<RegelAv<I>['evaluate']>['detalj']>
type Tidpunkt = Date | string

export type RegelResultat<D = unknown> = {
  ruleId: string
  editionHash: string
  at: string
  datum: IsoDatum
  utfall: Utfall<D>
  period: Pick<Period<unknown>, 'giltigFran' | 'giltigTill' | 'sakerhet' | 'lage' | 'matrisId'>
  vidFel: VidFel
}

export type ScopeFilter = {
  familj?: Familj
  meddelande?: string
  variant?: string
  roll?: Roll
  riktning?: Exclude<Riktning, 'bada'>
}

const byId = (a: AnyRegel, b: AnyRegel) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const SORTERADE: readonly AnyRegel[] = [...(ALL_RULES as readonly AnyRegel[])].sort(byId)
const REGLER: ReadonlyMap<string, AnyRegel> = new Map(SORTERADE.map((rule) => [rule.id, rule]))
const PER_STEG: ReadonlyMap<Steg, readonly AnyRegel[]> = SORTERADE.reduce((map, rule) => {
  map.set(rule.steg, [...(map.get(rule.steg) ?? []), rule])
  return map
}, new Map<Steg, AnyRegel[]>())

function datumFor(at: Tidpunkt): IsoDatum {
  return stockholmDateForInstant(toInstant(at)) as IsoDatum
}

/** Utgåvans hash: sha256 över regler, perioder och regelkällkod. Sparas med varje beslut. */
export function editionHash(): string {
  return EDIEL_RULE_EDITION_HASH
}

export function allRuleIds(): readonly RuleId[] {
  return SORTERADE.map((rule) => rule.id as RuleId)
}

export function getRule<I extends RuleId>(id: I): RegelAv<I> {
  const rule = REGLER.get(id)
  if (!rule) throw new Error(`ediel_rule_unknown:${id}`)
  return rule as RegelAv<I>
}

function periodFor<P>(perioder: readonly Period<P>[], datum: IsoDatum): Period<P> | null {
  return (
    perioder.find(
      (period) =>
        (period.giltigFran === null || period.giltigFran <= datum) &&
        (period.giltigTill === null || datum <= period.giltigTill),
    ) ?? null
  )
}

/** Perioden som gäller vid `at`. Fail closed: fel om ingen period gäller. */
export function periodAt(id: RuleId, at: Tidpunkt): Period<unknown> {
  const datum = datumFor(at)
  const period = periodFor((getRule(id) as AnyRegel).perioder, datum)
  if (!period) throw new Error(`ediel_rule_not_valid:${id}:${datum}`)
  return period
}

export function param<I extends RuleId, K extends keyof ParamsAv<I>>(id: I, key: K, at: Tidpunkt): ParamsAv<I>[K] {
  const params = periodAt(id, at).params as ParamsAv<I>
  const traff = Object.entries(params as object).find(([namn]) => namn === key)
  if (!traff) throw new Error(`ediel_rule_param_unknown:${id}:${String(key)}`)
  return traff[1] as ParamsAv<I>[K]
}

function matchar(rule: AnyRegel, scope: ScopeFilter): boolean {
  const s = rule.scope
  if (scope.familj && !s.familj.includes(scope.familj)) return false
  if (scope.meddelande && !s.meddelanden.includes(scope.meddelande)) return false
  if (scope.variant && s.varianter && !s.varianter.includes(scope.variant)) return false
  if (scope.roll && !s.roller.includes(scope.roll)) return false
  if (scope.riktning && s.riktning !== 'bada' && s.riktning !== scope.riktning) return false
  return true
}

/** Regler för ett steg och scope som har en giltig period vid `at`, sorterade efter id. */
export function rulesForStage(steg: Steg, scope: ScopeFilter, at: Tidpunkt): readonly AnyRegel[] {
  const datum = datumFor(at)
  return (PER_STEG.get(steg) ?? []).filter((rule) => matchar(rule, scope) && periodFor(rule.perioder, datum) !== null)
}

export function evaluateRule<I extends RuleId>(id: I, fakta: FaktaAv<I>, at: Tidpunkt): RegelResultat<DetaljAv<I>> {
  const rule = getRule(id) as AnyRegel
  if (fakta === null || typeof fakta !== 'object') throw new Error(`ediel_rule_invalid_facts:${id}`)
  const instant = toInstant(at)
  const period = periodAt(id, instant)
  const utfall = rule.evaluate(fakta, period.params, instant) as Utfall<DetaljAv<I>>
  return {
    ruleId: rule.id,
    editionHash: EDIEL_RULE_EDITION_HASH,
    at: instant.toISOString(),
    datum: datumFor(instant),
    utfall,
    period: {
      giltigFran: period.giltigFran,
      giltigTill: period.giltigTill,
      sakerhet: period.sakerhet,
      lage: period.lage,
      matrisId: period.matrisId,
    },
    vidFel: rule.vidFel,
  }
}

const RIKTNING = new Map<Riktning, string>([
  ['skickar', 'när Gridex skickar'],
  ['tar_emot', 'när Gridex tar emot'],
  ['bada', 'både när Gridex skickar och tar emot'],
])

const LAGE = new Map<Period<unknown>['lage'], string>([
  ['logg', 'logg (utfallet loggas men styr inget)'],
  ['aktiv', 'aktiv (utfallet styr behandlingen)'],
  ['manuell', 'manuell (utfallet går till manuell hantering)'],
])

const HELGFLYTT_SFS =
  'sista dagen flyttas enligt lag (1930:173) 2 § till nästa vardag när den är lördag, söndag, allmän helgdag, midsommarafton, julafton eller nyårsafton'

function intervall(period: Period<unknown>): string {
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

function helgflyttFor(rule: AnyRegel, period: Period<unknown>): string {
  const enhet = (period.params as { enhet?: unknown } | null)?.enhet
  const dagar = enhet === 'kalenderdagar' || enhet === 'arbetsdagar'
  return rule.helgflytt === 'sfs1930_173' && dagar ? HELGFLYTT_SFS : 'ingen (löpande tid)'
}

/**
 * Svensk, läsbar förklaring av regeln vid `at`. Kastar för okänt id och för en
 * ogiltig tidpunkt. Ett datum utan giltig period ger en förklaring, inte ett fel.
 */
export function explainRule(id: RuleId, at: Tidpunkt): string {
  const rule = getRule(id) as AnyRegel
  const datum = datumFor(at)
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
