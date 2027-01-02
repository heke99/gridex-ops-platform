import { normalizedEstimateKind } from '@/lib/metering/normalizedQuality'
import { newestDeliveries, readValueVersions } from '@/lib/billing/newestDeliveries'
import { instantMicros } from '@/lib/billing/underlayIntervals'
import { supabaseService } from '@/lib/supabase/service'
import { stockholmMonthBounds } from '@/lib/time/stockholm'
import { resolutionMinutes, type MeteringResolution } from '@/lib/metering/contractMeteringResolution'

export type MeteringCompletenessIssue = {
  code:
    | 'unsafe_metering_scope'
    | 'metering_values_missing'
    | 'metering_gap'
    | 'metering_overlap'
    | 'metering_estimated'
    | 'metering_total_mismatch'
    | 'metering_resolution_insufficient'
    | 'metering_point_resolution_mismatch'
  message: string
  severity: 'blocked' | 'warning'
  underlayId?: string
  meteringPointId?: string | null
  details?: Record<string, unknown>
}

export type MeteringCompletenessResult = {
  billingMonth: string
  status: 'complete' | 'incomplete' | 'estimated_only' | 'no_data'
  meteringPointCount: number
  valueCount: number
  estimatedValueCount: number
  issues: MeteringCompletenessIssue[]
}

const RESOLUTION_LABEL: Record<MeteringResolution, string> = { month: 'månadsvärden', day: 'dygnsvärden', hour: 'timvärden', quarter_hour: 'kvartsvärden' }
const COVERAGE_BLOCK_THRESHOLD = 0.999
const TOTAL_MISMATCH_TOLERANCE = 0.01

function schemaMissing(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code ?? ''
  const message = (error as { message?: string } | null)?.message ?? ''
  return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(code) || /does not exist|schema cache/i.test(message)
}

type NormalizedValueRow = {
  id: string
  register_code?: string | null
  product_code?: string | null
  metering_point_id: string
  period_start: string
  period_end: string
  quantity_kwh: number | string | null
  source_type: string | null
  quality_status: string | null
  customer_id: string | null
  supply_period_id: string | null
  direction: string
  status: string
  billing_status: string
  billing_gate_status: string
}

function toMicros(value: string): number {
  const micros = instantMicros(value)
  if (micros === null || !Number.isSafeInteger(Number(micros))) throw new Error('Ogiltig mättidpunkt.')
  return Number(micros)
}

type BillingScope = { underlayId: string; customerId: string; supplyPeriodId: string; direction: string }

function eligibleForUnderlay(row: NormalizedValueRow, scope: BillingScope): boolean {
  if (!scope.customerId || !scope.supplyPeriodId || row.customer_id !== scope.customerId
    || row.supply_period_id !== scope.supplyPeriodId || row.status === 'quarantined'
    || row.billing_status !== 'billable' || row.billing_gate_status !== 'eligible') return false
  if (row.direction === 'production' || row.direction === 'net_production') return scope.direction === 'production'
  if (row.direction !== 'consumption' && row.direction !== 'net_consumption') return false
  return scope.direction === (String(row.quantity_kwh).startsWith('-') ? 'consumption_correction' : 'consumption')
}

function chunk<T>(items: T[], size: number): T[][] {
  const output: T[][] = []
  for (let index = 0; index < items.length; index += size) output.push(items.slice(index, index + size))
  return output
}

type ValueWindow = { companyId: string; meteringPointIds: string[]; startIso: string; endIso: string }

