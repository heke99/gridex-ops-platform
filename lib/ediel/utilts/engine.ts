import type { EdielMessageRow } from '@/lib/ediel/types'
import type { UtiltsRuntimeResult } from '@/lib/ediel/utiltsEngine'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { parseUtilts } from './parseUtilts'
import { parseMeteringObservations, singleE66DeliveryPeriod } from './meteringObservationParser'
import { normalizeE66Observations, normalizeMeteringIngest } from '@/lib/ediel/metering/meteringEngine'
import { inferEdielFamilyAndCodeFromRawPayload } from '@/lib/ediel/classify'

export type UtiltsOperationsEngineResult = UtiltsRuntimeResult & {
  meteringPreview: ReturnType<typeof normalizeMeteringIngest>
  /** Evaluation clock only; this preview supplies no persisted ingress proof. */
  previewEvaluationAt: string
}

// The operations result has one point and period. Never pool several
// transactions into it. Validation and the ACK plan remain runtime decisions.
function previewE66(raw: string, companyId: string | null, sourceMessageId: string | null) {
  const parsed = parseUtilts(raw)
  if (parsed.transactions.length === 1 && !parsed.isUtiltsErr) {
    try {
      const observations = parseMeteringObservations(parsed)
      if (observations.length)
        return normalizeE66Observations(
          {
            companyId,
            sourceMessageId,
            meteringPointId: observations[0].meteringPointExternalId,
            gridAreaId: observations[0].gridAreaId,
            ...singleE66DeliveryPeriod(parsed),
          },
          observations,
        )
    } catch (error) {
      // Invalid observation evidence must not hide the validation report.
      if (!(error instanceof Error) || !error.message.startsWith('utilts_')) throw error
    }
  }
  return normalizeMeteringIngest({ companyId, sourceMessageId, meteringPointId: null, values: [] })
}

export function runUtiltsOperationsEngine(params: {
  rawPayload: string
  companyId?: string | null
  sourceMessageId?: string | null
  evaluationAt?: string | Date
}): UtiltsOperationsEngineResult {
  const physical = inferEdielFamilyAndCodeFromRawPayload(params.rawPayload)
  const evaluationAt = params.evaluationAt ?? new Date()
  if (!Number.isFinite(new Date(evaluationAt).getTime())) throw new Error('ediel_evaluation_time_invalid')
  const runtime = runUtiltsRuntimeForMessage(
    {
      id: params.sourceMessageId ?? 'utilts-operations-preview',
      raw_payload: params.rawPayload,
      message_family: 'UTILTS',
      message_code: physical.messageFamily === 'UTILTS' ? physical.messageCode : null,
      direction: 'inbound',
      validation_report: null,
      syntax_check_status: 'not_checked',
      message_received_at: null,
    } as unknown as EdielMessageRow,
    { referenceDate: evaluationAt },
  )
  const firstTransaction = runtime.facts.transactions[0] ?? null
  const meteringPreview =
    runtime.facts.messageCode === 'E66'
      ? previewE66(
          params.rawPayload,
          params.companyId ?? null,
          params.sourceMessageId ?? runtime.facts.messageReference ?? null,
        )
      : normalizeMeteringIngest({
          companyId: params.companyId ?? null,
          sourceMessageId: params.sourceMessageId ?? runtime.facts.messageReference ?? null,
          meteringPointId: runtime.facts.meterPointId ?? firstTransaction?.meterPointId ?? null,
          gridAreaId: runtime.facts.gridAreaId ?? firstTransaction?.gridAreaId ?? null,
          periodStart: runtime.facts.deliveryPeriodStart ?? firstTransaction?.deliveryPeriodStart ?? null,
          periodEnd: runtime.facts.deliveryPeriodEnd ?? firstTransaction?.deliveryPeriodEnd ?? null,
          resolution: runtime.facts.resolution ?? firstTransaction?.resolution ?? null,
          // AV09: preserve S07 facts for review without projecting any
          // reading or volume as automatically ingestible energy.
          values: runtime.facts.messageCode === 'S07' ? [] : runtime.facts.quantities.map((quantity, index) => ({
            timestamp: runtime.facts.deliveryPeriodStart,
            quantity: quantity.value,
            unit: runtime.facts.unit,
            quality: quantity.qualifier,
            sourceOrder: index,
          })),
        })

  if (runtime.facts.messageCode === 'S07') {
    meteringPreview.ok = false
    meteringPreview.issues.push({
      severity: 'error', code: 'manual_review',
      message: 'S07 kräver manuell granskning enligt AV09. Serien används inte för automatisk mätvärdesinläsning.',
    })
  }
  return {
    ...runtime,
    // A diagnostic projection cannot overrule the runtime's rejection.
    meteringPreview:
      runtime.facts.messageCode === 'E66' && runtime.validation.classification !== 'accepted'
        ? { ...meteringPreview, ok: false }
        : meteringPreview,
    previewEvaluationAt: new Date(evaluationAt).toISOString(),
  }
}
