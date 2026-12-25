import { createHash } from 'node:crypto'
import { canonicalUtiltsDecimal, sumUtiltsDecimals, retainedV1NumberDecimal } from './exactDecimal'
import { normalizeAndStoreMeteringValue } from '@/lib/metering/normalizeMeteringValues'
import { updateMeterValueBillingReadiness } from '@/lib/billing/meterValueBillingMatcher'
import { ingestBillingUnderlay } from '@/lib/cis/db'
import { matchesStoredUtiltsSource, storedUtiltsConsumption, storedUtiltsConsumptionVersionState, type UtiltsTransactionPersistenceResult } from './transactionPersistence'
import { singleMessage } from './receivedStructuralSources'
import { supportedUtiltsConsumptionIdentity } from './consumptionIdentity'
import { outgoingE66MeasurementHeader } from './profiles'
import { consumptionConflict, consumptionEqual, type UtiltsConsumptionContract, type UtiltsBillingContext } from './consumptionContract'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { MeteringValueRow } from '@/lib/cis/types'

type BoundSinkInput = { actorUserId: string; message: EdielMessageRow; boundOutcomes?: readonly UtiltsTransactionPersistenceResult[] }
// AV10 / R04. A numeric maximum demand has its own IDE and no energy
// contribution. Keep the entire bill on hold. SQL requires all accepted
// contracts for billing, so never submit just the energy subset.
function separatePeak(raw: string, accepted: UtiltsConsumptionContract[], context: UtiltsBillingContext) {
  const meterOnly = context.requestScope === 'meter_values' && context.capability === 'skip' && context.reason === 'billing_not_applicable'
  if ((!meterOnly && context.requestScope !== 'billing_underlay') || !context.sourceRequestId || !context.customerId ||
      !context.meteringPointId || !context.periodStart || !context.periodEnd) return false
  const energy = accepted.find(c => c.billing === context)
  const point = energy?.observations[0]?.externalPoint
  if (!energy || !point) return false
  const period = energy.interpretation
  if (!period.localPeriodStart || !period.localPeriodEnd) return false
  const ast = singleMessage(raw, 'UTILTS', true)
  const transactions = ast?.messages[0].utiltsTransactions
  if (!ast || !transactions || transactions.length !== accepted.length) return false
  const byId = new Map(accepted.map(c => [c.transactionId, c]))
  let peak = false
  for (const [index, tx] of transactions.entries()) {
    const contract = tx.transactionId && byId.get(tx.transactionId)
    if (!contract || contract.version !== 2 || contract.messageCode !== 'E66') return false
    const actual = contract.interpretation
    if (actual.localPeriodStart !== period.localPeriodStart || actual.localPeriodEnd !== period.localPeriodEnd ||
        actual.timezoneRaw !== period.timezoneRaw || actual.offsetMinutes !== period.offsetMinutes ||
        actual.timestampPolicy !== period.timestampPolicy) return false
    byId.delete(contract.transactionId)
    if (contract.billing.capability === 'write' || (meterOnly && contract === energy)) {
      if (!consumptionEqual(contract.billing, context) || !contract.observations.length ||
          contract.observations.some(o => o.externalPoint !== point)) return false
      continue
    }
    const header = outgoingE66MeasurementHeader(tx, ast.una)
    if (!tx.observations.length || !header.peak || !header.validProduct || !header.validUnit ||
        supportedUtiltsConsumptionIdentity(raw, index)?.point !== point ||
        contract.metering.capability !== 'skip' || contract.metering.reason !== 'no_eligible_observations' ||
        contract.observations.length || contract.billingContributionOrdinals.length ||
        !consumptionEqual(contract.billing, { ...context, capability: 'skip', reason: 'e66_no_whole_requested_observation' })) return false
    for (const observation of tx.observations) {
      if (!observation.quantities.length) return false
      for (const q of observation.quantities) {
        if (q.qualifier !== '42' || !q.value) return false
        try { canonicalUtiltsDecimal(q.value, ast.una.decimalMark) } catch { return false }
      }
    }
    peak = true
  }
  return peak && !byId.size
}

