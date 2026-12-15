import { parseEdifactTimezoneOffsetFromComponents } from './timezone'
import { canonicalUtiltsDecimal, utiltsEnergyQuantityKwh } from './exactDecimal'
import { validateUnsmGrammar } from '@/lib/ediel/core/unsmGrammar'
import { segmentComposite, segmentElementCount, segmentUntrimmedRaw, type EdifactTokenizedSegment, type EdifactTokenizeResult } from '@/lib/ediel/core/edifactTokenizer'
import type { EdifactServiceStringAdvice } from '@/lib/ediel/core/una'

export type CanonicalUtiltsQuantity = {
  raw: string
  segmentIndex: number
  qualifier: string | null
  value: string | null
  components: string[]
}

export type CanonicalUtiltsReference = CanonicalUtiltsQuantity & {
  /** Physical initial SG8 DTM/RFF window, not a validity or authority decision. */
  directReferenceSlot: boolean
}

export type CanonicalUtiltsObservation = {
  messageIndex: number
  transactionIndex: number
  observationIndex: number
  segmentIndex: number
  observationId: string | null
  sequenceComponents: string[]
  segments: EdifactTokenizedSegment[]
  references: CanonicalUtiltsReference[]
  quantities: CanonicalUtiltsQuantity[]
}

// T 24-A-7 §7.5. Ignore unused data only when the physical message
// qualifies against its own directory. Do this once, even for many IDEs.
export function qualifiedE66Extensions(wire: EdifactTokenizeResult): boolean {
  if (!wire.segments.some(segment => hasUnusedE66HeaderData(segment, wire.una) ||
    (segment.tag === 'LIN' && unusedLinData(segment, wire.una)) ||
    (segment.tag === 'RFF' && segmentComposite(segment, 1, wire.una).length > 2))) return false
  const headers = wire.segments.filter(segment => segment.tag === 'UNH')
  if (headers.length !== 1 || !isUtiltsE5SE5A(headers[0], wire.una)) return false
  const grammar = validateUnsmGrammar(wire, { direction: 'inbound' })
  return grammar.qualification === 'qualified' && grammar.syntaxOk
}

// U p91, F224 and F527: one C506 with a qualifier and a reference (an..70).
// Preserve the original value. Never silently shorten or trim an identity.
export function isDirectObservationReference(obs: CanonicalUtiltsObservation, ref: CanonicalUtiltsReference, qualifiedInbound = false): boolean {
  // U pp.90–91: at most two contiguous RFFs. Preserve every raw
  // occurrence for the other consumers, including unknown qualifiers.
  const [first, second] = obs.references
  if (obs.references.length > 2 || (ref === second && second.segmentIndex !== first.segmentIndex + 1)) return false
  return ref.directReferenceSlot && (ref.components.length === 2 || (qualifiedInbound && ref.components.length > 2)) &&
    !!ref.value && ref.value === ref.value.trim() && ref.value.length <= 70 &&
    obs.segments.find(segment => segment.index === ref.segmentIndex)?.elements.length === 2
}

// U 25.A-5 p.91. Check the two used C506 identities in a single SG8.
// A valid unused component on receipt does not change the qualifier (T §7.5).
// Outbound messages also have to omit every unused component.
export function invalidE66Reference(obs: CanonicalUtiltsObservation, direction: 'inbound' | 'outbound', qualified = false) {
  let register = false
  let meter = false
  for (const ref of obs.references) {
    if (!isDirectObservationReference(obs, ref, direction === 'inbound' && qualified)) return ref
    if (ref.qualifier === 'AES' && !register) register = true
    else if ((ref.qualifier === 'SE' || ref.qualifier === 'MG') && !meter) meter = true
    else return ref
  }
  return null
}

export type CanonicalUtiltsTransaction = {
  messageIndex: number
  transactionIndex: number
  segmentIndex: number
  transactionId: string | null
  identityQualifier: string | null
  identityComponents: string[]
  segments: EdifactTokenizedSegment[]
  observations: CanonicalUtiltsObservation[]
}

