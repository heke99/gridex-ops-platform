'use server'

import { revalidatePath } from 'next/cache'
import { unstable_rethrow } from 'next/navigation'
import { requeueEdielOutboundAction } from '@/app/admin/platform/go-live/edielGateActions'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { isRequeued, requeueRefusal, requeueText, type RequeueCode } from '@/lib/ediel/outbox/requeueReadiness'
import { getOperationalCompanyScope } from '@/lib/tenant/scope'
import { isUuid } from '@/lib/validation/uuid'

export type RequeueOutcome = { ok: boolean; message: string }

/** NY.03: köar om en rad som inte har sänts. Samma behörighet och samma prövning i databasen som formuläret på
 * bolagets sida, men raden är redan vald. Svaret visas bredvid knappen. */
export async function requeueOutboxRowAction(_previous: RequeueOutcome | null, form: FormData): Promise<RequeueOutcome> {
  const operator = await requirePlatformAdminActionAccess()
  const outboxId = form.get('outboxId'), reason = form.get('reason')
  const { companyId } = await getOperationalCompanyScope(operator.userId)
  let outcome: RequeueCode = 'requeued'
  if (typeof outboxId !== 'string' || !isUuid(outboxId)) outcome = 'ediel_requeue_outbox_not_found'
  else if (!companyId || operator.companyId !== companyId) outcome = 'ediel_requeue_wrong_company'
  else {
    const request = new FormData()
    request.set('company_id', companyId); request.set('outbox_id', outboxId); request.set('reason', typeof reason === 'string' ? reason : '')
    try {
      outcome = await requeueEdielOutboundAction(request)
    } catch (error) {
      unstable_rethrow(error)
      outcome = requeueRefusal(error)
      if (outcome === 'ediel_requeue_failed') console.error('[ediel-requeue] not confirmed', { outboxId, error: (error as { message?: string } | null)?.message ?? 'unknown' })
    }
  }
  revalidatePath('/admin/ediel/outbox')
  revalidatePath('/admin/operations/tasks')
  return { ok: isRequeued(outcome), message: requeueText(outcome) }
}
