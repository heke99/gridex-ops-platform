import { INITIAL_REVIEW_COUNT } from './initialReview'
import { createHash } from 'node:crypto'
import { canonicalUtiltsDecimal, sumUtiltsDecimals } from '@/lib/ediel/utilts/exactDecimal'
import { toInstant } from '@/lib/ediel/rules/tid'
import { isValidSwedishFacilityId } from '@/lib/identity/swedish'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { parseMissingValuesReadings, type Reading, type ReadingsInput } from './readings'

export type ReconciliationScope = {
  environment: 'production' | 'test'
  companyId: string
  customerId: string
  gridOwnerId: string
  facilityId: string
  questionId: string
  caseNumber: string
  periodStart: string
  periodEnd: string
  direction: 'consumption' | 'production'
  resolution: 'hour' | 'quarter'
}

type MailFile = {
  format: 'csv' | 'xlsx'
  fileName: string
  bytes: Uint8Array
  expectedUnit: 'kWh' | 'MWh'
  decimalSeparator?: ReadingsInput['decimalSeparator']
}
// Manuell avskrift till kWh. Radnummer avser den sparade avskriften av originalet.
type Transcription = { format: 'pdf' | 'image' | 'text'; readings: readonly Reading[] }
type Mail = {
  // Never infer this value from the ordinal or a missing property.
  initialReviewRequired: boolean
  scope: ReconciliationScope
  verified: boolean
  safe: boolean
  inboundId: string
  messageSha256: string
  fileSha256: string | null
  productionReplyOrdinal: number | null
  content: MailFile | Transcription
  review: { seriesSha256: string; reviewerId: string; decisionId: string; approved: boolean; authorized: boolean } | null
}

type EdielReading = Reading & {
  messageId: string
  transactionId: string
  approvedForBilling: boolean
  scope: ReconciliationScope
}

/** Serverns låsta läsning av den entydigt kopplade frågan. complete och unambiguous
 * omfattar både mejl och Ediel, även rättelser och tidigare dubbletter. null betyder
 * verifierat tom källa. Löpnummer och granskningsbeslut kommer från lagringen. */
export type ReconciliationInput = {
  request: ReconciliationScope
  authorized: boolean
  complete: boolean
  unambiguous: boolean
  maxKWhPerInterval: string
  email: Mail | null
  ediel: { verified: boolean; readings: readonly EdielReading[] } | null
}

type Source = { source: 'email'; inboundId: string; messageSha256: string; fileSha256: string | null
  format: Mail['content']['format']; sheet: string | null; originalUnit: 'kWh' | 'MWh'; row: number }
  | { source: 'ediel'; messageId: string; transactionId: string; row: number }
type Interval = Omit<Reading, 'row'> & { sources: Source[] }
type Reason = 'scope' | 'uncertain' | 'missing' | 'mail_source' | 'file' | 'ediel_source' |
  'coverage' | 'quantity' | 'difference' | 'human_review' | 'invalid_input'
export type ReconciliationResult =
  | { status: 'review'; closeCase: false; reason: Reason; seriesSha256?: string; conflictingStarts?: string[] }
  | { status: 'ready'; closeCase: true; billingBasis: {
    scope: ReconciliationScope; intervals: Interval[]; totalKWh: string; emailSeriesSha256: string | null
    reviewedBy: string | null; decisionId: string | null
  } }

function hold(reason: Reason): ReconciliationResult {
  return { status: 'review', closeCase: false, reason }
}
const digest = (s: string) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
const id = (s: string) => typeof s === 'string' && s.length > 0 && s.trim() === s

