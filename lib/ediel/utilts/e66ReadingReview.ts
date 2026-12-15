import { addNormalizedResolution, normalizeEdifactResolution } from './resolution'
import type { UtiltsConsumptionContract } from './consumptionContract'
import {
  segmentComposite,
  segmentUntrimmedRaw,
  type EdifactTokenizedSegment as Segment,
  type EdifactTokenizeResult,
} from '@/lib/ediel/core/edifactTokenizer'
import type { EdifactServiceStringAdvice } from '@/lib/ediel/core/una'
import {
  canonicalUtiltsTransactions,
  observationTimezone,
  e66ActiveEnergyHold,
  inUtiltsHeaderSlot,
  invalidE66Reference,
  reviewInboundE66EnergyQuality,
  isUtiltsE5SE5A,
  qualifiedE66Extensions,
  isDirectObservationReference,
  utiltsHeaderDtm,
  utiltsQualityResolution,
  utiltsPhysicalQuantityQuality,
  type CanonicalUtiltsObservation,
  type CanonicalUtiltsTransaction,
} from './canonicalObservationScope'
import { e66PrecisionHolds } from './quantityPrecision'
import { canonicalUtiltsDecimal } from './exactDecimal'
import {
  localEdifactDateTimeToUtc,
  parseEdifactTimezoneOffsetFromComponents,
  type EdifactTimezoneOffset,
} from './timezone'

// U 25.A-5 pp.36–38,59–60,95–99,127–128. Physical evidence only.
// A field issue is not an ERC or a disposition. Device precision, provenance,
// the actual peak interval and bilateral permission require independent evidence.
type Field = '517' | '521' | '530a' | '530b' | '520' | '259' | '309'
type MeterReview = {
  registerId: string | null
  qualifier: string | null
  value: string | null
  status: 'present' | 'omitted' | 'missing' | 'unexpected' | 'invalid' | 'invalid_check_digit' | 'unresolved'
}

export type E66ReadingReview = {
  meter: MeterReview
  peakQualityReview: { value: 'NULL'; status: string | null } | { value: 'numeric'; status: '21' } | null
  transactionIndex: number
  sequence: string | null
  segmentIndex: number
  qualifier: '220' | '42'
  value: string | null
  characteristic: string | null
  instant: string | null
  reportedTimes: string[]
  issues: Field[]
}

function exact(s: Segment) {
  return segmentUntrimmedRaw(s).trimStart() === s.raw
}
export function observationOffset(header: readonly Segment[], una: EdifactServiceStringAdvice) {
  const offsets = header.filter((s) => s.tag === 'DTM' && segmentComposite(s, 1, una)[0] === '735')
  const [dtm] = offsets
  if (offsets.length !== 1 || !exact(dtm) || dtm.elements.length !== 2) return null
  return parseEdifactTimezoneOffsetFromComponents(segmentComposite(dtm, 1, una))
}
function dateOf(dtm: Segment, una: EdifactServiceStringAdvice, zone: EdifactTimezoneOffset | null) {
  const [code, time, format, ...rest] = segmentComposite(dtm, 1, una)
  if (
    !zone ||
    !exact(dtm) ||
    dtm.elements.length !== 2 ||
    code !== '597' ||
    format !== '203' ||
    rest.length ||
    !/^\d{12}$/.test(time)
  )
    return null
  return utcMinute(time, zone)
}

