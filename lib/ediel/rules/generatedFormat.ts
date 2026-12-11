// Kompakt lagringsformat för genererade regler (lib/ediel/rules/generated/*.json).
// Betrodd infrastruktur, ren: ingen I/O. Samma kod används av generatorn
// (scripts/generate-ediel-rules.cjs), indexgeneratorn och registret, så att
// kompaktering och expansion alltid är varandras inverser.
//
// Formatet sparar bara det som inte kan härledas:
// - korta nycklar; standardvärden (vidFel, utvardering, roller, riktning, läge,
//   familj) utelämnas;
// - källans avsnitt och citat lagras inte. Perioden refererar matrisraden
//   (matrisId) i den låsta exporten, som index.json anger med versions-id och sha256;
// - aliaset befintligt:<id> är underförstått för regler vars id är ett befintligt_id
//   (alla id som inte är ankare MX-…).

import type { Avvikelse, Data, Familj, Kategori, Lage, Period, Regel, Riktning, Roll, Sakerhet, Steg, Utvardering, VidFel } from './defineRule'
import type { IsoDatum } from './tid'

export const KOMPAKT_SCHEMA = 'gridex-ediel-rules-compact-v1'
export const INDEX_SCHEMA = 'gridex-ediel-rules-index-v1'

export const STANDARD_VIDFEL: VidFel = Object.freeze({
  typ: 'IGNORE',
  beskrivning: 'Styr ingen kvittens (matrisrad utan körbar kontroll).',
})
const STANDARD_UTVARDERING = 'matrisrad'
const STANDARD_ROLLER: readonly Roll[] = Object.freeze(['DDQ', 'DGI'])
const STANDARD_RIKTNING: Riktning = 'bada'
const STANDARD_LAGE: Lage = 'logg'
const ANKARE = 'MX-'

export type KompaktPeriod = {
  /** giltigFran (utelämnad = null) */
  readonly f?: IsoDatum
  /** giltigTill (utelämnad = null) */
  readonly t?: IsoDatum
  readonly s: Sakerhet
  /** läge (utelämnat = logg) */
  readonly l?: Lage
  /** matrisId; den första är källans matrisrad */
  readonly m: readonly string[]
  /** källans dokument (kalla_dokument eller källkategori) */
  readonly d: string
  /** params (utelämnade = {}) */
  readonly a?: { readonly [key: string]: Data }
  readonly av?: readonly Avvikelse[]
}

export type KompaktRegel = {
  readonly i: string
  /** namn (utelämnat = standardNamn) */
  readonly n?: string
  readonly b: string
  /** gor (utelämnad = beskrivningen) */
  readonly g?: string
  readonly s: Steg
  /** familj (utelämnad = filens familj) */
  readonly f?: readonly Familj[]
  readonly m: readonly string[]
  readonly v?: readonly string[]
  readonly r?: readonly Roll[]
  readonly d?: Riktning
  readonly p: readonly KompaktPeriod[]
  readonly e?: VidFel
  readonly u?: Utvardering
  readonly kb?: boolean
  /** alias utöver det underförstådda befintligt:<id> */
  readonly al?: readonly string[]
}

export type KompaktFil = {
  readonly schema: typeof KOMPAKT_SCHEMA
  readonly kategori: Kategori
  readonly familj: readonly Familj[]
  readonly regler: readonly KompaktRegel[]
}

/** Den låsta exporten som perioderna refererar. */
export type GenereradKalla = { readonly versionsId: string; readonly sha256: string }

export type GenereradIndexFil = {
  readonly fil: string
  /** Filens familjer (samma som filens huvud); registret hoppar över filer för andra familjer. */
  readonly familj?: readonly Familj[]
  readonly kategori: Kategori
  readonly steg: readonly Steg[]
  readonly ids: readonly string[]
}

export type GenereradIndex = {
  readonly schema: typeof INDEX_SCHEMA
  readonly kalla: GenereradKalla
  /** sha256 över de genererade reglernas utgåvedata (som EDIEL_RULE_GENERATED_DATA_HASH). */
  readonly generatedDataHash: string
  readonly filer: readonly GenereradIndexFil[]
}

