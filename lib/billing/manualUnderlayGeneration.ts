import { randomUUID } from 'node:crypto'
import { stockholmMonthBounds } from '@/lib/time/stockholm'
import { addDays } from './underlayIntervals'
import { UnderlaySnapshotError } from './underlayStoreIssues'
import { assertPlatformSchemaReady } from '@/lib/platform/schemaReadiness'
import { supabaseService } from '@/lib/supabase/service'
import { isUuid } from '@/lib/validation/uuid'
import { assertBillingPeriodOpen } from './invoiceReadiness'
import { generateBillingUnderlaysForMonth, loadSupplyPeriods } from './underlayEngine'
import { parseUnderlayGenerationResult } from './underlayGenerationResult'
import { storeUnderlayGenerationReceipt, type UnderlayGenerationIntent } from './underlayGenerationReceipt'

type Input = {
  companyId: string
  createdBy: string
  billingMonth: string
  intentKey?: string
  continueInParts?: boolean
}
type Work = { key: string; point: string }
type RunRpc = {
  rpc(
    name: 'gridex_manual_underlay_run_v1',
    args: Record<string, unknown>,
  ): PromiseLike<{ data: { pending?: Work[]; receipt?: unknown } | null; error: unknown }>
}

async function runState(intent: UnderlayGenerationIntent, finish: boolean) {
  const { data, error } = await (supabaseService as unknown as RunRpc).rpc('gridex_manual_underlay_run_v1', {
    p_company_id: intent.companyId,
    p_actor_user_id: intent.actorUserId,
    p_intent_key: intent.key,
    p_scope: { billingMonth: intent.billingMonth, ...intent.scope },
    p_finish: finish,
  })
  if (error) throw error
  if (data?.receipt) return { receipt: parseUnderlayGenerationResult(data.receipt, intent) }
  if (
    finish ||
    !Array.isArray(data?.pending) ||
    data.pending.some(
      (part) =>
        !isUuid(part?.point) ||
        typeof part.key !== 'string' ||
        !part.key.startsWith('meter:') ||
        !isUuid(part.key.slice(6)),
    )
  ) {
    throw new Error('billing_underlay_intent_receipt_invalid')
  }
  return { pending: data.pending }
}

/** Each scoped receipt commits with its underlays. A retry asks the database
 * which points remain, including after a lost reply. Only the final receipt
 * represents a completed company run. Automation uses its own lease path. */
export async function generateManualUnderlaysForCompany(input: Input) {
  const started = performance.now()
  await assertPlatformSchemaReady()
  const { companyId, billingMonth, createdBy } = input
  await assertBillingPeriodOpen({ companyId, billingMonth })
  if (!input.intentKey) {
    // Older single-point callers can still prepare a history request. Multiple
    // supplies must never use the old company-wide write, even without a key.
    const bounds = stockholmMonthBounds(billingMonth)
    const periods = await loadSupplyPeriods(companyId, bounds.start.slice(0, 10), addDays(bounds.endDateExclusive, -1))
    if (new Set(periods.map((row) => row.metering_point_id)).size <= 1) return generateBillingUnderlaysForMonth(input)
  }
  const intent: UnderlayGenerationIntent = {
    key: input.intentKey ?? randomUUID(),
    companyId,
    billingMonth,
    actorUserId: createdBy,
    scope: { customerId: null, meteringPointId: null },
  }
  const { receipt, pending } = await runState(intent, false)
  if (receipt) return receipt
  for (const [index, { key, point }] of pending.entries()) {
    // Leave headroom for the API timeout. Only the opted-in, durable-key
    // client may continue in another request, and only after actual progress.
    if (
      input.intentKey &&
      input.continueInParts &&
      index > 0 &&
      (index >= 25 || performance.now() - started >= 180_000)
    ) {
      return { pending: pending.length - index }
    }
    try {
      await generateBillingUnderlaysForMonth({
        companyId,
        billingMonth,
        createdBy,
        intentKey: key,
        meteringPointId: point,
      })
    } catch (error) {
      // Unknown outcomes, failed reads and shared failures must surface.
      if (!(error instanceof UnderlaySnapshotError)) throw error
      const message = 'Kontrollera avtalets låsta prisuppgifter. Inget underlag har skapats.'
      await storeUnderlayGenerationReceipt(
        { ...intent, key, scope: { customerId: null, meteringPointId: point } },
        {
          sourceRows: error.sourceRows,
          commands: [],
          commandResults: [],
          after: [],
          before: [
            {
              underlayId: null,
              status: 'needs_review',
              sourceTable: 'normalized_metering_values',
              sourceRows: error.sourceRows,
              warnings: [message],
              heldPoint: { meteringPointId: point, message },
            },
          ],
        },
      )
    }
  }
  await assertBillingPeriodOpen({ companyId, billingMonth })
  const final = await runState(intent, true)
  if (!final.receipt) throw new Error('billing_underlay_intent_receipt_invalid')
  return final.receipt
}
