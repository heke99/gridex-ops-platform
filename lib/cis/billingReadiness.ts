import { stockholmDateForInstant, stockholmMonthBounds } from '@/lib/time/stockholm'
import type {
  BillingUnderlayRow,
  MeteringValueRow,
  PartnerExportRow,
} from '@/lib/cis/types'

export type BillingReadinessStatus =
  | 'ready'
  | 'warning'
  | 'blocked'
  | 'already_exported'
  | 'requires_correction'

export type BillingReadinessIssue = {
  code:
    | 'company_missing'
    | 'tenant_conflict'
    | 'customer_missing'
    | 'period_missing'
    | 'underlay_failed'
    | 'underlay_not_received'
    | 'underlay_correction_open'
    | 'metering_point_missing'
    | 'ediel_source_scope_invalid'
    | 'ediel_qualified_month_underlay_required'
    | 'meter_values_missing'
    | 'total_kwh_missing'
    | 'amount_missing'
    | 'already_exported'
    | 'correction_after_export'
  severity: 'error' | 'warning' | 'info'
  title: string
  description: string
}

export type BillingReadinessResult = {
  underlayId: string
  status: BillingReadinessStatus
  label: string
  isExportable: boolean
  issues: BillingReadinessIssue[]
  matchedMeterValueCount: number
  existingExportId: string | null
  targetAction: 'queue_export' | 'skip_already_exported' | 'review' | 'wait_for_data'
}

const CORRECTION_BLOCKS = new Set([
  'billing_underlay_replaced', 'billing_underlay_awaiting_month', 'billing_underlay_correction_review_required', 'billing_source_correction_required',
])

export const UNDERLAY_CORRECTION_ISSUE: BillingReadinessIssue = {
  code: 'underlay_correction_open',
  severity: 'error',
  title: 'Mätvärdena är rättade',
  description: 'Beräkna månaden på nytt eller avgör uppgiften om det rättade underlaget innan raden exporteras.',
}

/** Databasen nekar export av ett underlag med en rättelse som inte är avgjord. */
export function isUnderlayCorrectionBlock(error: unknown): boolean {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown }
  return code === '23514' && typeof message === 'string' && CORRECTION_BLOCKS.has(message)
}

/** Samma spärr som databasens, för listor. Ett beslut att fakturan står fast släpper underlaget. */
function hasOpenCorrection(underlay: BillingUnderlayRow): boolean {
  const review = (underlay as { metadata?: { billing_correction_review?: { decision?: unknown } } | null }).metadata?.billing_correction_review
  return CORRECTION_BLOCKS.has(underlay.billing_block_reason ?? '') &&
    !(underlay.billing_block_reason === 'billing_underlay_correction_review_required' && review?.decision === 'invoice_stands')
}

