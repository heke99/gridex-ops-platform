// Mottagningskontroll av UTILTS ur regelregistret (rättningsplanen steg 6, spår 6b).
//
// Kontrollerna är regler i lib/ediel/rules/ (utvärderaren `utiltsfaltkontroll`). Den här
// modulen äger bara läsningen av meddelandet: den hämtar reglerna för steget
// validering med rulesForStage, läser fältet enligt regelns params.utdrag, låter
// registret utvärdera regeln (evaluateRule) och gör om ett underkänt utfall till en
// APERAK-diagnos. Kod (ERC), fält (A904) och läge kommer ur regeln:
// - läge aktiv: diagnosen är ett anvisningsfel som styr kvittensen;
// - läge logg: utfallet mäts och sparas med regel-id och utgåva men styr inget.
// Inga egna kodlistor finns här.

import { segmentComposite, segmentUntrimmedRaw, tokenizeEdifact, type EdifactTokenizedSegment } from '@/lib/ediel/core/edifactTokenizer'
import { validateUnsmGrammar } from '@/lib/ediel/core/unsmGrammar'
import type { EdifactServiceStringAdvice } from '@/lib/ediel/core/una'
import type { Regel } from '@/lib/ediel/rules/defineRule'
import { evaluateRule, periodAt, rulesForStage } from '@/lib/ediel/rules/registry'
import type { UtiltsValidationIssue } from '@/lib/ediel/utiltsEngine.part-1'
import { resolveUtiltsTransactionId } from '@/lib/ediel/utilts/transactionIdentity'
import { findUtiltsTimeSeriesProducts, UTILTS_TSP_SOURCE } from '@/lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue'
import { canonicalUtiltsTransactions, inUtiltsHeaderSlot, qualifiedE66Extensions, type CanonicalUtiltsTransaction, reviewS02ForecastQuality, type S02ForecastQuality } from './canonicalObservationScope'
import { observationOffset, reviewReadingGroups, reviewS07Observations, s07Measurement, type E66ReadingReview, type S07ObservationReview } from './e66ReadingReview'
import { reviewE31HourlyPrecision, type E31HourlyPrecisionReview } from './quantityPrecision'
import { readPointCounts, reviewPointCounts, type PointCountReview, type PointCountResult } from './pointCounts'
import { resolveEdielGuideAcceptance } from '@/lib/ediel/rulebook/guideRegistry'
import { stockholmDatum } from '@/lib/ediel/rules/tid'
import { UTILTS_25_A_5_SOURCE } from '@/lib/ediel/rulebook/utilts25A5'
import { validUtiltsEdielIdentity } from './headerIdentityGuide'
import { parseUtiltsTimeSeriesProduct } from './fieldMatrixConditions'

const UTVARDERARE = 'utiltsfaltkontroll'
/** Regler på familjenivå (t.ex. dokumentkoden) har meddelandet UTILTS i sitt scope. */
const FAMILJENIVA = 'UTILTS'

type Kval = { readonly element: number; readonly komponent: number; readonly varde: string }
type Utdrag = {
  readonly segment?: string
  readonly element?: number | readonly number[]
  readonly komponent?: number
  readonly kval?: Kval
  /** CAV som följer närmast efter CCI med C240/7037 = efterCci. */
  readonly efterCci?: string
  /** Bara transaktionens huvud (före första SEQ) eller bara observationerna. */
  readonly del?: 'huvud' | 'observation'
  /** DTM i SG11 som följer närmast efter QTY med denna kvalificerare. */
  readonly efterQty?: string
  readonly namngivet?: string
  /** Fältnumret som ett namngivet utdrag avser (t.ex. 262 eller 510 för produktIdentitet). */
  readonly faltNr?: string
  readonly katalogSha256?: string
  readonly energi?: Readonly<Record<string, {
    readonly falt: string
    readonly kval: string
    readonly plus: readonly number[]
    readonly minus: readonly number[]
  }>>
}

export type UtiltsRegelMatning = {
  readonly ruleId: string
  readonly editionHash: string
  readonly falt: string
  readonly erc: string | null
  /** Regelns vidFel, t.ex. "ERC 42" eller "531 E50". */
  readonly vidFel: string
  readonly orsak: string
  readonly varde: string
  readonly transaktion: string | null
}

export type UtiltsRegisterKontroll = {
  /** Anvisningsfel ur regler i läge aktiv. Huvudfel har ingen transaktionsreferens. */
  readonly aktivaHuvud: readonly UtiltsValidationIssue[]
  readonly aktivaTransaktion: readonly UtiltsValidationIssue[]
  /** Utfall ur regler i läge logg: mäts, styr inte kvittensen. */
  readonly loggade: readonly UtiltsRegelMatning[]
  /** Regler i läge logg som prövades mot meddelandet (med eller utan underkänt utfall). */
  readonly bedomdaLogg?: readonly string[]
  /** Fristående fysisk avstämning. Ändrar varken kvittens, loggregler eller lagring. */
  readonly s02ForecastQuality?: readonly S02ForecastQuality[]
  /** AV09. Egen transaktionskontroll även om IDE saknar observationer. */
  readonly s07Transactions?: readonly S07TransactionReview[]
  /** AV09 och B.U530. Manuellt underlag per observation, utan beslut om tid eller utskick. */
  readonly s07Observations?: readonly S07ObservationReview[]
  /** U 25.A-5 §3.6.4. Timvärden jämförs med standardprecisionen. Avtalsundantag måste prövas separat. */
  readonly e31HourlyPrecision?: readonly E31HourlyPrecisionReview[]
  readonly e66Readings?: readonly E66ReadingReview[]
  readonly s05Fields?: readonly S05ProductReview[]
  readonly pointCounts?: readonly PointCountResult[]
}

type Omfang = {
  readonly segment: readonly EdifactTokenizedSegment[]
  readonly transaktion: string | null
  readonly index?: number
  readonly zone?: ReturnType<typeof observationOffset>
}

const TOM: UtiltsRegisterKontroll = Object.freeze({ aktivaHuvud: [], aktivaTransaktion: [], loggade: [] })

function harKval(segment: EdifactTokenizedSegment, kval: Kval | undefined, una: EdifactServiceStringAdvice): boolean {
  return !kval || (segmentComposite(segment, kval.element, una)[kval.komponent] ?? '').trim() === kval.varde
}

function element(segment: EdifactTokenizedSegment, index: number, komponent: number, una: EdifactServiceStringAdvice): string | null {
  const varde = segmentComposite(segment, index, una)[komponent]
  return varde === undefined ? null : varde.trim()
}

function delar(segment: readonly EdifactTokenizedSegment[], del: Utdrag['del']): readonly EdifactTokenizedSegment[] {
  if (!del) return segment
  const forsta = segment.findIndex((s) => s.tag === 'SEQ')
  const grans = forsta < 0 ? segment.length : forsta
  return del === 'huvud' ? segment.slice(0, grans) : segment.slice(grans)
}