function utcMinute(time: string, zone: EdifactTimezoneOffset) {
  const local =
    time.slice(0, 4) + '-' + time.slice(4, 6) + '-' + time.slice(6, 8) + 'T' + time.slice(8, 10) + ':' + time.slice(10)
  const utc = localEdifactDateTimeToUtc(local, zone)
  return utc && /^\d{4}-/.test(utc) ? utc : null
}
function characteristic(children: Segment[], reading: boolean, una: EdifactServiceStringAdvice) {
  const cci = children.filter((s) => s.tag === 'CCI')
  const cav = children.filter((s) => s.tag === 'CAV')
  if (cci.length !== 1 || cav.length !== 1 || children.indexOf(cav[0]) !== children.indexOf(cci[0]) + 1) return null
  if (
    !exact(cci[0]) ||
    !exact(cav[0]) ||
    cci[0].elements.length !== 4 ||
    cci[0].elements[1] ||
    cci[0].elements[2] ||
    cav[0].elements.length !== 2
  )
    return null
  const valid = (c: string[]) => c.length === 3 && c[1] === '' && c[2] === '260'
  const key = segmentComposite(cci[0], 3, una),
    value = segmentComposite(cav[0], 1, una)
  if (!valid(key) || !valid(value) || key[0] !== (reading ? 'E22' : 'E07')) return null
  return (reading ? ['E26', 'E27', 'E28'] : ['E12']).includes(value[0]) ? value[0] : null
}

// U pp.58,91,127–129,134. F224 occurs on the first observation with
// readings for an AES register. Never propagate a supplied identity to a
// different observation or treat a checksum as proof of the meter owner.
function reviewMeter(obs: CanonicalUtiltsObservation, seen: Set<string>, profile: 'E66' | 'S07', qualified: boolean): MeterReview {
  const registers = obs.references.filter((ref) => ref.qualifier === 'AES')
  const registerId = registers.length === 1 && isDirectObservationReference(obs, registers[0], qualified) ? registers[0].value : null
  const meters = obs.references.filter((ref) => ref.qualifier === 'SE' || ref.qualifier === 'MG')
  const { qualifier = null, value = null } = meters.length === 1 ? meters[0] : {}
  const result = (status: MeterReview['status']): MeterReview => ({ registerId, qualifier, value, status })
  const reading = obs.quantities.some((q) => q.qualifier === '220')
  const peak = obs.quantities.some((q) => q.qualifier === '42')
  if (!reading) return result(meters.length ? 'unexpected' : 'omitted')
  if (peak) return result('unresolved')
  if (meters.length > 1) return result('invalid')
  if (!registerId && profile === 'E66') return result('unresolved')
  const first = !registerId || !seen.has(registerId)
  if (registerId) seen.add(registerId)
  if (!meters.length) return result(first && profile === 'E66' ? 'missing' : 'omitted')
  if (meters.length !== 1 || !isDirectObservationReference(obs, meters[0], qualified) || !value) return result('invalid')
  if (!first) return result('unexpected')
  // An absent AES in S07 does not hide a malformed optional meter.
  const supplied = registerId ? 'present' : 'unresolved'
  if (qualifier === 'MG') return result(supplied)
  if (value.length > 30) return result('invalid')
  // GIAI does not have the fixed length of GLN or GSRN. U p.129 only
  // supplies arithmetic for digits. Leave other forms for manual review.
  if (!/^[0-9]{2,}$/.test(value)) return result('unresolved')
  const sum = [...value].reverse().reduce((total, digit, i) => total + Number(digit) * (i % 2 ? 3 : 1), 0)
  return result(sum % 10 === 0 ? supplied : 'invalid_check_digit')
}

/** Local hold only. F224 is required once per register with readings,
 * including NULL. Energy-only SEQs never consume the first reading slot. */
export function unresolvedE66ReadingMeter(transaction: CanonicalUtiltsTransaction, qualified = false) {
  const seen = new Set<string>()
  for (const obs of transaction.observations) {
    if (!obs.quantities.some(q => q.qualifier === '220')) continue
    const { status } = reviewMeter(obs, seen, 'E66', qualified)
    if (status !== 'present' && status !== 'omitted') return obs
  }
  return null
}

/** null means no additional restriction. If any IDE is held, allow only
 * unique sibling references from the original message, including on replay. */
export function permittedE66References(wire: EdifactTokenizeResult): Set<string> | null {
  return reviewE66Consumption(wire).permitted
}

