// UTILTS E74: request for missing aggregated time series (E31 or S03), sent by
// Gridex as DDQ (or DGI where a printed BPI exists) to the network company
// acting as metered data aggregator (DEA).
//
// Source: regelmatris v57. Header: U-F-062-1-05..19/E74 and R-E31-*-006.
// Series: U-F-063/064/065-1-*/E74, R-E31-260a/b/c-*, V43-REQ-F06, V43-REQ-R02,
// AGG-E74-ROLE/E31/S03, V34-MÅL-*, V34-WIRE-SYN-E74-* (segment order).
// Receive side: decisions E36, 1a5, D1, Svk1 (DDQ/DGI never receive E74).
// Response correlation: V34-S-02, AGG-E74-RESPONSE, V43-REQ-G03.
//
// Pure: no database, network or clock access. Callers supply identities,
// references, the verified bilateral agreement and createdAt.

import { EdifactEnvelopeCodec, type EdifactEnvironment } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { segmentComposite, tokenizeEdifact, type EdifactTokenizedSegment } from '@/lib/ediel/core/edifactTokenizer'
import { UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES } from '@/lib/ediel/rulebook/utiltsApplicationReference'
import { edielSendVersion } from '@/lib/ediel/rulebook/guideRegistry'
import {
  e74ProductFacts,
  e74ReasonFor,
  e74SettlementMethodFor,
  validateE74Combination,
  type E74Phase,
  type E74ProductKind,
  type E74RequestedType,
} from '@/lib/ediel/utilts/e74ProductCombinations'

/** UNH/S009 for E74, with the UTILTS version (0057) read from the rule registry for the message date. */
export const e74MessageTypeToken = (referenceDate: string) => `UTILTS:D:02B:UN:${edielSendVersion('UTILTS', referenceDate)}`
export type E74SenderRole = 'DDQ' | 'DGI'
export type E74InstallationType = 'E17' | 'E18' | 'E20'

export type E74BilateralBasis = Readonly<{
  /** Verified, documented bilateral agreement with this network company (MSG-U-E74). */
  verified: boolean
  agreementId: string
}>

export type E74TransactionInput = Readonly<{
  /** F505, own IDE id. */
  transactionId: string
  /** Selected time-series product (V34-KOMB 'Val'). */
  product: string
  /** F223 as chosen by the caller; must equal the series reason. */
  reason: string
  /** F260a (LOC+239). */
  gridArea?: string | null
  /** F260b (LOC+232) and F260c (LOC+233), exchange series only. */
  gridAreaOut?: string | null
  gridAreaIn?: string | null
  /** F262 (NAD+DDK) and F510 (NAD+DDQ), only when the product OT requires them. */
  balanceResponsible?: string | null
  supplier?: string | null
  /** F513. S03 is always E17; E20 means a complete exchange pair. */
  installationType: string
  /** F245, inclusive start and exclusive end. */
  periodStart: Date
  periodEnd: Date
}>

export type E74RequestInput = Readonly<{
  senderRole: string
  /** Must be the network company's metered data aggregator role. */
  receiverRole: string
  bilateralBasis: E74BilateralBasis | null | undefined
  /** F503, one requested type for the whole request. */
  requestedType: string
  /** F502, one phase for the whole request. */
  phase: string
  /** F207/F208 legal parties, national Ediel-id. */
  legalSenderEdielId: string
  legalReceiverEdielId: string
  /** UNB transport endpoints. */
  transportSender: string
  transportReceiver: string
  senderSubAddress?: string | null
  receiverSubAddress?: string | null
  interchangeReference: string
  messageReference: string
  /** F203, unique over time. */
  documentId: string
  createdAt: Date
  /** Caller's clock; createdAt may not be after it (FK-U-F-062-1-11). */
  now: Date
  environment: EdifactEnvironment
  transactions: readonly E74TransactionInput[]
}>

export type E74BuiltRequest = Readonly<{
  payload: string
  applicationReference: string
  requestedType: E74RequestedType
  kind: E74ProductKind
  businessSegments: readonly string[]
}>