/** Värden enligt ett generiskt utdrag. Ett element som saknas helt ger inget värde; ett tomt element ger ''. */
function generiskaVarden(omfang: Omfang, utdrag: Utdrag, una: EdifactServiceStringAdvice): string[] {
  // SG7 i transaktionens huvud får aldrig fyllas av en CAV i observationens SG12.
  const sg7 = utdrag.efterCci === 'E02' || utdrag.efterCci === 'E12'
  const segment = delar(omfang.segment, utdrag.del ?? (sg7 ? 'huvud' : undefined))
  const komponent = utdrag.komponent ?? 0
  const index = utdrag.element === undefined ? [] : Array.isArray(utdrag.element) ? utdrag.element : [utdrag.element as number]
  const varden: string[] = []
  segment.forEach((s, plats) => {
    if (s.tag !== utdrag.segment || !harKval(s, utdrag.kval, una)) return
    if (utdrag.efterCci) {
      const foregaende = segment[plats - 1]
      if (!foregaende || foregaende.tag !== 'CCI' || element(foregaende, 3, 0, una) !== utdrag.efterCci) return
    }
    if (utdrag.efterQty) {
      const qty = segment.slice(0, plats).reverse().find((x) => ['QTY', 'PRI', 'MOA', 'SEQ'].includes(x.tag))
      if (!qty || qty.tag !== 'QTY' || element(qty, 1, 0, una) !== utdrag.efterQty) return
    }
    for (const i of index) {
      const v = element(s, i, komponent, una)
      if (v !== null && (index.length === 1 || v !== '')) varden.push(v)
    }
  })
  return varden
}

function bpi(huvud: readonly EdifactTokenizedSegment[], una: EdifactServiceStringAdvice): string[] | null {
  const unb = huvud.find((s) => s.tag === 'UNB')
  const varde = unb ? element(unb, 7, 0, una) : null
  const delar = varde ? varde.toUpperCase().split('-') : []
  return delar.length === 4 ? delar : null
}

function underordnadeRoller(huvud: readonly EdifactTokenizedSegment[], una: EdifactServiceStringAdvice): string[] {
  return huvud
    .filter((s) => s.tag === 'NAD')
    .map((s) => element(s, 1, 0, una) ?? '')
    .filter((roll) => roll !== 'MS' && roll !== 'MR')
}

function upplosning(segment: readonly EdifactTokenizedSegment[], una: EdifactServiceStringAdvice): { varde: string; format: string } | null {
  const dtm = delar(segment, 'huvud').find((s) => s.tag === 'DTM' && element(s, 1, 0, una) === '354')
  return dtm ? { varde: element(dtm, 1, 1, una) ?? '', format: element(dtm, 1, 2, una) ?? '' } : null
}

/** EDIFACT-tid (format 203 eller slutet av 719) som zonad ISO-tid med deklarerad UTC-offset (DTM+735). */
function zonadTid(varde: string, format: string, offset: string | null): string | null {
  const tid = format === '719' ? varde.slice(12) : format === '203' ? varde : null
  if (!tid || !/^\d{12}$/.test(tid) || !offset || !/^[+-](?:0\d|1[0-2])[0-5]\d$/.test(offset)) return null
  // Ett ogiltigt kalenderdatum (t.ex. 30 februari) prövas av sin egen formatkontroll, inte här.
  const [ar, manad, dag, timme, minut] = [tid.slice(0, 4), tid.slice(4, 6), tid.slice(6, 8), tid.slice(8, 10), tid.slice(10, 12)].map(Number)
  const kontroll = new Date(Date.UTC(ar, manad - 1, dag, timme, minut))
  if (kontroll.getUTCMonth() !== manad - 1 || kontroll.getUTCDate() !== dag || kontroll.getUTCHours() !== timme || kontroll.getUTCMinutes() !== minut) return null
  return `${tid.slice(0, 4)}-${tid.slice(4, 6)}-${tid.slice(6, 8)}T${tid.slice(8, 10)}:${tid.slice(10, 12)}:00${offset.slice(0, 3)}:${offset.slice(3)}`
}

/** Förväntat antal observationer i en period (719) med upplösning n:enhet (801 år, 802 månader, 804 dagar, 806 minuter). */
function observationerIPeriod(period: string, antalPerSteg: string, enhet: string): number | null {
  if (!/^\d{24}$/.test(period) || !/^\d+$/.test(antalPerSteg) || Number(antalPerSteg) <= 0) return null
  const tid = (t: string) => Date.UTC(Number(t.slice(0, 4)), Number(t.slice(4, 6)) - 1, Number(t.slice(6, 8)), Number(t.slice(8, 10)), Number(t.slice(10, 12)))
  const [fran, till] = [period.slice(0, 12), period.slice(12)]
  const n = Number(antalPerSteg)
  let steg: number
  if (enhet === '806' || enhet === '804') steg = (tid(till) - tid(fran)) / ((enhet === '806' ? 60_000 : 86_400_000) * n)
  else if (enhet === '802' || enhet === '801') {
    const manader = (Number(till.slice(0, 4)) - Number(fran.slice(0, 4))) * 12 + Number(till.slice(4, 6)) - Number(fran.slice(4, 6))
    if (fran.slice(6) !== till.slice(6)) return null
    steg = enhet === '802' ? manader / n : manader / (12 * n)
  } else return null
  return Number.isInteger(steg) && steg > 0 ? steg : null
}

function utcOffset(huvud: readonly EdifactTokenizedSegment[], una: EdifactServiceStringAdvice): string | null {
  const dtm = huvud.find((s) => s.tag === 'DTM' && element(s, 1, 0, una) === '735')
  return dtm ? element(dtm, 1, 1, una) : null
}

type Las = {
  readonly readingGroups: (scope: Omfang) => readonly E66ReadingReview[]
  readonly huvud: readonly EdifactTokenizedSegment[]
  readonly una: EdifactServiceStringAdvice
  readonly meddelande: string
  readonly mottagen: string | null
  readonly leveranser: ReadonlyMap<string, { fran: string; till: string | null }>
  readonly anlaggningar: ReadonlyMap<string, boolean>
  readonly bilateraltAvtal: boolean | null
}

// TSP20260928 kolumn 44 medger även S05 för två produkter som står under
// S01 i kolumn 10. Återanvänd samma produktrad för enhetskravet på prisgrenen.
// Detta ger inte i sig behörighet att använda produkten.
function produktRaderForMatning(omfang: Omfang, las: Pick<Las, 'una' | 'meddelande'>) {
  const produkt = parseUtiltsTimeSeriesProduct({
    kind: 'transaction', messageIndex: 0, referenceNumber: omfang.transaktion,
    messageCode: las.meddelande, segments: [...delar(omfang.segment, 'huvud')], observations: [],
  }, las.una)
  if (produkt.kind === 'qualified') return produkt.rows
  if (produkt.kind !== 'unqualified' || las.meddelande !== 'S05'
    || UTILTS_TSP_SOURCE.sha256 !== '53034f2fd3de416a84f755b454fc72378930126446909cee5eae968111db816b') return []
  return findUtiltsTimeSeriesProducts('S01', produkt.tuple).filter(r =>
    (r.row === 2 && r.productCode === '5031') || (r.row === 58 && r.productCode === 'M346Q'))
}

