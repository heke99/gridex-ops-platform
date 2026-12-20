import {
  segmentComposite,
  segmentUntrimmedRaw,
  type EdifactTokenizedSegment as Segment,
} from '@/lib/ediel/core/edifactTokenizer'
import type { EdifactServiceStringAdvice } from '@/lib/ediel/core/una'
import { isValidUtiltsTransactionReference } from './physicalReference'
import type { EdielEnvironment } from '@/lib/ediel/types'
import type { UtiltsTimeSeriesProduct } from '@/lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue'

// U 25.A-5 pp. 52,57,61,88–89,98–99,126–128, D22/D24.
// Trusted, pre-matched snapshot for local review only. The matching service
// must establish sender, area, parties and period before supplying evidence.
// Bind to the entire original text as well as company, environment, source
// and physical IDE. Never return the snapshot or use it to authorize a write.
type Source = { companyId: string; environment: EdielEnvironment; sourceMessageId: string }
type Count = string | readonly string[] | null
export type PointCountEvidence = Source & {
  rawPayload: string
  transactionIndex: number
  transactionId: string
  product: string
  senderIsEsett: boolean | null
  normal: Count
  observations: readonly { sequence: string; actual: Count }[]
}
export type PointCountReview = Source & { rows: readonly PointCountEvidence[] }
type Verdict = 'unknown' | 'match' | 'mismatch' | 'invalid'
export type PointCountResult = {
  transactionIndex: number
  normal: Verdict
  observations: { quantityIndex: number; status: Verdict }[]
  status: Verdict
}
type Observation = { quantityIndex: number; sequence: string; values: string[] }
function numberOfPoints(value: Count): string | null {
  if (typeof value === 'string') return /^\d{1,35}$/.test(value) ? value.replace(/^0+(?=\d)/, '') : null
  // For a monthly share a point with two delivery periods counts only once.
  if (!Array.isArray(value)) return null
  for (const id of value) if (typeof id !== 'string' || !id || id !== id.trim()) return null
  return String(new Set(value).size)
}

/** Read one physical IDE. Compact Z01 is retained only for old log fixtures.
 * It cannot establish compliance with SG7/SG12 in the source comparison. */
export function readPointCounts(
  segments: readonly Segment[],
  una: EdifactServiceStringAdvice,
  qualifier: string,
  legacy = false,
) {
  const defaults: string[] = []
  const observations: Observation[] = []
  let sequence: string | null = null
  let current: Observation | undefined
  let unreadableDefault = false
  let invalid = false,
    orphan = false
  for (const [i, s] of segments.entries()) {
    // A value outside a SEQ breaks the SG7 boundary. Subsequent Z01
    // cannot establish a default or a missing-default diagnostic.
    if (sequence === null && (s.tag === 'QTY' || s.tag === 'PRI' || s.tag === 'MOA')) {
      invalid = true
      unreadableDefault = true
    }
    if (s.tag === 'SEQ') {
      sequence = segmentComposite(s, 2, una)[0]
      current = undefined
    }
    if (s.tag === 'PRI' || s.tag === 'MOA') current = undefined
    if (s.tag === 'QTY') {
      current =
        sequence !== null && segmentComposite(s, 1, una)[0] === qualifier
          ? { sequence, quantityIndex: s.index, values: [] }
          : undefined
      if (current) observations.push(current)
    }
    if (s.tag !== 'CCI') continue
    const code = segmentComposite(s, 3, una)
    if (code[0] !== 'Z01') continue
    const next = segments[i + 1]
    if (next?.tag !== 'CAV' || segments[i + 2]?.tag === 'CAV') {
      if (sequence === null && next?.tag === 'CAV') unreadableDefault = true
      invalid = true
      continue
    }
    const cav = segmentComposite(next, 1, una)
    const compact = legacy && code.length === 1 && cav.length === 1
    const value = numberOfPoints(compact ? cav[0] : cav[3])
    if (
      value === null ||
      segmentUntrimmedRaw(s).trimStart() !== s.raw ||
      s.elements.length !== 4 ||
      s.elements[1] ||
      s.elements[2] ||
      next.elements.length !== 2 ||
      segmentUntrimmedRaw(next).trimStart() !== next.raw ||
      (!compact &&
        (code.length !== 3 || code[1] !== 'SVK' || code[2] !== '260' || cav.length !== 4 || cav[0] || cav[1] || cav[2]))
    ) {
      // An absent 7110 retains the legacy missing-field diagnostic.
      // An unreadable supplied 7110 gives no basis for comparison.
      if (sequence === null && (compact ? cav[0] : cav[3])) unreadableDefault = true
      invalid = true
      continue
    }
    if (sequence === null) defaults.push(value)
    else if (current) current.values.push(value)
    else orphan = true
  }
  return { defaults, observations, invalid, orphan, unreadableDefault }
}
function check(values: string[], expected: string | null | undefined): Verdict {
  if (values.length > 1) return 'invalid'
  if (expected === null) return 'unknown'
  return values[0] === expected ? 'match' : 'mismatch'
}
export function pointCountReference(ide: Segment, una: EdifactServiceStringAdvice) {
  const qualifier = segmentComposite(ide, 1, una)
  const reference = segmentComposite(ide, 2, una)
  const id = reference[0]
  if (ide?.tag !== 'IDE' || ide.elements.length !== 3 ||
    segmentUntrimmedRaw(ide).trimStart() !== ide.raw ||
    qualifier.length !== 1 || qualifier[0] !== '24' ||
    reference.length !== 1 || !isValidUtiltsTransactionReference(id)) return null
  return id
}

