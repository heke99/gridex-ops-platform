// Registerstyrd fältvalidering för PRODAT (steg 6 i rättningsplanen).
//
// Reglerna läses ur Ediel-regelregistret med rulesForStage('validering', …, at):
// handskrivna regler med utvärderaren `faltkontroll` (lib/ediel/rules/falt/ och
// lib/ediel/rules/kodlista/). Regeln anger fältets fysiska plats (params.plats),
// tillåtna värden och felkoden (vidFel). Den här modulen läser bara fältet ur
// det fysiska meddelandet och omsätter utfallet:
//
// - läget `aktiv`: utfallet `fail` blir ett nationellt fel (ERC ur vidFel,
//   A904 = params.falt) för objektet där fältet står;
// - läget `logg` (och `manuell`): utfallet mäts och lämnas som regelutfall med
//   regel-id, utgåva, period och läge, men blir ingen issue och styr ingen kvittens
//   (nya eller skärpta avvisningar mäts först).
//
// Regler av kontrollen `krav` styr i stället om ett saknat fält är ett fel vid
// mottagning (mottagningskrav()); fältkatalogens krav följer registret.

import { segmentComposite, type EdifactTokenizedSegment } from '@/lib/ediel/core/edifactTokenizer'
import { parseUna, type EdifactServiceStringAdvice } from '@/lib/ediel/core/una'
import { PRODAT_A903_KODER, prodatApplicationDiagnostic, prodatFieldDiagnostic } from '@/lib/ediel/prodat/prodatFieldDiagnostic'
import { prodatRegisterTokens } from '@/lib/ediel/prodat/prodatRegisterFields'
import { prodatRegisterGroups, type ProdatRegisterGroup } from '@/lib/ediel/prodat/prodatRegisterGroups'
import { evaluateRule, periodAt, rulesForStage, type RegelResultat } from '@/lib/ediel/rules/registry'
import type { Regel } from '@/lib/ediel/rules/defineRule'
import type { EdielRulebookIssue } from '@/lib/ediel/rulebook/rulebook'

export type Riktning = 'tar_emot' | 'skickar'

export type RegelUtfall = RegelResultat & { readonly objekt: number | null }

export type MottagningsInput = {
  readonly code: string
  /** Kanonisk undertyp (L, LK, C, H, A, D, E, F, G, M, V, VH, N, B) eller null. */
  readonly subtype?: string | null
  readonly rawSegments: readonly string[]
  readonly una?: EdifactServiceStringAdvice
  /** Bedömningstidpunkten (mottagningens tidpunkt). Registret väljer period efter den. */
  readonly at: string | Date
  readonly riktning?: Riktning
}

type Plats = {
  readonly tag: string
  readonly kvalificerare: string | null
  readonly cav: boolean
  readonly element: number
  readonly komponent: number
  readonly huvud: boolean
}

const PLATS = /^(UNB|UNH|BGM|LIN|DTM|CCI|RFF|NAD|FTX|QTY)(?:\+([A-Z0-9]+))?(\/CAV)?(?::(\d+))?(?::(\d+))?(@huvud)?$/

/** Tolkar regelns plats, t.ex. CCI+Z04/CAV:0, RFF+Z05, NAD+IT, DTM+137, UNB:7, UNH:2:4, BGM:4, LIN:3, FTX@huvud. */
export function tolkaPlats(text: string): Plats | null {
  const m = PLATS.exec(text)
  if (!m) return null
  const [, tag, kvalificerare, cav, a, b, huvud] = m
  const huvudTag = tag === 'UNB' || tag === 'UNH' || tag === 'BGM' || (tag === 'DTM' && (kvalificerare === '137' || kvalificerare === 'ZZZ'))
  if (tag === 'CCI') return { tag, kvalificerare: kvalificerare ?? null, cav: Boolean(cav), element: 1, komponent: Number(a ?? 0), huvud: false }
  if (tag === 'DTM' || tag === 'RFF') return { tag, kvalificerare: kvalificerare ?? null, cav: false, element: 1, komponent: 1, huvud: huvudTag || Boolean(huvud) }
  if (tag === 'NAD') return { tag, kvalificerare: kvalificerare ?? null, cav: false, element: 2, komponent: 0, huvud: Boolean(huvud) }
  return { tag, kvalificerare: kvalificerare ?? null, cav: false, element: Number(a ?? 1), komponent: Number(b ?? 0), huvud: huvudTag || Boolean(huvud) }
}

