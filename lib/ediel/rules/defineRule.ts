// Typer och defineRule för Ediel-regelregistret.
// Beroenderegel: lib/ediel/rules/** importerar ingenting utanför lib/ediel/rules,
// och en regelfil importerar aldrig registry.ts eller index.generated.ts.

import type { IsoDatum } from './calendar/stockholm'

export type { IsoDatum }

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
}

export type Period<P> = {
  /** Första dagen (Stockholm) perioden gäller; null = ingen nedre gräns. */
  giltigFran: IsoDatum | null
  /** Sista dagen (Stockholm, inklusive); null = tills vidare. */
  giltigTill: IsoDatum | null
  params: Readonly<P>
  sakerhet: Sakerhet
  kalla: Kalla
  /** befintligt_id i regelmatrisen som belägger perioden. */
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

const ID_MONSTER = /^[A-Z0-9][A-Z0-9-]*$/
const DAGENHETER = new Set(['kalenderdagar', 'arbetsdagar'])

function tom(value: unknown): boolean {
  return typeof value !== 'string' || value.trim() === ''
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
    const kalla = period.kalla
    if (!kalla || tom(kalla.dokument) || tom(kalla.avsnitt) || tom(kalla.citat)) fel.push(`${namn} saknar källa`)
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
  return deepFreeze(def)
}