// H 26B pp.138–139. A temporary quantity can be recorded as preliminary.
// Its source ordinal counts all physical QTYs, including meter readings.
export function reviewE66Consumption(wire: EdifactTokenizeResult) {
  const temporary = new Map<string, Set<number>>()
  const headers = wire.segments.filter(segment => segment.tag === 'UNH')
  if (!headers.some(header => isUtiltsE5SE5A(header, wire.una))) return { permitted: null, temporary, source: null }
  if (headers.length !== 1) return { permitted: new Set<string>(), temporary, source: null }
  const scopes = canonicalUtiltsTransactions(wire.segments.slice(wire.segments.indexOf(headers[0])), wire.una, 0)
  const qualified = qualifiedE66Extensions(wire)
  const byId = new Map<string, CanonicalUtiltsTransaction>()
  const allowed = new Set<string>()
  const seen = new Set<string>()
  let invalid = false
  for (const scope of scopes) {
    const id = scope.transactionId
    const hasEnergy = scope.observations.some(obs => obs.quantities.some(q => q.qualifier === '136'))
    const quality = hasEnergy ? reviewInboundE66EnergyQuality(scope, wire.una) : null
    if (id && quality?.temporary.size) temporary.set(id, quality.temporary)
    const blocked = (hasEnergy && e66ActiveEnergyHold(scope, wire.una, qualified) !== null) ||
      quality?.invalid ||
      scope.observations.some(obs => invalidE66Reference(obs, 'inbound', qualified)) ||
      unresolvedE66ReadingMeter(scope, qualified) !== null || e66PrecisionHolds(scope, wire.una).size > 0
    if (blocked) invalid = true
    if (!id) continue
    if (seen.has(id)) byId.delete(id)
    else byId.set(id, scope)
    if (seen.has(id) && temporary.has(id)) invalid = true
    if (blocked || seen.has(id)) allowed.delete(id)
    else allowed.add(id)
    seen.add(id)
  }
  const source = { byId, zone: observationTimezone(wire), una: wire.una }
  return { permitted: invalid ? allowed : null, temporary, source }
}

// U pp.47–48, 80, 131. A sealed original and a previously accepted
// projection can still disagree. Check the physical IDE before either sink.
// A missing interval at the end of a series is handled by gap detection.
function matchesEnergyIntervals(
  tx: CanonicalUtiltsTransaction,
  zone: EdifactTimezoneOffset,
  una: EdifactServiceStringAdvice,
  contract: UtiltsConsumptionContract,
) {
  const period = utiltsHeaderDtm(tx, '324', una)
  const step = utiltsHeaderDtm(tx, '354', una)
  if (period?.format !== '719' || !/^\d{24}$/.test(period.value) ||
    !step || utiltsQualityResolution(step) === 'unknown') return false
  const start = utcMinute(period.value.slice(0, 12), zone)
  const end = utcMinute(period.value.slice(12), zone)
  const duration = normalizeEdifactResolution(step)
  if (!start || !end || start >= end || !duration) return false
  // Calendar volumes cover the declared interval, including short months
  // and irregular years. Compare month boundaries in the declared offset.
  const calendar = duration === 'P1M' || duration === 'P1Y'
  if (duration === 'P1M') {
    const month = period.value.slice(0, 4) + '-' + period.value.slice(4, 6) + '-01T00:00:00'
    const limit = localEdifactDateTimeToUtc(addNormalizedResolution(month, duration), zone)
    if (!limit || end > limit) return false
  }
  const bound = new Map(contract.observations.map(o => [o.sourceOrdinal, o]))
  // The runtime and observation parser step through energy within the
  // IDE. F527 identifies a register, not a new delivery period.
  let energyIndex = 0
  let ordinal = 0
  for (const obs of tx.observations) {
    const register = obs.references.find(ref => ref.qualifier === 'AES' && ref.directReferenceSlot)?.value ?? null
    for (const qty of obs.quantities) {
      const index = ordinal++
      if (qty.qualifier !== '136') continue
      const n = energyIndex++
      if (calendar && n !== 0) return false
      const from = calendar ? start : addNormalizedResolution(start, duration, n)
      const until = calendar ? end : addNormalizedResolution(from, duration)
      if (!from || !until || until > end) return false
      // NULL occupies its own time slot but is never a numeric contribution.
      if (qty.value === 'NULL') continue
      const row = bound.get(index)
      if (!row || row.registerCode !== register || row.periodStart !== from ||
        row.periodEnd !== until || row.readAt !== until ||
        (row.resolution !== duration && !(step.format === '806' && row.resolution === step.value))) return false
      bound.delete(index)
    }
  }
  return bound.size === 0
}