const del = (s: EdifactTokenizedSegment, element: number, komponent: number, una: EdifactServiceStringAdvice) =>
  (segmentComposite(s, element, una)[komponent] ?? '').trim()

function traffar(s: EdifactTokenizedSegment, plats: Plats, una: EdifactServiceStringAdvice): boolean {
  if (s.tag !== plats.tag) return false
  if (!plats.kvalificerare) return true
  if (plats.tag === 'CCI') return del(s, 2, 0, una) === plats.kvalificerare
  if (plats.tag === 'NAD') return del(s, 1, 0, una) === plats.kvalificerare
  return del(s, 1, 0, una) === plats.kvalificerare
}

/** CAV-segmenten som hör till en CCI: de som följer direkt efter den. */
function cavEfter(scope: readonly EdifactTokenizedSegment[], index: number): EdifactTokenizedSegment[] {
  const ut: EdifactTokenizedSegment[] = []
  for (let i = index + 1; i < scope.length && scope[i].tag === 'CAV'; i += 1) ut.push(scope[i])
  return ut
}

/** Värdena på platsen i ett omfång (huvud eller objekt). Tomma värden räknas inte. */
export function vardenPa(scope: readonly EdifactTokenizedSegment[], plats: Plats, una: EdifactServiceStringAdvice): string[] {
  const ut: string[] = []
  scope.forEach((s, index) => {
    if (!traffar(s, plats, una)) return
    if (plats.tag === 'CCI') {
      for (const cav of cavEfter(scope, index)) {
        const v = (segmentComposite(cav, 1, una)[plats.komponent] ?? '').trim()
        if (v) ut.push(v)
      }
      return
    }
    const v = del(s, plats.element, plats.komponent, una)
    if (v) ut.push(v)
  })
  return ut
}

/** Antal förekomster: CAV per CCI-kvalificerare, annars segment. */
function antalPa(scope: readonly EdifactTokenizedSegment[], plats: Plats, una: EdifactServiceStringAdvice): number {
  let antal = 0
  scope.forEach((s, index) => {
    if (!traffar(s, plats, una)) return
    antal += plats.tag === 'CCI' && plats.cav ? cavEfter(scope, index).length : 1
  })
  return antal
}

/** DTM i format 203 (CCYYMMDDHHMM) med DTM+ZZZ (timmar, format 805) som tidpunkt i UTC. */
function tidpunkt(varde: string, huvud: readonly EdifactTokenizedSegment[], una: EdifactServiceStringAdvice): string | null {
  if (!/^\d{12}$/.test(varde)) return null
  const zon = huvud.find((s) => s.tag === 'DTM' && del(s, 1, 0, una) === 'ZZZ')
  const timmar = zon ? Number(del(zon, 1, 1, una)) : 0
  if (!Number.isInteger(timmar) || Math.abs(timmar) > 14) return null
  const [ar, manad, dag, t, m] = [varde.slice(0, 4), varde.slice(4, 6), varde.slice(6, 8), varde.slice(8, 10), varde.slice(10, 12)]
  const tecken = timmar < 0 ? '-' : '+'
  const iso = `${ar}-${manad}-${dag}T${t}:${m}:00${tecken}${String(Math.abs(timmar)).padStart(2, '0')}:00`
  return Number.isNaN(Date.parse(iso)) ? null : iso
}

/** Det datum (ÅÅÅÅ-MM-DD) som objektet avser: 216, annars 210, annars dokumentdatum 205. */
function avsettDatum(objekt: readonly EdifactTokenizedSegment[], huvud: readonly EdifactTokenizedSegment[], una: EdifactServiceStringAdvice): string | null {
  for (const [scope, kval] of [[objekt, '157'], [objekt, '92'], [huvud, '137']] as const) {
    const v = vardenPa(scope, { tag: 'DTM', kvalificerare: kval, cav: false, element: 1, komponent: 1, huvud: false }, una)[0]
    if (v && /^\d{8}/.test(v)) return `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`
  }
  return null
}

