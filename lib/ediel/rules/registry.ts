// Ediel-regelregistret: enda läsvägen till regler, perioder och parametrar.
// Registret tar alltid emot en uttrycklig tidpunkt (`at`) och läser aldrig klockan.
// Perioden väljs efter kalenderdatumet i Stockholm för `at`.

import { stockholmDatum, toInstant, type IsoDatum } from './calendar/stockholm'
import type { AnyRegel, Familj, Period, Riktning, Roll, Steg, Utfall, VidFel } from './defineRule'
import { ALL_RULES, EDIEL_RULE_EDITION_HASH } from './index.generated'

type Regler = (typeof ALL_RULES)[number]
export type RegelId = Regler['id']
type RegelAv<I extends RegelId> = Extract<Regler, { id: I }>
export type ParamsAv<I extends RegelId> = RegelAv<I>['perioder'][number]['params']
type FaktaAv<I extends RegelId> = Parameters<RegelAv<I>['evaluate']>[0]
type DetaljAv<I extends RegelId> = NonNullable<ReturnType<RegelAv<I>['evaluate']>['detalj']>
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

const REGLER: ReadonlyMap<string, AnyRegel> = new Map(ALL_RULES.map((rule) => [rule.id, rule as AnyRegel]))

/** Utgåvans hash: sha256 över alla regler och perioder. Sparas med varje beslut. */
export function editionHash(): string {
  return EDIEL_RULE_EDITION_HASH
}

export function allRuleIds(): readonly RegelId[] {
  return ALL_RULES.map((rule) => rule.id)
}

export function getRule<I extends RegelId>(id: I): RegelAv<I>
export function getRule(id: string): AnyRegel
export function getRule(id: string): AnyRegel {
  const rule = REGLER.get(id)
  if (!rule) throw new Error(`ediel_rule_unknown:${id}`)
  return rule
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
export function periodAt(id: string, at: Tidpunkt): Period<unknown> {
  const datum = stockholmDatum(at)
  const period = periodFor(getRule(id).perioder, datum)
  if (!period) throw new Error(`ediel_rule_not_valid:${id}:${datum}`)
  return period
}

export function param<I extends RegelId, K extends keyof ParamsAv<I>>(id: I, key: K, at: Tidpunkt): ParamsAv<I>[K] {
  const params = periodAt(id, at).params as ParamsAv<I>
  if (!Object.prototype.hasOwnProperty.call(params, key)) {
    throw new Error(`ediel_rule_param_unknown:${id}:${String(key)}`)
  }
  return params[key]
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
  const datum = stockholmDatum(at)
  return [...REGLER.values()]
    .filter((rule) => rule.steg === steg && matchar(rule, scope) && periodFor(rule.perioder, datum) !== null)
    .sort((a, b) => a.id.localeCompare(b.id))
}

export function evaluateRule<I extends RegelId>(id: I, fakta: FaktaAv<I>, at: Tidpunkt): RegelResultat<DetaljAv<I>> {
  const rule = getRule(id) as AnyRegel
  const instant = toInstant(at)
  const period = periodAt(id, instant)
  const utfall = rule.evaluate(fakta, period.params, instant) as Utfall<DetaljAv<I>>
  return {
    ruleId: rule.id,
    editionHash: EDIEL_RULE_EDITION_HASH,
    at: instant.toISOString(),
    datum: stockholmDatum(instant),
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

const RIKTNING: Record<Riktning, string> = {
  skickar: 'när Gridex skickar',
  tar_emot: 'när Gridex tar emot',
  bada: 'både när Gridex skickar och tar emot',
}

const LAGE: Record<Period<unknown>['lage'], string> = {
  logg: 'logg (utfallet loggas men styr inget)',
  aktiv: 'aktiv (utfallet styr behandlingen)',
  manuell: 'manuell (utfallet går till manuell hantering)',
}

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

/** Svensk, läsbar förklaring av regeln vid `at`. Kastar bara för okänt id. */
export function explainRule(id: string, at: Tidpunkt): string {
  const rule = getRule(id)
  const datum = stockholmDatum(at)
  const period = periodFor(rule.perioder, datum)
  const s = rule.scope
  const helgflytt =
    rule.helgflytt === 'sfs1930_173'
      ? 'frister i dagar flyttas enligt lag (1930:173) 2 § till nästa vardag när sista dagen är lördag, söndag, allmän helgdag, midsommarafton, julafton eller nyårsafton'
      : 'ingen'
  const rader = [
    `Regel ${rule.id}: ${rule.namn}`,
    `Vad regeln är: ${rule.beskrivning}`,
    `Vad den gör: ${rule.gor}`,
    `Omfattning: ${s.meddelanden.join(', ')}${s.varianter ? ` (varianter ${s.varianter.join(', ')})` : ''}; roller ${s.roller.join(', ')}; ${RIKTNING[s.riktning]}; steg ${rule.steg}; kategori ${rule.kategori}.`,
  ]
  if (period) {
    rader.push(
      `När den gäller ${datum}: perioden ${intervall(period)}, läge ${LAGE[period.lage]}, säkerhet ${period.sakerhet}.`,
      `Parametrar: ${parametrar(period.params)}.`,
      `Helgflytt: ${helgflytt}.`,
      `Källa: ${period.kalla.dokument} (avsnitt: ${period.kalla.avsnitt}). Citat: ${period.kalla.citat}`,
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