// U pp.52,95,97. Only QTY [DTM] STS belongs to SG11. Retain all
// candidates to distinguish misplaced or repeated quality from omission.
function quantityStatuses(
  segments: readonly EdifactTokenizedSegment[],
  start: number,
  una: EdifactServiceStringAdvice,
  outboundE66 = false,
) {
  const statuses: { segment: EdifactTokenizedSegment; own: boolean; quality: string | null }[] = []
  for (let i = start + 1; i < segments.length && segments[i].tag !== 'QTY'; i++) {
    const segment = segments[i]
    if (segment.tag !== 'STS') continue
    const category = observedComponents(segment, 1, una)
    // An outgoing SG11 cannot carry another STS category in place of
    // quality. Preserve the existing receive-side treatment of unused data.
    if (category[0] !== '8' && !outboundE66) continue
    // U p97: C601 contains only 9015, C555 only 4405. A malformed
    // candidate still counts for ambiguity and must not become omission.
    const value = observedComponents(segment, 2, una)
    const quality = category[0] === '8' && segment.elements.length === 3 && category.length === 1 && value.length === 1 ? value[0] : null
    const own = i === start + 1 || (i === start + 2 && segments[start + 1].tag === 'DTM')
    statuses.push({ segment, own, quality })
  }
  return statuses
}

// U F206 belongs to the message DTM group. Never recover an offset
// from a transaction or ignore a conflicting second declaration.
export function observationTimezone({ segments, una }: EdifactTokenizeResult) {
  const starts = segments.filter((s) => s.tag === 'UNH')
  const zones = segments.filter((s) => s.tag === 'DTM' && segmentComposite(s, 1, una)[0]?.trim() === '735')
  const bgm = segments.filter((s) => s.tag === 'BGM')
  if (starts.length !== 1 || zones.length !== 1 || bgm.length !== 1) return null
  const [zone] = zones
  if (zone.elements.length !== 2 || starts[0].index >= bgm[0].index || bgm[0].index >= zone.index) return null
  if (segments.some((s) => s.index > bgm[0].index && s.index < zone.index && s.tag !== 'DTM')) return null
  return parseEdifactTimezoneOffsetFromComponents(segmentComposite({ ...zone, raw: segmentUntrimmedRaw(zone) }, 1, una))
}

// U pp.19,38,82. This describes the interval, never the settlement
// arrangement. An absent or ambiguous F508 cannot establish either one.
export function utiltsQualityResolution(resolution: ReturnType<typeof utiltsHeaderDtm>) {
  if (resolution?.format === '806' && ['15', '60'].includes(resolution.value)) return 'high'
  if (resolution?.value === '1' && ['801', '802', '804'].includes(resolution.format)) return 'low'
  return 'unknown'
}

// U pp.38,95,97. Physical compatibility only. Status 21 still needs
// separate evidence of high-resolution daily settlement.
export function compatibleE66EnergyQuality(value: string | null, quality: string | null, highResolution: boolean): boolean {
  if (value === 'NULL') return quality === '46'
  return quality === null || quality === '56' || (quality === '21' && highResolution)
}

function incompatibleEnergyStatus(
  quantity: CanonicalUtiltsQuantity, statuses: ReturnType<typeof quantityStatuses>, highResolution: boolean,
) {
  const [status] = statuses
  return statuses.length > 1 || (status && (!status.own || !status.quality)) ||
    !compatibleE66EnergyQuality(quantity.value, status?.quality ?? null, highResolution)
}