export function s05UnitProduct(tx: CanonicalUtiltsTransaction, una: EdifactServiceStringAdvice): string | null {
  const rows = produktRaderForMatning({ segment: tx.segments, transaktion: tx.transactionId }, { una, meddelande: 'S05' })
  return rows.length === 1 && rows[0].unitField === '264' ? rows[0].productCode : null
}

type PartyReview = 'notRequired' | 'unknown' | 'review' | 'unpaired' | 'conflict' | 'invalid'
type S05ProductReview = {
  transactionIndex: number
  product: string | null
  fields: Record<'524' | '525' | '526', PartyReview> & { '264': 'unknown' | 'present' | 'missing' | 'invalid' }
}

// U25 s. 56–57, 79, 85. D29–31 och D34. TSP20260928 kolumn 44.
// Tomma aktörsceller ger inget krav och inget stöd för automatiskt avslag.
// Avstämningen identifierar varken den verkliga parten eller ett mandat.
function reviewS05Fields(o: Omfang, las: Pick<Las, 'una' | 'meddelande'>, transactionIndex: number): S05ProductReview {
  const unknown: S05ProductReview = {
    transactionIndex, product: null,
    fields: { '524': 'unknown', '525': 'unknown', '526': 'unknown', '264': 'unknown' },
  }
  const { una } = las
  const rows = produktRaderForMatning(o, las)
  const row = rows[0]
  if (rows.length !== 1 || !((row.row === 2 && row.productCode === '5031') || (row.row === 58 && row.productCode === 'M346Q'))
    || row.identityFields.join() !== '260a' || row.unitField !== '264'
    || element(o.segment[0], 1, 0, una) !== '24' || !element(o.segment[0], 2, 0, una)) return unknown

  const head = delar(o.segment, 'huvud')
  const parties = head.filter(s => s.tag === 'NAD')
  const role = (code: string) => parties.filter(s => element(s, 1, 0, una) === code)
  const by = role('BY'), se = role('SE'), ez = role('EZ')
  const alternative = role('DDK').length > 0 || role('DDQ').length > 0
  function party(items: typeof parties, paired: boolean): PartyReview {
    if (items.length > 1 || parties.length > 2) return 'invalid'
    if (items.length) {
      const [id, qualifier, agency, ...extra] = segmentComposite(items[0], 2, una)
      if (!validUtiltsEdielIdentity(id) || qualifier !== 'SVK' || agency !== '260' || extra.length
        || segmentUntrimmedRaw(items[0]).trimStart() !== items[0].raw
        || segmentComposite(items[0], 1, una)[0].trim() !== segmentComposite(items[0], 1, una)[0]
        || segmentComposite(items[0], 1, una).length !== 1 || items[0].elements.length !== 3) return 'invalid'
    }
    if (paired && Boolean(by.length) !== Boolean(se.length)) return 'unpaired'
    if (!items.length) return 'notRequired'
    if (!paired && alternative) return 'conflict'
    return 'review'
  }
  // 264 prövas bara för belagd värdetyp. Anta ingen viss prisenhet.
  const values = delar(o.segment, 'observation').filter(s => ['QTY', 'PRI', 'MOA'].includes(s.tag))
  // V.D34, U s.57,85. Ett belopp får inte dölja prisets eller energins
  // enhet. Enbart MOA ger inget underlag för enhetsgranskning.
  const measured = values.filter(s => s.tag !== 'MOA' || segmentComposite(s, 1, una)[0] !== '9')
  const supported = measured.length > 0 && measured.every(s => row.valueField === '523'
    ? s.tag === 'PRI' : s.tag === 'QTY' && element(s, 1, 0, una) === '136')
  const units = head.filter(s => s.tag === 'MEA')
  // U s.85: 6311 = AAZ, C502 används inte och endast 6411 (an..3)
  // får anges i C174. Enhetens kodlista prövas separat.
  const [mea] = units
  const purpose = segmentComposite(mea, 1, una)
  const [unit, ...extra] = segmentComposite(mea, 3, una)
  const valid = units.length === 1 && mea.elements.length === 4 && mea.elements[2] === ''
    && purpose.length === 1 && purpose[0] === 'AAZ' && extra.length === 0
    && segmentUntrimmedRaw(mea).trimStart() === mea.raw && unit && unit.length <= 3 && unit.trim() === unit
  return { transactionIndex, product: row.productCode, fields: {
    '524': party(by, true), '525': party(se, true), '526': party(ez, false),
    '264': !supported ? 'unknown' : !units.length ? 'missing' : valid ? 'present' : 'invalid',
  } }
}

type S07Presence = 'present' | 'missing' | 'invalid'
type S07AreaReview = S07Presence | 'unexpected' | 'omitted' | 'unresolved'
export type S07TransactionReview = {
  locationLimitExceeded: boolean
  energyUnitReview: 'kwh' | 'agreement_review' | 'unresolved'
  transactionIndex: number
  transactionId: string | null
  segmentIndex: number
  fields: {
    '209': S07Presence
    '260a': S07AreaReview
    '260b': S07AreaReview
    '260c': S07AreaReview
    '264': S07Presence | 'source_conflict'
    '513': S07Presence | 'agreement_review'
  }
}

