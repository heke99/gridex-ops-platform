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

  if (outboxKind === 'manual') {
    // AVT-084: the manual re-queue needs a documented provider check, an
    // explicit decision and a reason. They are written onto the outbox row
    // together with the actor before the row is released, and a failing
    // audit log is reported instead of swallowed.
    const checkResult = String(formData.get('check_result') ?? '').trim()
    const decision = String(formData.get('decision') ?? '').trim()
    const reason = String(formData.get('reason') ?? '').trim()
    const manual = await requeueUncertainManualEmail({ outboxId, companyId, actorUserId: userId, checkResult, decision, reason })
    if (!manual.ok) throw new Error(manual.error)
    try {
      await logAdminActionAndUsage({
        actorUserId: userId,
        companyId,
        entityType: 'manual_email_outbox',
        entityId: outboxId,
        action: 'email_delivery_uncertain_requeued',
        label: 'Osäker leverans köades om efter granskning',
        source: 'system_health',
        metadata: { check_result: checkResult, decision, reason },
      })
    } catch (logError) {
      revalidatePath('/admin/system-health')
      throw new Error(`Utskicket köades om och beslutet sparades på köposten, men adminloggen kunde inte skrivas: ${logError instanceof Error ? logError.message : String(logError)}`)
    }
    revalidatePath('/admin/system-health')
    return
  }

  const result = await requeueUncertainTenantEmail({ outboxId, companyId, actorUserId: userId, reviewedWithdrawalAttemptId })

  if (!result.ok) throw new Error(result.error)

  await logAdminActionAndUsage({
    actorUserId: userId,
    entityType: 'tenant_email_outbox',
    entityId: outboxId,
    action: 'email_delivery_uncertain_requeued',
    label: 'Osäker leverans köades om efter granskning',
    source: 'system_health',
  }).catch(() => undefined)

  revalidatePath('/admin/system-health')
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