// A previously bound write may bypass the observation parser. In that case
// recheck F520 on the original IDE before trusting a projected time series.
// Hold only this IDE, without changing its received version or acknowledgement.
export function reviewInboundE66EnergyQuality(tx: CanonicalUtiltsTransaction, una: EdifactServiceStringAdvice) {
  const high = utiltsQualityResolution(utiltsHeaderDtm(tx, '354', una)) === 'high'
  const temporary = new Set<number>()
  let sourceOrdinal = 0
  const invalid = tx.observations.some(observation => {
    let ordinal = 0
    return observation.segments.some((segment, start) => {
      if (segment.tag !== 'QTY') return false
      const quantity = observation.quantities[ordinal++]
      const position = sourceOrdinal++
      if (quantity.qualifier !== '136') return false
      // Match the physical C186 and decimal checks in parseMeteringObservations.
      // An old numeric projection cannot repair malformed source bytes.
      if (quantity.components.length !== 2 || segmentElementCount(quantity, una) !== 1) return true
      if (quantity.value !== 'NULL') {
        try {
          canonicalUtiltsDecimal(quantity.value ?? '', una.decimalMark)
        } catch {
          return true
        }
      }
      const statuses = quantityStatuses(observation.segments, start, una)
      if (incompatibleEnergyStatus(quantity, statuses, high)) return true
      if (statuses[0]?.quality === '21') temporary.add(position)
      return false
    })
  })
  return { invalid, temporary }
}

// The queued row can describe a different code than a physical UNH/BGM.
// Inspect each original in both preflight and the final transport boundary.
export function* outgoingE66Messages(segments: readonly EdifactTokenizedSegment[], una: EdifactServiceStringAdvice) {
  const starts = segments.flatMap((segment, i) => segment.tag === 'UNH' ? [i] : [])
  for (const [index, start] of starts.entries()) {
    if (!isUtiltsE5SE5A(segments[start], una)) continue
    const message = segments.slice(start, starts[index + 1])
    if (segmentComposite(message.find(s => s.tag === 'BGM'), 1, una)[0] !== 'E66') continue
    const firstIde = message.findIndex(segment => segment.tag === 'IDE')
    if (firstIde < 0) continue
    yield { headerSegments: message.slice(0, firstIde), transactions: canonicalUtiltsTransactions(message, una, index) }
  }
}

// U SG11/STS, F520. The network owner's daily settlement basis must cover
// the point and interval. F254 is absent in E66. A valid F508, MKS phase
// or receiver-side supplier record cannot establish that authority.
export function reviewOutgoingE66Quality(tx: CanonicalUtiltsTransaction, una: EdifactServiceStringAdvice) {
  const high = utiltsQualityResolution(utiltsHeaderDtm(tx, '354', una)) === 'high'
  const invalid: EdifactTokenizedSegment[] = []
  const settlementReview: EdifactTokenizedSegment[] = []
  for (const observation of tx.observations) {
    let ordinal = 0
    for (const [start, segment] of observation.segments.entries()) {
      if (segment.tag !== 'QTY') continue
      const quantity = observation.quantities[ordinal++]
      if (quantity.qualifier !== '136' && quantity.qualifier !== '220') continue
      const statuses = quantityStatuses(observation.segments, start, una, true)
      if (quantity.qualifier === '220') {
        // F517 has its own reading origin in SG12, never STS in E66.
        if (statuses.length) invalid.push(segment)
      } else if (incompatibleEnergyStatus(quantity, statuses, high)) {
        invalid.push(segment)
      } else if (statuses[0]?.quality === '21') {
        settlementReview.push(segment)
      }
    }
  }
  return { invalid, settlementReview }
}

/** U p97: STS+8 describes the preceding own SG11/QTY. Omission is
 * an exact/approved source value; another quantity's status cannot qualify it. */
export function utiltsPhysicalQuantityQuality(observation: CanonicalUtiltsObservation | null, quantity: CanonicalUtiltsQuantity, una: EdifactServiceStringAdvice): string | null {
  if (!observation || !observation.quantities.includes(quantity)) throw new Error('utilts_quantity_quality_scope_unavailable')
  const start = observation.segments.findIndex(s => s.index === quantity.segmentIndex && s.tag === 'QTY')
  if (start < 0) throw new Error('utilts_quantity_quality_scope_unavailable')
  const statuses = quantityStatuses(observation.segments, start, una)
  if (statuses.length > 1) throw new Error('utilts_quantity_quality_ambiguous')
  if (!statuses.length) return null
  if (!statuses[0].own) throw new Error('utilts_quantity_quality_scope_unavailable')
  const quality = statuses[0].quality
  if (!quality || !['21', '46', '56', '113', '125'].includes(quality)) throw new Error('utilts_quantity_quality_unsupported')
  return quality
}

