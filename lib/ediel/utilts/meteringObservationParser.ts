import { e66PrecisionHolds } from './quantityPrecision'
import { unresolvedE66ReadingMeter } from './profiles'
import { tokenizeEdifact, segmentComposite, segmentUntrimmedRaw } from '@/lib/ediel/core/edifactTokenizer'
import { isValidUtiltsTransactionReference } from './physicalReference'
import { canonicalUtiltsDecimal, retainedV1NumberDecimal, utiltsEnergyQuantityKwh } from './exactDecimal'
import { isUtiltsE5SE5A, compatibleE66EnergyQuality, inUtiltsHeaderSlot, utiltsHeaderDtm, utiltsPhysicalQuantityQuality, utiltsQualityResolution, type CanonicalUtiltsObservation, type CanonicalUtiltsTransaction } from './canonicalObservationScope'
import type { ParsedUtilts } from '@/lib/ediel/utilts/parseUtilts'
import {utiltsRuntimeSegments} from '@/lib/ediel/utiltsEngine.part-1'
import { addNormalizedResolution, normalizeEdifactResolution } from '@/lib/ediel/utilts/resolution'
import {
  localEdifactDateTimeToUtc,
  parseEdifactTimezoneOffsetFromSegments,
} from '@/lib/ediel/utilts/timezone'

