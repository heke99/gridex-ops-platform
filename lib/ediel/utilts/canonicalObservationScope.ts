import { localEdifactDateTimeToUtc, parseEdifactTimezoneOffsetFromComponents } from './timezone'
import { UTILTS_25_A_3_SHARED_MATRIX_SOURCE } from '@/lib/ediel/rulebook/guideRegistry'
import { segmentComposite, segmentUntrimmedRaw, type EdifactTokenizedSegment, type EdifactTokenizeResult } from '@/lib/ediel/core/edifactTokenizer'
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

/** U p97: STS+8 describes the preceding own SG11/QTY. Omission is
 * an exact/approved source value; another quantity's status cannot qualify it. */
export function utiltsPhysicalQuantityQuality(observation: CanonicalUtiltsObservation | null, quantity: CanonicalUtiltsQuantity, una: EdifactServiceStringAdvice): string | null {
  if (!observation || !observation.quantities.includes(quantity)) throw new Error('utilts_quantity_quality_scope_unavailable')
  const start = observation.segments.findIndex(s => s.index === quantity.segmentIndex && s.tag === 'QTY')
  if (start < 0) throw new Error('utilts_quantity_quality_scope_unavailable')
  // A quality before the first QTY is misplaced, never an omitted quality.
  for (const segment of observation.segments) {
    if (segment.tag === 'QTY') break
    if (segment.tag === 'STS' && observedComponents(segment, 1, una)[0] === '8') {
      throw new Error('utilts_quantity_quality_scope_unavailable')
    }
  }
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
    const headerSegments = message.slice(0, firstIde)
    yield { headerSegments, timezone: observationTimezone({ segments: headerSegments, una }),
      transactions: canonicalUtiltsTransactions(message, una, index) }
  }
}

// F530b, U pp.60,96. A peak may omit its instant. Its own DTM+597,
// when supplied, immediately follows this QTY and uses this UNH's offset.
function peakTimeIssue(
  segments: readonly EdifactTokenizedSegment[], start: number, una: EdifactServiceStringAdvice,
  timezone: ReturnType<typeof observationTimezone>, now: number,
) {
  for (let i = start + 1; i < segments.length; i++) {
    const current = segments[i]
    if (['QTY', 'PRI', 'MOA'].includes(current.tag)) break
    if (current.tag !== 'DTM') continue
    if (i !== start + 1) return 'misplaced'
    const [code, value, format, ...rest] = observedComponents(current, 1, una)
    if (!timezone || current.elements.length !== 2 || code !== '597' || format !== '203' ||
      rest.length || !/^\d{12}$/.test(value)) return 'invalid'
    const local = value.slice(0, 4) + '-' + value.slice(4, 6) + '-' + value.slice(6, 8) +
      'T' + value.slice(8, 10) + ':' + value.slice(10)
    const instant = localEdifactDateTimeToUtc(local, timezone)
    if (!instant || Date.parse(instant) > now) return 'invalid'
  }
  return null
}

// U SG11/STS, F520. The network owner's daily settlement basis must cover
// the point and interval. F254 is absent in E66. A valid F508, MKS phase
// or receiver-side supplier record cannot establish that authority.
export function reviewOutgoingE66Quality(
  tx: CanonicalUtiltsTransaction, una: EdifactServiceStringAdvice,
  timezone: ReturnType<typeof observationTimezone>, now = Date.now(),
) {
  const high = utiltsQualityResolution(utiltsHeaderDtm(tx, '354', una)) === 'high'
  const invalid: EdifactTokenizedSegment[] = []
  const settlementReview: EdifactTokenizedSegment[] = []
  const peakInvalid: EdifactTokenizedSegment[] = []
  const peakReview: EdifactTokenizedSegment[] = []
  const peakTimeInvalid: EdifactTokenizedSegment[] = []
  for (const observation of tx.observations) {
    let ordinal = 0
    for (const [start, segment] of observation.segments.entries()) {
      // SG5 registration (also DTM+597) precedes SEQ. A time inside
      // this observation before its first peak has no owning quantity.
      if (ordinal === 0 && observation.quantities[0]?.qualifier === '42' &&
        segment.tag === 'DTM' && observedComponents(segment, 1, una)[0] === '597') {
        peakTimeInvalid.push(segment)
      }
      // A quality before the first QTY cannot qualify a later value or a preceding SEQ.
      if (ordinal === 0 && segment.tag === 'STS' && observedComponents(segment, 1, una)[0] === '8') {
        if (observation.quantities[0]?.qualifier === '42') peakInvalid.push(segment)
        else invalid.push(segment)
      }
      if (segment.tag !== 'QTY') continue
      const quantity = observation.quantities[ordinal++]
      if (quantity.qualifier !== '136' && quantity.qualifier !== '220' && quantity.qualifier !== '42') continue
      const statuses = quantityStatuses(observation.segments, start, una, true)
      if (quantity.qualifier === '42') {
        // U pp.60,95–97,127–128. F520 follows its own peak and optional
        // time. Status 21 describes energy. NULL is legal syntax but its
        // status for power is unresolved. Neither establishes AV10.
        const [status] = statuses
        const missing = quantity.value === 'NULL'
        const timeIssue = peakTimeIssue(observation.segments, start, una, timezone, now)
        if (timeIssue) peakTimeInvalid.push(segment)
        const validStatus = status?.quality === '56' || status?.quality === '21' || (missing && status?.quality === '46')
        if (statuses.length > 1 || (status && (!status.own || timeIssue === 'misplaced' || !validStatus))) {
          peakInvalid.push(segment)
        } else if (missing || status?.quality === '21') {
          peakReview.push(segment)
        }
      } else if (quantity.qualifier === '220') {
        // F517 has its own reading origin in SG12, never STS in E66.
        if (statuses.length) invalid.push(segment)
      } else if (incompatibleEnergyStatus(quantity, statuses, high)) {
        invalid.push(segment)
      } else if (statuses[0]?.quality === '21') {
        settlementReview.push(segment)
      }
    }
  }
  return { invalid, settlementReview, peakInvalid, peakReview, peakTimeInvalid }
}

export function isUtiltsE5SE5A(header: EdifactTokenizedSegment, una: EdifactServiceStringAdvice): boolean {
  const identity = segmentComposite(header, 2, una)
  return identity.length === 5 && ['UTILTS', 'D', '02B', 'UN', UTILTS_25_A_3_SHARED_MATRIX_SOURCE.associationAssignedCode].every((value, i) => identity[i] === value)
}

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