// U 25.A-5 s. 54–55, 57, 78, 85, 88–89 och 124–127. AV09. En läsbar
// identitet styrker varken anläggningens avtalskoppling eller ett mandat.
function reviewS07Transaction(tx: CanonicalUtiltsTransaction, una: EdifactServiceStringAdvice, units: readonly string[], qualified: boolean): S07TransactionReview {
  const head = delar(tx.segments, 'huvud')
  const exact = (s: EdifactTokenizedSegment) => segmentUntrimmedRaw(s).trimStart() === s.raw
  const locations = head.filter(s => s.tag === 'LOC')
  function location(qualifier: string): S07Presence {
    const matches = locations.filter(s => element(s, 1, 0, una) === qualifier)
    if (!matches.length) return 'missing'
    const [loc] = matches
    const code = segmentComposite(loc, 1, una)
    const [value, list, agency, ...extra] = segmentComposite(loc, 2, una)
    if (matches.length !== 1 || !inUtiltsHeaderSlot(tx, loc) || !exact(loc) || (!qualified && (loc.elements.length !== 3 || extra.length)) ||
        code.length !== 1 || code[0] !== qualifier || !value || value.trim() !== value) return 'invalid'
    if (qualifier !== '172') return Array.from(value).length === 3 && list === 'SVK' && agency === '260' ? 'present' : 'invalid'
    if (list || value.length > 35) return 'invalid'
    if (agency === '89') return 'present'
    if (agency !== '9' || !/^\d{18}$/.test(value)) return 'invalid'
    const sum = [...value].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 1 : 3), 0)
    return sum % 10 === 0 ? 'present' : 'invalid'
  }

  const { unit, activeEnergy } = s07Measurement(tx, una, qualified)
  function measurement(): S07TransactionReview['fields']['264'] {
    if (!head.some(s => s.tag === 'MEA')) return 'missing'
    if (!unit) return 'invalid'
    // U s.85 tar upp CEL och SEC, men de saknas i bilaga 1 s.126.
    if (unit === 'CEL' || unit === 'SEC') return 'source_conflict'
    return units.includes(unit) ? 'present' : 'invalid'
  }

  // SG7 följer SG5/SG6 och består av högst tre omedelbara CCI/CAV-par.
  const markers = head.filter(s => s.tag === 'CCI' && element(s, 3, 0, una) === 'E12')
  function installationType() {
    if (markers.length !== 1) return null
    const first = head.findIndex(s => s.tag === 'CCI' || s.tag === 'CAV')
    // Vid saknad SEQ får en egenskap i SG12 inte flyttas upp till SG7.
    if (head.slice(0, first).some(s => ['QTY', 'PRI', 'MOA', 'PCD', 'CUX'].includes(s.tag))) return null
    const groups = head.slice(first)
    if (groups.length > 6 || groups.length % 2 ||
        groups.some((s, i) => s.tag !== (i % 2 ? 'CAV' : 'CCI'))) return null
    const [cci] = markers
    const cav = head[head.indexOf(cci) + 1]
    const key = segmentComposite(cci, 3, una)
    const [value, list, agency, ...extra] = segmentComposite(cav, 1, una)
    if (!exact(cci) || !exact(cav) || cci.elements.length !== 4 || cci.elements[1] || cci.elements[2] ||
        (!qualified && key.length !== 3) || key[0] !== 'E12' || key[1] || key[2] !== '260' ||
        cav.elements.length !== 2 || list || agency !== '260' || (!qualified && extra.length)) return null
    return ['E17', 'E18', 'E19', 'E20'].includes(value) ? value : null
  }

  const installation = installationType()
  function area(qualifier: string): S07AreaReview {
    const state = location(qualifier)
    if (state === 'invalid') return state
    if (!installation) return 'unresolved'
    const required = installation === 'E20' ? qualifier !== '239' : qualifier === '239'
    if (required) return state
    return state === 'present' ? 'unexpected' : 'omitted'
  }

  const unitState = measurement()
  return {
    transactionIndex: tx.transactionIndex, transactionId: tx.transactionId, segmentIndex: tx.segmentIndex,
    locationLimitExceeded: locations.length > 3,
    energyUnitReview: !activeEnergy || unitState !== 'present' ? 'unresolved' : unit === 'KWH' ? 'kwh' : 'agreement_review',
    fields: {
      '209': location('172'), '260a': area('239'), '260b': area('232'), '260c': area('233'),
      '264': unitState,
      '513': !markers.length ? 'missing' : !installation ? 'invalid' : installation === 'E19' ? 'agreement_review' : 'present',
    },
  }
}

/** U 25.A-5 s. 36, 132. En fast riktning måste vara belagd för just energiraden. */
function aggregatTecken(utdrag: Utdrag, omfang: Omfang, las: Las) {
  const regel = utdrag.energi?.[las.meddelande]
  if (!regel || utdrag.katalogSha256 !== UTILTS_TSP_SOURCE.sha256) return null
  const rader = produktRaderForMatning(omfang, las)
  const energi = rader.filter(r => r.valueField === regel.falt)
  if (energi.length !== 1) return null
  const plus = regel.plus.includes(energi[0].row)
  const minus = regel.minus.includes(energi[0].row)
  if (plus === minus) return null
  const varden: string[] = []
  for (const s of delar(omfang.segment, 'observation')) {
    if (s.tag !== 'QTY') continue
    const [kval, varde] = segmentComposite(s, 1, las.una)
    if (kval !== regel.kval || !varde || !/^-?\d+(?:[.,]\d+)?$/.test(varde)) continue
    if ((varde.includes('.') || varde.includes(',')) && !varde.includes(las.una.decimalMark)) continue
    if (!/[1-9]/.test(varde)) continue
    const negativ = varde.startsWith('-')
    varden.push(negativ === minus ? 'RATT_TECKEN' : negativ ? 'NEGATIV' : 'POSITIV')
  }
  return varden.length ? { varden } : null
}

