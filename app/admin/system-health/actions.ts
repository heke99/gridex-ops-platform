'use server'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { logAdminActionAndUsage } from '@/lib/audit/actionLogger'
import { requeueUncertainTenantEmail } from '@/lib/email/emailOutbox'
import { requeueUncertainManualEmail } from '@/lib/email/manualEmailOutbox'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { reconcileWithdrawalAcceptanceForAdmin } from '@/lib/email/withdrawalAcceptanceForAdmin'

async function actorUserId(): Promise<string> {
  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')
  return user.id
}

// Platform-operator recovery for delivery_uncertain e-mails: after reviewing
// the transport log, the row is requeued for the ordinary outbox worker. The
// provider idempotency key on the row deduplicates a send that actually went
// out during the interrupted attempt.
export async function requeueUncertainEmailAction(formData: FormData): Promise<void> {
  await requirePlatformAdminActionAccess()
  const userId = await actorUserId()

  const outboxId = String(formData.get('outbox_id') ?? '').trim()
  const outboxKind = String(formData.get('outbox_kind') ?? '').trim()
  const companyId = String(formData.get('company_id') ?? '').trim()
  const reviewedWithdrawalAttemptId = String(formData.get('reviewed_withdrawal_attempt_id') ?? '').trim() || null
  if (!outboxId) throw new Error('outbox_id saknas')
  if (!companyId) throw new Error('company_id saknas')
  if (outboxKind !== 'tenant' && outboxKind !== 'manual') throw new Error('Okänd outbox-typ.')

  // A pre-migration row has no attempt ID until its first update. Require
  // its explicit marker from the new form. Missing input is never approval.
  const reviewed = String(formData.get('reviewed_email_attempt_id') ?? '').trim()
  const reviewedEmailAttemptId = reviewed === `${outboxKind}:${companyId}:${outboxId}` ? null : reviewed
  if ((outboxKind === 'manual' || !reviewedWithdrawalAttemptId) && reviewedEmailAttemptId !== null &&
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(reviewedEmailAttemptId)) {
    throw new Error('Ladda om och granska det aktuella transportförsöket före omsändning.')
  }

  const result =
    outboxKind === 'tenant'
      ? await requeueUncertainTenantEmail({ outboxId, companyId, actorUserId: userId, reviewedWithdrawalAttemptId, reviewedEmailAttemptId })
      : await requeueUncertainManualEmail({ outboxId, companyId, actorUserId: userId, reviewedEmailAttemptId })

  if (!result.ok) throw new Error(result.error)

  const logged = await logAdminActionAndUsage({
    actorUserId: userId,
    entityType: outboxKind === 'tenant' ? 'tenant_email_outbox' : 'manual_email_outbox',
    entityId: outboxId,
    action: 'email_delivery_uncertain_requeued',
    label: 'Osäker leverans köades om efter granskning',
    source: 'system_health',
  }).then(() => true, (error: unknown) => {
    console.error('[system-health] granskningen kunde inte loggas', { outboxId, error })
    return false
  })

  revalidatePath('/admin/system-health')
  // Själva mejlraden visar ändå vem som granskade och när (delivery_reviewed_by).
  if (!logged) throw new Error('Mejlet är köat igen, men loggningen misslyckades. Skicka det inte en gång till. Meddela driften.')
}

export async function reconcileWithdrawalEmailAcceptanceAction(formData: FormData): Promise<void> {
  const data = await reconcileWithdrawalAcceptanceForAdmin({
    companyId: String(formData.get('company_id') ?? '').trim(),
    outboxId: String(formData.get('outbox_id') ?? '').trim(),
    acceptanceToken: String(formData.get('acceptance_token') ?? '').trim(),
    reviewedAttemptId: String(formData.get('reviewed_withdrawal_attempt_id') ?? '').trim(),
  })
  if (data === 'projected' || data === 'existing') {
    revalidatePath('/admin/system-health')
    return
  }
  if (data === 'review_changed') throw new Error('Transportunderlaget har ändrats. Uppdatera sidan och granska posten igen.')
  throw new Error('Leverantörskvittot kräver fortsatt manuell avstämning.')
}