/** JSON med sorterade nycklar, för jämförelse oberoende av nyckelordning. */
function stabil(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stabil).join(',')}]`
  if (value && typeof value === 'object') {
    const objekt = value as Record<string, unknown>
    return `{${Object.keys(objekt)
      .filter((key) => objekt[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stabil(objekt[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}
const lika = (a: unknown, b: unknown) => stabil(a) === stabil(b)

function kortText(value: string, max: number): string {
  const t = value.replace(/\s+/g, ' ').trim()
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`
}

/**
 * Standardnamnet: ämnet (meddelande, variant, fält) och början av regeltexten.
 * Generatorn använder samma funktion; ett annat namn lagras uttryckligen.
 */
export function standardNamn(meddelande: string, variant: string, falt: string, beskrivning: string): string {
  const amne = [meddelande, variant && variant !== meddelande ? variant : '', falt ? `fält ${falt}` : ''].filter(Boolean).join(' ')
  const rubrik = kortText(beskrivning, 80)
  return amne ? `${amne}: ${rubrik}` : rubrik
}

function namnAv(meddelanden: readonly string[], varianter: readonly string[] | undefined, params: { readonly [key: string]: Data } | undefined, beskrivning: string): string {
  const falt = typeof params?.falt === 'string' ? params.falt : ''
  return standardNamn(meddelanden[0] ?? '', varianter?.[0] ?? '', falt, beskrivning)
}

/** Prefix för regler ur den gamla fältkatalogens luckor (scripts/generate-ediel-faltkatalog-v57.cjs). */
export const KATALOG_PREFIX = 'KAT-'
/** Listan över katalogens luckor till regelmatris v57. */
export const KATALOG_LUCKOR_FIL = 'quality/sources/ediel-faltkatalog-v57/FALTKATALOG_LUCKOR_v57.json'

function underforstattAlias(id: string): string | null {
  return id.startsWith(ANKARE) || id.startsWith(KATALOG_PREFIX) ? null : `befintligt:${id}`
}

/**
 * Källan för en genererad period: dokumentet och en referens till matrisraden i den låsta exporten,
 * eller för en katalogregel (KAT-) cellen i listan över katalogens luckor.
 */
export function genereradKalla(matrisId: string, dokument: string, kalla: GenereradKalla): Period['kalla'] {
  if (matrisId.startsWith(KATALOG_PREFIX)) {
    return {
      dokument,
      avsnitt: `Katalogcell ${matrisId} (luckor till regelmatris v57)`,
      citat: `Kravet finns i cellen ${matrisId} i ${KATALOG_LUCKOR_FIL}; matrisen ${kalla.versionsId} saknar raden.`,
      matrisId,
      fil: KATALOG_LUCKOR_FIL,
    }
  }
  return {
    dokument,
    avsnitt: `Matrisrad ${matrisId} (${kalla.versionsId})`,
    citat: `Citatet finns i matrisraden ${matrisId} i den låsta exporten ${kalla.versionsId} (sha256 ${kalla.sha256}).`,
    matrisId,
  }
}

/** Fullständig regel ur kompakt form. */
export function expandera(regel: KompaktRegel, fil: Pick<KompaktFil, 'kategori' | 'familj'>, kalla: GenereradKalla): Regel {
  const alias = [...new Set([...(regel.al ?? []), ...[underforstattAlias(regel.i)].filter((a): a is string => a !== null)])].sort()
  const scope: Regel['scope'] = {
    familj: regel.f ?? fil.familj,
    meddelanden: regel.m,
    ...(regel.v ? { varianter: regel.v } : {}),
    roller: regel.r ?? STANDARD_ROLLER,
    riktning: regel.d ?? STANDARD_RIKTNING,
  }
  return {
    id: regel.i,
    namn: regel.n ?? namnAv(regel.m, regel.v, regel.p[0]?.a, regel.b),
    beskrivning: regel.b,
    gor: regel.g ?? regel.b,
    kategori: fil.kategori,
    steg: regel.s,
    scope,
    perioder: regel.p.map((p) => ({
      giltigFran: p.f ?? null,
      giltigTill: p.t ?? null,
      params: p.a ?? {},
      sakerhet: p.s,
      kalla: genereradKalla(p.m[0], p.d, kalla),
      matrisId: p.m,
      lage: p.l ?? STANDARD_LAGE,
      ...(p.av ? { avvikelser: p.av } : {}),
    })),
    vidFel: regel.e ?? STANDARD_VIDFEL,
    utvardering: regel.u ?? { typ: STANDARD_UTVARDERING },
    ...(regel.kb !== undefined ? { kraverBilateral: regel.kb } : {}),
    ...(alias.length ? { alias } : {}),
  }
}

/** Kompakt form av en genererad regel. Inversen av expandera för regler vars källor är genererade. */
export function kompaktera(rule: Regel, filFamilj: readonly Familj[]): KompaktRegel {
  const al = (rule.alias ?? []).filter((a) => a !== underforstattAlias(rule.id))
  return {
    i: rule.id,
    ...(rule.namn !== namnAv(rule.scope.meddelanden, rule.scope.varianter, rule.perioder[0]?.params, rule.beskrivning) ? { n: rule.namn } : {}),
    b: rule.beskrivning,
    ...(rule.gor !== rule.beskrivning ? { g: rule.gor } : {}),
    s: rule.steg,
    ...(lika(rule.scope.familj, filFamilj) ? {} : { f: rule.scope.familj }),
    m: rule.scope.meddelanden,
    ...(rule.scope.varianter ? { v: rule.scope.varianter } : {}),
    ...(lika(rule.scope.roller, STANDARD_ROLLER) ? {} : { r: rule.scope.roller }),
    ...(rule.scope.riktning !== STANDARD_RIKTNING ? { d: rule.scope.riktning } : {}),
    p: rule.perioder.map((p) => ({
      ...(p.giltigFran !== null ? { f: p.giltigFran } : {}),
      ...(p.giltigTill !== null ? { t: p.giltigTill } : {}),
      s: p.sakerhet,
      ...(p.lage !== STANDARD_LAGE ? { l: p.lage } : {}),
      m: p.matrisId,
      d: p.kalla.dokument,
      ...(Object.keys(p.params).length ? { a: p.params } : {}),
      ...(p.avvikelser ? { av: p.avvikelser } : {}),
    })),
    ...(lika(rule.vidFel, STANDARD_VIDFEL) ? {} : { e: rule.vidFel }),
    ...(lika(rule.utvardering, { typ: STANDARD_UTVARDERING }) ? {} : { u: rule.utvardering }),
    ...(rule.kraverBilateral !== undefined ? { kb: rule.kraverBilateral } : {}),
    ...(al.length ? { al } : {}),
  }
}