export function matchesE66Consumption(
  review: ReturnType<typeof reviewE66Consumption>,
  contract: UtiltsConsumptionContract,
) {
  if (review.permitted && !review.permitted.has(contract.transactionId)) return false
  if (review.source) {
    const { byId, zone, una } = review.source
    const tx = byId.get(contract.transactionId)
    if (!tx || !zone || !matchesEnergyIntervals(tx, zone, una, contract)) return false
  }
  const positions = review.temporary.get(contract.transactionId)
  const remaining = new Set(positions)
  for (const observation of contract.observations) {
    if (observation.quality === '21') {
      if (!remaining.delete(observation.sourceOrdinal)) return false
    } else if (positions?.has(observation.sourceOrdinal)) return false
  }
  return remaining.size === 0
}

function quantityChildren(parts: readonly Segment[], index: number) {
  let end = index + 1
  while (end < parts.length && !['QTY', 'PRI', 'MOA'].includes(parts[end].tag)) end++
  return parts.slice(index + 1, end)
}

// U pp.96,98–99. In an outgoing E66, neither a reading nor a peak
// may supply date or origin data to QTY+136. Limit the check to its
// own children and leave SG5, other characteristics and receipt alone.
export function energyWithReadingDetails(obs: CanonicalUtiltsObservation, una: EdifactServiceStringAdvice) {
  const invalid: number[] = []
  let ordinal = 0
  for (const [index, segment] of obs.segments.entries()) {
    if (segment.tag !== 'QTY') continue
    if (obs.quantities[ordinal++].qualifier !== '136') continue
    const misplaced = quantityChildren(obs.segments, index).some(child => {
      if (child.tag === 'DTM') return segmentComposite(child, 1, una)[0] === '597'
      if (child.tag === 'CCI') return ['E22', 'E07'].includes(segmentComposite(child, 3, una)[0])
      if (child.tag === 'CAV') return ['E26', 'E27', 'E28', 'E12'].includes(segmentComposite(child, 1, una)[0])
      return false
    })
    if (misplaced) invalid.push(segment.index)
  }
  return invalid
}

/** One physical IDE. Never infer consumption from a difference of readings
 * (rollover or replacement), or substitute a peak for QTY+136. */
export function reviewReadingGroups(
  segments: readonly Segment[],
  transactionIndex: number,
  una: EdifactServiceStringAdvice,
  zone: EdifactTimezoneOffset | null,
  qualified = false,
): E66ReadingReview[] {
  const [transaction] = canonicalUtiltsTransactions(segments, una, 0)
  if (!transaction) return []
  return reviewTransactionReadings(transaction, una, zone, qualified, transactionIndex)
}

