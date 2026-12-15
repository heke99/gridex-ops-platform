import { segmentComposite, segmentElementCount, segmentUntrimmedRaw } from '@/lib/ediel/core/edifactTokenizer'
import {
  inUtiltsHeaderSlot,
  e66ActiveEnergyHold,
  hasUnusedE66HeaderData,
  invalidE66Reference,
  isDirectObservationReference,
  utiltsHeaderDtm,
  utiltsQualityResolution,
  compatibleE66EnergyQuality,
  utiltsPhysicalQuantityQuality,
  type CanonicalUtiltsObservation,
} from './canonicalObservationScope'
import { unresolvedE66ReadingMeter } from './e66ReadingReview'
import { utiltsPhysicalQuantityUnit } from './quantityUnitScope'
import { e66PrecisionHolds } from './quantityPrecision'
import { canonicalUtiltsDecimal, utiltsEnergyQuantityKwh } from './exactDecimal'
import { isValidUtiltsTransactionReference } from './physicalReference'
import { utiltsEnergyResolution, type ParsedUtilts } from '@/lib/ediel/utilts/parseUtilts'
import { utiltsRuntimeSegments } from '@/lib/ediel/utiltsEngine.part-1'
import { addNormalizedResolution, normalizeEdifactResolution } from '@/lib/ediel/utilts/resolution'
import { localEdifactDateTimeToUtc, parseEdifactTimezoneOffsetFromSegments } from '@/lib/ediel/utilts/timezone'

export type ParsedMeteringObservation = {
  timestamp: string | null
  periodStart: string | null
  periodEnd: string | null
  quantityQualifier: string | null
  quantity: number | null
  unit: string | null
  qualityStatus: string | null
  registerCode: string | null
  meterNumber: string | null
  transactionReference: string | null
  meteringPointExternalId: string | null
  gridAreaId: string | null
  measurementResolution: string | null
  utiltsSubtype: ParsedUtilts['utiltsSubtype']
  sourceOrder: number
}

function ownReference(observation: CanonicalUtiltsObservation, qualifiers: string[], qualified = false) {
  const refs = observation.references.filter((ref) => qualifiers.includes(ref.qualifier ?? ''))
  if (!refs.length) return null
  const [ref] = refs
  if (refs.length !== 1 || !isDirectObservationReference(observation, ref, qualified)) {
    throw new Error('utilts_observation_reference_ambiguous')
  }
  return ref.value
}

function matchesCalendarMinute(value: string | null, compact: string) {
  if (!value || value.replace(/[-:T]/g, '') !== compact + '00') return false
  const date = new Date(value + 'Z')
  return Number.isFinite(date.getTime()) && date.toISOString() === value + '.000Z'
}

function assertEnergyPeriod(parsed: ParsedUtilts, index: number, resolution: string, count: number) {
  const scope = parsed.utiltsObservedTransactions?.[index]
  const dtm = scope && utiltsHeaderDtm(scope, '324', parsed.una)
  const tx = parsed.transactions[index]
  if (
    !dtm ||
    dtm.format !== '719' ||
    !/^\d{24}$/.test(dtm.value) ||
    !matchesCalendarMinute(tx.deliveryPeriodStart, dtm.value.slice(0, 12)) ||
    !matchesCalendarMinute(tx.deliveryPeriodEnd, dtm.value.slice(12)) ||
    dtm.value.slice(0, 12) >= dtm.value.slice(12)
  ) {
    throw new Error('utilts_energy_period_scope_unavailable')
  }
  if (parsed.messageCode !== 'E66') return
  // U pp.47–48,131. A calendar month may be shortened. A yearly
  // resolution is one volume over the declared, possibly irregular period.
  const start = tx.deliveryPeriodStart!
  const end = tx.deliveryPeriodEnd!
  if (resolution === 'P1M' || resolution === 'P1Y') {
    const nextMonth = addNormalizedResolution(start.slice(0, 7) + '-01T00:00:00', 'P1M')
    if (count !== 1 || (resolution === 'P1M' && (!nextMonth || end > nextMonth)))
      throw new Error('utilts_energy_period_scope_unavailable')
  }
}

function intervalPeriod(params: {
  start: string | null
  end: string | null
  resolution: string | null
  index: number
}): { periodStart: string | null; periodEnd: string | null; timestamp: string | null } {
  if (!params.resolution || !params.start) {
    return { periodStart: params.start, periodEnd: params.end, timestamp: params.end ?? params.start }
  }
  const periodStart = addNormalizedResolution(params.start, params.resolution, params.index)
  const calculatedEnd = periodStart ? addNormalizedResolution(periodStart, params.resolution) : null
  // A change during a calendar month can shorten the last volume.
  // Compare the local DTM+324 endpoints before converting the offset.
  const periodEnd =
    params.resolution === 'P1M' &&
    params.end &&
    periodStart &&
    calculatedEnd &&
    params.end > periodStart &&
    params.end < calculatedEnd
      ? params.end
      : calculatedEnd
  return {
    periodStart: periodStart ?? params.start,
    periodEnd: periodEnd ?? params.end,
    timestamp: periodEnd ?? params.end ?? periodStart ?? params.start,
  }
}