export type ParsedMeteringObservation = {
  timestamp: string | null
  periodStart: string | null
  periodEnd: string | null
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

const E66_BILLING_ENERGY_QUALIFIERS = new Set(['136'])

function qualifier(value: string | null | undefined): string {
  return String(value ?? '').trim().toUpperCase()
}

// U pp.90–91. Only contiguous RFFs in this observation's initial window.
function observationReferences(observation: CanonicalUtiltsObservation, qualified: boolean) {
  let registerCode: string | null = null
  let meterNumber: string | null = null
  const refs = observation.references
  for (const [index, ref] of refs.entries()) {
    if (refs.length > 2 || (index && ref.segmentIndex !== refs[0].segmentIndex + 1) ||
        !ref.directReferenceSlot || (ref.components.length !== 2 && !(qualified && ref.components.length > 2)) || !ref.value ||
        ref.value !== ref.value.trim() || ref.value.length > 70 ||
        observation.segments.find(segment => segment.index === ref.segmentIndex)?.elements.length !== 2) {
      throw new Error('utilts_observation_reference_ambiguous')
    }
    if (ref.qualifier === 'AES' && !registerCode) registerCode = ref.value
    else if ((ref.qualifier === 'MG' || ref.qualifier === 'SE') && !meterNumber) meterNumber = ref.value
    else throw new Error('utilts_observation_reference_ambiguous')
  }
  return { registerCode, meterNumber }
}

// U pp.70,78. Keep used identities strict even when the directory permits unused data.
function ownLocation(scope: CanonicalUtiltsTransaction, qualifier: '172' | '239', parsed: ParsedUtilts) {
  const { una, qualifiedHeaderExtensions } = parsed
  const locations = scope.segments.filter(segment =>
    segment.tag === 'LOC' && segmentComposite(segment, 1, una)[0]?.trim() === qualifier)
  if (!locations.length) return null
  const [loc] = locations
  const identity = segmentComposite(loc, 2, una)
  const [value, list, agency] = identity
  const kind = segmentComposite(loc, 1, una)
  if (locations.length !== 1 || !inUtiltsHeaderSlot(scope, loc) ||
      segmentUntrimmedRaw(loc).trimStart() !== loc.raw ||
      (!qualifiedHeaderExtensions && (loc.elements.length > 3 || identity.length > 3)) ||
      kind.length !== 1 || kind[0] !== qualifier || !value || value.trim() !== value ||
      (qualifier === '172'
        ? !!list || !['9', '89'].includes(agency) || value.length > 35 || (agency === '9' && !/^\d{18}$/.test(value))
        : list !== 'SVK' || agency !== '260' || Array.from(value).length !== 3)) {
    throw new Error('utilts_location_scope_ambiguous')
  }
  return value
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
  const periodEnd = periodStart ? addNormalizedResolution(periodStart, params.resolution) : null
  return {
    periodStart: periodStart ?? params.start,
    periodEnd: periodEnd ?? params.end,
    timestamp: periodEnd ?? params.end ?? periodStart ?? params.start,
  }
}

// The runtime projection has already converted UNA separators to the default
// alphabet and escaped the positive sign. Never borrow a transaction's DTM.
function e66HeaderOffset(segments: readonly string[]) {
  const starts = segments.filter(segment => segment.startsWith('UNH+'))
  const headers = segments.filter(segment => segment.startsWith('BGM+'))
  const zones = segments.filter(segment => /^DTM\+\s*735\s*(?:[:+]|$)/i.test(segment))
  if (starts.length !== 1 || headers.length !== 1 || zones.length !== 1) return null
  const header = segments.indexOf(headers[0])
  const zone = segments.indexOf(zones[0])
  if (segments.indexOf(starts[0]) >= header || header >= zone ||
      segments.slice(header + 1, zone).some(segment => !segment.startsWith('DTM+'))) return null
  if (!/^DTM\+735:(?:\?\+|-)\d{4}:406$/.test(zones[0])) return null
  return parseEdifactTimezoneOffsetFromSegments(zones)
}

// Runtime segments already use the standard separators, including for custom UNA.
function hasReadingProfile(segments: readonly string[]) {
  const headers = segments.filter(segment => segment.startsWith('UNH+'))
  if (headers.length !== 1) return false
  const wire = tokenizeEdifact(headers[0] + "'")
  return wire.segments.length === 1 && isUtiltsE5SE5A(wire.segments[0], wire.una)
}

export function parseMeteringObservations(parsed: ParsedUtilts): ParsedMeteringObservation[] {
  const segments = utiltsRuntimeSegments(parsed)
  const e66 = String(parsed.messageCode ?? '').toUpperCase() === 'E66'
  const timezone = e66 ? e66HeaderOffset(segments) : parseEdifactTimezoneOffsetFromSegments(segments)
  const transactions = parsed.transactions.length > 0 ? parsed.transactions : [{
    transactionId: parsed.transactionId,
    meterPointId: parsed.meterPointId,
    gridAreaId: parsed.gridAreaId,
    deliveryPeriodStart: parsed.deliveryPeriodStart,
    deliveryPeriodEnd: parsed.deliveryPeriodEnd,
    registrationTime: parsed.registrationTime,
    resolution: parsed.resolution,
    resolutionFormat: null,
    unit: parsed.unit,
    quantities: parsed.quantities,
  }]

  const seen = new Set<string>()
  const checkReadingMeter = e66 && hasReadingProfile(segments)
  const physical = parsed.utiltsObservedTransactions
  if (e66 && (!physical?.length || physical.length !== parsed.transactions.length)) {
    throw new Error('utilts_transaction_scope_unavailable')
  }
  return transactions.flatMap((transaction, transactionIndex) => {
    const fallback = e66 ? undefined : parsed
    const measurementResolution = normalizeEdifactResolution({
      value: transaction.resolution ?? fallback?.resolution,
      format: transaction.resolutionFormat,
    })
    const quantities = transaction.quantities.flatMap((quantity, sourceIndex) => {
      if (!e66) return [{ quantity, sourceIndex }]
      return E66_BILLING_ENERGY_QUALIFIERS.has(qualifier(quantity.qualifier)) ? [{ quantity, sourceIndex }] : []
    })

    if (e66 && quantities.length && !timezone) throw new Error('utilts_energy_timezone_scope_unavailable')
    let meteringPointExternalId = transaction.meterPointId ?? fallback?.meterPointId ?? null
    let gridAreaId = transaction.gridAreaId ?? fallback?.gridAreaId ?? null
    const references: (ReturnType<typeof observationReferences> & { qualityStatus: string | null })[] = []
    if (e66) {
      const scope = physical?.[transactionIndex]
      if (!scope || scope.identityQualifier !== '24' || scope.identityComponents.length !== 1 ||
          !isValidUtiltsTransactionReference(scope.transactionId) || seen.has(scope.transactionId) ||
          scope.transactionId !== transaction.transactionId) throw new Error('utilts_transaction_identity_ambiguous')
      seen.add(scope.transactionId)
      meteringPointExternalId = ownLocation(scope, '172', parsed)
      gridAreaId = ownLocation(scope, '239', parsed)
      const highResolution = utiltsQualityResolution(utiltsHeaderDtm(scope, '354', parsed.una)) === 'high'
      for (const observation of scope.observations) {
        const energy = observation.quantities.filter(q => q.qualifier === '136')
        const own = observationReferences(observation, parsed.qualifiedHeaderExtensions)
        for (const q of energy) {
          if (q.components[2]) throw new Error('utilts_quantity_unit_unsupported')
          if (q.raw !== quantities[references.length]?.quantity.raw) throw new Error('utilts_quantity_scope_unavailable')
          if (q.value !== 'NULL') {
            const decimal = canonicalUtiltsDecimal(q.value ?? '', parsed.una.decimalMark)
            const projected = quantities[references.length].quantity.value
            if (projected === null || retainedV1NumberDecimal(projected) !== decimal) {
              throw new Error('utilts_decimal_invalid')
            }
          }
          const qualityStatus = utiltsPhysicalQuantityQuality(observation, q, parsed.una)
          if (!compatibleE66EnergyQuality(q.value, qualityStatus, highResolution)) {
            throw new Error('utilts_quantity_quality_unsupported')
          }
          references.push({ ...own, qualityStatus })
        }
      }
      if (checkReadingMeter) {
        const holds = e66PrecisionHolds(scope, parsed.una)
        if (holds.size) {
          if (Array.from(holds.values()).includes('excess_scale')) throw new Error('utilts_quantity_precision_invalid')
          throw new Error('utilts_reading_precision_review')
        }
      }
      // A later energy value cannot establish the meter for a preceding reading.
      if (checkReadingMeter && unresolvedE66ReadingMeter(scope)) throw new Error('utilts_reading_meter_unresolved')
      if (references.length !== quantities.length) throw new Error('utilts_quantity_scope_unavailable')
      if (quantities.length) {
        if (!measurementResolution) throw new Error('utilts_energy_resolution_scope_unavailable')
        const resolution = utiltsHeaderDtm(scope, '354', parsed.una)
        if (!resolution || utiltsQualityResolution(resolution) === 'unknown' ||
            resolution.value !== transaction.resolution || resolution.format !== transaction.resolutionFormat) {
          throw new Error('utilts_energy_resolution_scope_unavailable')
        }
        assertEnergyPeriod(parsed, transactionIndex, measurementResolution, quantities.length)
        // Read LIN and MEA only from this IDE's header, before the observation groups.
        const lines = scope.segments.filter(segment => segment.tag === 'LIN')
        const measures = scope.segments.filter(segment => segment.tag === 'MEA')
        if (lines.length !== 1 || !inUtiltsHeaderSlot(scope, lines[0]) ||
            segmentUntrimmedRaw(lines[0]).trimStart() !== lines[0].raw ||
            segmentComposite(lines[0], 3, parsed.una)[0] !== '8716867000030' ||
            segmentComposite(lines[0], 3, parsed.una)[3] !== '9' ||
            (!parsed.qualifiedHeaderExtensions && segments[lines[0].index] !== 'LIN+++8716867000030:::9')) throw new Error('utilts_energy_product_unsupported')
        if (measures.length !== 1 || !inUtiltsHeaderSlot(scope, measures[0]) ||
            !transaction.unit || utiltsEnergyQuantityKwh('0', transaction.unit) === null ||
            segmentUntrimmedRaw(measures[0]).trimStart() !== measures[0].raw ||
            measures[0].elements[1] !== 'AAZ' || segmentComposite(measures[0], 3, parsed.una)[0] !== transaction.unit ||
            (!parsed.qualifiedHeaderExtensions && segments[measures[0].index] !== 'MEA+AAZ++' + transaction.unit)) throw new Error('utilts_quantity_unit_unsupported')
      }
    }
    return quantities.map(({ quantity, sourceIndex }, quantityIndex) => {
      // Resolution arithmetic is intentionally done on the Ediel local wall-clock
      // values first. Calendar resolutions such as P1M must advance 1 July ->
      // 1 August before DTM+735 is applied; advancing the already converted UTC
      // instant would turn 30 June 22:00Z + one UTC month into 30 July 22:00Z.
      const localPeriod = intervalPeriod({
        start: transaction.deliveryPeriodStart ?? fallback?.deliveryPeriodStart ?? null,
        end: transaction.deliveryPeriodEnd ?? fallback?.deliveryPeriodEnd ?? null,
        resolution: e66 && (measurementResolution === 'P1M' || measurementResolution === 'P1Y')
          ? null : measurementResolution,
        index: quantityIndex,
      })
      if (e66 && (!localPeriod.periodEnd || !transaction.deliveryPeriodEnd || localPeriod.periodEnd > transaction.deliveryPeriodEnd)) {
        throw new Error('utilts_energy_period_scope_unavailable')
      }
      const periodStart = localEdifactDateTimeToUtc(localPeriod.periodStart, timezone) ?? localPeriod.periodStart
      const periodEnd = localEdifactDateTimeToUtc(localPeriod.periodEnd, timezone) ?? localPeriod.periodEnd
      const registrationTime = localEdifactDateTimeToUtc(
        transaction.registrationTime ?? fallback?.registrationTime ?? null,
        timezone,
      ) ?? transaction.registrationTime ?? fallback?.registrationTime ?? null
      const timestamp = periodEnd ?? registrationTime ?? periodStart

      return {
        timestamp,
        periodStart,
        periodEnd,
        quantity: quantity.value,
        unit: transaction.unit ?? (e66 ? null : parsed.unit ?? 'KWH'),
        qualityStatus: e66 ? references[quantityIndex].qualityStatus : quantity.qualifier,
        registerCode: e66 ? references[quantityIndex].registerCode : parsed.references.find((reference) => reference.qualifier === 'AES')?.value ?? null,
        meterNumber: e66 ? references[quantityIndex].meterNumber : parsed.references.find((reference) => reference.qualifier === 'MG')?.value ?? null,
        transactionReference: transaction.transactionId ?? fallback?.transactionId ?? null,
        meteringPointExternalId,
        gridAreaId,
        measurementResolution,
        utiltsSubtype: parsed.utiltsSubtype,
        sourceOrder: transactionIndex * 10000 + sourceIndex,
      }
    })
  })
}