function normalizeDate(value: string | null | undefined): Date | null {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function isSameUnderlayMonth(value: MeteringValueRow, underlay: BillingUnderlayRow): boolean {
  if (!underlay.underlay_year || !underlay.underlay_month) return true

  // Fakturamånaden är svensk tid. Slutet hör inte till perioden, så ett värde med bara slut räknas strax innan.
  const end = normalizeDate(value.period_end)
  const date =
    normalizeDate(value.period_start) ??
    (end ? new Date(end.getTime() - 1) : null) ??
    normalizeDate(value.read_at)

  if (!date) return false

  return stockholmDateForInstant(date).slice(0, 7) ===
    `${underlay.underlay_year}-${String(underlay.underlay_month).padStart(2, '0')}`
}

function isCorrectedValue(value: MeteringValueRow): boolean {
  const quality = String(value.quality_code ?? '').toLowerCase()
  const status = String(value.value_status ?? '').toLowerCase()
  const revision = Number(value.revision_number ?? 1)

  return (
    quality.includes('correct') ||
    quality.includes('korr') ||
    quality.includes('rätt') ||
    status === 'current' && revision > 1 ||
    Boolean(value.previous_value_id)
  )
}

function exportReferenceDate(exportRow: PartnerExportRow | null | undefined): Date | null {
  if (!exportRow) return null
  return (
    normalizeDate(exportRow.acknowledged_at) ??
    normalizeDate(exportRow.sent_at) ??
    normalizeDate(exportRow.queued_at) ??
    normalizeDate(exportRow.created_at)
  )
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function observationKey(start: unknown, end: unknown, bounds?: { start: number; end: number }) {
  const from = typeof start === 'string' ? Date.parse(start) : NaN
  const until = typeof end === 'string' ? Date.parse(end) : NaN
  if (!Number.isFinite(from) || !Number.isFinite(until) || from >= until ||
      (bounds && (from < bounds.start || until > bounds.end))) return null
  return JSON.stringify([from, until])
}

function hasStockholmBillingProjection(underlay: BillingUnderlayRow): boolean {
  return underlay.source_system === 'ediel_utilts' && Boolean(underlay.payload && 'billingCalendar' in underlay.payload)
}

function readStockholmBillingPeriods(underlay: BillingUnderlayRow) {
  if (!underlay.source_request_id) return null
  const calendar = asRecord(underlay.payload.billingCalendar)
  const year = underlay.underlay_year
  const month = underlay.underlay_month
  if (year === null || !Number.isInteger(year) || year < 2000 || year > 2100 ||
      month === null || !Number.isInteger(month) || month < 1 || month > 12 ||
      calendar?.version !== 'stockholm-observation-month-v1' || calendar.timeZone !== 'Europe/Stockholm' ||
      calendar.year !== year || calendar.month !== month || !Array.isArray(calendar.observationPeriods)) return null
  const monthBounds = stockholmMonthBounds(`${year}-${String(month).padStart(2, '0')}`)
  const bounds = { start: Date.parse(monthBounds.start), end: Date.parse(monthBounds.end) }
  const periods = new Set<string>()
  for (const period of calendar.observationPeriods) {
    if (!Array.isArray(period) || period.length !== 2) return null
    const key = observationKey(period[0], period[1], bounds)
    if (!key) return null
    periods.add(key)
  }
  return periods.size ? periods : null
}

function readScopedEdielPeriods(underlay: BillingUnderlayRow) {
  if (hasStockholmBillingProjection(underlay)) return readStockholmBillingPeriods(underlay)
  if (underlay.source_system !== 'ediel_utilts' || !underlay.payload || !('e73BillingScope' in underlay.payload)) return undefined
  if (!underlay.source_request_id) return null
  const scope = asRecord(underlay.payload.e73BillingScope)
  const contracts = underlay.payload.consumptionContracts
  if (!Array.isArray(scope?.contributors) || !Array.isArray(contracts)) return null
  const observationsByTransaction = new Map(
    contracts.map(asRecord).map(contract => [contract?.transactionId, contract?.observations] as const),
  )
  const periods = new Set<string>()
  for (const item of scope.contributors) {
    if (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== 'string' ||
      !Number.isSafeInteger(item[1]) || item[1] < 0) return null
    const observations = observationsByTransaction.get(item[0])
    const observation = asRecord(Array.isArray(observations) ? observations[item[1]] : null)
    const key = observationKey(observation?.periodStart, observation?.periodEnd)
    if (!key) return null
    periods.add(key)
  }
  return periods.size ? periods : null
}

export function findMeterValuesForUnderlay(
  underlay: BillingUnderlayRow,
  meterValues: MeteringValueRow[],
  scopedPeriods = readScopedEdielPeriods(underlay),
): MeteringValueRow[] {
  return meterValues.filter((value) => {
    if (underlay.company_id && value.company_id && underlay.company_id !== value.company_id) {
      return false
    }

    if (underlay.metering_point_id && value.metering_point_id !== underlay.metering_point_id) {
      return false
    }

    // Efter ett kundbyte har samma mätpunkt värden för två kunder i samma månad.
    if (underlay.metering_point_id && value.customer_id && underlay.customer_id && value.customer_id !== underlay.customer_id) {
      return false
    }

    if (!underlay.metering_point_id && value.customer_id !== underlay.customer_id) {
      return false
    }

    if (scopedPeriods !== undefined) {
      const key = observationKey(value.period_start, value.period_end)
      return Boolean(scopedPeriods && key && value.source_request_id === underlay.source_request_id && scopedPeriods.has(key))
    }
    return isSameUnderlayMonth(value, underlay)
  })
}

export function evaluateBillingUnderlayReadiness(params: {
  underlay: BillingUnderlayRow
  meterValues: MeteringValueRow[]
  existingExport?: PartnerExportRow | null
}): BillingReadinessResult {
  const { underlay, existingExport } = params
  const issues: BillingReadinessIssue[] = []
  const scopedPeriods = readScopedEdielPeriods(underlay)
  const matchedMeterValues = findMeterValuesForUnderlay(underlay, params.meterValues, scopedPeriods)
  const exportedAt = exportReferenceDate(existingExport)
  const correctionAfterExport = exportedAt
    ? matchedMeterValues.some((value) => {
        const createdAt = normalizeDate(value.created_at)
        return isCorrectedValue(value) && Boolean(createdAt && createdAt > exportedAt)
      })
    : false

  if (!underlay.company_id) {
    issues.push({
      code: 'company_missing',
      severity: 'error',
      title: 'Bolagskoppling saknas',
      description: 'Underlaget saknar company_id och får därför inte exporteras innan tenant är satt.',
    })
  }

  if (!underlay.customer_id) {
    issues.push({
      code: 'customer_missing',
      severity: 'error',
      title: 'Kund saknas',
      description: 'Underlaget måste vara kopplat till kund för att kunna skickas vidare.',
    })
  }

  if (!underlay.underlay_year || !underlay.underlay_month) {
    issues.push({
      code: 'period_missing',
      severity: 'error',
      title: 'Period saknas',
      description: 'Faktureringsperiod måste vara satt per underlag. Detta stoppar bara denna rad, inte hela exportkörningen.',
    })
  }

  if (underlay.status === 'failed') {
    issues.push({
      code: 'underlay_failed',
      severity: 'error',
      title: 'Underlaget har felstatus',
      description: underlay.failure_reason ?? 'Underlaget är markerat som felaktigt och måste hanteras innan export.',
    })
  }

  if (hasOpenCorrection(underlay)) issues.push(UNDERLAY_CORRECTION_ISSUE)

  if (!['received', 'validated', 'exported'].includes(underlay.status)) {
    issues.push({
      code: 'underlay_not_received',
      severity: 'error',
      title: 'Underlaget är inte mottaget',
      description: 'Underlaget måste vara mottaget eller validerat innan det kan exporteras.',
    })
  }

  if (!underlay.metering_point_id) {
    issues.push({
      code: 'metering_point_missing',
      severity: 'warning',
      title: 'Mätpunkt saknas',
      description: 'Underlaget kan behöva kompletteras med mätpunkt. Raden flaggas så att den inte döljs i batchen.',
    })
  }

  if (scopedPeriods === null) {
    issues.push({
      code: 'ediel_source_scope_invalid',
      severity: 'error',
      title: 'Verifierad Ediel-period saknas',
      description: 'Underlagets bundna mätintervall går inte att läsa. Kontrollera originalsvaret före export.',
    })
  } else if (hasStockholmBillingProjection(underlay)) {
    issues.push({
      code: 'ediel_qualified_month_underlay_required',
      severity: 'error',
      title: 'Fakturan behöver ett kvalificerat månadsunderlag',
      description: 'Underlaget visar mottagna mätvärden för månaden. Bered fakturamånaden från de verifierade normaliserade mätvärdena före partnerexport.',
    })
  }

  if (matchedMeterValues.length === 0) {
    issues.push({
      code: 'meter_values_missing',
      severity: underlay.total_kwh === null ? 'error' : 'warning',
      title: 'Detaljerade mätvärden saknas',
      description:
        underlay.total_kwh === null
          ? 'Varken total kWh eller detaljerade mätvärden finns. Denna rad stoppas men andra färdiga rader kan exporteras.'
          : 'Detaljerade mätvärden saknas, men underlaget har total kWh. Export kan köas med flagga.',
    })
  }

  if (underlay.total_kwh === null) {
    issues.push({
      code: 'total_kwh_missing',
      severity: matchedMeterValues.length > 0 ? 'warning' : 'error',
      title: 'Total kWh saknas',
      description:
        matchedMeterValues.length > 0
          ? 'Detaljerade mätvärden finns men totalsumma saknas. Export kan köas med flagga om partnern accepterar detta.'
          : 'Total kWh saknas och inga matchade mätvärden hittades.',
    })
  }

  if (underlay.total_sek_ex_vat === null) {
    issues.push({
      code: 'amount_missing',
      severity: 'warning',
      title: 'Belopp saknas',
      description: 'Underlaget saknar belopp ex moms. Detta är en flagga, inte ett globalt exportstopp.',
    })
  }

  if (existingExport) {
    issues.push({
      code: 'already_exported',
      severity: 'info',
      title: 'Export finns redan',
      description: `Partnerexport finns redan i status ${existingExport.status}.`,
    })
  }

  if (correctionAfterExport) {
    issues.push({
      code: 'correction_after_export',
      severity: 'error',
      title: 'Korrigerat mätvärde efter export',
      description: 'Ett korrigerat mätvärde har kommit efter exporten. Underlaget kräver granskning eller korrigeringsunderlag.',
    })
  }

  if (correctionAfterExport) {
    return {
      underlayId: underlay.id,
      status: 'requires_correction',
      label: 'Kräver korrigering',
      isExportable: false,
      issues,
      matchedMeterValueCount: matchedMeterValues.length,
      existingExportId: existingExport?.id ?? null,
      targetAction: 'review',
    }
  }

  if (existingExport) {
    return {
      underlayId: underlay.id,
      status: 'already_exported',
      label: 'Redan köad/exporterad',
      isExportable: false,
      issues,
      matchedMeterValueCount: matchedMeterValues.length,
      existingExportId: existingExport.id,
      targetAction: 'skip_already_exported',
    }
  }

  if (issues.some((issue) => issue.severity === 'error')) {
    return {
      underlayId: underlay.id,
      status: 'blocked',
      label: 'Ej redo',
      isExportable: false,
      issues,
      matchedMeterValueCount: matchedMeterValues.length,
      existingExportId: null,
      targetAction: 'wait_for_data',
    }
  }

  if (issues.some((issue) => issue.severity === 'warning')) {
    return {
      underlayId: underlay.id,
      status: 'warning',
      label: 'Redo med flagga',
      isExportable: true,
      issues,
      matchedMeterValueCount: matchedMeterValues.length,
      existingExportId: null,
      targetAction: 'queue_export',
    }
  }

  return {
    underlayId: underlay.id,
    status: 'ready',
    label: 'Redo',
    isExportable: true,
    issues,
    matchedMeterValueCount: matchedMeterValues.length,
    existingExportId: null,
    targetAction: 'queue_export',
  }
}

export function buildBillingReadinessMap(params: {
  underlays: BillingUnderlayRow[]
  meterValues: MeteringValueRow[]
  partnerExports: PartnerExportRow[]
}): Map<string, BillingReadinessResult> {
  const exportByUnderlayId = new Map(
    params.partnerExports
      .filter((row) => row.billing_underlay_id)
      .map((row) => [row.billing_underlay_id as string, row])
  )

  return new Map(
    params.underlays.map((underlay) => [
      underlay.id,
      evaluateBillingUnderlayReadiness({
        underlay,
        meterValues: params.meterValues,
        existingExport: exportByUnderlayId.get(underlay.id) ?? null,
      }),
    ])
  )
}
