// Typer och defineRule för Ediel-regelregistret.
// Beroenderegel: lib/ediel/rules/** importerar ingenting utanför lib/ediel/rules
// utom den importfria lib/time/stockholm.ts, och en regelfil importerar aldrig
// registry.ts eller index.generated.ts.

export type IsoDatum = `${number}-${number}-${number}`
export type Sakerhet = 'KÄLLA' | 'HÄRLEDD' | 'BESLUT' | 'GRIDEX'
export type Roll = 'DDQ' | 'DGI' | 'OMBUD'
export type Riktning = 'skickar' | 'tar_emot' | 'bada'
export type Lage = 'logg' | 'aktiv' | 'manuell'
export type VidFelTyp = 'ERC' | 'A903' | 'A904' | 'A905' | 'A902' | '531' | 'UCI' | 'IGNORE'
export type Helgflytt = 'sfs1930_173' | 'ingen'
export type Familj = 'PRODAT' | 'UTILTS' | 'UTILTS_ERR' | 'APERAK' | 'CONTRL'
export type Kategori = 'kvittens' | 'frist' | 'falt' | 'version' | 'process' | 'kodlista'
export type Steg = 'mottagning' | 'validering' | 'kvittens' | 'affarsbeslut' | 'sandning' | 'bevakning'

/** Källa med ordagrant citat. */
export type Kalla = {
  dokument: string
  avsnitt: string
  citat: string
  /** Matrisradens `id` (kolumnen id i v54-exporten) som citatet är hämtat ur. */
  matrisId?: string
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
  evaluate: (fakta: F, params: Readonly<P>, at: Date) => Utfall<D>
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyRegel = RegelDef<string, any, any, any>

/** Märkning som bara defineRule sätter. Kontrolleras av generatorn och registerkontrollen. */
export const REGEL_MARKE: unique symbol = Symbol.for('gridex.ediel.defineRule')

const ID_MONSTER = /^[A-Z0-9][A-Z0-9-]*$/
const DAGENHETER = new Set(['kalenderdagar', 'arbetsdagar'])
// ISO 8601 med uttrycklig zon (Z eller ±hh:mm). Tider utan zon tolkas annars i värdens tidszon.
const ISO_TIDPUNKT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/

/** Tolkar en tidpunkt. Strängar måste ha zon; ogiltiga värden ger fel i stället för ett tyst NaN. */
export function toInstant(value: Date | string): Date {
  if (typeof value === 'string' && !ISO_TIDPUNKT.test(value)) {
    throw new Error(`ediel_rule_invalid_instant:${value}`)
  }
  const instant = value instanceof Date ? new Date(value.getTime()) : new Date(value)
  if (Number.isNaN(instant.getTime())) throw new Error(`ediel_rule_invalid_instant:${String(value)}`)
  return instant
}

export function isDefinedRule(value: unknown): value is AnyRegel {
  return typeof value === 'object' && value !== null && (value as Record<symbol, unknown>)[REGEL_MARKE] === true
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
  for (const key of ['namn', 'beskrivning', 'gor', 'kategori', 'steg'] as const) {
    if (tom(rule[key])) fel.push(`${id}: ${key} saknas`)
  }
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
    }
    if (!period.matrisId?.length) fel.push(`${namn} saknar matrisId`)
    if (period.giltigFran && period.giltigTill && period.giltigFran > period.giltigTill) {
      fel.push(`${namn} slutar före den börjar`)
    }
    const enhet = (period.params as { enhet?: unknown } | null)?.enhet
    if (typeof enhet === 'string' && DAGENHETER.has(enhet) && !rule.helgflytt) {
      fel.push(`${namn} har frist i dagar men regeln anger inte helgflytt`)
    }
    const foregaende = perioder[index - 1]
    if (foregaende) {
      const slut = foregaende.giltigTill
      if (slut === null || period.giltigFran === null || period.giltigFran <= slut) {
        fel.push(`${id}: period ${index} och ${index + 1} överlappar eller är osorterade`)
      }
    }
  })
  return fel
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child)
  }
  return value
}

export function defineRule<I extends string, P, F = never, D = unknown>(
  def: RegelDef<I, P, F, D>,
): Readonly<RegelDef<I, P, F, D>> {
  const fel = validateRule(def)
  if (fel.length) throw new Error(`ediel_rule_invalid:${fel.join('; ')}`)
  Object.defineProperty(def, REGEL_MARKE, { value: true, enumerable: false })
  return deepFreeze(def)
}
