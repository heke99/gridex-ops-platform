import { supabaseService } from '@/lib/supabase/service'

type BillingBlockerActor = { companyId: string; actorUserId: string }

type TaskOutcome = 'created' | 'reused' | 'held'

export type BillingBlockerTaskBatchResult = {
  casesCreated: number
  blockersFound: number
  failed: number
  outcomes: Array<{ itemId: string; outcome: TaskOutcome | 'failed' }>
}

class BillingBlockerCommandError extends Error {}

async function ensureBlockerTask(input: BillingBlockerActor, itemId: string): Promise<TaskOutcome> {
  const db = supabaseService as unknown as {
    rpc(
      name: 'gridex_ensure_billing_export_blocker_task_v1',
      args: { p_company_id: string; p_item_id: string; p_actor_user_id: string },
    ): PromiseLike<{ data: { itemId?: unknown; outcome?: unknown; taskCreated?: unknown } | null; error: unknown; status?: number }>
  }
  const { data, error, status } = await db.rpc('gridex_ensure_billing_export_blocker_task_v1', {
    p_company_id: input.companyId,
    p_item_id: itemId,
    p_actor_user_id: input.actorUserId,
  })
  const code = (error as { code?: string } | null)?.code
  const failureMessage = 'Faktureringsradens uppföljning kunde inte hanteras.'
  if (status === 401 || status === 403 || code === '42501' || code === '22023') {
    throw new BillingBlockerCommandError(failureMessage, { cause: error })
  }
  if (error) throw new Error(failureMessage, { cause: error })
  if (!data || data.itemId !== itemId || typeof data.taskCreated !== 'boolean'
    || (data.outcome !== 'created' && data.outcome !== 'reused' && data.outcome !== 'held')
    || data.taskCreated !== (data.outcome === 'created')) {
    throw new Error('Faktureringsradens körkvitto är ogiltigt.')
  }
  return data.outcome
}

export async function ensureBillingExportBlockerTask(input: BillingBlockerActor, itemId: string): Promise<boolean> {
  return (await ensureBlockerTask(input, itemId)) === 'created'
}

export async function createBillingExportBlockerTasks(
  input: BillingBlockerActor & { runId?: string },
): Promise<BillingBlockerTaskBatchResult> {
  const itemIds: string[] = []
  let after: string | undefined

  for (;;) {
    let query = supabaseService
      .from('billing_export_run_items')
      .select('id')
      .eq('company_id', input.companyId)
      .eq('status', 'blocked')
      .not('customer_id', 'is', null)
      .order('id')
      .limit(200)
    if (input.runId) query = query.eq('billing_export_run_id', input.runId)
    if (after) query = query.gt('id', after)
    const { data, error } = await query
    if (error) throw error
    if (!data?.length) break
    for (const item of data) {
      if (after && item.id <= after) throw new Error('Faktureringsraderna har ogiltig sortering.')
      itemIds.push(item.id)
      after = item.id
    }
  }

  let casesCreated = 0
  let failed = 0
  const outcomes: BillingBlockerTaskBatchResult['outcomes'] = []
  for (const itemId of itemIds) {
    try {
      const outcome = await ensureBlockerTask(input, itemId)
      outcomes.push({ itemId, outcome })
      if (outcome === 'created') casesCreated += 1
    } catch (error) {
      if (error instanceof BillingBlockerCommandError) throw error
      outcomes.push({ itemId, outcome: 'failed' })
      failed += 1
    }
  }
  if (input.runId && failed) {
    console.warn('Billing export blocker follow-up incomplete', {
      companyId: input.companyId,
      runId: input.runId,
      failed,
      failedItemIds: outcomes.filter(item => item.outcome === 'failed').slice(0, 20).map(item => item.itemId),
    })
  }
  return { casesCreated, blockersFound: itemIds.length, failed, outcomes }
}