async function loadNormalizedValues(input: ValueWindow): Promise<NormalizedValueRow[] | null> {
  const rows: NormalizedValueRow[] = []
  // The protected view may check every matching value before sorting by id
  // and applying LIMIT, again on each page. Keep all intervals of a point in
  // the same scan, but bound how many other points repeat that work.
  for (const ids of chunk(input.meteringPointIds, 4)) {
    let cursor: string | undefined
    for (;;) {
      const query = supabaseService
        .from('normalized_metering_values_readable_v1')
        .select('id,metering_point_id,period_start,period_end,quantity_kwh,source_type,quality_status,customer_id,supply_period_id,direction,status,billing_status,billing_gate_status,register_code,product_code')
        .eq('company_id', input.companyId)
        .in('metering_point_id', ids)
        .eq('revision_status', 'current')
        .lt('period_start', input.endIso)
        .gt('period_end', input.startIso)
        .order('id', { ascending: true })
        .limit(1_000)
      if (cursor) query.gt('id', cursor)
      const { data, error } = await query
      if (error) {
        // A missing schema is only a fallback before any data was used; a
        // failure on a later page must not turn partial data into "no data".
        if (rows.length === 0 && !cursor && schemaMissing(error)) return null
        throw error
      }
      const page = (data ?? []) as NormalizedValueRow[]
      if (!page.length) break
      const next = page.at(-1)?.id
      if (!next || (cursor && next <= cursor)) throw new Error('metering_completeness_cursor_not_advanced')
      rows.push(...page)
      cursor = next
    }
  }
  // Samma urval som månadsunderlaget: en nyare leverans med annan upplösning ersätter den äldre.
  return newestDeliveries(rows, (ids) => readValueVersions(input.companyId, ids))
}

// PM.14. A questionable series must not trigger an automatic request.
function invalidProductionRow(row: NormalizedValueRow): boolean {
  if (row.direction !== 'production' && row.direction !== 'net_production') return true
  if (row.source_type !== 'ediel_utilts') return false
  const start = toMicros(row.period_start)
  const quarter = 900_000_000
  return start % quarter !== 0 || toMicros(row.period_end) - start !== quarter
    || row.quality_status?.trim() === '46' || row.quantity_kwh == null
    || !Number.isFinite(Number(row.quantity_kwh)) || Number(row.quantity_kwh) < 0
}

/**
 * Tid som varje register täcker när flera register mäter samtidigt, så att det ena inte gömmer
 * en lucka i det andra. Register som avlöser varandra, vid mätarbyte eller mellan dag och natt, räknas ihop.
 */
function parallelRegisterCoverage(intervals: Array<{ register: string | null; start: number; end: number }>, from: number): number[] {
  const registers = new Map<string, typeof intervals>()
  for (const interval of intervals) {
    if (interval.register === null) return []
    registers.set(interval.register, [...registers.get(interval.register) ?? [], interval])
  }
  const parallel = new Set<string>()
  const open: typeof intervals = []
  for (const interval of [...intervals].sort((a, b) => a.start - b.start)) {
    // Bara intervall som ännu pågår kan överlappa det nya.
    for (let index = open.length - 1; index >= 0; index -= 1) if (open[index].end <= interval.start) open.splice(index, 1)
    for (const other of open) if (other.register !== interval.register) parallel.add(other.register!).add(interval.register!)
    open.push(interval)
  }
  return [...parallel].map((register) => {
    const rows = registers.get(register)!
    let covered = 0
    let cursor = from
    for (const { start, end } of rows) if (end > cursor) { covered += end - Math.max(start, cursor); cursor = end }
    return covered
  })
}

type CompletenessInput = {
  companyId: string
  billingMonth: string
  meteringPoints: Array<{
    meteringPointId: string
    expectedCustomerId?: string
    productionPoint?: boolean
    billingScope?: BillingScope
    expectedKwh?: number | null
    expectedPeriod?: { start: string; end: string }
    /** Resolution the customer's contract needs; values coarser than this cannot be billed. */
    requiredResolution?: MeteringResolution | null
    /** The meter cannot deliver the contract's resolution (e.g. hourly contract on a monthly-read meter). */
    meterCannotDeliver?: boolean
  }>
  allowEstimatedValues?: boolean
}

export function evaluateMeteringCompletenessForMonth(input: CompletenessInput) {
  return evaluate(input, loadNormalizedValues)
}