// Qualification is a hold only. Do not expose these prepared contracts to
// either sink before persistence and verification of the source receipts.
export function separatePeakReviewPair(raw: string, prepared: UtiltsConsumptionContract[]) {
  if (prepared.length !== 2) return null
  const energy = prepared.find(c => c.metering.capability === 'write')
  const peak = prepared.find(c => c.metering.capability === 'skip')
  if (!energy || !peak || (energy.billing.requestScope === 'billing_underlay' && energy.billing.capability !== 'write') ||
      energy.metering.sourceRequestId !== energy.billing.sourceRequestId ||
      energy.metering.meteringPointId !== energy.billing.meteringPointId ||
      energy.metering.customerId !== energy.billing.customerId ||
      energy.observations.some(o => o.productCode !== '8716867000030') ||
      !separatePeak(raw, prepared, energy.billing)) return null
  return { transactionId: peak.transactionId, energyTransactionId: energy.transactionId }
}

function contracts(input: BoundSinkInput, sink: 'metering' | 'billing') {
  const results = input.boundOutcomes ?? []
  if (new Set(results.map(row => row.transactionId)).size !== results.length) consumptionConflict('sink_duplicate_outcome')
  const raw = input.message.raw_payload
  const hash = input.message.message_code === 'E66' && typeof raw === 'string' && raw.length > 0
    ? createHash('sha256').update(raw, 'utf8').digest('hex') : null
  const accepted = results.flatMap(row => {
    const contract = storedUtiltsConsumption(row, input.message.id)
    if (row.persistenceStatus !== 'persisted' || row.disposition !== 'accepted' || row.responseType !== 'positive_aperak') {
      // A caller cannot drop a validated contributor by editing the returned row.
      if (contract?.messageCode === 'E66') consumptionConflict('outcome')
      return []
    }
    if (!contract) consumptionConflict('sink_unbound_outcome')
    if (contract.companyId !== input.message.company_id || contract.environment !== input.message.environment || contract.messageCode !== input.message.message_code || contract.transactionId !== row.transactionId) consumptionConflict('sink_source_scope')
    if (contract.messageCode === 'E66' && (input.message.direction !== 'inbound' || input.message.message_family !== 'UTILTS'
      || !hash || !matchesStoredUtiltsSource(row, input.message.id, hash))) consumptionConflict('source_binding')
    // Even historical no-op requires genuine object/source/scope authority.
    // Only the immutable validated classification can exclude a stored row.
    if (storedUtiltsConsumptionVersionState(row, input.message.id) === 'late_older_history') return []
    return [contract]
  })
  if (sink === 'metering' && input.message.message_code !== 'E66') return { accepted, hold: false }
  // Compare current E66 contexts before either sink can write. In particular,
  // a temporary value must never conceal a conflicting customer or request.
  const context = accepted.find(contract => contract.billing.capability === 'write')?.billing
  if (context && accepted.some(contract => !consumptionEqual(contract.billing, context))) {
    if (!hash || !raw || !separatePeak(raw, accepted, context)) consumptionConflict('billing_context_mismatch')
    return { accepted, hold: true }
  }
  return { accepted, hold: false }
}