/** Periodens parameter vid `at`; registret väljer perioden. */
function evaluatePeriodParam(rule: Regel, at: string | Date, nyckel: string): unknown {
  const params = periodAt(rule.id, at).params
  return Object.hasOwn(params, nyckel) ? params[nyckel] : undefined
}

function plats(rule: Regel, at: string | Date, nyckel: 'plats' | 'annanPlats' = 'plats'): Plats | null {
  const text = evaluatePeriodParam(rule, at, nyckel)
  return typeof text === 'string' ? tolkaPlats(text) : null
}

function varianter(code: string, subtype: string | null | undefined): string[] {
  if (!subtype) return []
  return subtype === 'H' ? [`${code}-Z25`, `${code}H`] : [`${code}${subtype}`]
}

/** Regler för meddelandet vid `at`, med rätt riktning och (när regeln anger varianter) variant. */
export function faltregler(input: Pick<MottagningsInput, 'code' | 'subtype' | 'at' | 'riktning'>): readonly Regel[] {
  const riktning = input.riktning ?? 'tar_emot'
  const egna = varianter(input.code, input.subtype)
  return rulesForStage(riktning === 'tar_emot' ? 'validering' : 'sandning', { familj: 'PRODAT', meddelande: `PRODAT ${input.code}`, riktning, ursprung: 'handskriven' }, input.at)
    .filter((rule) => rule.utvardering.typ === 'faltkontroll')
    .filter((rule) => !rule.scope.varianter || egna.some((v) => rule.scope.varianter!.includes(v)))
}

/**
 * Mottagningens krav ur registret: fält vars saknade värde inte är ett fel
 * (kontrollen krav med saknas = inget_fel, i läget aktiv). Fältkatalogens krav
 * för dessa fält gäller inte vid mottagning.
 */
export function mottagningskrav(input: Pick<MottagningsInput, 'code' | 'subtype' | 'at'>): {
  readonly saknasUtanFel: ReadonlySet<string>
  readonly extraIgnoreras: ReadonlySet<string>
  readonly regler: readonly string[]
} {
  const saknasUtanFel = new Set<string>()
  const extraIgnoreras = new Set<string>()
  const regler: string[] = []
  for (const rule of faltregler({ ...input, riktning: 'tar_emot' })) {
    if (rule.utvardering.kontroll !== 'krav') continue
    const resultat = evaluateRule(rule.id, { finns: false }, input.at)
    const falt = evaluatePeriodParam(rule, input.at, 'falt')
    if (resultat.period.lage !== 'aktiv' || typeof falt !== 'string') continue
    if (resultat.utfall.status === 'pass') saknasUtanFel.add(falt)
    if (evaluatePeriodParam(rule, input.at, 'extra') === 'ignoreras') extraIgnoreras.add(falt)
    regler.push(rule.id)
  }
  return { saknasUtanFel, extraIgnoreras, regler }
}

type Omfang = { readonly segment: readonly EdifactTokenizedSegment[]; readonly grupp: ProdatRegisterGroup | null }

function fakta(rule: Regel, omfang: Omfang, huvud: readonly EdifactTokenizedSegment[], alla: readonly EdifactTokenizedSegment[], at: string | Date, una: EdifactServiceStringAdvice): Record<string, unknown> | null {
  const p = plats(rule, at)
  if (!p) return null
  const kontroll = rule.utvardering.kontroll
  const scope = p.tag === 'UNB' ? alla.filter((s) => s.tag === 'UNB') : p.huvud ? huvud : omfang.segment
  const varden = vardenPa(scope, p, una)
  switch (kontroll) {
    case 'maxAntal':
      return { antal: antalPa(scope, p, una) }
    case 'likaMed':
    case 'skildFran': {
      const annan = plats(rule, at, 'annanPlats')
      if (!annan) return null
      return { varde: varden[0] ?? null, annat: vardenPa(annan.huvud ? huvud : omfang.segment, annan, una)[0] ?? null }
    }
    case 'inteEfter':
      return { tidpunkter: varden.map((v) => tidpunkt(v, huvud, una)).filter((v): v is string => v !== null) }
    case 'kundId':
      return {
        poster: scope.filter((s) => traffar(s, p, una)).map((s) => ({ varde: del(s, 2, 0, una), kod: `${del(s, 2, 1, una)}/${del(s, 2, 2, una)}` })),
      }
    case 'produktFranDatum':
      return { varden, datum: avsettDatum(omfang.segment, huvud, una) }
    case 'krav':
      return { finns: varden.length > 0 }
    default:
      return { varden }
  }
}