/** Empty is observable absence; spaces, case and punctuation are source data. */
function observedScalar(value: string | undefined): string | null {
  return value === undefined || value === '' ? null : value
}

/** The local decoding wrapper is never published or stored in segments arrays.
 * Other consumers keep the original trimmed token and default codec behavior. */
function observedComponents(segment: EdifactTokenizedSegment, index: number, una: EdifactServiceStringAdvice): string[] {
  const raw = segmentUntrimmedRaw(segment)
  return segmentComposite(raw === segment.raw ? segment : { ...segment, raw }, index, una)
}

export function isUtiltsE5SE5A(header: EdifactTokenizedSegment, una: EdifactServiceStringAdvice): boolean {
  const identity = segmentComposite(header, 2, una)
  return identity.length === 5 && ['UTILTS', 'D', '02B', 'UN', 'E5SE5A'].every((value, i) => identity[i] === value)
}

function unusedLinData(segment: EdifactTokenizedSegment, una: EdifactServiceStringAdvice) {
  const product = segmentComposite(segment, 3, una)
  return segment.elements.length > 4 || !!segment.elements[1] || !!segment.elements[2] ||
    !!product[1] || !!product[2] || product.length > 4
}

// U 25.A-5 pp.70,78,85. The Swedish profile ends at LOC/C517/3055
// and MEA/C174/6411, and does not use MEA/C502.
export function hasUnusedE66HeaderData(segment: EdifactTokenizedSegment, una: EdifactServiceStringAdvice): boolean {
  if (segment.tag === 'LOC' && ['172', '239'].includes(segmentComposite(segment, 1, una)[0])) {
    return segment.elements.length > 3 || segmentComposite(segment, 2, una).length > 3
  }
  return segment.tag === 'MEA' && (
    segment.elements.length > 4 || !!segment.elements[2] || segmentComposite(segment, 3, una).length > 1
  )
}

// U 25.A-5 pp.82–85. An SG5 DTM cannot be taken from the groups
// following FTX. Check both edges without enforcing the whole grammar.
const headerOrder = ['IDE', 'LOC', 'NAD', 'ALI', 'LIN', 'PIA', 'IMD', 'DTM', 'PRC', 'STS', 'AGR', 'MEA', 'FTX']

export function inUtiltsHeaderSlot(tx: CanonicalUtiltsTransaction, target: EdifactTokenizedSegment): boolean {
  const rank = headerOrder.indexOf(target.tag)
  if (rank < 0) return false
  let found = false
  for (const segment of tx.segments) {
    if (segment === target) {
      found = true
      continue
    }
    const position = headerOrder.indexOf(segment.tag)
    if (position < 0) break
    if (found ? position < rank : position > rank) return false
  }
  return found
}

// U pp.56,80. C212/7140 and 3055 are used. Only qualified receipts
// may ignore other LIN data (T §7.5). Never borrow a sibling IDE's LIN.
const activeEnergy = '8716867000030'
const reactiveEnergy = new Set(['8716867000047', '8716867000139', '8716867000146'])

function e66Product(tx: CanonicalUtiltsTransaction, una: EdifactServiceStringAdvice, qualifiedReceipt = false) {
  const lines = tx.segments.filter(segment => segment.tag === 'LIN')
  const [lin] = lines
  if (lines.length !== 1 || !inUtiltsHeaderSlot(tx, lin) || segmentUntrimmedRaw(lin).trimStart() !== lin.raw ||
      (!qualifiedReceipt && unusedLinData(lin, una))) return null
  const product = observedComponents(lin, 3, una)
  return product[3] === '9' && /^\d{13}$/.test(product[0]) ? product[0] : null
}

function e66Unit(tx: CanonicalUtiltsTransaction, una: EdifactServiceStringAdvice, qualifiedReceipt = false) {
  const measures = tx.segments.filter(segment => segment.tag === 'MEA')
  const [mea] = measures
  if (measures.length !== 1 || !inUtiltsHeaderSlot(tx, mea) || segmentUntrimmedRaw(mea).trimStart() !== mea.raw ||
      mea.elements[1] !== 'AAZ' || (!qualifiedReceipt && hasUnusedE66HeaderData(mea, una))) return null
  return observedComponents(mea, 3, una)[0] || null
}