/** Fakta för regeln i ett omfång (huvud eller transaktion), eller null när inget finns att pröva. */
function fakta(rule: Regel, utdrag: Utdrag, omfang: Omfang, las: Las): Record<string, unknown> | null {
  const kontroll = rule.utvardering.kontroll
  const { una } = las
  if (utdrag.namngivet === 'underordnadRoll') return { varden: underordnadeRoller(las.huvud, una) }
  if (utdrag.namngivet === 'bpiRollMot509') {
    const delarBpi = bpi(las.huvud, una)
    const roller = underordnadeRoller(las.huvud, una).filter(Boolean)
    return { par: delarBpi && roller.length === 1 ? [[delarBpi[1], roller[0]]] : [] }
  }
  if (utdrag.namngivet === 'bpiSuffixMotUpplosning') {
    const suffix = bpi(las.huvud, una)?.[3] ?? ''
    const u = upplosning(omfang.segment, una)
    return { par: (suffix === 'S' || suffix === 'T') && u?.format ? [[suffix, u.format]] : [] }
  }
  if (utdrag.namngivet === 'upplosning') {
    const u = upplosning(omfang.segment, una)
    return { par: u && u.format ? [[u.format, u.varde]] : [] }
  }
  if (utdrag.namngivet === 'unhKatalog') {
    const unh = las.huvud.find((s) => s.tag === 'UNH')
    const s009 = unh ? segmentComposite(unh, 2, una) : []
    const namn = ['0065', '0052', '0054', '0051']
    return { par: unh ? namn.map((n, i) => [n, (s009[i] ?? '').trim()]) : [] }
  }
  if (utdrag.namngivet === 'leveransperiod') {
    const leverans = omfang.transaktion ? las.leveranser.get(omfang.transaktion) : undefined
    const dtm = delar(omfang.segment, 'huvud').find((s) => s.tag === 'DTM' && element(s, 1, 0, una) === '324')
    const offset = utcOffset(las.huvud, una)
    const varde = dtm ? element(dtm, 1, 1, una) ?? '' : ''
    const fran = zonadTid(varde.slice(0, 12), '203', offset)
    const till = zonadTid(varde, '719', offset)
    if (!leverans || !fran || !till) return null
    return { fran, till, leveransFran: leverans.fran, leveransTill: leverans.till }
  }
  if (utdrag.namngivet === 'periodslutMot532') {
    // G2-S05-532: transaktionens periodslut (DTM+324, 719) mot registrerings-/uppdateringstiden (DTM+368, 532).
    const huvud = delar(omfang.segment, 'huvud')
    const period = huvud.find((s) => s.tag === 'DTM' && element(s, 1, 0, una) === '324')
    const uppdaterad = huvud.find((s) => s.tag === 'DTM' && element(s, 1, 0, una) === '368')
    const offset = utcOffset(las.huvud, una)
    const slut = period ? zonadTid(element(period, 1, 1, una) ?? '', element(period, 1, 2, una) ?? '', offset) : null
    const grans = uppdaterad ? zonadTid(element(uppdaterad, 1, 1, una) ?? '', element(uppdaterad, 1, 2, una) ?? '', offset) : null
    return slut && grans ? { par: [[slut, grans]] } : null
  }
  if (utdrag.namngivet === 'anlaggningKand') {
    // F-E10: transaktionens anläggning (LOC+172) mot matchningen. Utan matchning prövas inget.
    const loc = delar(omfang.segment, 'huvud').find((s) => s.tag === 'LOC' && element(s, 1, 0, una) === '172')
    const id = loc ? element(loc, 2, 0, una) : null
    if (!id || !las.anlaggningar.has(id)) return null
    return { varden: [las.anlaggningar.get(id) ? 'KAND' : 'OKAND'], typ: las.meddelande }
  }
  if (utdrag.namngivet === 'svenskAvsandareOffset') {
    // Svensk avsändare: NAD+MS med Ediel-id (C082 SVK/260). Andra avsändare prövas inte.
    const ms = las.huvud.find((s) => s.tag === 'NAD' && element(s, 1, 0, una) === 'MS')
    const svensk = ms !== undefined && element(ms, 2, 1, una) === 'SVK' && element(ms, 2, 2, una) === '260'
    const offset = utcOffset(las.huvud, una)
    return { varden: svensk && offset ? [offset] : [], typ: las.meddelande }
  }
  if (utdrag.namngivet === 'bilateraltAvtal') {
    // G2-S02-AVTAL: rutten kräver en registrerad bilateral överenskommelse med avsändaren.
    // Avräkningsmetoden står inte i S02 (alltid månadsvärden), så varje S02 mäts i läge logg.
    // Svaret är förhämtat asynkront (bilateralaAvtal.ts); utan förhämtning prövas inget.
    if (las.bilateraltAvtal === null) return null
    return { varden: [las.bilateraltAvtal ? 'AVTAL' : 'SAKNAS'], typ: las.meddelande }
  }
  if (utdrag.namngivet === 'aggregatTecken') return aggregatTecken(utdrag, omfang, las)
  if (utdrag.namngivet === 'negativKvantitet') {
    // G2-S02-BILATERAL-DRIFTVAL: negativa värden ska inte förekomma (QTY/C186/6060).
    const varden = omfang.segment.filter((s) => s.tag === 'QTY').map((s) => element(s, 1, 1, una) ?? '')
      .filter((v) => /^-?\d+(?:[.,]\d+)?$/.test(v)).map((v) => (v.startsWith('-') && Number(v.replace(',', '.')) < 0 ? 'NEGATIV' : 'EJ_NEGATIV'))
    return { varden, typ: las.meddelande }
  }
  if (utdrag.namngivet === 'observationerMotPeriod' || utdrag.namngivet === 'antalObservationer') {
    // F-E87: antalet observationer (QTY+135/136 efter första SEQ) mot leveransperioden
    // (DTM+324, 719) och upplösningen (DTM+354). Utan läsbar period eller upplösning prövas inget.
    const antal = delar(omfang.segment, 'observation').filter((s) => s.tag === 'QTY' && ['135', '136'].includes(element(s, 1, 0, una) ?? '')).length
    if (utdrag.namngivet === 'antalObservationer') return antal ? { varden: [String(antal)], typ: las.meddelande } : null
    const huvudDel = delar(omfang.segment, 'huvud')
    const period = huvudDel.find((s) => s.tag === 'DTM' && element(s, 1, 0, una) === '324')
    const u = upplosning(omfang.segment, una)
    const varde = period ? element(period, 1, 1, una) ?? '' : ''
    const forvantat = u ? observationerIPeriod(varde, u.varde, u.format) : null
    return forvantat === null ? null : { par: [[String(antal), String(forvantat)]] }
  }
  if (utdrag.namngivet === 'pagaendeByte') {
    // F-ERR-531 (del: E47): avtalsstarten (fält 210, DTM+324 start) ska motsvara ett eget
    // pågående leverantörsbyte, dvs. den matchade leveransens startdag. Utan matchad leverans prövas inget.
    const leverans = omfang.transaktion ? las.leveranser.get(omfang.transaktion) : undefined
    const dtm = delar(omfang.segment, 'huvud').find((s) => s.tag === 'DTM' && element(s, 1, 0, una) === '324')
    const start = zonadTid((dtm ? element(dtm, 1, 1, una) ?? '' : '').slice(0, 12), '203', utcOffset(las.huvud, una))
    if (!leverans || !start) return null
    const dag = (iso: string) => new Date(Date.parse(iso) + 3_600_000).toISOString().slice(0, 10)
    return { varden: [dag(start) === dag(leverans.fran) ? 'BYTE' : 'INGET_BYTE'], typ: las.meddelande }
  }
  if (utdrag.namngivet === 'villkor507b') {
    // F-VILLKOR (del: 507b): observationens antal mätpunkter (CAV efter CCI+++Z01 i SG12)
    // anges bara om transaktionens default 507a finns och skiljer sig.
    // U 25.A-5 s. 52, 61, 88–89, 98–99 och 128. SG12 hör till egen
    // SG11. Varken en annan SEQ eller en annan värdetyp får lämna 507b.
    const { defaults: grund, observations, unreadableDefault } = readPointCounts(omfang.segment, una, las.meddelande === 'S03' ? '135' : '136', true)
    if (unreadableDefault || new Set(grund).size > 1) return null
    const a = grund[0] ?? null
    const b = observations.flatMap(o => o.values)
    if (!b.length) return null
    return { par: b.map((v) => [a === null ? 'UTAN_507A' : v === a ? 'LIKA_507A' : 'OK', 'OK']) }
  }
  if (utdrag.namngivet === 'produktIdentitet') {
    // F-PRODKATALOG: identitetsfältet (262 i NAD+DDK, 510 i NAD+DDQ) ska finnas när
    // tidsserieprodukten (PIA+1, fem C212) anger det och saknas annars (TSP20260928).
    // Okänd eller ofullständig produkt prövas inte här.
    const nad = utdrag.faltNr === '262' ? 'DDK' : utdrag.faltNr === '510' ? 'DDQ' : null
    if (!nad) return null
    const huvud = delar(omfang.segment, 'huvud')
    const rader = produktRaderForMatning(omfang, las)
    if (!rader.length) return null
    const kravs = rader.map((r) => r.identityFields.includes(utdrag.faltNr!))
    if (kravs.some((k) => k !== kravs[0])) return null
    const finns = huvud.some((s) => s.tag === 'NAD' && element(s, 1, 0, una) === nad && (element(s, 2, 0, una) ?? '') !== '')
    return { par: [[kravs[0] ? 'KRAVS' : 'EJ', finns ? 'KRAVS' : 'EJ']] }
  }
  if (utdrag.namngivet === 'errOriginalReferens') {
    // F-ERR-MOTTAG 504: originalets BGM/C106/1004 i RFF vars kvalificerare (503) är
    // originalets meddelandetyp, alltså varje RFF i transaktionen utom RFF+TN (529).
    const varden = omfang.segment
      .filter((s) => s.tag === 'RFF' && (element(s, 1, 0, una) ?? '') !== 'TN' && (element(s, 1, 0, una) ?? '') !== '')
      .map((s) => element(s, 1, 1, una) ?? '')
    return { varden }
  }
  if (utdrag.namngivet) throw new Error(`ediel_utilts_register_utdrag_okant:${rule.id}:${utdrag.namngivet}`)
  if (kontroll === 'ejFramtid') {
    if (utdrag.efterQty) {
      // SG11/530a,b hör enbart till eget värde och har alltid format 203.
      const tider = las.readingGroups(omfang).flatMap(r => r.qualifier === utdrag.efterQty ? r.reportedTimes : [])
      return las.mottagen ? { tider, mottagen: las.mottagen } : { tider }
    }
    const offset = utcOffset(las.huvud, una)
    const komponent = utdrag.komponent ?? 1
    const tider: string[] = []
    for (const s of delar(omfang.segment, utdrag.del)) {
      if (s.tag !== utdrag.segment || !harKval(s, utdrag.kval, una)) continue
      const tid = zonadTid(element(s, 1, komponent, una) ?? '', element(s, 1, komponent + 1, una) ?? '', offset)
      if (tid) tider.push(tid)
    }
    return las.mottagen ? { tider, mottagen: las.mottagen } : { tider }
  }
  const varden = generiskaVarden(omfang, utdrag, una)
  if (kontroll === 'kodlista') return { varden: varden.filter((v) => v !== ''), typ: las.meddelande }
  return { varden }
}