// In the first days of a month many points have no values yet. Share only a
// confirmed empty read within this group. Any hit keeps the normal paged read,
// version selection and per-customer checks. Never reuse a result across jobs.
export function groupedMeteringCheck(pointIds: string[]) {
  const ids = [...new Set(pointIds)]
  const groups = chunk(ids, 50)
  const empty = new Map<string, boolean>()
  async function noReadings(window: ValueWindow, group?: number) {
    const { companyId, startIso, endIso } = window
    const key = JSON.stringify([companyId, startIso, endIso, group])
    if (!empty.has(key)) {
      const query = supabaseService.from('normalized_metering_values_readable_v1')
        .select('id').eq('company_id', companyId)
        .eq('revision_status', 'current').lt('period_start', endIso).gt('period_end', startIso).limit(1)
      const { data, error } = await (group === undefined ? query : query.in('metering_point_id', groups[group]))
      if (error && !schemaMissing(error)) throw error
      empty.set(key, !error && Array.isArray(data) && data.length === 0)
    }
    return empty.get(key)
  }
  async function load(window: ValueWindow) {
    const { meteringPointIds } = window
    const index = meteringPointIds.length === 1 ? ids.indexOf(meteringPointIds[0]) : -1
    if (index < 0) return loadNormalizedValues(window)
    const group = Math.floor(index / 50)
    if (groups.length > 1 && groups[group].length < 8) return loadNormalizedValues(window)
    // An empty company window proves every selected subset empty. Any hit
    // falls through to the same 50-point probes and individual reads as before.
    if (groups.length >= 3 && await noReadings(window)) return []
    return await noReadings(window, group) ? [] : loadNormalizedValues(window)
  }
  return (input: CompletenessInput) => evaluate(input, load)
}