// E66 uses the offset declared by the sender, not the server's wall clock.
// Keep the declared end even if the last interval has not arrived.
export function singleE66DeliveryPeriod(parsed: ParsedUtilts) {
  const tx = parsed.transactions[0]
  if (parsed.messageCode !== 'E66' || parsed.transactions.length !== 1 || !parsed.observationTimezone)
    throw new Error('utilts_energy_period_scope_unavailable')
  const periodStart = localEdifactDateTimeToUtc(tx.deliveryPeriodStart, parsed.observationTimezone)
  const periodEnd = localEdifactDateTimeToUtc(tx.deliveryPeriodEnd, parsed.observationTimezone)
  if (!periodStart || !periodEnd || periodStart >= periodEnd) throw new Error('utilts_energy_period_scope_unavailable')
  return { periodStart, periodEnd }
}

export function parseMeteringObservations(parsed: ParsedUtilts): ParsedMeteringObservation[] {
  const timezone =
    parsed.messageCode === 'E66'
      ? parsed.observationTimezone
      : parseEdifactTimezoneOffsetFromSegments(utiltsRuntimeSegments(parsed))
  const physical = parsed.utiltsObservedTransactions
  if (!physical?.length || physical.length !== parsed.transactions.length)
    throw new Error('utilts_transaction_scope_unavailable')
  const seen = new Set<string>()
  let sourceOffset = 0
  return parsed.transactions.flatMap((transaction, transactionIndex) => {
    const scope = physical[transactionIndex]
    if (
      scope.identityQualifier !== '24' ||
      scope.identityComponents.length !== 1 ||
      !isValidUtiltsTransactionReference(scope.transactionId) ||
      seen.has(scope.transactionId) ||
      scope.transactionId !== transaction.transactionId
    )
      throw new Error('utilts_transaction_identity_ambiguous')
    seen.add(scope.transactionId)
    const headerEnd = scope.observations[0]?.segmentIndex ?? Infinity
    function ownLocation(qualifier: '172' | '239') {
      const locations = scope.segments.filter(
        (segment) => segment.tag === 'LOC' && segmentComposite(segment, 1, parsed.una)[0] === qualifier,
      )
      if (!locations.length) return null
      if (locations.length !== 1 || locations[0].index >= headerEnd) throw new Error('utilts_location_scope_ambiguous')
      const [loc] = locations
      const [value, list, agency] = segmentComposite(loc, 2, parsed.una)
      // This parser binds physical slots. Identity checks and the GS1 check
      // digit remain with the runtime before any operational approval.
      if (
        parsed.messageCode === 'E66' &&
        (!inUtiltsHeaderSlot(scope, loc) ||
          segmentUntrimmedRaw(loc).trimStart() !== loc.raw ||
          (!parsed.qualifiedHeaderExtensions && hasUnusedE66HeaderData(loc, parsed.una)) ||
          segmentComposite(loc, 1, parsed.una).length !== 1 ||
          !value ||
          value.trim() !== value ||
          (qualifier === '172'
            ? !!list ||
              !['9', '89'].includes(agency) ||
              value.length > 35 ||
              (agency === '9' && !/^\d{18}$/.test(value))
            : list !== 'SVK' || agency !== '260' || Array.from(value).length !== 3))
      )
        throw new Error('utilts_location_scope_ambiguous')
      return value || null
    }
    const meteringPointExternalId = ownLocation('172')
    const gridAreaId = ownLocation('239')
    // Validate before filtering out readings and peaks. A broken reference
    // on those SEQs must not disappear behind a later QTY+136 in this IDE.
    if (parsed.e66ReferenceProfile && scope.observations.some(obs => invalidE66Reference(obs, 'inbound', parsed.qualifiedHeaderExtensions)))
      throw new Error('utilts_observation_reference_ambiguous')
    if (parsed.e66ReferenceProfile && unresolvedE66ReadingMeter(scope, parsed.qualifiedHeaderExtensions))
      throw new Error('utilts_reading_meter_unresolved')
    if (parsed.e66ReferenceProfile) {
      const holds = e66PrecisionHolds(scope, parsed.una)
      if (holds.size) {
        if (Array.from(holds.values()).includes('excess_scale')) throw new Error('utilts_quantity_precision_invalid')
        throw new Error('utilts_reading_precision_review')
      }
    }
    const rows = scope.observations.flatMap((observation) =>
      observation.quantities.map((qty) => ({ observation, qty })),
    )
    if (rows.length !== transaction.quantities.length) throw new Error('utilts_quantity_scope_unavailable')
    const offset = sourceOffset
    sourceOffset += rows.length
    const quantities = rows.flatMap(({ observation, qty }, sourceIndex) => {
      const projected = transaction.quantities[sourceIndex]
      if (qty.raw !== projected.raw || qty.qualifier !== projected.qualifier)
        throw new Error('utilts_quantity_scope_unavailable')
      // A reading (220) or peak (42) does not advance the energy interval.
      if (parsed.messageCode === 'E66' && qty.qualifier !== '136') return []
      if (parsed.messageCode === 'E66' && (qty.components.length !== 2 || segmentElementCount(qty, parsed.una) !== 1))
        throw new Error('utilts_quantity_scope_unavailable')
      return [{ observation, qty, sourceIndex }]
    })

    if (!quantities.length) return []
    const energy = parsed.messageCode === 'E66' || parsed.messageCode === 'E31'
    const measurementResolution = energy
      ? utiltsEnergyResolution(parsed, transactionIndex, parsed.una)
      : normalizeEdifactResolution({
          value: transaction.resolution,
          format: transaction.resolutionFormat,
        })
    if (energy && !measurementResolution) throw new Error('utilts_energy_resolution_scope_unavailable')
    if (parsed.messageCode === 'E66' && !timezone) throw new Error('utilts_energy_timezone_scope_unavailable')
    if (measurementResolution && (parsed.messageCode === 'E66' || (energy && measurementResolution === 'P1M')))
      assertEnergyPeriod(parsed, transactionIndex, measurementResolution, quantities.length)
    if (parsed.messageCode === 'E66') {
      const hold = e66ActiveEnergyHold(scope, parsed.una, parsed.qualifiedHeaderExtensions)
      if (hold) throw new Error(hold)
    }
    // Keep other profiles on their existing quality rules. Only the original
    // transaction can establish F508 for an E5SE5A temporary energy value.
    const allowTemporary = !parsed.e66ReferenceProfile ||
      utiltsQualityResolution(utiltsHeaderDtm(scope, '354', parsed.una)) === 'high'
    return quantities.map(({ observation, qty, sourceIndex }, quantityIndex) => {
      const qualityStatus = utiltsPhysicalQuantityQuality(observation, qty, parsed.una)
      const missing = qty.value === 'NULL'
      if (parsed.messageCode === 'E66' && !compatibleE66EnergyQuality(qty.value, qualityStatus, allowTemporary))
        throw new Error('utilts_quantity_quality_unsupported')
      const unit = utiltsPhysicalQuantityUnit(scope, observation, qty, parsed.una)
      const decimal = missing ? null : canonicalUtiltsDecimal(qty.value ?? '', parsed.una.decimalMark)
      if (!unit || (parsed.messageCode === 'E66' && utiltsEnergyQuantityKwh(decimal ?? '0', unit) === null)) {
        throw new Error('utilts_quantity_unit_unsupported')
      }
      // Resolution arithmetic is intentionally done on the Ediel local wall-clock
      // values first. Calendar resolutions such as P1M must advance 1 July ->
      // 1 August before DTM+735 is applied; advancing the already converted UTC
      // instant would turn 30 June 22:00Z + one UTC month into 30 July 22:00Z.
      const localPeriod = intervalPeriod({
        start: transaction.deliveryPeriodStart,
        end: transaction.deliveryPeriodEnd,
        resolution: parsed.messageCode === 'E66' && measurementResolution === 'P1Y' ? null : measurementResolution,
        index: quantityIndex,
      })
      if (
        energy &&
        measurementResolution === 'P1M' &&
        (!localPeriod.periodStart ||
          !transaction.deliveryPeriodEnd ||
          localPeriod.periodStart >= transaction.deliveryPeriodEnd)
      )
        throw new Error('utilts_energy_period_scope_unavailable')
      if (
        parsed.messageCode === 'E66' &&
        (!localPeriod.periodEnd ||
          !transaction.deliveryPeriodEnd ||
          localPeriod.periodEnd > transaction.deliveryPeriodEnd)
      )
        throw new Error('utilts_energy_period_scope_unavailable')
      const periodStart = localEdifactDateTimeToUtc(localPeriod.periodStart, timezone) ?? localPeriod.periodStart
      const periodEnd = localEdifactDateTimeToUtc(localPeriod.periodEnd, timezone) ?? localPeriod.periodEnd
      const registrationTime =
        localEdifactDateTimeToUtc(transaction.registrationTime, timezone) ?? transaction.registrationTime
      return {
        timestamp: periodEnd ?? registrationTime ?? periodStart,
        periodStart,
        periodEnd,
        quantityQualifier: qty.qualifier,
        quantity: decimal === null ? null : Number(decimal),
        unit,
        qualityStatus,
        registerCode: ownReference(observation, ['AES'], parsed.qualifiedHeaderExtensions),
        meterNumber: ownReference(observation, ['MG', 'SE'], parsed.qualifiedHeaderExtensions),
        transactionReference: transaction.transactionId,
        meteringPointExternalId,
        gridAreaId,
        measurementResolution,
        utiltsSubtype: energy ? (parsed.transactionSubtypes[transactionIndex] ?? 'UNKNOWN') : parsed.utiltsSubtype,
        sourceOrder: offset + sourceIndex,
      }
    })
  })
}
