import { segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { UTILTS_TIME_SERIES_PRODUCTS, type UtiltsTimeSeriesProduct } from '@/lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { UtiltsRuntimeResult, UtiltsValidationIssue } from '@/lib/ediel/utiltsEngine'
import { readAreaSeriesStates, type AreaSeriesState } from './areaSeries'
import { parseUtiltsTimeSeriesProduct } from './fieldMatrixConditions'
import { observeUtiltsFieldScopes } from './fieldMatrixOccurrences'
import { hasS05ProductIdentity } from './registerKontroll'
import { resolveUtiltsTransactionId } from './transactionIdentity'

// R5.16 and the owner's decision on SV.05 and SV.06: a supplier works with every product
// in the public list. A person decides only when something cannot be determined. The
// sender then gets CONTRL only: this is not a proven fault in the message.
export const receivedProductText = {
  S05_PRODUCT: 'Serien finns inte i produktlistan. Granska och godkänn den, eller kontakta avsändaren. Bevaka kvittensfristen.',
  S05_SENDER: 'Avsändaren är inte registrerad som bolagets balansansvariga för området och perioden. Kontrollera avtalet, registrera rätt balansansvarig och kör meddelandet igen. Bevaka kvittensfristen.',
  AREA_SENDER: 'Avsändaren är inte områdets nätägare i registret. Kontrollera avsändaren och nätområdet och kör meddelandet igen. Bevaka kvittensfristen.',
  AREA_OWNER: 'Nätområdet har ingen känd nätägare i registret. Komplettera registret och kör meddelandet igen. Bevaka kvittensfristen.',
  SERIES_UNKNOWN: 'Seriens koder finns inte i produktlistan för meddelandetypen. Kontakta avsändaren och bevaka kvittensfristen.',
  SERIES_LINE: 'LIN saknas eller stämmer inte med produkten i PIA. Kontakta avsändaren och bevaka kvittensfristen.',
  SERIES_PROCESS: 'Processkoden i fält 311 hör inte till produkten. Kontakta avsändaren och bevaka kvittensfristen.',
  SERIES_RESOLUTION: 'Upplösningen saknas eller stämmer inte med produkten. Kontakta avsändaren och bevaka kvittensfristen.',
  SERIES_PARTY: 'En part som ingår i serien saknas. Kontakta avsändaren och bevaka kvittensfristen.',
  SERIES_UNCLEAR: 'Nätområde, produkt, period, enhet eller värden kan inte fastställas säkert. Kontrollera serien och bevaka kvittensfristen.',
  SERIES_ROLE: 'Serien är avsedd för en balansansvarig eller nätägare. Den rollen är inte öppnad för mottagning. Bevaka kvittensfristen.',
  S08_RETIRED: 'S08 används inte längre. Meddelandet är sparat men inte tolkat. Kontrollera originalet och kontakta avsändaren.',
  ANSWERS_UNREAD: 'Uppgifterna om serien och tidigare svar kunde inte läsas. Inget är ändrat och inget nytt svar är skickat. Kör meddelandet igen.',
} as const
export type ReceivedProductReason = keyof typeof receivedProductText
export const isReceivedProductReason = (value: unknown): value is ReceivedProductReason => typeof value === 'string' && Object.hasOwn(receivedProductText, value)

export type ReceivedProductFinding = {
  transactionIndex: number; transactionId: string; reason: ReceivedProductReason
  /** The product code in the list, or the five PIA codes of a series outside it. */
  product: string | null; series: string | null
}
type AreaCode = 'S05' | 'E31' | 'S03' | 'S04'
const isAreaCode = (code: string): code is AreaCode => ['S05', 'E31', 'S03', 'S04'].includes(code)

// The product list of 2026-09-28 (TSP20260928), ProcessType for the settlement series. The rest of them have none.
// Products for other messages also have one there (A52 for S419, S420, S423, S424, S431 and S432, A17 for U108Q). They are never S05.
const processTypes = new Map(Object.entries({
  A01: 'S1027_5', A05: 'M346Q', A06: '5031', A08: 'L420Q L562Q L563Q', A40: 'S1027_6', A47: '5032 5033 S444 S445 S446 S447',
  A51: 'S398 S399 S427 S428 S429 S430', A52: 'S195 S197 S307 S402 S403 S437', Z05: 'L768 S337_1 S338_1 S342_2',
}).flatMap(([process, codes]) => codes.split(' ').map(code => [code, process] as const)))
// The same list. LIN follows the unit of the product (sheet UnitType): power, frequency and otherwise energy.
// S398, S399, S402 and S403 have no value of their own in LIN, but they are energy like the others.
const POWER = new Set('S195 S196 S197 S427 S428 S429 S430 S437 S444 S445 S446 S447'.split(' '))
const LINES = ['8716867000030', '8716867000016', '7331507000051'] as const
const lineOf = (product: string) => POWER.has(product) ? LINES[1] : product === 'S307' ? LINES[2] : LINES[0]
const RESOLUTION: Record<string, string | undefined> = { Z58: '1:802', Z54: '15:806', Z55: '60:806' }
const PARTY: Record<string, string | undefined> = { '262': 'DDK', '510': 'DDQ', '524': 'BY', '525': 'SE' }

/** The product that five PIA codes name in a received message. The list names the S05 series under S01. */
export function listedProduct(code: string, series: string): UtiltsTimeSeriesProduct | null {
  return UTILTS_TIME_SERIES_PRODUCTS.find(row => row.messageCode === (code === 'S05' ? 'S01' : code) && row.tuple.join('+') === series) ?? null
}
/** The product a series names in S05, with its own process type and its identity in LIN. */
export function listedS05Product(series: string): { product: string; process: string | null; line: string } | null {
  const product = listedProduct('S05', series)?.productCode
  return product ? { product, process: processTypes.get(product) ?? null, line: lineOf(product) } : null
}

const STATE_REASON = { sender_unknown: 'AREA_SENDER', area_unknown: 'AREA_OWNER', not_listed: 'S05_PRODUCT' } as const

/** Why each area series in the original needs a person. The state from the database decides, the original explains. */
export function explainAreaSeries(raw: string, code: AreaCode, states: ReadonlyMap<string, AreaSeriesState>): ReceivedProductFinding[] {
  const { headers, transactions, una } = observeUtiltsFieldScopes(raw)
  return transactions.flatMap((scope, transactionIndex) => {
    const transactionId = resolveUtiltsTransactionId(scope.referenceNumber, transactionIndex), state = states.get(transactionId)
    if (scope.messageCode !== code || state === 'saved' || state === 'ready') return []
    const parsed = parseUtiltsTimeSeriesProduct(scope, una)
    const tuple = parsed.kind === 'qualified' || parsed.kind === 'unqualified' ? parsed.tuple : null
    const listed = tuple ? listedProduct(code, tuple.join('+')) : null
    const why = (): ReceivedProductReason => {
      const unb = headers.find(item => item.messageIndex === scope.messageIndex)?.segments.find(segment => segment.tag === 'UNB')
      const app = segmentComposite(unb, 7, una)[0]?.trim().toUpperCase().split('-') ?? []
      if (code === 'S04' || (app[1] && app[1] !== 'DDQ')) return 'SERIES_ROLE'
      if (state === undefined) return 'ANSWERS_UNREAD'
      if (state === 'sender_unknown' && code === 'S05') return 'S05_SENDER'
      if (state !== 'unstorable') return STATE_REASON[state]
      if (!tuple) return 'SERIES_UNCLEAR'
      if (!listed && code !== 'S05') return 'SERIES_UNKNOWN'
      const own = [...scope.segments, ...scope.observations.flatMap(item => item.segments)]
      if (!listed) return LINES.some(line => hasS05ProductIdentity(own, una, line)) ? 'SERIES_UNCLEAR' : 'SERIES_LINE'
      if (!hasS05ProductIdentity(own, una, lineOf(listed.productCode))) return 'SERIES_LINE'
      const process = app[3]
      if (code === 'S05' && process !== 'S' && process !== processTypes.get(listed.productCode)) return 'SERIES_PROCESS'
      const resolutions = scope.segments.filter(segment => segment.tag === 'DTM').map(segment => segmentComposite(segment, 1, una)).filter(value => value[0] === '354')
      if (resolutions.length !== 1 || resolutions[0].slice(1).join(':') !== RESOLUTION[tuple[3]]) return 'SERIES_RESOLUTION'
      const roles = scope.segments.filter(segment => segment.tag === 'NAD').map(segment => segmentComposite(segment, 1, una)[0])
      return listed.identityFields.some(field => PARTY[field] && !roles.includes(PARTY[field]!)) ? 'SERIES_PARTY' : 'SERIES_UNCLEAR'
    }
    return [{ transactionIndex, transactionId, reason: why(), product: listed?.productCode ?? null, series: tuple?.join('+') ?? null }]
  })
}

/** Hold only the accepted transactions a person must look at. Rejections and other series stay. */
export async function reviewReceivedProducts(message: EdielMessageRow, code: string, runtime: UtiltsRuntimeResult): Promise<{
  reason: ReceivedProductReason; transactions: ReceivedProductFinding[]; runtime: UtiltsRuntimeResult; answersUnread: boolean
} | undefined> {
  if (!isAreaCode(code) || !runtime.validation.syntaxOk || !message.company_id || !runtime.transactionDispositions.some(item => item.disposition === 'accepted')) return
  // Without the states every series is held. The database refuses to replace a saved answer.
  const states = code === 'S04' ? new Map<string, AreaSeriesState>()
    : await readAreaSeriesStates({ companyId: message.company_id, environment: message.environment, sourceId: message.id })
  const found = explainAreaSeries(message.raw_payload ?? '', code, states ?? new Map()).filter(item => {
    const own = runtime.transactionDispositions[item.transactionIndex]
    return own?.disposition === 'accepted' && own.transactionId === item.transactionId
  })
  if (!found.length) return
  const held = new Map(found.map(item => [item.transactionIndex, item.reason]))
  const transactionDispositions = runtime.transactionDispositions.map((item, index) => held.has(index)
    ? { ...item, disposition: 'internal_review' as const, responseType: 'none' as const, issueCodes: [...item.issueCodes, held.get(index)!] } : item)
  const issues = found.map((item): UtiltsValidationIssue => ({
    severity: 'warning', kind: 'functional', code: item.reason, title: 'Tidsserien väntar på granskning', description: receivedProductText[item.reason],
    referenceNumber: item.transactionId, lineItemReference: item.transactionId,
  }))
  const reasons = [...new Set(found.map(item => item.reason))]
  return { reason: reasons[0], transactions: found, answersUnread: states === null, runtime: {
    ...runtime, transactionDispositions,
    validation: { ...runtime.validation, ok: false, issues: [...runtime.validation.issues, ...issues],
      classification: runtime.validation.classification === 'accepted' ? 'internal_review' : runtime.validation.classification },
    ackPlan: { ...runtime.ackPlan,
      reason: reasons.map(reason => `${receivedProductText[reason]} Transaktion: ${found.filter(item => item.reason === reason).map(item => item.transactionId).join(', ')}.`).join(' '),
      ...(transactionDispositions.every(item => item.disposition === 'internal_review') ? { shouldSendAperak: false, aperakOutcome: null } : {}) },
  } }
}