// A reactive quantity is never active consumption. Keep this check on
// the original IDE even if a replay already has a normalized kWh value.
// Conversion of supported historical scales stays with exactDecimal.
export function e66ActiveEnergyHold(tx: CanonicalUtiltsTransaction, una: EdifactServiceStringAdvice, qualifiedReceipt = false) {
  if (e66Product(tx, una, qualifiedReceipt) !== activeEnergy) return 'utilts_energy_product_unsupported'
  const unit = e66Unit(tx, una, qualifiedReceipt)
  if (!unit || utiltsEnergyQuantityKwh('0', unit) === null) return 'utilts_quantity_unit_unsupported'
  return null
}

export type E66MeasurementRules = {
  products: readonly string[]
  units: readonly string[]
  render: boolean
}

// U pp.56–57,80,85. The unit describes this IDE as a whole. VU-04
// specifies active power in kW for both kinds of peak. Not an AV10 grant.
export function outgoingE66MeasurementHeader(
  tx: CanonicalUtiltsTransaction, una: EdifactServiceStringAdvice, rules?: E66MeasurementRules,
) {
  const product = e66Product(tx, una)
  const unit = e66Unit(tx, una)
  const peak = tx.observations.some(obs => obs.quantities.some(q => q.qualifier === '42'))
  const energy = tx.observations.some(obs => obs.quantities.some(q => q.qualifier === '136' || q.qualifier === '220'))
  let validProduct = product !== null && (!rules || rules.products.includes(product))
  let validUnit = unit !== null && /^[A-Z0-9]{1,3}$/.test(unit) && (!rules || rules.units.includes(unit))
  if (peak) {
    validProduct &&= product === '8716867000016'
    validUnit &&= !energy && unit === 'KWT'
  } else if (rules && energy) {
    // U §3.6.4 and example 2f. A draft can preserve the original active
    // energy scale. No applicable unit exception is proved at dispatch.
    if (product === activeEnergy) validUnit &&= unit === 'KWH' || (rules.render && (unit === 'MWH' || unit === 'GWH'))
    else if (product && reactiveEnergy.has(product)) validUnit &&= unit === 'K3'
    else validProduct = false
  }
  return { peak, energy: energy && !!rules, validProduct, validUnit }
}

export function utiltsHeaderDtm(tx: CanonicalUtiltsTransaction, qualifier: '324' | '354', una: EdifactServiceStringAdvice) {
  const candidates = tx.segments.filter(segment =>
    segment.tag === 'DTM' && segmentComposite(segment, 1, una)[0]?.trim() === qualifier)
  if (candidates.length !== 1) return null
  const [segment] = candidates
  if (segment.elements.length !== 2 || !inUtiltsHeaderSlot(tx, segment)) return null
  const parts = observedComponents(segment, 1, una)
  if (parts.length !== 3 || parts[0] !== qualifier) return null
  return { value: parts[1], format: parts[2] }
}

function observedComposite(segment: EdifactTokenizedSegment, una: EdifactServiceStringAdvice): CanonicalUtiltsQuantity {
  const components = observedComponents(segment, 1, una)
  return {
    raw: segmentUntrimmedRaw(segment),
    segmentIndex: segment.index,
    qualifier: observedScalar(components[0]),
    value: observedScalar(components[1]),
    components,
  }
}

/**
 * Project one actual UTILTS message's physical IDE/SEQ occurrences in one pass.
 * The caller supplies its existing tokenized message slice and service advice.
 * Tokens stay original; duplicates and malformed identities are not repaired.
 * This is observed input, not grammar acceptance, inherited meter identity,
 * expected register inventory, a guide decision or permission to persist/send.
 */
