import { parseUtilts } from '@/lib/ediel/utilts/parseUtilts'
import { parseMeteringObservations } from '@/lib/ediel/utilts/meteringObservationParser'
import { normalizeMeteringIngest } from '@/lib/ediel/metering/meteringEngine'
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
  const normalizedResolution = observations[0]?.measurementResolution ?? parsed.resolution
  const normalized = normalizeMeteringIngest({
    companyId: input.companyId,
    sourceMessageId: input.utiltsMessageId,
    meteringPointId: input.meteringPointId,
    periodStart: parsed.deliveryPeriodStart,
    periodEnd: parsed.deliveryPeriodEnd,
    resolution: normalizedResolution,
    values: observations.map((observation) => ({
      timestamp: observation.timestamp,
      quantity: observation.quantity,
      unit: observation.unit,
      // Preliminary 21 is not an approved measurement. Keep the raw status on the observation.
      quality: observation.qualityStatus === null ? 'measured'
        : observation.qualityStatus === '56' ? 'estimated'
        : observation.qualityStatus === '46' ? 'missing' : 'unknown',
      sourceOrder: observation.sourceOrder,
    })),
  })
  const gaps = detectMeteringGaps({
    periodStart: parsed.deliveryPeriodStart,
    periodEnd: parsed.deliveryPeriodEnd,
    resolution: normalized.resolution,
    // A NULL observation explicitly reports a gap. A measured zero is
    // present. An estimate retains its own quality and is not final here.
    actualCount: observations.filter(row => row.quantity !== null).length,
  })
  const batch = input.persist === false
    ? null
    : await storeMeteringValueBatch({
        companyId: input.companyId,
        meteringPointId: input.meteringPointId,
        permissionId: input.permissionId ?? null,
        utiltsMessageId: input.utiltsMessageId,
        rawPayload: input.rawPayload,
        binding: input.binding,
      })

  return { parsed, observations, normalized, gaps, batch }
}
