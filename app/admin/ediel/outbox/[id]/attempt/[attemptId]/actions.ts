'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { readWithdrawalWatchForOutbox, recordWithdrawalFact, WithdrawalFactError } from '@/lib/ediel/sla/withdrawalWatch'
import { getOperationalCompanyScope } from '@/lib/tenant/scope'
import { stockholmDateTimeInputToUtc } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

const text = (form: FormData, key: string) => { const value = form.get(key); return typeof value === 'string' ? value.trim() : '' }

/** PROV.A27: sparar avtalsfristen eller kontakten. Originalet och utkorgen ändras inte. */
export async function recordWithdrawalFactAction(form: FormData): Promise<void> {
  const operator = await requirePlatformAdminActionAccess()
  const outboxId = text(form, 'outboxId'), attemptId = text(form, 'attemptId')
  if (!isUuid(outboxId) || !isUuid(attemptId)) throw new Error('Sändningsförsöket saknas.')
  let outcome = 'saved'
  try {
    const { companyId } = await getOperationalCompanyScope(operator.userId)
    const found = await readWithdrawalWatchForOutbox({ outboxId, companyId })
    // Bevakningen måste gälla just det visade försöket.
    if (!found?.watch.attempts.some(attempt => attempt.attemptId === attemptId && attempt.outboxId === outboxId)) throw new WithdrawalFactError('withdrawal_watch_not_found')
    const instant = (key: string) => stockholmDateTimeInputToUtc(text(form, key), text(form, 'offset') || null)
    const scope = { companyId: found.companyId, messageId: found.watch.messageId, actorUserId: operator.userId }
    if (text(form, 'kind') === 'deadline') {
      const prescribed = text(form, 'prescribed')
      if (prescribed !== 'yes' && prescribed !== 'no') throw new WithdrawalFactError('withdrawal_watch_facts_invalid')
      await recordWithdrawalFact({ ...scope, kind: 'deadline', facts: { expiresAt: instant('expiresAt'), agreementReference: text(form, 'agreementReference'), prescribed: prescribed === 'yes' } })
    } else {
      const result = text(form, 'outcome')
      if (result !== 'received' && result !== 'missing' && result !== 'unknown') throw new WithdrawalFactError('withdrawal_watch_facts_invalid')
      await recordWithdrawalFact({ ...scope, kind: 'contact', facts: {
        contactedAt: instant('contactedAt'), counterpartyContact: text(form, 'counterpartyContact'), reference: text(form, 'reference'), outcome: result,
        ...(result === 'received' ? { reportedReceivedAt: instant('reportedReceivedAt') } : {}),
      } })
    }
  } catch (error) {
    if (!(error instanceof WithdrawalFactError)) console.error('[ediel-withdrawal-watch] fact not saved', { outboxId, error: error instanceof Error ? error.message : 'unknown' })
    outcome = error instanceof WithdrawalFactError ? error.code : 'withdrawal_watch_facts_invalid'
  }
  const path = `/admin/ediel/outbox/${outboxId}/attempt/${attemptId}`
  revalidatePath(path)
  redirect(`${path}?status=${outcome === 'saved' ? 'ok' : 'error'}&message=${outcome}`)
}