// Reuse the physical transaction already identified by the send preflight.
export function reviewTransactionReadings(
  transaction: CanonicalUtiltsTransaction,
  una: EdifactServiceStringAdvice,
  zone: EdifactTimezoneOffset | null,
  qualified = false,
  transactionIndex = transaction.transactionIndex,
): E66ReadingReview[] {
  const period = utiltsHeaderDtm(transaction, '354', una)
  const monthly = period?.value === '1' && period.format === '802'
  const results: E66ReadingReview[] = []
  const seenRegisters = new Set<string>()
  for (const obs of transaction.observations) {
    if (!obs.quantities.some((q) => q.qualifier === '220' || q.qualifier === '42')) continue
    const meter = reviewMeter(obs, seenRegisters, 'E66', qualified)
    const parts = obs.segments
    let ordinal = 0
    for (const [index, s] of parts.entries()) {
      if (s.tag !== 'QTY') continue
      const qty = obs.quantities[ordinal++]
      const qualifier = qty.qualifier
      if (qualifier !== '220' && qualifier !== '42') continue
      const reading = qualifier === '220'
      const children = quantityChildren(parts, index)
      const issues: Field[] = []
      let value: string | null = null
      const raw = qty.value
      const field = reading ? '517' : '521'
      if (!raw || raw.length > 35 || qty.components.length !== 2 || s.elements.length !== 2) issues.push(field)
      else if (raw !== 'NULL') {
        try {
          value = canonicalUtiltsDecimal(raw, una.decimalMark)
          if (reading && monthly && raw.includes(una.decimalMark)) issues.push('517')
        } catch {
          issues.push(field)
        }
      }
      const dates = children.filter((x) => x.tag === 'DTM')
      // A duplicate prevents binding a time, but the future-date log must
      // still examine every supplied date in this QTY's own DTM position.
      const reportedTimes: string[] = []
      for (const child of children) {
        if (child.tag !== 'DTM') break
        const utc = dateOf(child, una, zone)
        if (utc) reportedTimes.push(utc)
      }
      const instant = dates.length === 1 ? (reportedTimes[0] ?? null) : null
      if (!instant && (reading || dates.length)) issues.push(reading ? '530a' : '530b')
      const statuses = children.filter((x) => x.tag === 'STS')
      // U pp.127–128 allow NULL as a lexical value for 521. Pages 60
      // and 97 do not settle whether 46 applies to an absent peak.
      const missingPeak = !reading && raw === 'NULL' && !issues.includes('521')
      let peakStatus: string | null = null
      if (statuses.length) {
        const [status] = statuses
        const key = segmentComposite(status, 1, una),
          quality = segmentComposite(status, 2, una)
        if (
          reading ||
          statuses.length !== 1 ||
          !exact(status) ||
          status.elements.length !== 3 ||
          dates.length > 1 ||
          (dates.length === 1 && children[0] !== dates[0]) ||
          status !== children[dates.length] ||
          key.length !== 1 ||
          key[0] !== '8' ||
          quality.length !== 1 ||
          !(['21', '56'].includes(quality[0]) || (missingPeak && quality[0] === '46'))
        )
          issues.push('520')
        else peakStatus = quality[0]
      }
      const code = characteristic(children, reading, una)
      if (!code || (reading && raw === 'NULL' && code !== 'E27')) issues.push(reading ? '309' : '259')
      results.push({
        meter,
        // U p.97 describes 21 for energy. A numeric peak is power,
        // even in a high-resolution transaction. Keep this for review.
        peakQualityReview: missingPeak ? { value: 'NULL', status: peakStatus }
          : peakStatus === '21' && value !== null ? { value: 'numeric', status: '21' } : null,
        transactionIndex,
        sequence: obs.observationId,
        segmentIndex: s.index,
        qualifier,
        value,
        characteristic: code,
        instant,
        reportedTimes,
        issues,
      })
    }
  }
  return results
}

// AV09 and U pp.26, 36–38, 58–59, 91, 95–99. This is a physical review,
// not a determination of a bilateral agreement or a source for an ACK.
type S07QuantityReview = {
  segmentIndex: number
  qualifier: '220' | '136'
  value: string | null
  missing: boolean
  characteristic: string | null
  quality: string | null
  requiresDailySettlementReview: boolean
  requiresResolutionReview: boolean
  readingDateReview: { reason: 'source_conflict'; segmentIndexes: number[] } | null
  issues: ('517' | '516' | '520' | '309')[]
}

export type S07ObservationReview = {
  transactionIndex: number
  transactionId: string | null
  observationIndex: number
  sequence: string | null
  segmentIndex: number
  meter: MeterReview
  registerStatus: 'present' | 'omitted' | 'missing' | 'unexpected' | 'invalid' | 'unresolved' | 'agreement_review'
  issues: ('527' | '224')[]
  quantities: S07QuantityReview[]
}