export function canonicalUtiltsTransactions(
  segments: readonly EdifactTokenizedSegment[],
  una: EdifactServiceStringAdvice,
  messageIndex: number,
): CanonicalUtiltsTransaction[] {
  const transactions: CanonicalUtiltsTransaction[] = []
  let transaction: CanonicalUtiltsTransaction | null = null
  let observation: CanonicalUtiltsObservation | null = null
  let directReferenceSlot = false

  for (const [position, segment] of segments.entries()) {
    // Legacy message slices end at the next UNH. Do not change those other
    // projections, but never adopt trailer/interchange content into this one.
    if (['UNT', 'UNZ', 'UNB'].includes(segment.tag) || (segment.tag === 'UNH' && position > 0)) break
    if (segment.tag === 'UNH') continue

    if (segment.tag === 'IDE') {
      const identityComponents = observedComponents(segment, 2, una)
      transaction = {
        messageIndex,
        transactionIndex: transactions.length,
        segmentIndex: segment.index,
        transactionId: observedScalar(identityComponents[0]),
        identityQualifier: observedScalar(observedComponents(segment, 1, una)[0]),
        identityComponents,
        segments: [segment],
        observations: [],
      }
      transactions.push(transaction)
      observation = null
      directReferenceSlot = false
      continue
    }

    // Orphan observations remain in the original AST segments, never attached
    // to a later transaction or supplied with a synthetic transaction identity.
    if (!transaction) continue
    transaction.segments.push(segment)

    if (segment.tag === 'SEQ') {
      const sequenceComponents = observedComponents(segment, 2, una)
      observation = {
        messageIndex,
        transactionIndex: transaction.transactionIndex,
        observationIndex: transaction.observations.length,
        segmentIndex: segment.index,
        observationId: observedScalar(sequenceComponents[0]),
        sequenceComponents,
        segments: [segment],
        references: [],
        quantities: [],
      }
      transaction.observations.push(observation)
      directReferenceSlot = true
      continue
    }

    if (!observation) continue
    observation.segments.push(segment)
    if (segment.tag === 'RFF') {
      observation.references.push({ ...observedComposite(segment, una), directReferenceSlot })
    } else if (segment.tag === 'QTY') {
      observation.quantities.push(observedComposite(segment, una))
    }
    // Once a nested/other segment begins, a later RFF is still raw evidence but
    // cannot masquerade as the observation's initial meter/register reference.
    if (segment.tag !== 'DTM' && segment.tag !== 'RFF') directReferenceSlot = false
  }

  return transactions
}

/** U 25-A-5 pp.52,95,97. Physical field 520 evidence for a literal missing
 * forecast (515). The IDE label is descriptive only. No disposition or ERC. */
export type S02ForecastQuality = {
  transactionIndex: number
  transactionId: string | null
  observationIndex: number
  sequence: string | null
  quantitySegmentIndex: number
  statusSegmentIndexes: number[]
  status: 'own' | 'missing' | 'ambiguous' | 'other' | 'misplaced'
}

export function reviewS02ForecastQuality(
  transactions: readonly CanonicalUtiltsTransaction[],
  una: EdifactServiceStringAdvice,
): S02ForecastQuality[] {
  const rows: S02ForecastQuality[] = []
  for (const transaction of transactions) {
    for (const observation of transaction.observations) {
      let ordinal = 0
      for (const [start, segment] of observation.segments.entries()) {
        if (segment.tag !== 'QTY') continue
        const quantity = observation.quantities[ordinal++]
        if (quantity.qualifier !== '135' || quantity.value !== 'NULL') continue
        const statuses = quantityStatuses(observation.segments, start, una)
        let status: S02ForecastQuality['status']
        if (statuses.length > 1) status = 'ambiguous'
        else if (!statuses.length) status = 'missing'
        else if (statuses[0].quality !== '46') status = 'other'
        else status = statuses[0].own ? 'own' : 'misplaced'
        rows.push({
          transactionIndex: transaction.transactionIndex,
          transactionId: transaction.transactionId,
          observationIndex: observation.observationIndex,
          sequence: observation.observationId,
          quantitySegmentIndex: quantity.segmentIndex,
          statusSegmentIndexes: statuses.map(candidate => candidate.segment.index),
          status,
        })
      }
    }
  }
  return rows
}