const EDIEL_ID = /^\d{5}$/
/** F203/F505 ids: rejected rather than escaped, so + : ? ' and similar can never
 * change the parse or make two distinct ids collide on the wire. */
const SAFE_ID = /^[A-Za-z0-9._\-/]{1,35}$/
const GRID_AREA = /^[A-Z0-9]{3}$/
const ONE_HOUR_MS = 60 * 60 * 1000

function fail(code: string): never {
  throw new Error(code)
}

function present(value: string | null | undefined): string | null {
  const text = (value ?? '').trim()
  return text ? text : null
}

/** Fixed +0100 CCYYMMDDHHmm (U-F-062-1-11/12: Swedish UTILTS uses +0100 all year). */
export function e74Format203(value: Date): string {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) fail('utilts_e74_datetime_invalid')
  if (value.getTime() % 60000 !== 0) fail('utilts_e74_datetime_not_minute_precision')
  const d = new Date(value.getTime() + ONE_HOUR_MS)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}`
}

/**
 * U-F-062-1-05/E74: the BPI names the subordinate role of the requested
 * response. Exchange series (product needs F260b/F260c) are reported to the
 * DEA, so their BPI is 23-DEA-E31-T (V34-WIRE-SYN-E74-E31-UTBYTE and
 * -E31-ENDAST-232); other series use the sender's own role.
 */
export function e74ResponseRole(senderRole: string, product: string): string {
  if (senderRole !== 'DDQ' && senderRole !== 'DGI') fail('utilts_e74_sender_role_unsupported')
  const facts = e74ProductFacts(product) ?? fail('utilts_e74_product_not_selectable')
  return facts.identityFields.includes('260b') || facts.identityFields.includes('260c') ? 'DEA' : senderRole
}

export function e74ApplicationReference(responseRole: string, requested: E74RequestedType, kind: E74ProductKind): string {
  if (!['DDQ', 'DGI', 'DEA'].includes(responseRole)) fail('utilts_e74_sender_role_unsupported')
  const reference = `23-${responseRole}-${requested}-${kind}`
  if (!UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES[requested].includes(reference)) {
    fail('utilts_e74_application_reference_not_printed')
  }
  return reference
}

// SG2 and SG5 NAD use C082 1131=SVK, 3055=260 as the field rules require
// (U-F-062-1-15/16, U-F-064-1-04/05: "C082/1131=SVK och 3055=260"). The
// matrix's own V34-WIRE-SYN-E74-* recipes write SG5 NAD as `id::260`; that is
// an internal conflict in v57 and the field rules are followed here.
function party(id: string): string {
  return `${id}:SVK:260`
}

function reasonComposite(reason: string): string {
  // R-E31-223-006: C556/3055=260, SVK only for Z01.
  return reason === 'Z01' ? 'Z01:SVK:260' : `${reason}::260`
}

function transactionSegments(
  tx: E74TransactionInput,
  requested: E74RequestedType,
  kind: E74ProductKind,
): string[] {
  const facts = e74ProductFacts(tx.product) ?? fail('utilts_e74_product_not_selectable')
  const transactionId = present(tx.transactionId) ?? fail('utilts_e74_transaction_id_required')
  if (!SAFE_ID.test(transactionId)) fail('utilts_e74_transaction_id_charset')
  const needs = new Set(facts.identityFields)
  const exchange = needs.has('260b') || needs.has('260c')
  const gridArea = present(tx.gridArea)
  const out = present(tx.gridAreaOut)
  const into = present(tx.gridAreaIn)
  const brp = present(tx.balanceResponsible)
  const supplier = present(tx.supplier)

  // F513 (R-E31-513-006, AGG-E74-S03): S03 is E17; E20 iff complete exchange pair.
  const installation = tx.installationType
  if (!['E17', 'E18', 'E19', 'E20'].includes(installation)) fail('utilts_e74_installation_type_invalid')
  if (installation === 'E19') fail('utilts_e74_installation_type_e19_requires_agreement')
  if (requested === 'S03' && installation !== 'E17') fail('utilts_e74_s03_installation_type_must_be_e17')
  if (exchange !== (installation === 'E20')) fail('utilts_e74_exchange_installation_type_mismatch')

  // F260a/b/c (U-F-063-1-06..08, R-E31-260a/b/c-006, V43-REQ-F06, V34-WIRE-SYN-E74-S03-BARA-232-233,
  // V34-WIRE-SYN-E74-E31-ENDAST-232): exactly the area dimension the product OT requires.
  const segments: string[] = [`IDE+24+${transactionId}`]
  if (exchange) {
    if (gridArea) fail('utilts_e74_exchange_forbids_260a')
    if (!out || !into) fail('utilts_e74_exchange_requires_260b_and_260c')
    if (!GRID_AREA.test(out) || !GRID_AREA.test(into)) fail('utilts_e74_grid_area_code_invalid')
    segments.push(`LOC+232+${out}:SVK:260`, `LOC+233+${into}:SVK:260`)
  } else {
    if (out || into) fail('utilts_e74_260b_260c_not_applicable')
    if (!gridArea) fail('utilts_e74_260a_required')
    if (!GRID_AREA.test(gridArea)) fail('utilts_e74_grid_area_code_invalid')
    segments.push(`LOC+239+${gridArea}:SVK:260`)
  }
  // F262/F510 (U-F-064-1-04/05, R-E31-262-006, R-E31-510-006): only when OT requires.
  if (needs.has('262')) {
    if (!brp || !EDIEL_ID.test(brp)) fail('utilts_e74_262_required')
    segments.push(`NAD+DDK+${party(brp)}`)
  } else if (brp) fail('utilts_e74_262_not_applicable')
  if (needs.has('510')) {
    if (!supplier || !EDIEL_ID.test(supplier)) fail('utilts_e74_510_required')
    segments.push(`NAD+DDQ+${party(supplier)}`)
  } else if (supplier) fail('utilts_e74_510_not_applicable')
  // F209/F533/F506/F524/F525/F526 are '-' for E74 and are never written.

  // F511 (U-F-064-1-10, R-E31-511-006): all five C212 in order PC, PT, OT, LOD, BAP.
  const [pc, pt, ot, lod, bap] = facts.tuple
  segments.push(`PIA+1+${pc}:PC:SVK:260+${pt}:PT:SVK:260+${ot}:OT:SVK:260+${lod}:LOD:SVK:260+${bap}:BAP:SVK:260`)
  // F245 (U-F-064-1-11, R-E31-245-006): 719, start inclusive, end exclusive, end after start.
  const start = e74Format203(tx.periodStart)
  const end = e74Format203(tx.periodEnd)
  if (tx.periodEnd.getTime() <= tx.periodStart.getTime()) fail('utilts_e74_period_end_not_after_start')
  // Period alignment in fixed +0100: month class (LOD Z58) is whole months;
  // quarter-hour class lies on :00/:15/:30/:45.
  if (lod === 'Z58') {
    if (!start.endsWith('010000') || !end.endsWith('010000')) fail('utilts_e74_period_not_whole_month')
  } else if (!/(00|15|30|45)$/.test(start) || !/(00|15|30|45)$/.test(end)) {
    fail('utilts_e74_period_not_quarter_aligned')
  }
  segments.push(`DTM+324:${start}${end}:719`)
  segments.push(`STS+7++${reasonComposite(tx.reason)}`)
  // F503 (U-F-064-1-13, R-E31-503-002): RFF+<requested> in every SG6, no 1154.
  segments.push(`RFF+${requested}`)
  // F254 (R-E31-254-006-SVAR, V34-WIRE-SYN-E74-S03-SAKNAD-254). R-E31-254-006
  // says "Z01 vid S03, E44/E43 vid E31", which are F223 reason codes, not
  // settlement methods; the clarifying -SVAR row and the recipes (E01/E02) win.
  segments.push('CCI+++E02::260', `CAV+${e74SettlementMethodFor(requested, kind)}::260`)
  // F513 (V34-WIRE-SYN-E74-S03-SAKNAD-513).
  segments.push('CCI+++E12::260', `CAV+${installation}::260`)
  return segments
}

export function buildE74Request(input: E74RequestInput): E74BuiltRequest {
  // MSG-U-E74 / V43-REQ-R02: only after a documented bilateral agreement.
  const basis = input.bilateralBasis
  if (!basis || basis.verified !== true || !present(basis.agreementId)) fail('utilts_e74_bilateral_basis_required')
  // V43-REQ-R02 / E36: E74 is addressed to the network company as DEA.
  if (input.receiverRole !== 'DEA') fail('utilts_e74_receiver_must_be_dea')
  if (input.senderRole !== 'DDQ' && input.senderRole !== 'DGI') fail('utilts_e74_sender_role_unsupported')
  // R-E31-311-006: S04 (and anything else) cannot be requested via E74.
  if (input.requestedType !== 'E31' && input.requestedType !== 'S03') fail('utilts_e74_requested_type_unsupported')
  const requested = input.requestedType as E74RequestedType
  if (input.transactions.length === 0) fail('utilts_e74_transaction_required')
  if (!EDIEL_ID.test(input.legalSenderEdielId) || !EDIEL_ID.test(input.legalReceiverEdielId)) {
    fail('utilts_e74_legal_parties_required')
  }
  const documentId = present(input.documentId) ?? fail('utilts_e74_document_id_required')
  if (documentId.length > 35) fail('utilts_e74_document_id_too_long')
  if (!SAFE_ID.test(documentId)) fail('utilts_e74_document_id_charset')
  // FK-U-F-062-1-11 / R-E31-205-006: the message date must not be in the future.
  // The builder is clock-free, so the caller supplies `now`.
  if (!(input.now instanceof Date) || !Number.isFinite(input.now.getTime())) fail('utilts_e74_now_required')
  if (input.createdAt.getTime() > input.now.getTime()) fail('utilts_e74_message_date_in_future')

  // V34-KOMB-001..384 per transaction, then one kind / reason / phase per message.
  const kinds = new Set<E74ProductKind>()
  const reasons = new Set<string>()
  const ids = new Set<string>()
  for (const tx of input.transactions) {
    const facts = e74ProductFacts(tx.product) ?? fail('utilts_e74_product_not_selectable')
    const outcome = validateE74Combination({
      product: tx.product, f503: requested, f223: tx.reason,
      bilateralBasis: true, f502: input.phase, kind: facts.kind,
    })
    if (!outcome.ok) throw new Error(`utilts_e74_combination_rejected:${outcome.rowId}:${outcome.result}`)
    kinds.add(facts.kind)
    reasons.add(tx.reason)
    const id = present(tx.transactionId) ?? fail('utilts_e74_transaction_id_required')
    if (id === documentId) fail('utilts_e74_transaction_id_equals_document_id')
    if (ids.has(id)) fail('utilts_e74_transaction_id_duplicate')
    ids.add(id)
  }
  // V34-WIRE-SYN-E74-BLANDAD-UPPLOSNING / R-E31-503-002: one BPI class per request.
  if (kinds.size !== 1) fail('utilts_e74_mixed_resolution_class')
  // R-E31-223-006: one reason per message.
  if (reasons.size !== 1) fail('utilts_e74_mixed_reason')
  const kind = [...kinds][0] as E74ProductKind
  if (e74ReasonFor(requested, kind) !== [...reasons][0]) fail('utilts_e74_reason_mismatch')
  const roles = new Set(input.transactions.map(tx => e74ResponseRole(input.senderRole, tx.product)))
  if (roles.size !== 1) fail('utilts_e74_mixed_response_role')
  const responseRole = [...roles][0]
  const applicationReference = e74ApplicationReference(responseRole, requested, kind)

  const businessSegments: string[] = [
    // F202/F203/F204/F313 (U-F-062-1-07..10, R-E31-202-006): E74, empty 1131, 260, 9, AB.
    `BGM+E74::260+${documentId}+9+AB`,
    `DTM+137:${e74Format203(input.createdAt)}:203`,
    'DTM+735:?+0100:406',
    // F501/F502 (U-F-062-1-13/14, R-E31-502-006): 23 and the requested series' phase.
    `MKS+23+${input.phase as E74Phase}::260`,
    `NAD+MS+${party(input.legalSenderEdielId)}`,
    `NAD+MR+${party(input.legalReceiverEdielId)}`,
    // F509 (U-F-062-1-17, R-E31-509-006): sender's role for the requested product, no C082.
    `NAD+${responseRole}`,
    ...input.transactions.flatMap(tx => transactionSegments(tx, requested, kind)),
  ]
  const payload = EdifactEnvelopeCodec.encode({
    sender: input.transportSender,
    receiver: input.transportReceiver,
    senderSubAddress: input.senderSubAddress,
    receiverSubAddress: input.receiverSubAddress,
    interchangeReference: input.interchangeReference,
    applicationReference,
    acknowledgementRequest: false,
    environment: input.environment,
    createdAt: input.createdAt,
    timeZone: 'Europe/Stockholm',
    messages: [{ messageReference: input.messageReference, messageTypeToken: e74MessageTypeToken(input.createdAt.toISOString()), businessSegments }],
  })
  return Object.freeze({ payload, applicationReference, requestedType: requested, kind, businessSegments: Object.freeze(businessSegments) })
}

// ---------------------------------------------------------------------------
// Parsing (own copy / inbound) and receive-side decision.

export type ParsedE74Transaction = Readonly<{
  transactionId: string
  gridAreas: Readonly<Record<string, string>>
  parties: Readonly<Record<string, string>>
  productTuple: readonly string[]
  period: string | null
  reason: string | null
  requestedType: string | null
  settlementMethod: string | null
  installationType: string | null
}>

export type ParsedE74 = Readonly<{
  applicationReference: string | null
  messageVersion: string | null
  documentName: string | null
  documentId: string | null
  messageFunction: string | null
  ackRequest: string | null
  phase: string | null
  subordinateRole: string | null
  transactions: readonly ParsedE74Transaction[]
}>

function comp(segment: EdifactTokenizedSegment, index: number, una: ReturnType<typeof tokenizeEdifact>['una']): string[] {
  return segmentComposite(segment, index, una)
}

export function parseE74(raw: string): ParsedE74 {
  const { segments, una } = tokenizeEdifact(raw)
  const unb = segments.find(s => s.tag === 'UNB')
  const unh = segments.find(s => s.tag === 'UNH')
  const bgm = segments.find(s => s.tag === 'BGM')
  const mks = segments.find(s => s.tag === 'MKS')
  let subordinateRole: string | null = null
  const transactions: Array<{ -readonly [K in keyof ParsedE74Transaction]: ParsedE74Transaction[K] }> = []
  let pendingCci: string | null = null
  for (const s of segments) {
    const tx = transactions.at(-1)
    if (s.tag === 'NAD' && !tx) {
      const role = comp(s, 1, una)[0]
      if (role !== 'MS' && role !== 'MR' && (comp(s, 2, una)[0] ?? '') === '') subordinateRole = role
    } else if (s.tag === 'IDE') {
      transactions.push({ transactionId: comp(s, 2, una)[0] ?? '', gridAreas: {}, parties: {}, productTuple: [],
        period: null, reason: null, requestedType: null, settlementMethod: null, installationType: null })
    } else if (tx && s.tag === 'LOC') {
      (tx.gridAreas as Record<string, string>)[comp(s, 1, una)[0]] = comp(s, 2, una)[0]
    } else if (tx && s.tag === 'NAD') {
      (tx.parties as Record<string, string>)[comp(s, 1, una)[0]] = comp(s, 2, una)[0]
    } else if (tx && s.tag === 'PIA') {
      tx.productTuple = [2, 3, 4, 5, 6].map(i => comp(s, i, una)[0] ?? '')
    } else if (tx && s.tag === 'DTM' && comp(s, 1, una)[0] === '324') {
      tx.period = comp(s, 1, una)[1] ?? null
    } else if (tx && s.tag === 'STS') {
      tx.reason = comp(s, 3, una)[0] ?? null
    } else if (tx && s.tag === 'RFF') {
      tx.requestedType = comp(s, 1, una)[0] ?? null
    } else if (tx && s.tag === 'CCI') {
      pendingCci = comp(s, 3, una)[0] ?? null
    } else if (tx && s.tag === 'CAV') {
      const value = comp(s, 1, una)[0] ?? null
      if (pendingCci === 'E02') tx.settlementMethod = value
      if (pendingCci === 'E12') tx.installationType = value
      pendingCci = null
    }
  }
  return Object.freeze({
    applicationReference: unb ? (comp(unb, 7, una)[0] || null) : null,
    messageVersion: unh ? (comp(unh, 2, una)[4] || null) : null,
    documentName: bgm ? (comp(bgm, 1, una)[0] || null) : null,
    documentId: bgm ? (comp(bgm, 2, una)[0] || null) : null,
    messageFunction: bgm ? (comp(bgm, 3, una)[0] || null) : null,
    ackRequest: bgm ? (comp(bgm, 4, una)[0] || null) : null,
    phase: mks ? (comp(mks, 2, una)[0] || null) : null,
    subordinateRole,
    transactions: Object.freeze(transactions.map(t => Object.freeze(t))),
  })
}

export type E74InboundDecision = Readonly<{
  outcome: 'wrong_receiver'
  /** Svk1/D1: negative APERAK from the addressed identity, when Gridex may represent it. */
  negativeAperak: true
  releaseData: false
  businessEffect: false
  /** E36: UTILTS-ERR E14 is not used for an inbound E74. */
  utiltsErrE14: false
}>

/**
 * E36 / 1a5: the receiver of E74 is always the network company. An inbound
 * E74 to Gridex acting as DDQ or DGI is always a wrong-receiver case under D1
 * and Svk1. The APERAK error code and sending identity stay with the D1/Svk1
 * owner; this function only fixes the business decision.
 */
export function decideInboundE74(raw: string): E74InboundDecision {
  const parsed = parseE74(raw)
  if (parsed.documentName !== 'E74') fail('utilts_e74_not_an_e74')
  return Object.freeze({ outcome: 'wrong_receiver', negativeAperak: true, releaseData: false, businessEffect: false, utiltsErrE14: false })
}

function sameRecord(a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): boolean {
  const ka = Object.keys(a).sort()
  const kb = Object.keys(b).sort()
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k])
}

export type E74ResponseMatch = Readonly<{ satisfied: boolean; reason: string }>

/**
 * V34-S-02 / AGG-E74-RESPONSE / V43-REQ-G03: only a data message of the
 * requested type, with its own new BGM/IDE and matching product, area and
 * period, answers an own E74. An APERAK (or any other document) never does.
 */
export function matchE74DataResponse(request: ParsedE74, response: ParsedE74): E74ResponseMatch {
  const requested = request.transactions[0]?.requestedType ?? null
  if (!requested || response.documentName !== requested) return { satisfied: false, reason: 'response_type_differs_from_f503' }
  if (!response.documentId || response.documentId === request.documentId) return { satisfied: false, reason: 'response_reuses_request_document_id' }
  const requestIds = new Set(request.transactions.map(t => t.transactionId))
  const used = new Set<ParsedE74Transaction>()
  for (const wanted of request.transactions) {
    // One response transaction answers at most one requested series; area and
    // party dimensions (LOC, NAD DDK/DDQ) must match independent of order.
    const hit = response.transactions.find(t => !used.has(t)
      && t.productTuple.join(':') === wanted.productTuple.join(':')
      && t.period === wanted.period
      && sameRecord(t.gridAreas, wanted.gridAreas)
      && sameRecord(t.parties, wanted.parties))
    if (!hit) return { satisfied: false, reason: 'requested_series_missing' }
    if (requestIds.has(hit.transactionId)) return { satisfied: false, reason: 'response_reuses_request_transaction_id' }
    used.add(hit)
  }
  return { satisfied: true, reason: 'ok' }
}