function aperakText(erc: string | null, varde: string): string {
  if (erc === '41') return 'MANDATORY FIELD MISSING'
  return varde ? `INCORRECT DATA ${varde}`.slice(0, 70) : 'INCORRECT DATA'
}

function transaktioner(segment: readonly EdifactTokenizedSegment[], una: EdifactServiceStringAdvice): Omfang[] {
  const scopes: Omfang[] = []
  let header = -1
  let zone: ReturnType<typeof observationOffset> = null
  let start = -1
  for (let i = 0; i <= segment.length; i++) {
    const tag = segment[i]?.tag
    if (i < segment.length && !['IDE', 'UNT', 'UNH', 'UNB', 'UNZ'].includes(tag)) continue
    if (start >= 0) {
      const del = segment.slice(start, i)
      const id = segmentComposite(del[0], 2, una)[0] || null
      const index = scopes.length
      scopes.push({ segment: del, transaktion: resolveUtiltsTransactionId(id, index), index, zone })
      start = -1
    }
    if (tag === 'IDE') {
      if (header >= 0) zone = observationOffset(segment.slice(header, i), una)
      header = -1
      start = i
    } else {
      header = tag === 'UNH' ? i : -1
      zone = null
    }
  }
  return scopes
}

type Wire = ReturnType<typeof tokenizeEdifact>
function singleCurrentMessage(
  wire: Wire, meddelande: string, omfangTransaktion: Omfang[],
  input: { at: string; selectedGuideRevision?: string | null },
) {
  const bgm = wire.segments.filter(s => s.tag === 'BGM')
  const unh = wire.segments.filter(s => s.tag === 'UNH')
  const unt = wire.segments.filter(s => s.tag === 'UNT')
  const id = segmentComposite(unh[0], 1, wire.una)[0]
  const type = segmentComposite(unh[0], 2, wire.una)
  const date = stockholmDatum(input.at)
  const guides = date >= UTILTS_25_A_5_SOURCE.effectiveFrom
    ? resolveEdielGuideAcceptance({ family: 'UTILTS', referenceDate: date, associationAssignedCode: 'E5SE5A' })
    : null
  const revision = input.selectedGuideRevision ?? (guides?.previousGuideGraceActive ? null : guides?.current.guideRevision)
  return Boolean(unh.length === 1 && unt.length === 1 && bgm.length === 1 && id?.trim()
    && type.length === 5 && ['UTILTS', 'D', '02B', 'UN', 'E5SE5A'].every((value, i) => type[i] === value)
    && revision === UTILTS_25_A_5_SOURCE.guideRevision
    && guides?.acceptedInbound.some(g => g.guideRevision === revision && g.primarySource?.sha256 === UTILTS_25_A_5_SOURCE.sha256)
    && segmentComposite(unt[0], 2, wire.una)[0] === id
    && segmentComposite(bgm[0], 1, wire.una)[0] === meddelande
    && unh[0].index < bgm[0].index
    && omfangTransaktion.every(o => o.segment[0].index > bgm[0].index && o.segment[0].index < unt[0].index))
}

// Anropas först efter att ett enda meddelande med matchande referens har styrkts.
function messageBody(wire: Wire) {
  const start = wire.segments.findIndex(s => s.tag === 'UNH')
  const end = wire.segments.findIndex(s => s.tag === 'UNT')
  const body = wire.segments.slice(start, end)
  if (!body.some(s => s.tag === 'BGM') || body.some(s => s.tag === 'UNB' || s.tag === 'UNZ')) return undefined
  return body
}

/** Minimalt underlag för manuell granskning. Läs originalet med redan vald
 * guide utan att köra regelbeslutet igen. F264 beskriver bara MEA:s form.
 * F516 anger varken avtalsläge eller grund för en kvittens. */