type S07Period = 'month' | 'quarter' | 'unresolved'

function s07Register(
  obs: CanonicalUtiltsObservation,
  registerId: string | null,
  period: S07Period,
): S07ObservationReview['registerStatus'] {
  if (!registerId && obs.references.some(ref => ref.qualifier === 'AES')) return 'invalid'
  if (period === 'unresolved') return 'unresolved'
  if (period === 'quarter' && !obs.quantities.some(q => q.qualifier === '220')) {
    return registerId ? 'unexpected' : 'omitted'
  }
  if (!registerId) return 'missing'
  return period === 'quarter' && registerId !== '901' ? 'agreement_review' : 'present'
}

function s07Quantities(
  obs: CanonicalUtiltsObservation,
  period: S07Period,
  unit: string | null,
  annualEnergy: boolean,
  resolution: ReturnType<typeof utiltsQualityResolution>,
  una: EdifactServiceStringAdvice,
) {
  const rows: S07QuantityReview[] = []
  const parts = obs.segments
  let ordinal = 0
  for (const [index, segment] of parts.entries()) {
    if (segment.tag !== 'QTY') continue
    const qty = obs.quantities[ordinal++]
    const { qualifier, value: raw } = qty
    if (qualifier !== '220' && qualifier !== '136') continue
    const children = quantityChildren(parts, index)
    const reading = qualifier === '220'
    const field = reading ? '517' : '516'
    const issues: S07QuantityReview['issues'] = []
    let value: string | null = null
    if (!raw || raw.length > 35 || qty.components.length !== 2 || segment.elements.length !== 2) issues.push(field)
    else if (raw !== 'NULL') {
      try {
        value = canonicalUtiltsDecimal(raw, una.decimalMark)
        const fraction = raw.split(una.decimalMark)[1]
        // U pp.35–36,85,95. Check the original sign, including -0. Do
        // not infer energy for temperature or an ambiguous unit (e.g. K3).
        const signedEnergy = !reading && unit && ['KWH', 'MWH', 'GWH', '3B'].includes(unit) && raw.startsWith('-')
        const precision = reading
          ? period === 'month'
          : unit === 'KWH' && (annualEnergy || period === 'month' || (period === 'quarter' && fraction?.length > 3))
        if (signedEnergy || (fraction && precision)) issues.push(field)
      } catch {
        issues.push(field)
      }
    }
    const missing = raw === 'NULL' && !issues.includes(field)
    const cci = children.findIndex(s => s.tag === 'CCI')
    const ownOrigin = cci >= 0 && children.slice(0, cci).every(s => s.tag === 'DTM' || s.tag === 'STS')
    const code = reading && ownOrigin ? characteristic(children, true, una) : null
    // U pp.59,98–99. An E22 on QTY+136 cannot describe a meter reading.
    if (reading) {
      if (!code || (missing && code !== 'E27')) issues.push('309')
    } else if (children.some(s => s.tag === 'CCI' && segmentComposite(s, 3, una)[0] === 'E22')) {
      issues.push('309')
    }
    // U p.38: 125 is E30-only, 113 is aggregate-only. Code 21 still
    // needs confirmation of daily settlement. It does not prove that context.
    let quality: string | null = null
    const statuses = children.filter(s => s.tag === 'STS')
    if (reading) {
      if (statuses.length) issues.push('520')
    } else if (statuses.length) {
      try {
        const supplied = utiltsPhysicalQuantityQuality(obs, qty, una)
        const applicable = missing
          ? supplied === '46'
          : supplied === '56' || (supplied === '21' && resolution !== 'low')
        if (statuses.length !== 1 || !applicable) issues.push('520')
        else quality = supplied
      } catch {
        issues.push('520')
      }
    } else if (missing) issues.push('520')
    // B.U530 / PROV.A18: preserve physical DTM+597 positions even for
    // duplicates. Never move them to SG5, require them or derive an instant.
    const readingDateReview: S07QuantityReview['readingDateReview'] = reading ? {
      reason: 'source_conflict',
      segmentIndexes: children.filter(s => s.tag === 'DTM' && segmentComposite(s, 1, una)[0] === '597').map(s => s.index),
    } : null
    rows.push({
      segmentIndex: segment.index,
      qualifier,
      value,
      missing,
      characteristic: code,
      quality,
      requiresDailySettlementReview: quality === '21' && !issues.includes('516') && resolution === 'high',
      requiresResolutionReview: quality === '21' && !issues.includes('516') && resolution === 'unknown',
      readingDateReview,
      issues,
    })
  }
  return rows
}