function regelIssue(rule: Regel, resultat: RegelResultat, input: MottagningsInput, omfang: Omfang, una: EdifactServiceStringAdvice): EdielRulebookIssue | null {
  const falt = String(resultat.utfall.detalj?.falt ?? '')
  const varde = resultat.utfall.detalj?.varde ?? ''
  const vidFel = rule.vidFel
  const grupp = omfang.grupp
  // E-A903-KODER: huvudvägen ger ERC 40 med A903 ur regelns vidFel (100–110), inte bara 109.
  if (vidFel.typ === 'A903' && resultat.period.lage === 'aktiv' && vidFel.kod && PRODAT_A903_KODER.includes(vidFel.kod)) {
    return {
      severity: 'error',
      blocking: true,
      code: 'EDIEL_RULE_APPLICATION_ERROR',
      title: 'PRODAT-meddelandet kan inte behandlas enligt regelregistret',
      description: `${rule.id} (utgåva ${resultat.editionHash}, matris ${resultat.period.matrisId.join(', ')}): A903 ${vidFel.kod}. ${vidFel.beskrivning}`,
      fieldPath: String(evaluatePeriodParam(rule, input.at, 'plats') ?? ''),
      prodatDiagnostic: prodatApplicationDiagnostic(vidFel.kod, { rawSegments: input.rawSegments, una, code: input.code },
        grupp ? grupp.segments.map((s) => s.raw) : [], `EDIEL-RULE:${rule.id}`, grupp ? grupp.lineIndex : undefined, grupp ? 'object' : 'header'),
    }
  }
  const kod = vidFel.typ === 'ERC' ? (vidFel.kod ?? '42') : null
  if (resultat.period.lage !== 'aktiv' || (kod !== '41' && kod !== '42')) return null
  return {
    severity: 'error',
    blocking: true,
    code: 'EDIEL_RULE_FIELD_INVALID',
    title: 'PRODAT-fält bryter mot regelregistret',
    description: `${rule.id} (utgåva ${resultat.editionHash}, matris ${resultat.period.matrisId.join(', ')}): fält ${falt} ${varde ? `värdet ${varde}` : 'saknas'}. ${vidFel.beskrivning}`,
    fieldPath: String(evaluatePeriodParam(rule, input.at, 'plats') ?? ''),
    prodatDiagnostic: prodatFieldDiagnostic(
      falt,
      kod === '41' ? 'missing' : 'invalid',
      { rawSegments: input.rawSegments, una, code: input.code },
      grupp ? grupp.segments.map((s) => s.raw) : [],
      `EDIEL-RULE:${rule.id}`,
      grupp ? grupp.lineIndex : undefined,
      grupp ? 'object' : 'header',
    ),
  }
}

/**
 * Prövar registrets fältregler mot meddelandet. Ger varje utfall (för revision:
 * regel-id, utgåva, period och läge) och de fel eller loggvarningar som följer.
 */