export function utiltsReceiptFields(input: {
  rawPayload: string | null | undefined; at: string; selectedGuideRevision: string; messageCode: string
}) {
  const { rawPayload, messageCode } = input
  if (!rawPayload || !input.selectedGuideRevision || (messageCode !== 'S05' && messageCode !== 'E31')) return {}
  let wire: Wire
  try {
    wire = tokenizeEdifact(rawPayload)
  } catch {
    // Ogiltig syntax hanteras av mottagningen, aldrig av rapporten.
    return {}
  }
  const scopes = transaktioner(wire.segments, wire.una)
  if (!scopes.length || !singleCurrentMessage(wire, messageCode, scopes, input) || !messageBody(wire)) return {}
  if (messageCode === 'S05') {
    const las = { una: wire.una, meddelande: messageCode }
    return { s05Review: scopes.map((scope, transactionIndex) => {
      const { product, fields } = reviewS05Fields(scope, las, transactionIndex)
      return { transactionIndex, product, fields: { '264': fields['264'] } }
    }) }
  }
  const rows = scopes.flatMap((scope, index) => reviewE31HourlyPrecision(scope.segment, index, wire.una))
  if (!rows.length) return {}
  return { e31HourlyPrecision: rows.map(({ transactionIndex, observationIndex, segmentIndex, decimalCount, exceedsStandardPrecision }) =>
    ({ transactionIndex, observationIndex, segmentIndex, decimalCount, exceedsStandardPrecision })) }
}

/**
 * Kör registrets UTILTS-regler för mottagning. `at` är referenstidpunkten
 * (mottagningsdag) som väljer regelperiod; `mottagenAt` är tidpunkten då
 * meddelandet togs emot (för datum som inte får ligga i framtiden).
 */
export function utiltsRegisterKontroll(input: {
  rawPayload: string | null | undefined
  messageCode: string | null | undefined
  at: string
  mottagenAt?: string | null
  /** Leveransperiod per transaktionsreferens för matchade anläggningar (utiltsTransactionSupplyPeriods). */
  leveranser?: ReadonlyMap<string, { fran: string; till: string | null }>
  /** Matchade anläggnings-id (LOC+172) och om de är kända för tenanten (utiltsMatchedMeteringPoints). */
  anlaggningar?: ReadonlyMap<string, boolean>
  /** Förhämtad bilateral överenskommelse med avsändaren för meddelandetypen (bilateralaAvtal.ts); null = ej förhämtad. */
  bilateraltAvtal?: boolean | null
  /** Fristående avstämning. Styr aldrig kvittens, behörighet eller lagring. */
  pointCountReview?: PointCountReview
  /** Vald utgåva för produktavstämning när flera mottagningsguider delar UNH. */
  selectedGuideRevision?: string | null
}): UtiltsRegisterKontroll {
  const meddelande = String(input.messageCode ?? '').trim().toUpperCase()
  const raw = input.rawPayload ?? ''
  if (!raw.trim()) return TOM
  const wire = tokenizeEdifact(raw)
  const forstaIde = wire.segments.findIndex((s) => s.tag === 'IDE')
  const huvud = forstaIde < 0 ? wire.segments.filter((s) => s.tag !== 'UNT' && s.tag !== 'UNZ') : wire.segments.slice(0, forstaIde)
  const regler = new Map<string, Regel>()
  // Bara regler med en körbar utvärdering (utiltsfaltkontroll) kan pröva ett fält. De är
  // handskrivna: genererade regler har utvärderaren matrisrad (utfallet pending), och
  // en override kan inte byta utvärderare. Matrisraderna som reglerna anger genereras
  // inte längre (tacktaAvHandskrivnaRegler i generated/manifest.json). ursprung:
  // 'handskriven' gör att mottagningen inte läser de genererade filerna.
  for (const scope of [FAMILJENIVA, meddelande].filter(Boolean)) {
    for (const rule of rulesForStage('validering', { familj: 'UTILTS', meddelande: scope, riktning: 'tar_emot', ursprung: 'handskriven' }, input.at)) {
      if (rule.utvardering.typ === UTVARDERARE) regler.set(rule.id, rule)
    }
  }
  if (!regler.size) return TOM
  const omfangTransaktion = transaktioner(wire.segments, wire.una)
  // The fragment for an IDE alone cannot prove T §7.5 directory syntax.
  const qualifiedExtensions = meddelande === 'E66' && qualifiedE66Extensions(wire)
  const groups = new Map<Omfang, E66ReadingReview[]>()
  const readingGroups = (o: Omfang) => {
    if (o.index === undefined) return []
    const existing = groups.get(o)
    if (existing) return existing
    const rows = reviewReadingGroups(o.segment, o.index, wire.una, o.zone ?? null, qualifiedExtensions)
    groups.set(o, rows)
    return rows
  }
  const las: Las = { readingGroups, huvud, una: wire.una, meddelande, mottagen: input.mottagenAt ?? null, leveranser: input.leveranser ?? new Map(), anlaggningar: input.anlaggningar ?? new Map(), bilateraltAvtal: input.bilateraltAvtal ?? null }
  const aktivaHuvud: UtiltsValidationIssue[] = []
  const aktivaTransaktion: UtiltsValidationIssue[] = []
  const loggade: UtiltsRegelMatning[] = []
  const bedomdaLogg = new Set<string>()
  for (const rule of [...regler.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const period = periodAt(rule.id, input.at)
    const params = period.params as { falt: string; niva: 'huvud' | 'transaktion'; utdrag: Utdrag }
    const falt = params.utdrag.energi?.[meddelande]?.falt ?? params.falt
    const omfang: readonly Omfang[] = params.niva === 'huvud' ? [{ segment: huvud, transaktion: null }] : omfangTransaktion
    for (const o of omfang) {
      const f = fakta(rule, params.utdrag, o, las)
      if (!f) continue
      const resultat = evaluateRule(rule.id, f, input.at)
      if (resultat.period.lage !== 'aktiv') bedomdaLogg.add(rule.id)
      if (resultat.utfall.status !== 'fail') continue
      const erc = resultat.vidFel.typ === 'ERC' ? (resultat.vidFel.kod ?? null) : null
      const varde = resultat.utfall.detalj?.varde ?? ''
      const orsak = resultat.utfall.detalj?.orsak ?? 'fail'
      if (resultat.period.lage !== 'aktiv' || erc === null) {
        loggade.push({ ruleId: rule.id, editionHash: resultat.editionHash, falt, erc,
          vidFel: [resultat.vidFel.typ, resultat.vidFel.kod].filter(Boolean).join(' '), orsak, varde, transaktion: o.transaktion })
        continue
      }
      const issue: UtiltsValidationIssue = {
        severity: 'error',
        kind: 'application',
        code: `UTILTS_REGEL_${rule.id}`,
        title: rule.namn,
        description: `${rule.gor} (regel ${rule.id}, utgåva ${resultat.editionHash}).`,
        aperakErcCode: erc,
        aperakFieldCode: falt,
        aperakText: aperakText(erc, varde),
        ...(o.transaktion ? { referenceQualifier: 'ACW', referenceNumber: o.transaktion, lineItemReference: o.transaktion } : {}),
      }
      ;(o.transaktion ? aktivaTransaktion : aktivaHuvud).push(issue)
    }
  }
  const review = input.pointCountReview
  const result = { aktivaHuvud, aktivaTransaktion, loggade, bedomdaLogg: [...bedomdaLogg] }
  if (!review && !['S05', 'E66', 'S02', 'S07', 'E31'].includes(meddelande)) return result
  const single = singleCurrentMessage(wire, meddelande, omfangTransaktion, input)
  if (single && meddelande === 'E66') return { ...result, e66Readings: omfangTransaktion.flatMap(readingGroups) }
  const fields: {
    e31HourlyPrecision?: E31HourlyPrecisionReview[]
    s07Transactions?: S07TransactionReview[]
    s07Observations?: S07ObservationReview[]
    s02ForecastQuality?: S02ForecastQuality[]
    s05Fields?: S05ProductReview[]
  } = {}
  if (single && ['S02', 'S07', 'E31', 'S05'].includes(meddelande)) {
    const body = messageBody(wire)
    if (body) {
      if (meddelande === 'S05') {
        fields.s05Fields = omfangTransaktion.map((o, i) => reviewS05Fields(o, las, i))
      } else if (meddelande === 'E31') {
        fields.e31HourlyPrecision = omfangTransaktion.flatMap((o, index) => reviewE31HourlyPrecision(o.segment, index, wire.una))
      } else if (meddelande === 'S07') {
        const units = utiltsRegelKoder('UTILTS-MOTT-264-KOD', input.at)
        // T §7.5: only ignore unused directory components on a qualified
        // physical message. Keep the original segments for manual review.
        const grammar = validateUnsmGrammar(wire, { direction: 'inbound' })
        const qualified = grammar.qualification === 'qualified' && grammar.syntaxOk
        fields.s07Transactions = canonicalUtiltsTransactions(body, wire.una, 0).map(tx => reviewS07Transaction(tx, wire.una, units, qualified))
        fields.s07Observations = omfangTransaktion.flatMap((o, index) => reviewS07Observations(o.segment, index, wire.una, qualified))
      } else {
        fields.s02ForecastQuality = reviewS02ForecastQuality(canonicalUtiltsTransactions(body, wire.una, 0), wire.una)
      }
    }
  }
  if (!review) return { ...result, ...fields }
  const pointCounts = omfangTransaktion.map((o, i) => reviewPointCounts(
    review, raw, meddelande, o.segment, wire.una, i, single ? produktRaderForMatning(o, las) : [],
  ))
  return { ...result, ...fields, pointCounts }
}

// Utan mottagningstid gäller bara regler utan startdatum (perioder med giltigFran null).
const UTAN_MOTTAGNINGSTID = '1970-01-01T00:00:00Z'

/** Tidpunkten som väljer regelperiod för ett mottaget meddelande: mottagningen, annars när raden skapades. */
export function utiltsRegelTidpunkt(message: { message_received_at?: string | null; created_at?: string | null }): string {
  for (const kandidat of [message.message_received_at, message.created_at]) {
    // Bara tider med uttrycklig zon; en zonlös tid skulle tolkas i värdens tidszon.
    if (typeof kandidat === 'string' && /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(kandidat.trim()) && Number.isFinite(Date.parse(kandidat))) {
      return new Date(Date.parse(kandidat)).toISOString()
    }
  }
  return UTAN_MOTTAGNINGSTID
}

/** Regelparametern `koder` (eller `koderPerTyp[typ]`) vid `at`; tom lista om regeln inte gäller då. */
export function utiltsRegelKoder(ruleId: string, at: string, typ?: string): readonly string[] {
  let params: Readonly<Record<string, unknown>>
  try {
    params = periodAt(ruleId, at).params
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('ediel_rule_not_valid:')) return []
    throw error
  }
  if (Array.isArray(params.koder)) return params.koder as readonly string[]
  const perTyp = params.koderPerTyp as Readonly<Record<string, readonly string[]>> | undefined
  return typ && perTyp && Object.hasOwn(perTyp, typ) ? perTyp[typ] : []
}