export function needsSeparatePeakReview(input: BoundSinkInput) {
  if (input.message.message_code !== 'E66' || (input.boundOutcomes?.length ?? 0) < 2) return false
  const { accepted, hold } = contracts(input, 'billing')
  // Meter-only requests skip billing on both IDEs. Match only a verified
  // current energy/peak pair, after checking the stored source of each IDE.
  if (hold) return true
  const raw = input.message.raw_payload
  return !!raw && accepted.some(c => c.billing.requestScope === 'meter_values') &&
    separatePeakReviewPair(raw, accepted) !== null
}
export function ingestBoundUtiltsMetering(input: BoundSinkInput): Promise<MeteringValueRow[]>
export function ingestBoundUtiltsMetering(input: BoundSinkInput, result: 'ids'): Promise<Array<Pick<MeteringValueRow, 'id'>>>
export async function ingestBoundUtiltsMetering(input: BoundSinkInput, result: 'rows' | 'ids' = 'rows') {
  const rows: Array<Pick<MeteringValueRow, 'id'>> = []
  // The caller can reuse its message object while an earlier write is pending.
  const source = { actorUserId: input.actorUserId, message: { ...input.message }, boundOutcomes: input.boundOutcomes }
  for (const contract of contracts(source, 'metering').accepted) {
    const a = contract.metering
    if (a.capability !== 'write') continue
    for (const o of contract.observations) {
      const stored = await normalizeAndStoreMeteringValue({
        companyId: contract.companyId, customerId: a.customerId, siteId: a.siteId, customerSiteId: a.customerSiteId,
        meteringPointId: a.meteringPointId, gridOwnerId: a.gridOwnerId, sourceRequestId: a.sourceRequestId,
        periodStart: o.periodStart, periodEnd: o.periodEnd, readAt: o.readAt, resolution: o.resolution,
        quantityKwh: o.quantity, qualityStatus: o.quality, readingType: o.readingType, direction: o.direction, unit: o.unit,
        registerCode: o.registerCode, productCode: o.productCode, facilityId: o.externalPoint, gridArea: o.gridArea,
        sourceLineReference: o.sourceLineReference, sourceType: contract.sourceType, sourceMessageId: source.message.id,
        sourceTransactionReference: contract.transactionId, createdBy: source.actorUserId, immutableAttribution: true, boundObservationOrdinal: o.ordinal, boundContract: contract,
        rawPayload: { consumptionContract: contract, sourceOrdinal: o.sourceOrdinal, edielMessageId: source.message.id },
      })
      if (stored.status !== 'stored') consumptionConflict(
        stored.reason === 'utilts_consumption_binding_conflict:metering_ownership_changed'
          ? 'metering_ownership_changed' : 'metering_not_stored',
      )
      // Equal observations add lineage. Billing remains bound to the stored value's primary source.
      if (!stored.quarantined) await updateMeterValueBillingReadiness({ meterValue: stored.meteringValue })
      // The normal workflow only retains the ID. Keep the complete row for
      // callers that explicitly use the existing full-row interface.
      rows.push(result === 'ids' ? { id: stored.meteringValue.id } : stored.meteringValue)
    }
  }
  return rows
}
export async function createBoundUtiltsBilling(input: BoundSinkInput & { existingBillingUnderlayId: string | null }) {
  const { accepted, hold } = contracts(input, 'billing')
  if (hold) return null
  const contributors = accepted.filter(contract => contract.billing.capability === 'write')
  // The mutable response ID is diagnostic only. The database resolves and
  // verifies the source-owned underlay on every pass, including completed replay.
  if (!contributors.length) return null
  const context = contributors[0].billing
  // H 26B p.138: STS+8+21 is temporary. Keep the metering record, but
  // withhold the complete source instead of billing a partial sum.
  if (contributors.some(contract => contract.messageCode === 'E66' &&
    contract.observations.some(observation => observation.quality === '21'))) return null
  const totalKwh = sumUtiltsDecimals(contributors.flatMap(contract => contract.billingContributionOrdinals.map(ordinal => {
    const quantity = contract.observations[ordinal].quantity
    return typeof quantity === 'string' ? quantity : retainedV1NumberDecimal(quantity)
  })))
  return ingestBillingUnderlay({
    actorUserId: input.actorUserId, customerId: context.customerId!, siteId: context.siteId, meteringPointId: context.meteringPointId,
    gridOwnerId: context.gridOwnerId, sourceRequestId: context.sourceRequestId, underlayMonth: context.month, underlayYear: context.year,
    status: context.status, sourceSystem: context.sourceSystem, currency: context.currency, totalKwh,
    expectedCompanyId: contributors[0].companyId, immutableAttribution: true, boundSourceMessageId: input.message.id, boundContracts: contributors,
    payload: { edielMessageId: input.message.id, consumptionContracts: contributors },
  })
}