export function evaluateProdatFaltregler(input: MottagningsInput): {
  readonly utfall: readonly RegelUtfall[]
  readonly issues: readonly EdielRulebookIssue[]
  /** Utfall som fallerade i läget logg eller manuell: mäts, avvisar inte. */
  readonly loggade: readonly RegelUtfall[]
  /** Reservplanen: loggade utfall från perioder med `reserv: 'hall'`. Meddelandet hålls med larm. */
  readonly hallna: readonly RegelUtfall[]
} {
  const una = input.una ?? parseUna(null)
  const alla = prodatRegisterTokens(input.rawSegments, una)
  const unh = alla.findIndex((s) => s.tag === 'UNH')
  const forstaLin = alla.findIndex((s, i) => i > unh && s.tag === 'LIN')
  const slut = alla.findIndex((s, i) => i > unh && s.tag === 'UNT')
  const huvud = alla.slice(Math.max(unh, 0), forstaLin >= 0 ? forstaLin : slut >= 0 ? slut : undefined)
  const { groups } = prodatRegisterGroups(input.rawSegments, una, input.code)
  // Fält i register 2 och senare prövas inte här (P 26.A r4 s. 16, 117; T 24.A r7 §7.5).
  const objekt: Omfang[] = groups
    .filter((g) => g.messageIndex === 0 && (!g.validRegisterChain || g.registerPosition === 1))
    .map((g) => ({ segment: g.segments, grupp: g }))
  const utfall: RegelUtfall[] = []
  const issues: EdielRulebookIssue[] = []
  const loggade: RegelUtfall[] = []
  const hallna: RegelUtfall[] = []
  for (const rule of faltregler(input)) {
    // krav styr fältkatalogen (mottagningskrav), produkttabell prövas av produktomfang.ts.
    // Ett krav med saknas = fel (t.ex. 321 i Z14VH) prövas här per objekt; ett krav med
    // saknas = inget_fel styr bara fältkatalogen.
    if ((rule.utvardering.kontroll === 'krav' && evaluatePeriodParam(rule, input.at, 'saknas') !== 'fel') || rule.utvardering.kontroll === 'produkttabell') continue
    const p = plats(rule, input.at)
    if (!p) continue
    const omfang: Omfang[] = p.huvud || p.tag === 'UNB' ? [{ segment: huvud, grupp: null }] : objekt
    for (const o of omfang) {
      const f = fakta(rule, o, huvud, alla, input.at, una)
      if (!f) continue
      const resultat = evaluateRule(rule.id, f, input.at)
      const post = { ...resultat, objekt: o.grupp ? o.grupp.lineIndex : null }
      utfall.push(post)
      if (resultat.utfall.status !== 'fail') continue
      const issue = regelIssue(rule, resultat, input, o, una)
      if (issue) issues.push(issue)
      else {
        loggade.push(post)
        if (reservHall(rule, resultat, input.at)) hallna.push(post)
      }
    }
  }
  if (hallna.length) issues.push(reservIssue(hallna))
  return { utfall, issues, loggade, hallna }
}

/**
 * Reservplanen (steg 7): en regel som visar sig felaktig efter ett anvisningsbyte sätts i läget
 * `logg` i en ny utgåva, med periodens parameter `reserv: 'hall'`. Regeln avvisar då inte längre
 * (ingen negativ APERAK på en felaktig regel), men ett meddelande som regeln underkänner hålls för
 * manuell granskning och larmet `rule_reserve_hold` går (ruleReserveHoldAlarm).
 */
function reservHall(rule: Regel, resultat: RegelResultat, at: string | Date): boolean {
  return resultat.period.lage === 'logg' && evaluatePeriodParam(rule, at, 'reserv') === 'hall'
}

export const EDIEL_RULE_RESERVE_HOLD = 'EDIEL_RULE_RESERVE_HOLD'

/** Blockerande utan nationell diagnos: meddelandet går till intern granskning, ingen APERAK skapas. */
function reservIssue(hallna: readonly RegelUtfall[]): EdielRulebookIssue {
  const regler = [...new Set(hallna.map((post) => post.ruleId))].sort()
  return {
    severity: 'error',
    blocking: true,
    code: EDIEL_RULE_RESERVE_HOLD,
    title: 'Meddelandet hålls enligt reservplanen för en regel i läget logg',
    description: `Regler i läget logg med reservplan underkände meddelandet: ${regler.join(', ')} (utgåva ${hallna[0].editionHash}). Meddelandet hålls för manuell granskning; ingen APERAK skapas av regeln.`,
    fieldPath: regler.join(','),
  }
}