async function evaluate(input: CompletenessInput, load: typeof loadNormalizedValues): Promise<MeteringCompletenessResult> {
  const bounds = stockholmMonthBounds(input.billingMonth)
  const periods = input.meteringPoints.map(entry => {
    const { start, end } = entry.expectedPeriod ?? bounds
    const startMicros = toMicros(start)
    const endMicros = toMicros(end)
    if (!(endMicros > startMicros)) throw new Error('Ogiltig mätperiod för fakturaunderlaget.')
    return { entry, start, end, startMicros, endMicros }
  })
  const issues: MeteringCompletenessIssue[] = []
  const meteringPointIds = Array.from(new Set(input.meteringPoints.map((entry) => entry.meteringPointId).filter(Boolean)))
  if (meteringPointIds.length === 0) return { billingMonth: input.billingMonth, status: 'no_data', meteringPointCount: 0, valueCount: 0, estimatedValueCount: 0, issues: [] }

  // A fixed standard-time E66 period can extend past civil midnight in summer.
  const first = periods.reduce((min, period) => min.startMicros < period.startMicros ? min : period)
  const last = periods.reduce((max, period) => max.endMicros > period.endMicros ? max : period)
  const rows = await load({
    companyId: input.companyId, meteringPointIds,
    startIso: first.start, endIso: last.end,
  })
  if (rows === null) {
    return { billingMonth: input.billingMonth, status: 'no_data', meteringPointCount: meteringPointIds.length, valueCount: 0, estimatedValueCount: 0, issues: [{ code: 'metering_values_missing', message: 'Normaliserade mätvärden kan inte läsas (tabell saknas). Kör senaste migrationen.', severity: periods.some(({ entry }) => entry.billingScope) ? 'blocked' : 'warning' }] }
  }

  const byMeteringPoint = new Map<string, NormalizedValueRow[]>()
  for (const row of rows) {
    const list = byMeteringPoint.get(row.metering_point_id) ?? []
    list.push(row)
    byMeteringPoint.set(row.metering_point_id, list)
  }

  const estimatedValueIds = new Set<string>()
  for (const window of periods) {
    const { entry } = window
    const report = (issue: MeteringCompletenessIssue) => {
      issues.push(entry.billingScope?.underlayId ? { ...issue, underlayId: entry.billingScope?.underlayId } : issue)
    }
    if (entry.meterCannotDeliver && entry.requiredResolution) {
      report({ code: 'metering_point_resolution_mismatch', message: `Avtalet kräver ${RESOLUTION_LABEL[entry.requiredResolution]} men mätpunkten rapporteras bara per månad. Kontrollera avtalet eller be nätägaren byta till intervallavläsning.`, severity: 'blocked', meteringPointId: entry.meteringPointId, details: { required_resolution: entry.requiredResolution } })
    }
    const allPointRows = (byMeteringPoint.get(entry.meteringPointId) ?? [])
      .filter(row => !entry.billingScope || eligibleForUnderlay(row, entry.billingScope))
      .filter(row => toMicros(row.period_start) < window.endMicros && toMicros(row.period_end) > window.startMicros)
    if (allPointRows.some(row => row.status === 'quarantined')) {
      report({ code: 'unsafe_metering_scope', message: 'Mätperioden innehåller mätvärden i karantän.', severity: 'blocked', meteringPointId: entry.meteringPointId })
      continue
    }
    if (entry.expectedCustomerId !== undefined && allPointRows.some(row => row.customer_id !== entry.expectedCustomerId)) {
      report({ code: 'unsafe_metering_scope', message: 'Mätperioden innehåller värden utan säker koppling till aktuell kund.', severity: 'blocked', meteringPointId: entry.meteringPointId })
      continue
    }
    // Inmatade kvartar visar inte att förbrukningen är mätt.
    const pointRows = entry.productionPoint || entry.billingScope ? allPointRows
      : allPointRows.filter(row => row.direction !== 'production' && row.direction !== 'net_production')
    if (entry.productionPoint && pointRows.some(invalidProductionRow)) {
      report({ code: 'unsafe_metering_scope', message: 'Kontrollera riktning och kvartsvärden för inmatningen.', severity: 'blocked', meteringPointId: entry.meteringPointId })
      continue
    }
    if (pointRows.length === 0) {
      report({ code: 'metering_values_missing', message: 'Inga normaliserade mätvärden finns för mätpunkten i fakturaperioden.', severity: 'blocked', meteringPointId: entry.meteringPointId })
      continue
    }
    const intervals = pointRows.map((row) => ({
      id: row.id,
      originalMicros: toMicros(row.period_end) - toMicros(row.period_start),
      start: Math.max(toMicros(row.period_start), window.startMicros),
      end: Math.min(toMicros(row.period_end), window.endMicros),
      estimateKind: normalizedEstimateKind(row),
      register: row.register_code || row.product_code ? `${row.register_code ?? ''}|${row.product_code ?? ''}` : null,
      quantity: typeof row.quantity_kwh === 'string' ? Number(row.quantity_kwh) : row.quantity_kwh,
    })).filter((interval) => Number.isFinite(interval.start) && Number.isFinite(interval.end) && interval.end > interval.start).sort((a, b) => a.start - b.start)

    let coveredMicros = 0
    let overlapMicros = 0
    let cursor = window.startMicros
    for (const interval of intervals) {
      if (interval.estimateKind !== null) estimatedValueIds.add(interval.id)
      if (interval.start < cursor) overlapMicros += Math.min(cursor, interval.end) - interval.start
      const effectiveStart = Math.max(interval.start, cursor)
      if (interval.end > effectiveStart) { coveredMicros += interval.end - effectiveStart; cursor = interval.end }
    }
    coveredMicros = Math.min(coveredMicros, ...parallelRegisterCoverage(intervals, window.startMicros))
    const windowMicros = window.endMicros - window.startMicros
    const coverage = coveredMicros / windowMicros
    if (overlapMicros > 0) report({ code: 'metering_overlap', message: `Mätvärden överlappar varandra (${Math.round(overlapMicros / 3_600_000_000)} h dubbeltäckning) och riskerar dubbelfakturering.`, severity: 'blocked', meteringPointId: entry.meteringPointId, details: { overlap_hours: overlapMicros / 3_600_000_000 } })
    const missingMicros = windowMicros - coveredMicros
    // Quarter-hour contracts need every quarter; the tolerance applies only to coarser resolutions.
    const requiresExactQuarterCoverage = entry.productionPoint || entry.requiredResolution === 'quarter_hour'
    const hasGap = requiresExactQuarterCoverage ? missingMicros > 0 : coverage < COVERAGE_BLOCK_THRESHOLD
    if (hasGap) {
      const missingHours = missingMicros / 3_600_000_000
      const message = requiresExactQuarterCoverage
        ? `Mätvärden saknas för ${Math.ceil(missingMicros / 60_000_000)} min av fakturaperioden.`
        : `Mätvärden täcker bara ${(coverage * 100).toFixed(1)} % av perioden (${Math.round(missingHours)} h saknas).`
      report({
        code: 'metering_gap', message, severity: 'blocked', meteringPointId: entry.meteringPointId,
        details: { coverage_percent: coverage * 100, missing_hours: missingHours, time_zone: bounds.timeZone },
      })
    }
    if (entry.requiredResolution && !entry.meterCannotDeliver && intervals.length > 0) {
      // Values must be at least as fine as the contract needs: a monthly total
      // covers the period but cannot price an hourly or quarter-hour contract.
      const requiredMicros = resolutionMinutes(entry.requiredResolution) * 60_000_000
      const coarsest = intervals.reduce((max, interval) => Math.max(max, interval.originalMicros), 0)
      // An hour can be 60 min only; allow DST/rounding slack, and treat any month as month.
      if (entry.requiredResolution !== 'month' && coarsest > requiredMicros * 1.05) {
        report({ code: 'metering_resolution_insufficient', message: `Avtalet kräver ${RESOLUTION_LABEL[entry.requiredResolution]} men mätvärdena är grövre (${Math.round(coarsest / 60_000_000)} min per värde). Begär mätvärden med rätt upplösning.`, severity: 'blocked', meteringPointId: entry.meteringPointId, details: { required_resolution: entry.requiredResolution, coarsest_interval_minutes: coarsest / 60_000_000 } })
      }
    }
    const temporary = intervals.filter(interval => interval.estimateKind === 'temporary').length
    const calculated = intervals.filter(interval => interval.estimateKind === 'calculated').length
    const estimatedForPoint = temporary + calculated
    if (estimatedForPoint > 0) report({
      code: 'metering_estimated',
      message: `${temporary} preliminära och ${calculated} beräknade mätvärden kräver kontroll före slutfakturering.`,
      severity: input.allowEstimatedValues ? 'warning' : 'blocked',
      meteringPointId: entry.meteringPointId,
      details: { estimated_count: estimatedForPoint, temporary_count: temporary, calculated_count: calculated },
    })
    const expectedKwh = typeof entry.expectedKwh === 'number' && Number.isFinite(entry.expectedKwh) ? entry.expectedKwh : null
    if (expectedKwh !== null && expectedKwh > 0) {
      // Never allocate an entire reading across a split-period boundary.
      if (entry.expectedPeriod && pointRows.some(row => toMicros(row.period_start) < window.startMicros || toMicros(row.period_end) > window.endMicros)) continue
      const quantities = intervals.map(interval => interval.quantity)
      const actualKwh = quantities.reduce<number>((sum, quantity) => sum + (typeof quantity === 'number' && Number.isFinite(quantity) ? quantity : 0), 0)
      const difference = Math.abs(actualKwh - expectedKwh)
      if (difference > Math.max(expectedKwh * TOTAL_MISMATCH_TOLERANCE, 1)) report({ code: 'metering_total_mismatch', message: `Summan av mätvärden (${actualKwh.toFixed(1)} kWh) avviker från underlagets kWh (${expectedKwh.toFixed(1)} kWh).`, severity: 'warning', meteringPointId: entry.meteringPointId, details: { actual_kwh: actualKwh, expected_kwh: expectedKwh } })
    }
  }

  const hasBlockingIssues = issues.some((issue) => issue.severity === 'blocked')
  const status: MeteringCompletenessResult['status'] = rows.length === 0 ? 'no_data' : hasBlockingIssues ? (issues.every((issue) => issue.code === 'metering_estimated') ? 'estimated_only' : 'incomplete') : 'complete'
  return { billingMonth: input.billingMonth, status, meteringPointCount: meteringPointIds.length, valueCount: rows.length, estimatedValueCount: estimatedValueIds.size, issues }
}

export async function companyAllowsEstimatedMeteringValues(companyId: string): Promise<boolean> {
  try {
    const { data, error } = await supabaseService.from('companies').select('metadata').eq('id', companyId).maybeSingle()
    if (error || !data) return false
    const metadata = (data as { metadata?: Record<string, unknown> | null }).metadata
    if (!metadata || typeof metadata !== 'object') return false
    const billing = (metadata as Record<string, unknown>).billing
    if (billing && typeof billing === 'object' && !Array.isArray(billing)) return (billing as Record<string, unknown>).allow_estimated_metering_values === true
    return (metadata as Record<string, unknown>).allow_estimated_metering_values === true
  } catch { return false }
}