// U pp.36,56,80,85,132. A recognized MEA code is not an agreement.
// Keep LIN ownership and the unit used for precision on the same IDE.
export function s07Measurement(tx: CanonicalUtiltsTransaction, una: EdifactServiceStringAdvice, qualified: boolean) {
  const stop = tx.observations[0]?.segmentIndex ?? Infinity
  const head = tx.segments.filter(s => s.index < stop)
  const measurements = head.filter(s => s.tag === 'MEA')
  const [mea] = measurements
  const units = mea && segmentComposite(mea, 3, una)
  const unit = measurements.length === 1 && inUtiltsHeaderSlot(tx, mea) && exact(mea) &&
    mea.elements[1] === 'AAZ' && (qualified || (mea.elements.length === 4 && !mea.elements[2] && units.length === 1))
    ? units[0] || null : null
  const products = head.filter(s => s.tag === 'LIN')
  const [lin] = products
  const product = lin && segmentComposite(lin, 3, una)
  const activeEnergy = products.length === 1 && exact(lin) && inUtiltsHeaderSlot(tx, lin) &&
    product.length === 4 && product[0] === '8716867000030' && !product[1] && !product[2] && product[3] === '9'
  return { unit, activeEnergy, hasProduct: products.length > 0 }
}

/** One source-qualified S07 IDE. Keep even repeated SEQ labels distinct. */
export function reviewS07Observations(
  segments: readonly Segment[],
  transactionIndex: number,
  una: EdifactServiceStringAdvice,
  qualified = false,
): S07ObservationReview[] {
  const transactions = canonicalUtiltsTransactions(segments, una, 0)
  if (transactions.length !== 1) return []
  const [tx] = transactions
  const interval = utiltsHeaderDtm(tx, '354', una)
  const { value: n, format } = interval ?? {}
  const resolution = utiltsQualityResolution(interval)
  const period: S07Period = n === '1' && format === '802' ? 'month' : n === '15' && format === '806' ? 'quarter' : 'unresolved'
  const measurement = s07Measurement(tx, una, qualified)
  // Preserve unit-only diagnostics on incomplete excerpts. A conflicting
  // product cannot supply energy semantics, even when MEA says KWH.
  const unit = measurement.hasProduct && !measurement.activeEnergy ? null : measurement.unit
  const annualEnergy = measurement.activeEnergy && n === '1' && format === '801'
  const seen = new Set<string>()
  return tx.observations.map(obs => {
    const meter = reviewMeter(obs, seen, 'S07', qualified)
    const registerStatus = s07Register(obs, meter.registerId, period)
    const issues: S07ObservationReview['issues'] = []
    if (['invalid', 'missing', 'unexpected'].includes(registerStatus)) issues.push('527')
    if (['invalid', 'invalid_check_digit', 'unexpected'].includes(meter.status)) issues.push('224')
    return {
      transactionIndex,
      transactionId: tx.transactionId,
      observationIndex: obs.observationIndex,
      sequence: obs.observationId,
      segmentIndex: obs.segmentIndex,
      meter,
      registerStatus,
      issues,
      quantities: s07Quantities(obs, period, unit, annualEnergy, resolution, una),
    }
  })
}
