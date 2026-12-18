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
import { validUtiltsLegalIdentity } from './headerIdentityGuide'
import { observeUtiltsFieldScopes } from './fieldMatrixOccurrences'
import { parseUtiltsTimeSeriesProduct } from './fieldMatrixConditions'
import { segmentComposite, segmentElementCount } from '@/lib/ediel/core/edifactTokenizer'
import { UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES } from '@/lib/ediel/rulebook/utiltsApplicationReference'
import { edielSendVersion } from '@/lib/ediel/rulebook/guideRegistry'
import {
  E74_SELECTABLE_PRODUCTS,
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

function e74InstallationIssue(installation: string | null, requested: E74RequestedType, exchange: boolean): string | null {
  // F513 (R-E31-513-006, AGG-E74-S03): S03 is E17; E20 iff complete exchange pair.
  if (!['E17', 'E18', 'E19', 'E20'].includes(installation ?? '')) return 'utilts_e74_installation_type_invalid'
  if (installation === 'E19') return 'utilts_e74_installation_type_e19_requires_agreement'
  if (requested === 'S03' && installation !== 'E17') return 'utilts_e74_s03_installation_type_must_be_e17'
  if (exchange !== (installation === 'E20')) return 'utilts_e74_exchange_installation_type_mismatch'
  return null
}

function transactionSegments(
  tx: E74TransactionInput,
  requested: E74RequestedType,
  kind: E74ProductKind,
): string[] {
  const facts = e74ProductFacts(tx.product) ?? fail('utilts_e74_product_not_selectable')
  const transactionId = tx.transactionId || fail('utilts_e74_transaction_id_required')
  if (typeof transactionId !== 'string' || !SAFE_ID.test(transactionId)) fail('utilts_e74_transaction_id_charset')
  const needs = new Set(facts.identityFields)
  const exchange = needs.has('260b') || needs.has('260c')
  // Compare the exact transaction identifiers before writing LOC and NAD.
  const gridArea = tx.gridArea
  const out = tx.gridAreaOut
  const into = tx.gridAreaIn
  const brp = tx.balanceResponsible
  const supplier = tx.supplier

  const installation = tx.installationType
  const installationError = e74InstallationIssue(installation, requested, exchange)
  if (installationError) fail(installationError)

  // F260a/b/c (U-F-063-1-06..08, R-E31-260a/b/c-006, V43-REQ-F06, V34-WIRE-SYN-E74-S03-BARA-232-233,
  // V34-WIRE-SYN-E74-E31-ENDAST-232): exactly the area dimension the product OT requires.
  const segments: string[] = [`IDE+24+${transactionId}`]
  if (exchange) {
    if (gridArea) fail('utilts_e74_exchange_forbids_260a')
    if (!out || !into) fail('utilts_e74_exchange_requires_260b_and_260c')
    if (typeof out !== 'string' || typeof into !== 'string' || !GRID_AREA.test(out) || !GRID_AREA.test(into)) fail('utilts_e74_grid_area_code_invalid')
    segments.push(`LOC+232+${out}:SVK:260`, `LOC+233+${into}:SVK:260`)
  } else {
    if (out || into) fail('utilts_e74_260b_260c_not_applicable')
    if (!gridArea) fail('utilts_e74_260a_required')
    if (typeof gridArea !== 'string' || !GRID_AREA.test(gridArea)) fail('utilts_e74_grid_area_code_invalid')
    segments.push(`LOC+239+${gridArea}:SVK:260`)
  }
  // F262/F510 (U-F-064-1-04/05, R-E31-262-006, R-E31-510-006): only when OT requires.
  if (needs.has('262')) {
    if (typeof brp !== 'string' || !EDIEL_ID.test(brp)) fail('utilts_e74_262_required')
    segments.push(`NAD+DDK+${party(brp)}`)
  } else if (brp) fail('utilts_e74_262_not_applicable')
  if (needs.has('510')) {
    if (typeof supplier !== 'string' || !EDIEL_ID.test(supplier)) fail('utilts_e74_510_required')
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
  const documentId = input.documentId || fail('utilts_e74_document_id_required')
  if (documentId.length > 35) fail('utilts_e74_document_id_too_long')
  if (typeof documentId !== 'string' || !SAFE_ID.test(documentId)) fail('utilts_e74_document_id_charset')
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
    const id = tx.transactionId || fail('utilts_e74_transaction_id_required')
    if (typeof id !== 'string' || !SAFE_ID.test(id)) fail('utilts_e74_transaction_id_charset')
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
  ambiguous?: boolean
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
  legalSender: string | null
  legalReceiver: string | null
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

// Correlate a single message. Use the same SG5 boundaries as the field reader:
// neither an adjacent UNH nor an observation inside SG8 supplies SG5 facts.
export function parseE74(raw: string): ParsedE74 {
  const { headers, transactions, una } = observeUtiltsFieldScopes(raw)
  const header = headers.find(h => h.messageIndex === 0)?.segments ?? []
  const one = (tag: string) => {
    const matches = header.filter(s => s.tag === tag)
    return matches.length === 1 ? matches[0] : undefined
  }
  const unb = one('UNB'), unh = one('UNH'), bgm = one('BGM'), mks = one('MKS')
  const legalParty = (role: 'MS' | 'MR') => {
    const rows = header.filter(s => s.tag === 'NAD' && segmentComposite(s,1,una)[0]?.trim() === role)
    if (rows.length !== 1) return null
    const key = segmentComposite(rows[0],1,una)
    const parts = segmentComposite(rows[0],2,una)
    const [id, qualifier, agency] = parts
    if (key.length !== 1 || key[0] !== role || parts.length !== 3 || !validUtiltsLegalIdentity({ id, qualifier, agency })) return null
    // This request builder identifies both legal parties by Ediel ID.
    // Do not infer GLN equivalences without an authoritative mapping.
    return agency === '260' ? id : null
  }
  const subordinate = header.filter(s => s.tag === 'NAD' && !['MS','MR'].includes(segmentComposite(s,1,una)[0])
    && !segmentComposite(s,2,una)[0])
  const series = transactions.filter(scope => scope.messageIndex === 0).map(scope => {
    const gridAreas: Record<string,string> = Object.create(null)
    const parties: Record<string,string> = Object.create(null)
    const product = parseUtiltsTimeSeriesProduct(scope, una)
    const productTuple = product.kind === 'qualified' || product.kind === 'unqualified' ? product.tuple : []
    const [ide] = scope.segments
    const qualifier = segmentComposite(ide,1,una)
    const request = scope.messageCode === 'E74'
    let ambiguous = qualifier.length !== 1 || qualifier[0] !== '24'
      || segmentComposite(ide,2,una).length !== 1
    let period: string | null = null, reason: string | null = null, requestedType: string | null = null
    let settlementMethod: string | null = null, installationType: string | null = null
    for (const [i,s] of scope.segments.entries()) {
      const first = segmentComposite(s,1,una)
      if (s.tag === 'LOC' || s.tag === 'NAD') {
        const target = s.tag === 'LOC' ? gridAreas : parties
        const identity = segmentComposite(s,2,una)
        const [value, list, agency] = identity
        // U appendix 1, SG5 C517 / C082. Equal text in another code system
        // is not evidence that the requested series or party is the same.
        const valid = s.tag === 'LOC' ? GRID_AREA.test(value ?? '') : EDIEL_ID.test(value ?? '')
        if (first.length !== 1 || !first[0] || Object.hasOwn(target,first[0]) || !valid
            || identity.length !== 3 || list !== 'SVK' || agency !== '260') ambiguous = true
        else target[first[0]] = value
      } else if (s.tag === 'DTM' && first[0] === '324') {
        if (period !== null || first.length !== 3 || first[2] !== '719') ambiguous = true
        period = first[1] ?? ''
      } else if (s.tag === 'STS' && first[0] === '7') {
        if (request && reason !== null) ambiguous = true
        reason = segmentComposite(s,3,una)[0] ?? null
      } else if (s.tag === 'RFF') {
        if (request && (requestedType !== null || first.length !== 1 || segmentElementCount(s,una) !== 1)) ambiguous = true
        else requestedType = first[0] ?? ''
      } else if (request && s.tag === 'CCI' && scope.segments[i+1]?.tag !== 'CAV') {
        ambiguous = true
      } else if (s.tag === 'CAV') {
        const parent = scope.segments[i-1]
        if (parent?.tag !== 'CCI') {
          if (request) ambiguous = true
          continue
        }
        const characteristic = segmentComposite(parent,3,una)
        const code = characteristic[0]
        // U25 pp. 88–89, 126–127. Never use a later CAV to repair an
        // ambiguous request. Response messages have their own SG7 rules.
        if (request && (segmentElementCount(parent,una) !== 3 || parent.elements[1] || parent.elements[2]
            || characteristic.length !== 3 || characteristic[1] !== '' || characteristic[2] !== '260'
            || segmentElementCount(s,una) !== 1 || first.length !== 3 || first[1] !== '' || first[2] !== '260'
            || (code === 'E02' && settlementMethod !== null) || (code === 'E12' && installationType !== null))) {
          ambiguous = true
          continue
        }
        if (code === 'E02') settlementMethod = first[0] ?? null
        if (code === 'E12') installationType = first[0] ?? null
      }
    }
    return Object.freeze({ transactionId: scope.referenceNumber ?? '', gridAreas: Object.freeze(gridAreas),
      parties: Object.freeze(parties), productTuple: Object.freeze(productTuple), period, reason, requestedType,
      settlementMethod, installationType, ambiguous })
  })
  return Object.freeze({
    legalSender: legalParty('MS'), legalReceiver: legalParty('MR'),
    applicationReference: segmentComposite(unb,7,una)[0] || null,
    messageVersion: segmentComposite(unh,2,una)[4] || null,
    documentName: segmentComposite(bgm,1,una)[0] || null,
    documentId: segmentComposite(bgm,2,una)[0] || null,
    messageFunction: segmentComposite(bgm,3,una)[0] || null,
    ackRequest: segmentComposite(bgm,4,una)[0] || null,
    phase: segmentComposite(mks,2,una)[0] || null,
    subordinateRole: subordinate.length === 1 ? segmentComposite(subordinate[0],1,una)[0] || null : null,
    transactions: Object.freeze(series),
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

// U F203 and F505 are an..35. Keep decoded values intact. Ambiguous
// whitespace holds local correlation without assigning an external error.
function correlationId(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value === value.trim()
    && !/[\x00-\x1f\x7f-\x9f]/.test(value) && Array.from(value).length <= 35 ? value : null
}

// E74 uses the requested series' catalogue entry. Two identical incomplete
// sets of parties or areas are not sufficient evidence for correlation.
const selectableSeries = E74_SELECTABLE_PRODUCTS.map(e74ProductFacts).filter(facts => facts !== null)

function validRequestedSeries(tx: ParsedE74Transaction, requested: E74RequestedType, phase: string | null) {
  if (tx.ambiguous || !tx.period || tx.productTuple.length !== 5) return false
  return selectableSeries.some(facts => {
    if (facts.messageCode !== requested || facts.phase !== phase
        || !facts.tuple.every((value, i) => value === tx.productTuple[i])) return false
    const needs = facts.identityFields
    const exchange = needs.includes('260b') || needs.includes('260c')
    const areas = exchange ? ['232', '233'] : ['239']
    const parties = [...(needs.includes('262') ? ['DDK'] : []), ...(needs.includes('510') ? ['DDQ'] : [])]
    return Object.keys(tx.gridAreas).length === areas.length
      && areas.every(key => Object.hasOwn(tx.gridAreas, key) && GRID_AREA.test(tx.gridAreas[key]))
      && Object.keys(tx.parties).length === parties.length
      && parties.every(key => Object.hasOwn(tx.parties, key) && EDIEL_ID.test(tx.parties[key]))
      && tx.reason === e74ReasonFor(requested, facts.kind)
      && tx.settlementMethod === e74SettlementMethodFor(requested, facts.kind)
      && !e74InstallationIssue(tx.installationType, requested, exchange)
  })
}

/**
 * V34-S-02 / AGG-E74-RESPONSE / V43-REQ-G03: only a data message of the
 * requested type, with its own new BGM/IDE and matching product, area and
 * period, answers an own E74. An APERAK (or any other document) never does.
 */
export function matchE74DataResponse(request: ParsedE74, response: ParsedE74): E74ResponseMatch {
  const requested = request.transactions[0]?.requestedType ?? null
  if (request.documentName !== 'E74' || (requested !== 'E31' && requested !== 'S03')
      || response.documentName !== requested || request.transactions.some(t => t.requestedType !== requested)) return { satisfied: false, reason: 'response_type_differs_from_f503' }
  if (!correlationId(request.documentId) || !correlationId(response.documentId)) return { satisfied: false, reason: 'requested_series_missing' }
  if (response.documentId === request.documentId) return { satisfied: false, reason: 'response_reuses_request_document_id' }
  // U F207/F208. The technical UNB route cannot substitute for either legal
  // party. Tenant rights and the current mandate are separate controls.
  if (!request.legalSender || !request.legalReceiver || request.legalSender !== response.legalReceiver
      || request.legalReceiver !== response.legalSender) return { satisfied: false, reason: 'requested_series_missing' }
  const requestIds = new Set(request.transactions.map(t => correlationId(t.transactionId)))
  const replyIds = new Set(response.transactions.map(t => correlationId(t.transactionId)))
  if (requestIds.has(null) || replyIds.has(null) || requestIds.size !== request.transactions.length
      || replyIds.size !== response.transactions.length) return { satisfied: false, reason: 'requested_series_missing' }
  for (const id of replyIds) {
    if (requestIds.has(id)) return { satisfied: false, reason: 'response_reuses_request_transaction_id' }
  }
  const used = new Set<ParsedE74Transaction>()
  for (const wanted of request.transactions) {
    // One response transaction answers at most one requested series; area and
    // party dimensions (LOC, NAD DDK/DDQ) must match independent of order.
    if (!validRequestedSeries(wanted, requested, request.phase))
      return { satisfied: false, reason: 'requested_series_missing' }
    const hit = response.transactions.find(t => !used.has(t) && !t.ambiguous
      && t.productTuple.length === wanted.productTuple.length && wanted.productTuple.every((value,i) => value === t.productTuple[i])
      && t.period === wanted.period
      && sameRecord(t.gridAreas, wanted.gridAreas)
      && sameRecord(t.parties, wanted.parties))
    if (!hit) return { satisfied: false, reason: 'requested_series_missing' }
    used.add(hit)
  }
  return { satisfied: true, reason: 'ok' }
}