// Alla tillåtna intervall slutar på hela minuter. Tappa aldrig en mikrosekund vid jämförelse.
function instant(value: string) {
  if (typeof value !== 'string' || !/T\d\d:\d\d(?::00(?:\.0{1,6})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) throw Error()
  return toInstant(value).toISOString()
}

function scopeOf(q: ReconciliationScope): ReconciliationScope {
  return { environment: q.environment, companyId: q.companyId, gridOwnerId: q.gridOwnerId, customerId: q.customerId,
    facilityId: q.facilityId, questionId: q.questionId, caseNumber: q.caseNumber, direction: q.direction,
    resolution: q.resolution, periodStart: instant(q.periodStart), periodEnd: instant(q.periodEnd) }
}

function sameScope(scope: ReconciliationScope, candidate: ReconciliationScope) {
  return JSON.stringify(scope) === JSON.stringify(scopeOf(candidate))
}

function quantity(value: string) {
  if (typeof value !== 'string' || !/^\d{1,18}(?:\.\d{1,12})?$/.test(value)) throw Error()
  return canonicalUtiltsDecimal(value)
}

function validateRows<T extends Reading>(rows: readonly T[], scope: ReconciliationScope, limit: string,
  count: number, step: number, source: (row: T) => Source) {
  const values = new Map<number, Interval>()
  const originals = new Set<string>()
  if (!Array.isArray(rows) || rows.length !== count) return { error: 'coverage' } as const
  const begin = Date.parse(scope.periodStart)
  for (const row of rows) {
    const start = instant(row.start)
    const end = instant(row.end)
    const offset = (Date.parse(start) - begin) / step
    if (!Number.isInteger(offset) || offset < 0 || offset >= count || values.has(offset) ||
      Date.parse(end) - Date.parse(start) !== step || !Number.isSafeInteger(row.row) || row.row <= 0) {
      return { error: 'coverage' } as const
    }
    const origin = source(row)
    const key = JSON.stringify(origin)
    if (originals.has(key)) return { error: 'coverage' } as const
    originals.add(key)
    const kWh = quantity(row.kWh)
    if (kWh !== '0' && sumUtiltsDecimals([limit, '-' + kWh]).startsWith('-')) return { error: 'quantity' } as const
    values.set(offset, { start, end, kWh, sources: [origin] })
  }
  return { values: Array.from(values.values()).sort((a, b) => a.start.localeCompare(b.start)) }
}

// Ingen skrivning eller fakturering. Ompröva resultatet även när Ediel kommer senare.
// Lagringen måste då spärra tidigare underlag vid varje avvikelse och undvika dubbelräkning.
export function reconcileMissingValues(input: ReconciliationInput): ReconciliationResult {
  try {
    return reconcile(input)
  } catch {
    return hold('invalid_input')
  }
}

export type ProposedReading = { start: string; end: string; kWh:string; row:number }
// Only the validated, display-only rows leave this function. Never issue a decision to preview values.
export function previewMissingValues(input: ReconciliationInput) {
  const values: ProposedReading[]=[]
  try {
    const result = reconcile(input, values)
    if (result.status !== 'review' || result.reason !== 'human_review' || !result.seriesSha256 ||
      !values.length || !input.email || input.email.review !== null) return null
    return { seriesSha256:result.seriesSha256, values }
  } catch { return null }
}

type ReceiptTx = { query<T>(sql: string, values: unknown[]): Promise<{ rows: T[] }> }

// Only use a unique signed, active contract and the actual metering point.
// Require explicit interval evidence. Never infer an interval from CSV rows,
// current clock, meter frequency or a contract-type fallback.
type SeriesProof = { history:boolean; direction:string; contractDirection:string; covering:boolean; snapshot:unknown }
const seriesFields = `gridex_missing_values.history_valid_v1(q.id,q.company_id) as history,p.product_direction as direction,c.energy_direction as "contractDirection",
  (c.starts_at is not null and c.starts_at <= (q.period_start at time zone 'Europe/Stockholm')::date
   and (c.ends_at is null or c.ends_at >= ((q.period_end - interval '1 microsecond') at time zone 'Europe/Stockholm')::date)) as covering,
  jsonb_build_array(c.price_snapshot->'interval_resolution', c.price_snapshot#>'{pricing,interval_resolution}') as snapshot`
const seriesJoin = `join public.metering_points p on p.id=q.point_id and p.company_id=q.company_id
  and p.customer_id=q.customer_id and p.grid_owner_id=q.grid_owner_id
  and p.normalized_metering_point_id=q.facility_id and p.status='active' and p.is_test_data=false
  join public.customer_contracts c on c.company_id=q.company_id and c.customer_id=q.customer_id
  and c.metering_point_id=p.id and c.status='active' and c.signed_at is not null
  and (c.starts_at is null or c.starts_at <= ((q.period_end - interval '1 microsecond') at time zone 'Europe/Stockholm')::date)
  and (c.ends_at is null or c.ends_at >= (q.period_start at time zone 'Europe/Stockholm')::date)`
function verifiedSeries(row:SeriesProof, q:ReconciliationScope) {
  if (row.history !== true || row.covering !== true || row.direction !== q.direction || row.contractDirection !== q.direction ||
      !Array.isArray(row.snapshot) || row.snapshot.length !== 2) return false
  const values = row.snapshot.filter(v => v !== null)
  return values.length > 0 && values.every(v =>
    q.resolution === 'hour' ? v === 'hour' : q.resolution === 'quarter' && v === 'quarter_hour')
}

// The review path must apply the same checks to both display and confirmation.
export async function lockedSeriesMatches(tx:ReceiptTx,q:ReconciliationScope) {
  const {rows}=await tx.query<SeriesProof>(`select ${seriesFields}
    from gridex_missing_values.question q ${seriesJoin}
    where q.closed_at is null and q.environment='production' and q.company_id=$1
      and q.customer_id=$2 and q.grid_owner_id=$3 and q.id=$4 and q.facility_id=$5
      and q.case_number=$6 and q.period_start=$7 and q.period_end=$8
    for share of q,p,c`,[q.companyId,q.customerId,q.gridOwnerId,q.questionId,q.facilityId,
      q.caseNumber,q.periodStart,q.periodEnd])
  return rows.length===1 && verifiedSeries(rows[0],q)
}

// Automatic production path, only from the server transaction that reads the
// evidence and later writes the result. A false flag alone proves nothing.
// A late human review of another answer never converts an existing hold.
export async function reconcileLockedReply(tx: ReceiptTx, source: ReconciliationInput): Promise<ReconciliationResult> {
  try {
    const input = structuredClone(source)
    const { email, request: q } = input
    if (!email || q.environment !== 'production' || email.initialReviewRequired !== false ||
        input.authorized !== true || input.complete !== true || input.unambiguous !== true ||
        !Number.isSafeInteger(email.productionReplyOrdinal) || email.productionReplyOrdinal === null ||
        email.productionReplyOrdinal <= INITIAL_REVIEW_COUNT ||
        !sameScope(scopeOf(q), email.scope)) return hold('uncertain')
    const check = await tx.query<{verified:boolean}>(
      'select gridex_missing_values.verify_history_v1($1,$2,$3) as verified',
      [email.inboundId,q.companyId,email.messageSha256])
    if (check.rows.length!==1 || check.rows[0].verified!==true) return hold('uncertain')
    // Same attachment key as replies.ts. The claim must belong to this receipt.
    const attachment = email.fileSha256 === null ? null : createHash('sha256')
      .update(JSON.stringify(['attachment', 'production', email.fileSha256])).digest('hex')
    const { rows } = await tx.query<SeriesProof & { decision:string; ordinal:number; reviewed:number }>(`select ${seriesFields}, r.decision,
      r.answer_ordinal as ordinal, (select count(distinct v.answer_ordinal)::int
        from gridex_missing_values.eligible_initial_review v where v.environment=r.environment
          and v.company_id=r.company_id and v.answer_ordinal<r.answer_ordinal and r.answer_ordinal>$12) as reviewed
      from gridex_missing_values.receipt r
      join gridex_missing_values.answer_row a using(inbound_id,company_id,grid_owner_id,environment)
      join gridex_missing_values.question q on q.id=a.question_id and q.environment=a.environment
        and q.company_id=a.company_id and q.customer_id=a.customer_id and q.grid_owner_id=a.grid_owner_id
      ${seriesJoin}
      where q.closed_at is null and r.environment='production' and r.inbound_id=$1 and r.source_digest=$2
        and r.company_id=$3 and r.grid_owner_id=$4 and a.customer_id=$5 and q.id=$6
        and q.case_number=$7 and q.facility_id=$8 and q.period_start=$9 and q.period_end=$10
        and r.decision='matched' and r.reason is null
        and ($11::text is null or exists(select from gridex_missing_values.claim c
          where c.inbound_id=r.inbound_id and c.digest=$11))
      for share of r,a,q,p,c`, [email.inboundId, email.messageSha256, q.companyId, q.gridOwnerId,
        q.customerId, q.questionId, q.caseNumber, q.facilityId, q.periodStart, q.periodEnd,
        attachment, INITIAL_REVIEW_COUNT])
    if (rows.length !== 1 || !verifiedSeries(rows[0],q) || rows[0].decision !== 'matched' ||
        rows[0].ordinal !== email.productionReplyOrdinal || rows[0].reviewed !== INITIAL_REVIEW_COUNT) {
      return hold('uncertain')
    }
    return reconcile(input, undefined, true)
  } catch {
    return hold('uncertain')
  }
}

function reconcile(input: ReconciliationInput, preview?: ProposedReading[], released = false): ReconciliationResult {
  if (input.authorized !== true || input.complete !== true || input.unambiguous !== true) return hold('uncertain')
  const { email, ediel } = input
  if (email === null && ediel === null) return hold('missing')
  const scope = scopeOf(input.request)
  if (![scope.companyId, scope.gridOwnerId, scope.customerId, scope.caseNumber, scope.questionId].every(id) ||
    !['test', 'production'].includes(scope.environment) || !['consumption', 'production'].includes(scope.direction) ||
    !/^\d{18}$/.test(scope.facilityId) || !isValidSwedishFacilityId(scope.facilityId)) return hold('scope')
  const step = scope.resolution === 'hour' ? 3600000 : scope.resolution === 'quarter' ? 900000 : 0
  const count = (Date.parse(scope.periodEnd) - Date.parse(scope.periodStart)) / step
  if (!Number.isInteger(count) || count < 1 || count >= 4000 || Date.parse(scope.periodStart) % step) return hold('coverage')
  const limit = quantity(input.maxKWhPerInterval)
  if (limit === '0') return hold('quantity')
  let intervals: Interval[] = []
  let seriesSha256: string | null = null
  let needsReview = false
  if (email !== null) {
    if (!sameScope(scope, email.scope)) return hold('scope')
    const { content, inboundId, messageSha256, fileSha256, productionReplyOrdinal: ordinal } = email
    const format = content.format
    if (!id(inboundId) || !digest(messageSha256) || email.verified !== true || email.safe !== true ||
      (format === 'text' ? fileSha256 !== null : fileSha256 === null || !digest(fileSha256))) return hold('mail_source')
    if (scope.environment === 'production' && (ordinal === null || !Number.isSafeInteger(ordinal) || ordinal <= 0 ||
        typeof email.initialReviewRequired !== 'boolean' || (email.initialReviewRequired === false && !released))) {
      return hold('uncertain')
    }
    let readings: readonly Reading[]
    let sheet: string | null = null
    let originalUnit: 'kWh' | 'MWh' = 'kWh'
    if (content.format === 'csv' || content.format === 'xlsx') {
      const parsed = parseMissingValuesReadings({ bytes: content.bytes, fileName: content.fileName, meteringPointId: scope.facilityId,
        from: stockholmDateForInstant(scope.periodStart), toExclusive: stockholmDateForInstant(scope.periodEnd),
        resolution: scope.resolution, maxKWhPerInterval: limit, expectedUnit: content.expectedUnit,
        decimalSeparator: content.decimalSeparator })
      if (!parsed.ok || parsed.format !== format || parsed.fileSha256 !== fileSha256 || parsed.unit !== content.expectedUnit) {
        return hold('file')
      }
      readings = parsed.readings
      sheet = parsed.sheet
      originalUnit = parsed.unit
    } else {
      if (!['pdf', 'image', 'text'].includes(format) || !('readings' in content)) return hold('mail_source')
      readings = content.readings
      needsReview = true
    }
    const result = validateRows(readings, scope, limit, count, step, r => ({ source: 'email', row: r.row, format,
      inboundId, messageSha256, fileSha256, sheet, originalUnit }))
    if (result.error) return hold(result.error)
    intervals = result.values
    seriesSha256 = createHash('sha256').update(JSON.stringify([scope, intervals, ordinal])).digest('hex')
    const review = email.review
    if (email.initialReviewRequired === true ||
        (scope.environment === 'production' && (!released || ordinal === null || ordinal <= INITIAL_REVIEW_COUNT))) {
      needsReview = true
    }
    if (review !== null) {
      needsReview = !(review.approved === true && review.authorized === true && id(review.reviewerId) &&
        id(review.decisionId) && review.seriesSha256 === seriesSha256)
    }
  }
  if (ediel !== null) {
    if (ediel.verified !== true || !Array.isArray(ediel.readings) || ediel.readings.length !== count) return hold('ediel_source')
    for (const r of ediel.readings) {
      if (!sameScope(scope, r.scope)) return hold('scope')
      if (!id(r.messageId) || !id(r.transactionId) || r.approvedForBilling !== true) return hold('ediel_source')
    }
    const result = validateRows(ediel.readings, scope, limit, count, step, r => ({
      source: 'ediel', row: r.row, messageId: r.messageId, transactionId: r.transactionId,
    }))
    if (result.error) return hold(result.error)
    if (email === null) intervals = result.values
    else {
      const conflictingStarts: string[] = []
      for (const [i, other] of result.values.entries()) {
        const original = intervals[i]
        if (other.start !== original.start || other.end !== original.end || other.kWh !== original.kWh) {
          conflictingStarts.push(original.start)
        } else original.sources.push(...other.sources)
      }
      if (conflictingStarts.length) return { status: 'review', closeCase: false, reason: 'difference', conflictingStarts }
    }
  }
  if (needsReview) {
    if (preview) {
      for (const {start,end,kWh,sources} of intervals) {
        const original = sources.find(x=>x.source==='email')
        if (!original) return hold('mail_source')
        preview.push({start,end,kWh,row:original.row})
      }
    }
    return { status: 'review', closeCase: false, reason: 'human_review', seriesSha256: seriesSha256 ?? undefined }
  }
  if (intervals.length !== count) return hold('coverage')
  return { status: 'ready', closeCase: true, billingBasis: {
    scope, intervals, totalKWh: sumUtiltsDecimals(intervals.map(r => r.kWh)), emailSeriesSha256: seriesSha256,
    reviewedBy: email?.review?.reviewerId ?? null, decisionId: email?.review?.decisionId ?? null,
  } }
}