// AV09 and D44. Keep only positions and diagnostics in the operator report.
// A reference can repeat and cannot identify the physical IDE by itself.
// Never infer a reading date, transfer a sibling's time or change the ACK.
export function s07ReceiptReview(input: { rawPayload: string | null | undefined; at: string; selectedGuideRevision: string }) {
  const { s07Transactions, s07Observations } = utiltsRegisterKontroll({ ...input, messageCode: 'S07' })
  if (!s07Transactions?.length || !s07Observations) return undefined

  type DateReview = {
    observationIndex: number
    quantitySegmentIndex: number
    missingReading: boolean
    registerStatus: S07ObservationReview['registerStatus']
    meterStatus: S07ObservationReview['meter']['status']
    reason: 'source_conflict'
    segmentIndexes: number[]
  }
  type FieldIssue = { observationIndex: number; segmentIndex: number; fields: string[] }
  const transactions = s07Transactions.map(tx => ({
    transactionIndex: tx.transactionIndex,
    segmentIndex: tx.segmentIndex,
    fields: tx.fields,
    locationLimitExceeded: tx.locationLimitExceeded,
    energyUnitReview: tx.energyUnitReview,
    readingCount: 0,
    energyCount: 0,
    readingDates: [] as DateReview[],
    dailySettlementReview: [] as { observationIndex: number; quantitySegmentIndex: number }[],
    resolutionReview: [] as { observationIndex: number; quantitySegmentIndex: number }[],
    fieldIssues: [] as FieldIssue[],
  }))
  for (const obs of s07Observations) {
    const tx = transactions[obs.transactionIndex]
    if (!tx || tx.transactionIndex !== obs.transactionIndex || s07Transactions[obs.transactionIndex].transactionId !== obs.transactionId)
      return undefined
    const { observationIndex } = obs
    if (obs.issues.length) tx.fieldIssues.push({ observationIndex, segmentIndex: obs.segmentIndex, fields: obs.issues })
    for (const qty of obs.quantities) {
      if (qty.issues.length) tx.fieldIssues.push({ observationIndex, segmentIndex: qty.segmentIndex, fields: qty.issues })
      if (qty.qualifier === '136') {
        tx.energyCount++
        if (qty.requiresResolutionReview)
          tx.resolutionReview.push({ observationIndex, quantitySegmentIndex: qty.segmentIndex })
        if (qty.requiresDailySettlementReview)
          tx.dailySettlementReview.push({ observationIndex, quantitySegmentIndex: qty.segmentIndex })
        continue
      }
      tx.readingCount++
      if (qty.readingDateReview) tx.readingDates.push({
        observationIndex,
        quantitySegmentIndex: qty.segmentIndex,
        missingReading: qty.missing,
        registerStatus: obs.registerStatus,
        meterStatus: obs.meter.status,
        reason: qty.readingDateReview.reason,
        segmentIndexes: qty.readingDateReview.segmentIndexes,
      })
    }
  }
  return { guideRevision: input.selectedGuideRevision, transactions }
}