export function reviewPointCounts(
  review: PointCountReview,
  rawPayload: string,
  code: string,
  segments: readonly Segment[],
  una: EdifactServiceStringAdvice,
  transactionIndex: number,
  products: readonly UtiltsTimeSeriesProduct[],
): PointCountResult {
  const unknown: PointCountResult = { transactionIndex, normal: 'unknown', observations: [], status: 'unknown' }
  const id = pointCountReference(segments[0], una)
  if (
    !['S03', 'E31', 'S05'].includes(code) || !id ||
    !review.companyId?.trim() ||
    !review.sourceMessageId?.trim() ||
    !['test', 'production'].includes(review.environment) ||
    new Set(products.map((row) => row.productCode)).size !== 1
  )
    return unknown
  const rows = review.rows.filter(
    (r) =>
      r.companyId === review.companyId &&
      r.environment === review.environment &&
      r.sourceMessageId === review.sourceMessageId &&
      r.transactionIndex === transactionIndex &&
      r.rawPayload === rawPayload,
  )
  const basis = rows[0]
  if (
    rows.length !== 1 ||
    basis.transactionId !== id ||
    basis.product !== products[0].productCode ||
    typeof basis.senderIsEsett !== 'boolean'
  )
    return unknown
  const { defaults, observations, invalid, orphan } = readPointCounts(segments, una, code === 'S03' ? '135' : '136')
  if (invalid) return { ...unknown, status: 'invalid' }
  const required = (field: string) => !basis.senderIsEsett && products.some((r) => r.valueField === field)
  const expected = required('507a') ? numberOfPoints(basis.normal) : undefined
  const normal = check(defaults, expected)
  const compare = required('507b')
  const seen = new Set<string>()
  const results = observations.map(({ sequence, quantityIndex, values }, i) => {
    if (values.length > 1) return { quantityIndex, status: 'invalid' as const }
    // D24 also depends on the default actually transmitted in this IDE.
    if (compare && values.length && (defaults.length !== 1 || defaults[0] === values[0]))
      return { quantityIndex, status: 'mismatch' as const }
    const row = basis.observations[i]
    if (compare && (!sequence?.trim() || seen.has(sequence) || row?.sequence !== sequence))
      return { quantityIndex, status: 'unknown' as const }
    seen.add(sequence)
    const actual = compare ? numberOfPoints(row?.actual ?? null) : undefined
    // Omit equal counts. A difference requires the actual count, not the delta.
    const wanted = !compare
      ? undefined
      : expected == null || actual == null
        ? null
        : actual === expected
          ? undefined
          : actual
    return { quantityIndex, status: check(values, wanted) }
  })
  const statuses = [normal, ...results.map((r) => r.status)]
  if (compare && (!observations.length || observations.length !== basis.observations.length)) statuses.push('unknown')
  if (orphan) statuses.push('mismatch')
  const status = statuses.includes('invalid')
    ? 'invalid'
    : statuses.includes('mismatch')
      ? 'mismatch'
      : statuses.includes('unknown')
        ? 'unknown'
        : 'match'
  return { transactionIndex, normal, observations: results, status }
}
