import { supabaseService } from '@/lib/supabase/service'
import { prodatDate203 } from '@/lib/ediel/prodat/render/dates'
import { readDatedSourceMeasurements } from '@/lib/ediel/sources/datedSourceMeasurements'
import type { DatedCustomerStructureRequest } from '@/lib/ediel/sources/qualifiedCustomerStructure'
import { reviewedBusinessFor } from '@/lib/ediel/sources/structuralSourceReadset'
import { selectStructuralSources, type StructuralCoverage } from '@/lib/ediel/sources/structuralSourceSelection'
import { isEvidenceRecord, isEvidenceUuid } from '@/lib/ediel/utilts/durableSourceDiscovery'
import { parseSourceReceiptInstant } from '@/lib/ediel/utilts/receivedSourceInventory'
import { present } from './statutoryReview'

/** R18 advisory only. Two confirmed Z04 starts can prove a conflict. Absence of
 * such proof never authorizes import or resolves a pending supplier switch. */
export async function hasConflictingS02Dates(input: DatedCustomerStructureRequest & {
  objectId: string; identityAgency: string; legalSupplier: string; legalNetwork: string; receivedAt: string
}): Promise<boolean> {
  const { companyId, environment, customerId, siteId, meteringPointId, actorUserId, objectId,
    identityAgency, legalSupplier, legalNetwork, receivedAt: cutoffAt, periodStart, periodEnd } = input
  const start = parseSourceReceiptInstant(periodStart), end = parseSourceReceiptInstant(periodEnd)
  if (start === null || end === null || start >= end || parseSourceReceiptInstant(cutoffAt) === null
    || (environment !== 'test' && environment !== 'production')
    || ![companyId, customerId, siteId, meteringPointId, actorUserId].every(isEvidenceUuid)
    || ![objectId, identityAgency, legalSupplier, legalNetwork].every(present)) return false

  const readset = await readDatedSourceMeasurements({ companyId, environment, actorUserId, cutoffAt })
  const { timeline, unresolvedSources, versions, closures, closureBlockers, correctionContextBlockers } = readset
  const { ledgerStartedAt, boundedReadComplete } = timeline
  if (!ledgerStartedAt || !boundedReadComplete || unresolvedSources) return false
  const candidates: { date: string; coverage: StructuralCoverage }[] = []
  for (const { wire, coverage, sourceMessageId } of versions) {
    if (wire.businessCase !== 'supply_baseline' || !coverage || coverage.baselineSourceMessageId !== sourceMessageId
      || wire.object.objectId !== objectId || wire.object.identityAgency !== identityAgency
      || wire.legalSender !== legalNetwork || wire.legalReceiver !== legalSupplier) continue
    const at = parseSourceReceiptInstant(coverage.validFrom)
    const date = prodatDate203(coverage.validFrom)?.slice(0, 8)
    if (at === null || at < start || at >= end || !date) continue
    const own = reviewedBusinessFor(readset, sourceMessageId, wire.object)
    if (!own || own.customerId !== customerId || own.siteId !== siteId || own.meteringPointId !== meteringPointId) continue
    const selected = selectStructuralSources({
      ledgerStartedAt, cutoffAt, readComplete: boundedReadComplete, unresolvedSources, versions,
      closures, closureBlockers, correctionContextBlockers, companyId, environment, customerId,
      supplyPeriodId: coverage.supplyPeriodId, objectId, identityAgency,
      legalSender: legalNetwork, legalReceiver: legalSupplier, boundary: 'current_point',
      periodStart: coverage.validFrom, periodEnd: coverage.validFrom,
    })
    if (selected.status === 'selected' && selected.coverage.baselineSourceMessageId === sourceMessageId
      && selected.coverage.supplyPeriodId === coverage.supplyPeriodId
      && selected.coverage.switchRequestId === coverage.switchRequestId
      && selected.coverage.outboundSourceMessageId === coverage.outboundSourceMessageId
      && parseSourceReceiptInstant(selected.coverage.validFrom) === at) candidates.push({ date, coverage })
  }
  if (new Set(candidates.map(candidate => candidate.date)).size < 2) return false
  const confirmed: typeof candidates = []
  let unavailable = false
  for (const candidate of candidates) {
    const { date, coverage } = candidate
    const { data: basis, error } = await supabaseService.rpc('ediel_read_source_supply_at_v1', {
      p_company_id: companyId, p_actor_user_id: actorUserId, p_period_id: coverage.supplyPeriodId, p_at: coverage.validFrom,
    }).abortSignal(AbortSignal.timeout(2000))
    if (error) throw new Error('s02_supply_basis_unconfirmed')
    if (basis == null) {
      // A later pair may still independently prove a conflict.
      unavailable = true
      continue
    }
    if (!isEvidenceRecord(basis) || basis.qualified !== true || basis.companyId !== companyId
      || basis.customerId !== customerId || basis.siteId !== siteId || basis.meteringPointId !== meteringPointId
      || basis.dsoEdielId !== legalNetwork || basis.periodId !== coverage.supplyPeriodId
      || basis.switchId !== coverage.switchRequestId || basis.initialSourceMessageId !== coverage.baselineSourceMessageId
      || basis.originalMessageId !== coverage.outboundSourceMessageId
      || !Array.isArray(basis.sourceObjects) || basis.sourceObjects.length !== 1 || !isEvidenceRecord(basis.sourceObjects[0])
      || basis.sourceObjects[0].point !== objectId || basis.sourceObjects[0].identityAgency !== identityAgency
      || parseSourceReceiptInstant(basis.marketStartAt) !== parseSourceReceiptInstant(coverage.validFrom)) continue
    if (confirmed.some(other => other.date !== date && other.coverage.supplyPeriodId !== coverage.supplyPeriodId
      && other.coverage.switchRequestId !== coverage.switchRequestId
      && other.coverage.baselineSourceMessageId !== coverage.baselineSourceMessageId
      && other.coverage.outboundSourceMessageId !== coverage.outboundSourceMessageId)) return true
    confirmed.push(candidate)
  }
  if (unavailable) throw new Error('s02_supply_basis_unconfirmed')
  return false
}
