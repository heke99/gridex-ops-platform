import { parseUtilts } from '@/lib/ediel/utilts/parseUtilts'
import { parseMeteringObservations, singleE66DeliveryPeriod } from '@/lib/ediel/utilts/meteringObservationParser'
import { normalizeE66Observations } from '@/lib/ediel/metering/meteringEngine'
import { detectMeteringGaps } from '@/lib/ediel/metering/meteringGapDetection'
import { storeMeteringValueBatch, type MeteringValueBinding } from '@/lib/ediel/metering/meteringValueStorage'

export async function ingestUtiltsE66MeteringValues(input: {
  companyId: string
  meteringPointId: string
  permissionId?: string | null
  utiltsMessageId: string
  rawPayload: string
  persist?: boolean
  binding?: MeteringValueBinding
}) {
  const parsed = parseUtilts(input.rawPayload)
  if (parsed.messageCode !== 'E66') throw new Error('Endast UTILTS E66 kan ingestas som mätvärden.')

  if (parsed.transactions.length !== 1) throw new Error('utilts_single_metering_transaction_required')
  const observations = parseMeteringObservations(parsed)
  if (!observations.length) throw new Error('utilts_billing_energy_required')
  const period = singleE66DeliveryPeriod(parsed)
  const normalized = normalizeE66Observations(
    {
      companyId: input.companyId,
      sourceMessageId: input.utiltsMessageId,
      meteringPointId: input.meteringPointId,
      ...period,
    },
    observations,
  )
  const gaps = detectMeteringGaps({
    ...period,
    resolution: normalized.resolution,
    actualCount: observations.length,
  })
  const batch =
    input.persist === false
      ? null
      : await storeMeteringValueBatch({
          companyId: input.companyId,
          meteringPointId: input.meteringPointId,
          permissionId: input.permissionId ?? null,
          utiltsMessageId: input.utiltsMessageId,
          binding: input.binding,
          rawPayload: input.rawPayload,
        })

  return { parsed, observations, normalized, gaps, batch }
}
