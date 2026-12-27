'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { HeldPackagingContrlError, releaseHeldPackagingContrl } from '@/lib/ediel/ack/heldPackagingContrl'
import { resolveWrongRecipientNotice } from '@/lib/ediel/operations/unattributedNotices'
import { decideStuckE66 } from '@/lib/ediel/operations/stuckE66'
import { isUuid } from '@/lib/validation/uuid'

const text = (form: FormData, key: string) => { const value = form.get(key); return typeof value === 'string' ? value.trim() : '' }

/** PROV.A14: köar den visade planens CONTRL. Databasen prövar dessutom att beslutsfattaren är
 * aktiv medlem med skrivrätt i bolaget som äger den tekniska mottagaradressen. */
export async function releaseHeldPackagingContrlAction(form: FormData): Promise<void> {
  const operator = await requirePlatformAdminActionAccess()
  const inboundEmailMessageId = text(form, 'inboundEmailMessageId'), expectedPlanSha256 = text(form, 'planSha256')
  if (!isUuid(inboundEmailMessageId) || !/^[0-9a-f]{64}$/.test(expectedPlanSha256)) throw new Error('Det hållna utbytet saknas.')
  let outcome: string, ok = false
  try {
    const released = await releaseHeldPackagingContrl({ inboundEmailMessageId, expectedPlanSha256, decisionNote: text(form, 'decisionNote'), actorUserId: operator.userId })
    outcome = released.result
    ok = true
  } catch (error) {
    outcome = error instanceof HeldPackagingContrlError ? error.code : 'packaging_release_failed'
    const cause = error instanceof HeldPackagingContrlError ? error.cause : error
    const detail = cause && typeof cause === 'object' && 'message' in cause && typeof cause.message === 'string' ? cause.message.slice(0, 300) : null
    console.error('[ediel-held-packaging] release stopped', { inboundEmailMessageId, code: outcome, detail })
  }
  revalidatePath('/admin/ediel/unresolved')
  revalidatePath('/admin/ediel/outbox')
  redirect(`/admin/ediel/unresolved?status=${ok ? 'ok' : 'error'}&message=${outcome}#hallna-utbyten`)
}

/** SV.11, IN.09: handläggaren har underrättat avsändaren om att meddelandet kom fel. */
export async function resolveWrongRecipientNoticeAction(form: FormData): Promise<void> {
  const operator = await requirePlatformAdminActionAccess()
  const id = text(form, 'id')
  if (!isUuid(id)) throw new Error('Uppgiften saknas.')
  await resolveWrongRecipientNotice({ id, actorUserId: operator.userId })
  revalidatePath('/admin/ediel/unresolved')
}

/** Pröva om eller avsluta en stannad mätvärdesfil i det valda bolaget. Databasen prövar behörigheten igen. */
export async function decideStuckE66Action(form: FormData): Promise<void> {
  const { userId, companyId } = await requirePlatformAdminActionAccess()
  const outcome = companyId && companyId === text(form, 'companyId')
    ? await decideStuckE66({ companyId, actorUserId: userId, sourceId: text(form, 'sourceId'),
      transactionId: text(form, 'transactionId') || null, decision: text(form, 'decision'), note: text(form, 'note'), code: text(form, 'code') })
    : 'invalid'
  revalidatePath('/admin/ediel/unresolved')
  redirect(`/admin/ediel/unresolved?e66=${outcome}#stannade`)
}
