import { E66SupplyRead, historicalRequestOwner } from './e66SupplyPeriod'
import { UTILTS_25_A_5_SOURCE } from '@/lib/ediel/rulebook/utilts25A5'
import { e66PrecisionHolds } from './quantityPrecision'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { canonicalUtiltsTransactions, utiltsPhysicalQuantityQuality } from './canonicalObservationScope'
import { segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { utiltsE30StandardEnergyUnit, utiltsPhysicalQuantityUnit } from './quantityUnitScope'
import { canonicalUtiltsDecimal, utiltsEnergyQuantityKwh } from './exactDecimal'
import { supportedUtiltsConsumptionIdentity } from './consumptionIdentity'
import { flattenUtiltsTransactionSeries, matchForSeriesItem, stringOrNull, toMeteringReadingType, type UtiltsTransactionMatch, type SentE73Period } from '@/lib/ediel/flows/utiltsDataRequest.part-1'
import { matchMeteringPointIdByIdentifier, matchSiteAndCustomerForMeteringPoint } from '@/lib/ediel/matching'
import { edifactInstantInDeclaredOffset, localEdifactDateTimeToUtc, parseEdifactTimezoneOffsetFromSegments } from './timezone'
import { addNormalizedResolution, normalizeEdifactResolution } from './resolution'
import { resolveUtiltsTransactionId } from './transactionIdentity'
import {physicalUtiltsReference,isValidUtiltsTransactionReference} from './physicalReference'
import { e66MessageIdentity, bindPreparedE66Guide, timezoneFromPhysicalHeader, utiltsSeriesKind } from './transactionPersistence'
import { E66_INVALID_DELIVERY_PERIOD_ISSUE, E66_INVALID_REGISTRATION_DATE_ISSUE, UTILTS_MISSING_DELIVERY_PERIOD_ISSUE } from './profiles'
import { canonicalAbsoluteInstant, consumptionConflict, validateUtiltsConsumptionContract, type UtiltsConsumptionAttribution, type UtiltsConsumptionContract, type UtiltsBillingContext } from './consumptionContract'
import {utiltsRuntimeSegments,type UtiltsRuntimeResult } from '@/lib/ediel/utiltsEngine'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { CanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import type { GridOwnerDataRequestRow } from '@/lib/cis/types'

export async function prepareUtiltsConsumptionContracts(input: {
  message: EdielMessageRow
  runtime: UtiltsRuntimeResult
  policy: CanonicalEdielPolicy
  matches: readonly UtiltsTransactionMatch[]
  /** All IDEs were just read with their site and customer in the same tenant. */
  pointOwnersRead?: boolean
  supply?: E66SupplyRead
  dataRequest: GridOwnerDataRequestRow | null
  sentRequestPeriod?: SentE73Period | null
  fallback: { customerId: string | null; siteId: string | null; meteringPointId: string | null; gridOwnerId: string | null }
  allowConsumption: boolean
  /** Only these IDEs answer dataRequest. Every other IDE belongs to its own owner and to no request. */
  requestedTransactions?: ReadonlySet<string>
}): Promise<UtiltsConsumptionContract[]> {
  const { message, runtime, policy } = input
  const supply = input.supply ?? new E66SupplyRead()
  const companyId = stringOrNull(message.company_id)
  if (!companyId) consumptionConflict('company_missing')
  // Only a correlated E73 supplies a sent period. Period-only projections
  // can be examined without one, but must never become RPC write authority.
  const canBindE66 = !input.dataRequest || !!input.sentRequestPeriod
  const several = input.requestedTransactions
  const original = message.raw_payload ?? ''
  const { id: sourceId, environment } = message
  const wire = tokenizeEdifact(original)
  const sourceTransactionsPhysical = canonicalUtiltsTransactions(wire.segments.slice(wire.segments.findIndex(segment => segment.tag === 'UNH')),wire.una,0)
  const timezone = policy.code === 'E66' ? timezoneFromPhysicalHeader(wire, true) : parseEdifactTimezoneOffsetFromSegments(utiltsRuntimeSegments(runtime.facts))
  const absolute = (value: unknown) => canonicalAbsoluteInstant(localEdifactDateTimeToUtc(stringOrNull(value), timezone))
  const noAttribution = (reason: string): UtiltsConsumptionAttribution => ({ capability: 'skip', reason, customerId: null, siteId: null, customerSiteId: null, meteringPointId: null, gridOwnerId: null, sourceRequestId: null })
  // Resolve local instants before the pure legacy extractor performs interval
  // arithmetic. Otherwise E30's local Date input would depend on the host TZ.
  const acceptedIds = new Set(runtime.transactionDispositions.flatMap((d, i) => d.disposition === 'accepted' ? [resolveUtiltsTransactionId(d.transactionId, i)] : []))
  let billingPeriodStart = runtime.normalizedPayload.periodStart
  let billingPeriodEnd = runtime.normalizedPayload.periodEnd
  const firstDisposition = runtime.transactionDispositions[0]
  if (policy.code === 'E66' && firstDisposition?.disposition === 'guide_rejected'
    && [E66_INVALID_DELIVERY_PERIOD_ISSUE, E66_INVALID_REGISTRATION_DATE_ISSUE, UTILTS_MISSING_DELIVERY_PERIOD_ISSUE,
      'UTILTS_E66_MISSING_REGISTRATION_TIME'].some(code => firstDisposition.issueCodes.includes(code))) {
    // The billing consumer requires one shared context for the accepted IDEs.
    // The summary came from the rejected first IDE, so take the period from the
    // first accepted physical IDE instead. Each observation keeps its own period.
    const acceptedIndex = runtime.transactionDispositions.findIndex(disposition => disposition.disposition === 'accepted')
    billingPeriodStart = runtime.facts.transactions[acceptedIndex]?.deliveryPeriodStart ?? null
    billingPeriodEnd = runtime.facts.transactions[acceptedIndex]?.deliveryPeriodEnd ?? null
  }
  const sourceTransactions = Array.isArray(runtime.normalizedPayload.transactions) ? runtime.normalizedPayload.transactions : []
  // The normalized payload carries one entry per observation interval, so
  // several entries can belong to one physical IDE transaction. Each entry is
  // bound to its physical transaction by reference (by position only when the
  // shapes coincide), and quantity membership advances one cursor per physical
  // transaction so no physical quantity is consumed twice.
  const physicalCursors = new Map<object, number>()
  const physicalFor = (tx: Record<string, unknown>, index: number) => {
    const reference = physicalUtiltsReference(tx.transactionId)
    const owned = reference ? sourceTransactionsPhysical.filter(transaction => transaction.transactionId === reference) : []
    if (owned.length === 1) return owned[0]
    return !reference && sourceTransactions.length === sourceTransactionsPhysical.length ? sourceTransactionsPhysical[index] : undefined
  }
  // A month has one entry per hour. Its own quantities are read once, not once per hour.
  type Physical = (typeof sourceTransactionsPhysical)[number]
  const readings = new Map<Physical, ReturnType<typeof readQuantities>>()
  const readQuantities = (physical: Physical) => ({
    held: policy.code === 'E66' && policy.guide.guideRevision === UTILTS_25_A_5_SOURCE.guideRevision && e66PrecisionHolds(physical, wire.una).size > 0,
    quantities: physical.observations.flatMap(observation => observation.quantities.map(quantity => ({ quantity, observation }))),
    volumes: physical.observations.flatMap(observation => observation.quantities).filter(quantity => quantity.qualifier === '136').length,
  })
  const projected = sourceTransactions.flatMap((value, index) => {
    const tx = value as Record<string, unknown>
    if (!input.allowConsumption || !acceptedIds.has(resolveUtiltsTransactionId(physicalUtiltsReference(tx.transactionId), index))) return []
    if (policy.code === 'E30' || policy.code === 'E66') {
      const resolution = normalizeEdifactResolution({ value: stringOrNull(tx.resolution), format: stringOrNull(tx.resolutionFormat) })
      const quantities = Array.isArray(tx.quantities) ? tx.quantities.filter(quantity => (quantity as Record<string,unknown>).qualifier === '136') : []
      const physical = physicalFor(tx, index)
      if (!physical) consumptionConflict('physical_quantity_membership')
      const own = readings.get(physical) ?? readQuantities(physical)
      readings.set(physical, own)
      if (own.held) consumptionConflict('physical_quantity_precision')
      // U 25-A-5 pp.47–48, 82, 131. One calendar volume spans this IDE's
      // declared interval, even for a shortened month or an irregular year.
      const calendar = policy.code === 'E66' && (resolution === 'P1M' || resolution === 'P1Y')
      if (calendar && quantities.length && own.volumes !== 1)
        consumptionConflict('observation_interval_unresolved')
      const seriesOrdinals = new Map<string | null, number>()
      return quantities.map(quantity => {
        const source = quantity as Record<string, unknown>
        let at = physicalCursors.get(physical) ?? 0
        while (at < own.quantities.length && (own.quantities[at].quantity.raw !== source.raw || own.quantities[at].quantity.qualifier !== '136')) at++
        if (at >= own.quantities.length) consumptionConflict('physical_quantity_membership')
        physicalCursors.set(physical, at + 1)
        const { observation } = own.quantities[at]
        const register = observation.references.find(reference => reference.qualifier === 'AES' && reference.directReferenceSlot)?.value ?? null
        const ordinal = seriesOrdinals.get(register) ?? 0
        seriesOrdinals.set(register, ordinal + 1)
        // Step in the declared wall time: the normalized start is UTC (previous
        // day 23:00Z for a local midnight), where calendar months drift.
        const localPeriodStart = edifactInstantInDeclaredOffset(stringOrNull(tx.deliveryPeriodStart), timezone)
        const start = resolution ? addNormalizedResolution(localPeriodStart, resolution, ordinal) : stringOrNull(tx.deliveryPeriodStart)
        const end = resolution && !calendar ? addNormalizedResolution(start, resolution) : stringOrNull(tx.deliveryPeriodEnd)
        if ((!resolution && quantities.length > 1) || !start || !end || absolute(end) > absolute(tx.deliveryPeriodEnd)) consumptionConflict('observation_interval_unresolved')
        return { ...tx, deliveryPeriodStart: absolute(start), deliveryPeriodEnd: absolute(end), resolution, quantities: [quantity] }
      })
    }
    return [{ ...tx, deliveryPeriodStart: absolute(tx.deliveryPeriodStart), deliveryPeriodEnd: absolute(tx.deliveryPeriodEnd),
      resolution: normalizeEdifactResolution({ value: stringOrNull(tx.resolution), format: stringOrNull(tx.resolutionFormat) }) }]
  })
  const series = input.allowConsumption ? flattenUtiltsTransactionSeries({ ...runtime.normalizedPayload, transactions: projected }, message) : []
  const result: UtiltsConsumptionContract[] = []
  for (const [index, disposition] of runtime.transactionDispositions.entries()) {
    const transactionId = resolveUtiltsTransactionId(disposition.transactionId, index)
    const transaction = runtime.facts.transactions[index]
    if (!transaction || resolveUtiltsTransactionId(transaction.transactionId, index) !== transactionId) consumptionConflict('physical_membership')
    const answers = !several || several.has(transactionId)
    const request = answers ? input.dataRequest : null
    const sharedFallback = answers ? input.fallback : { customerId: null, siteId: null, meteringPointId: null, gridOwnerId: null }
    const consume = input.allowConsumption && disposition.disposition === 'accepted'
    const items = consume ? series.filter(item => (item.rawItem.quantity as Record<string,unknown>).qualifier === '136' && (item.transactionReference ?? (runtime.facts.transactions.length === 1 ? transactionId : null)) === transactionId) : []
    let metering = noAttribution(consume ? 'no_eligible_observations' : 'no_consumption')
    if (items.length) {
      const identity = supportedUtiltsConsumptionIdentity(original, index)
      if (!identity || identity.transactionId !== transactionId || items.some(item => item.externalMeteringPointId !== identity.point)) consumptionConflict('identity_unsupported')
      const e66 = policy.code === 'E66'
      const match = matchForSeriesItem(items[0], input.matches)
      if (e66 && match && (match.transactionReference !== transactionId ||
          match.externalMeteringPointId !== identity.point ||
          (match.meteringPointId && match.matchStatus !== 'matched'))) consumptionConflict('identity_unsupported')
      // The first pass requires one tenant-local point. A second lookup must
      // never resolve an ambiguous identifier by selecting the first row.
      // A completed group lookup includes missing customers. Keep that result
      // instead of reading the same point and site again for every IDE.
      const complete = e66 && input.pointOwnersRead
      const point = match?.meteringPointId ?? (complete ? null : await matchMeteringPointIdByIdentifier({
        companyId, identifiers: [identity.point], requireUnique: e66,
      }))
      const ownerRead = complete || (match?.customerId && (!e66 || match.meteringPointId))
      let owner = !point ? null : ownerRead ? match :
        await matchSiteAndCustomerForMeteringPoint({ companyId, meteringPointId: point })
      if (e66 && point && request && input.sentRequestPeriod && owner?.customerId !== request.customer_id) {
        owner = await historicalRequestOwner(companyId, point, owner?.gridOwnerId ?? null,
          request, input.sentRequestPeriod, supply) ?? owner
      }
      // Message-wide defaults can describe a different IDE.
      const fallback = e66 ? null : input.fallback
      const customer = owner?.customerId ?? fallback?.customerId ?? null
      const site = owner?.siteId ?? fallback?.siteId ?? null
      const gridOwner = owner?.gridOwnerId ?? fallback?.gridOwnerId ?? null
      if (e66 && request && request.grid_owner_id != null && request.grid_owner_id !== gridOwner)
        throw new Error('utilts_partial_request_scope_conflict')
      if (e66 && request && canBindE66 && (!point || !customer || request.metering_point_id !== point ||
          request.customer_id !== customer || (request.company_id != null && request.company_id !== companyId) ||
          (request.site_id != null && request.site_id !== site) ||
          input.fallback.customerId !== customer || input.fallback.meteringPointId !== point ||
          (input.fallback.siteId != null && input.fallback.siteId !== site) ||
          (input.fallback.gridOwnerId != null && input.fallback.gridOwnerId !== gridOwner))) {
        consumptionConflict('identity_unsupported')
      }
      metering = {
        capability: point && customer ? 'write' : 'skip', reason: !point ? 'metering_point_not_matched_within_tenant' : !customer ? 'customer_not_matched_for_metering_point' : null,
        customerId: customer, siteId: site, customerSiteId: site,
        meteringPointId: point, gridOwnerId: gridOwner, sourceRequestId: request?.id ?? null,
      }
    }
    const physical = sourceTransactionsPhysical[index]
    if (!physical || physical.transactionId !== transactionId) consumptionConflict('physical_quantity_membership')
    const physicalQuantities = physical.observations.flatMap(observation => observation.quantities)
    const headerEnd = physical.observations[0]?.segmentIndex ?? Infinity
    const product = physical.segments.filter(segment => segment.index < headerEnd && segment.tag === 'LIN')
    // E66 sibling filtering can remove ambiguous products before items.map.
    // Keep an eligible sibling, but never silently accept an entirely ambiguous delivery.
    const filteredEnergy = consume && policy.code === 'E66' && !series.length && physicalQuantities.some(q => q.qualifier === '136')
    if (product.length > 1 && (items.length || filteredEnergy)) consumptionConflict('physical_product_ambiguous')
    const productCode = product.length ? segmentComposite(product[0], 3, wire.una)[0] || null : null
    // Fält 513, typ av anläggning: E18 är inmatning. Övriga koder och ett saknat fält ändrar inget här;
    // databasen håller underlaget när riktningen inte är känd (source_energy_direction_v1).
    const header = physical.segments.filter(segment => segment.index < headerEnd)
    const installations = header.filter((segment, position) => segment.tag === 'CAV' && header[position - 1]?.tag === 'CCI' &&
      segmentComposite(header[position - 1], 3, wire.una)[0] === 'E12').map(segment => segmentComposite(segment, 1, wire.una)[0])
    const production = policy.code === 'E66' && installations.length === 1 && installations[0] === 'E18'
    let sourceCursor = 0
    const observations = items.map((item, ordinal) => {
      const tx = item.rawItem.transaction as Record<string, unknown>
      const qty = item.rawItem.quantity as Record<string, unknown>
      let readingType = toMeteringReadingType(item.readingType)
      const sourceQuantity = physicalQuantities.findIndex((quantity, position) => position >= sourceCursor && quantity.raw === qty.raw && quantity.qualifier === qty.qualifier)
      if (sourceQuantity < 0 || physicalQuantities[sourceQuantity].value === null) consumptionConflict('physical_quantity_membership')
      sourceCursor = sourceQuantity + 1
      const original = physicalQuantities[sourceQuantity]
      const observation = physical.observations.find(observation=>observation.quantities.includes(original)) ?? null
      const quality = utiltsPhysicalQuantityQuality(observation, original, wire.una)
      if (production) readingType = 'production'
      else if (quality === '56') readingType = 'estimated'
      const unit = policy.code==='E30' ? utiltsE30StandardEnergyUnit(physical,original,wire.una) : utiltsPhysicalQuantityUnit(physical,observation,original,wire.una)
      if (!unit) consumptionConflict('physical_quantity_unit')
      const quantity = utiltsEnergyQuantityKwh(canonicalUtiltsDecimal(original.value!,wire.una.decimalMark),unit)
      if (quantity === null) consumptionConflict('non_active_energy_consumption')
      return { ordinal, sourceOrdinal: sourceQuantity, quantity,
        periodStart: absolute(item.periodStart), periodEnd: absolute(item.periodEnd), readAt: absolute(item.readAt),
        resolution: stringOrNull(tx.resolution) ?? stringOrNull(runtime.normalizedPayload.resolution), unit: 'kWh' as const,
        quality, readingType, direction: readingType === 'production' ? 'production' as const : 'consumption' as const,
        registerCode: observation?.references.find(reference => reference.qualifier === 'AES' && reference.directReferenceSlot)?.value ?? null, productCode,
        sourceLineReference: item.externalMeteringPointId ?? stringOrNull(qty.lineReference), externalPoint: item.externalMeteringPointId, gridArea: item.externalGridAreaId }
    })
    const sentPeriod = answers ? input.sentRequestPeriod : null
    const hasWholeRequestedObservation = !sentPeriod || observations.some(observation =>
      observation.periodStart >= sentPeriod.from && observation.periodEnd <= sentPeriod.until)
    // A billing underlay needs the whole period. One of several series never makes one: the
    // monthly run reads the stored hours instead.
    let billingAllowed = !several && consume && observations.length > 0 && hasWholeRequestedObservation && input.dataRequest?.request_scope === 'billing_underlay' && Boolean(input.fallback.customerId)
    if (billingAllowed && policy.code === 'E66' && sentPeriod && metering.meteringPointId &&
        Math.floor((Date.parse(sentPeriod.from) + 3600000) / 86400000) !==
        Math.floor((Date.parse(sentPeriod.until) + 3599999) / 86400000)) {
      const owners = await supply.owners(companyId, metering.meteringPointId, sentPeriod)
      if (new Set(owners.values()).size > 1) billingAllowed = false
    }
    const periodStart = consume && billingPeriodStart ? absolute(billingPeriodStart) : null
    const periodEnd = consume && billingPeriodEnd ? absolute(billingPeriodEnd) : null
    const date = periodEnd ?? periodStart
    const billing: UtiltsBillingContext = {
      ...noAttribution('billing_not_applicable'), ...sharedFallback, customerSiteId: sharedFallback.siteId,
      capability: billingAllowed ? 'write' : 'skip', reason: billingAllowed ? null : hasWholeRequestedObservation ? 'billing_not_applicable' : 'e66_no_whole_requested_observation',
      sourceRequestId: request?.id ?? null, requestScope: request?.request_scope ?? null,
      periodStart, periodEnd, month: date ? new Date(date).getUTCMonth() + 1 : null, year: date ? new Date(date).getUTCFullYear() : null,
      status: 'received', sourceSystem: 'ediel_utilts', currency: 'SEK',
    }
    const rejectedDiagnostic=disposition.disposition==='guide_rejected' && disposition.responseType==='negative_aperak' && disposition.issueCodes.includes('UTILTS_TRANSACTION_ID_INVALID') && !isValidUtiltsTransactionReference(transactionId)
    result.push(validateUtiltsConsumptionContract({
      version: rejectedDiagnostic ? 3 : 2, projectionVersion: rejectedDiagnostic ? 'utilts-rejected-diagnostic-v3' : 'utilts-consumption-v2', attributionVersion: 'tenant-match-v1', companyId, environment,
      messageCode: policy.code, transactionId, seriesKind: utiltsSeriesKind(policy.code), profileKey: policy.profileKey,
      profileVersion: message.rule_profile_version ?? null, rulePackHash: message.rule_pack_checksum ?? null, guideRevision: policy.guide.guideRevision,
      interpretation: { localPeriodStart: transaction.deliveryPeriodStart, localPeriodEnd: transaction.deliveryPeriodEnd, localRegistration: transaction.registrationTime,
        resolutionValue: transaction.resolution, resolutionFormat: transaction.resolutionFormat, timezoneRaw: timezone?.raw ?? null,
        timezoneFormat: timezone?.format ?? null, offsetMinutes: timezone?.offsetMinutes ?? null, timestampPolicy: consume ? 'explicit-offset-v1' : 'no-consumption-v1' },
      observations, metering, billing, billingContributionOrdinals: billingAllowed ? observations.map(o => o.ordinal) : [], sourceType: 'ediel_utilts',
    }))
  }
  if (policy.code === 'E66' && canBindE66) {
    const identity = e66MessageIdentity(wire)
    for (const contract of result) {
      if (contract.version === 2 && contract.observations.length) bindPreparedE66Guide(contract, sourceId, identity, policy, original)
    }
  }
  return result
}
