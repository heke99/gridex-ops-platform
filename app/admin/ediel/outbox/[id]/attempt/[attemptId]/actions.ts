'use server'

import { revalidatePath } from 'next/cache'
import { redirect, unstable_rethrow } from 'next/navigation'
import { requeueEdielOutboundAction } from '@/app/admin/platform/go-live/edielGateActions'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { isRequeued, requeueRefusal, type RequeueCode } from '@/lib/ediel/outbox/requeueReadiness'
import { decideContrlAfterResend, type ContrlDecisionCode } from '@/lib/ediel/outbox/contrlAfterResend'
import { CONTACT_CHANNELS, readResendContactForOutbox, readWithdrawalWatchForOutbox, recordWithdrawalFact, saveCounterpartyFact, WithdrawalFactError, type WithdrawalContact } from '@/lib/ediel/sla/withdrawalWatch'
import { getOperationalCompanyScope } from '@/lib/tenant/scope'
import { stockholmDateTimeInputToUtc } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

const text = (form: FormData, key: string) => { const value = form.get(key); return typeof value === 'string' ? value.trim() : '' }

/** Kontakten: när, hur, med vem och vad som bekräftades. Ett obesvarat val stoppas här och i databasen. */
function contactFacts(form: FormData, instant: (key: string) => string): WithdrawalContact {
  const outcome = text(form, 'outcome'), channel = CONTACT_CHANNELS.find(value => value === text(form, 'channel'))
  if ((outcome !== 'received' && outcome !== 'missing' && outcome !== 'unknown') || !channel) throw new WithdrawalFactError('withdrawal_watch_facts_invalid')
  return {
    contactedAt: instant('contactedAt'), channel, counterpartyContact: text(form, 'counterpartyContact'), reference: text(form, 'reference'), outcome,
    confirmation: text(form, 'confirmation'),
    ...(text(form, 'resendAgreed') === 'yes' ? { resendAgreed: true } : {}),
    ...(outcome === 'received' ? { reportedReceivedAt: instant('reportedReceivedAt') } : {}),
  }
}

/** PROV.A27: sparar avtalsfristen eller kontakten. Originalet och utkorgen ändras inte. */
export async function recordWithdrawalFactAction(form: FormData): Promise<void> {
  const operator = await requirePlatformAdminActionAccess()
  const outboxId = text(form, 'outboxId'), attemptId = text(form, 'attemptId')
  if (!isUuid(outboxId) || !isUuid(attemptId)) throw new Error('Sändningsförsöket saknas.')
  let outcome = 'saved'
  try {
    const { companyId } = await getOperationalCompanyScope(operator.userId)
    const instant = (key: string) => stockholmDateTimeInputToUtc(text(form, key), text(form, 'offset') || null)
    const found = await readWithdrawalWatchForOutbox({ outboxId, companyId })
    // Bevakningen måste gälla just det visade försöket.
    const watched = found?.watch.attempts.some(attempt => attempt.attemptId === attemptId && attempt.outboxId === outboxId) ? found : null
    // NY.03: en CONTRL, eller en rad med ett tidigare osäkert försök, har ingen bevakning för det visade försöket.
    const resend = watched || text(form, 'kind') !== 'contact' ? null : await readResendContactForOutbox({ outboxId, companyId })
    if (resend && resend.attemptId === attemptId) {
      await saveCounterpartyFact({ companyId: resend.companyId, messageId: resend.messageId, actorUserId: operator.userId, kind: 'contact', facts: contactFacts(form, instant) })
      outcome = 'contact_saved'
    } else {
      if (!watched) throw new WithdrawalFactError('withdrawal_watch_not_found')
      const scope = { companyId: watched.companyId, messageId: watched.watch.messageId, actorUserId: operator.userId }
      if (text(form, 'kind') === 'deadline') {
        const prescribed = text(form, 'prescribed')
        if (prescribed !== 'yes' && prescribed !== 'no') throw new WithdrawalFactError('withdrawal_watch_facts_invalid')
        await recordWithdrawalFact({ ...scope, kind: 'deadline', facts: { expiresAt: instant('expiresAt'), agreementReference: text(form, 'agreementReference'), prescribed: prescribed === 'yes' } })
      } else {
        await recordWithdrawalFact({ ...scope, kind: 'contact', facts: contactFacts(form, instant) })
      }
    }
  } catch (error) {
    if (!(error instanceof WithdrawalFactError)) console.error('[ediel-withdrawal-watch] fact not saved', { outboxId, error: error instanceof Error ? error.message : 'unknown' })
    outcome = error instanceof WithdrawalFactError ? error.code : 'withdrawal_watch_facts_invalid'
  }
  const path = `/admin/ediel/outbox/${outboxId}/attempt/${attemptId}`
  revalidatePath(path)
  redirect(`${path}?status=${outcome === 'saved' || outcome === 'contact_saved' ? 'ok' : 'error'}&message=${outcome}`)
}

