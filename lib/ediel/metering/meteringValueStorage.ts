import { tenantDb } from '@/lib/supabase/tenantDb'
import { createHash } from 'node:crypto'
import { tokenizeEdifact, segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { matchesE66Consumption, reviewE66Consumption } from '@/lib/ediel/utilts/e66ReadingReview'
import { supportedUtiltsConsumptionIdentity } from '@/lib/ediel/utilts/consumptionIdentity'
import { ingestBoundUtiltsMetering } from '@/lib/ediel/utilts/consumptionSinks'
import {
  storedUtiltsConsumption,
  storedUtiltsConsumptionVersionState,
  type UtiltsTransactionPersistenceResult,
} from '@/lib/ediel/utilts/transactionPersistence'

type SourceSealQuery = {
  eq(column: string, value: string): SourceSealQuery
  maybeSingle(): Promise<{ data: { immutable_payload_hash: string | null } | null; error: unknown }>
}

// Re-evaluate the tenant's immutable source on every write. A message
// spanning multiple IDEs is sealed as a whole, not by one metering point.
export async function matchesE66Original(
  companyId: string,
  message: Pick<EdielMessageRow, 'id' | 'environment'>,
  rawHash: string,
  pointId?: string,
) {
  const source = tenantDb(companyId).from('ediel_messages').select('immutable_payload_hash') as SourceSealQuery
  const scoped = source
    .eq('id', message.id)
    .eq('environment', message.environment)
    .eq('direction', 'inbound')
    .eq('message_family', 'UTILTS')
    .eq('message_code', 'E66')
  const { data, error } = await (pointId === undefined ? scoped : scoped.eq('metering_point_id', pointId)).maybeSingle()
  return !error && data?.immutable_payload_hash === rawHash
}

export type MeteringValueBinding = {
  actorUserId: string
  message: EdielMessageRow
  outcome: UtiltsTransactionPersistenceResult
}

// A preview is diagnostic. Only the transaction contract returned by the
// validated persistence boundary can supply rows to the common metering sink.
export async function storeMeteringValueBatch(input: {
  companyId: string
  meteringPointId: string
  permissionId?: string | null
  utiltsMessageId: string
  rawPayload: string
  binding?: MeteringValueBinding
}) {
  if (!input.binding || input.permissionId != null) throw new Error('utilts_metering_binding_required')
  const { actorUserId, outcome } = input.binding
  const message = { ...input.binding.message }
  const rawHash = createHash('sha256').update(input.rawPayload).digest('hex')
  const contract = storedUtiltsConsumption(outcome, input.utiltsMessageId)
  const identity = supportedUtiltsConsumptionIdentity(input.rawPayload, 0)
  const wire = tokenizeEdifact(input.rawPayload)
  const headers = wire.segments.filter((segment) => segment.tag === 'BGM')
  if (
    !actorUserId.trim() ||
    !contract ||
    !identity ||
    wire.segments.filter((segment) => segment.tag === 'IDE').length !== 1 ||
    headers.length !== 1 ||
    segmentComposite(headers[0], 1, wire.una)[0] !== 'E66' ||
    outcome.sourceBinding?.sourceMessageId !== input.utiltsMessageId ||
    message.direction !== 'inbound' ||
    message.message_family !== 'UTILTS' ||
    message.message_code !== 'E66' ||
    message.raw_payload !== input.rawPayload ||
    message.id !== input.utiltsMessageId ||
    message.company_id !== input.companyId ||
    message.metering_point_id !== input.meteringPointId ||
    outcome.sourceBinding?.rawHash !== rawHash ||
    outcome.disposition !== 'accepted' ||
    outcome.persistenceStatus !== 'persisted' ||
    outcome.responseType !== 'positive_aperak' ||
    storedUtiltsConsumptionVersionState(outcome, message.id) !== 'current' ||
    contract.companyId !== input.companyId ||
    contract.messageCode !== 'E66' ||
    contract.environment !== message.environment ||
    contract.transactionId !== identity.transactionId ||
    !matchesE66Consumption(reviewE66Consumption(wire), contract) ||
    contract.transactionId !== outcome.transactionId ||
    contract.metering.capability !== 'write' ||
    contract.metering.meteringPointId !== input.meteringPointId ||
    !contract.observations.length ||
    contract.observations.some((o) => o.externalPoint !== identity.point)
  ) {
    throw new Error('utilts_metering_binding_mismatch')
  }
  // The RPC response object is mutable. Check the original sealed inbound
  // message independently before handing the trusted contract to the sink.
  if (!await matchesE66Original(contract.companyId, message, rawHash, input.meteringPointId))
    throw new Error('utilts_metering_source_mismatch')
  const values = await ingestBoundUtiltsMetering({ actorUserId, message, boundOutcomes: [outcome] }, 'ids')
  return { transactionId: contract.transactionId, values }
}
