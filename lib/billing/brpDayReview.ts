import { isSharedBillingFailure, leaveBillingReview } from './monthlyReview'
import { supabaseService } from '@/lib/supabase/service'
import type { UnderlayGenerationRow } from './underlayGenerationResult'

// G2-BRP-ANSVAR. Journalför avstämningen på månadskörningen. En osäker
// tilldelning ingår aldrig i antalet avstämda dygn och ändrar inget pris.
export async function reviewBrpDays(companyId: string, runId: string, token: string, rows: UnderlayGenerationRow[]) {
  const ids = new Set(rows.flatMap(r => r.status === 'ready_for_pricing' && r.underlayId ? [r.underlayId] : []))
  const receipts: Record<string, unknown>[] = []
  const missingReviewTasks: string[] = []
  let blocked = 0
  for (const underlayId of ids) {
    try {
      const { data, error } = await supabaseService.rpc('gridex_reconcile_brp_days_v1' as never, {
        p_company_id: companyId, p_run_id: runId, p_lock_token: token, p_underlay_id: underlayId,
      } as never)
      if (error) throw error
      // Exempelvis inmatning ingår inte i avstämningen av uttag.
      if (data === null) continue
      const result = data as unknown as Record<string, unknown>
      const { heldDays, settledDays, days } = result
      if (result.underlayId !== underlayId || typeof heldDays !== 'number' || typeof settledDays !== 'number'
        || !Number.isSafeInteger(heldDays) || heldDays < 0 || !Number.isSafeInteger(settledDays) || settledDays < 0
        || !Array.isArray(days) || !days.length || days.length !== heldDays + settledDays) {
        throw Error('brp_reconciliation_receipt')
      }
      receipts.push({ underlayId, heldDays, settledDays, days })
      blocked += heldDays
    } catch (error) {
      if (isSharedBillingFailure(error) || (error instanceof Error && error.message === 'brp_reconciliation_receipt')) throw error
      receipts.push({ underlayId, reviewRequired: true })
      blocked++
      try {
        await leaveBillingReview(companyId, { table: 'billing_underlays', id: underlayId },
          `Kontrollera balansansvaret för fakturaunderlag ${underlayId}. Dygnsavstämningen kunde inte slutföras.`)
      } catch {
        // This review already has a per-underlay receipt in the monthly journal.
        missingReviewTasks.push(underlayId)
      }
    }
  }
  return { receipts, blocked, missingReviewTasks }
}