/** NY.03: en person avgör en nekande CONTRL som kom efter att samma fil hade sänts igen. */
export async function decideContrlAfterResendAction(form: FormData): Promise<void> {
  const operator = await requirePlatformAdminActionAccess()
  const outboxId = text(form, 'outboxId'), attemptId = text(form, 'attemptId'), ackMessageId = text(form, 'ackMessageId'), outcome = text(form, 'decision')
  if (!isUuid(outboxId) || !isUuid(attemptId) || !isUuid(ackMessageId)) throw new Error('Sändningsförsöket saknas.')
  const { companyId } = await getOperationalCompanyScope(operator.userId)
  let result: ContrlDecisionCode = 'ediel_contrl_decision_invalid'
  if (!companyId || operator.companyId !== companyId) result = 'ediel_contrl_decision_forbidden'
  else if (outcome === 'first_received' || outcome === 'rejected') {
    try {
      result = await decideContrlAfterResend({ companyId, ackMessageId, actorUserId: operator.userId, outcome, note: text(form, 'note') })
    } catch (error) {
      unstable_rethrow(error)
      result = 'ediel_contrl_decision_failed'
      console.error('[ediel-contrl-after-resend] not confirmed', { ackMessageId, error: error instanceof Error ? error.message : 'unknown' })
    }
  }
  const path = `/admin/ediel/outbox/${outboxId}/attempt/${attemptId}`
  revalidatePath(path)
  revalidatePath('/admin/operations/tasks')
  redirect(`${path}?status=${result === 'contrl_first_received' || result === 'contrl_rejected' ? 'ok' : 'error'}&message=${result}#nekande-svar`)
}

/** NY.03: köar om det osäkra meddelandet med den befintliga omsändningsåtgärden och visar serverns svar. */
export async function requeueAttemptAction(form: FormData): Promise<void> {
  const operator = await requirePlatformAdminActionAccess()
  const outboxId = text(form, 'outboxId'), attemptId = text(form, 'attemptId')
  if (!isUuid(outboxId) || !isUuid(attemptId)) throw new Error('Sändningsförsöket saknas.')
  const { companyId } = await getOperationalCompanyScope(operator.userId)
  let outcome: RequeueCode = 'requeued'
  if (!companyId || operator.companyId !== companyId) outcome = 'ediel_requeue_wrong_company'
  else {
    const request = new FormData()
    request.set('company_id', companyId); request.set('outbox_id', outboxId); request.set('reason', text(form, 'reason'))
    try {
      outcome = await requeueEdielOutboundAction(request)
    } catch (error) {
      unstable_rethrow(error)
      outcome = requeueRefusal(error)
      if (outcome === 'ediel_requeue_failed') console.error('[ediel-requeue] not confirmed', { outboxId, error: (error as { message?: string } | null)?.message ?? 'unknown' })
    }
  }
  const path = `/admin/ediel/outbox/${outboxId}/attempt/${attemptId}`
  revalidatePath(path)
  revalidatePath('/admin/ediel/outbox')
  redirect(`${path}?status=${isRequeued(outcome) ? 'ok' : 'error'}&message=${outcome}#omsandning`)
}
