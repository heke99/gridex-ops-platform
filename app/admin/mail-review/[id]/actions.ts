'use server'
import { adminProblem } from '@/lib/admin/adminProblem'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { traceApiError } from '@/lib/http/apiError'
import { linkMailAttachmentCustomer } from '@/lib/customers/mailAttachmentCustomer'
import { decideMailAttachment } from '@/lib/inbound-mail/mailAttachmentDecisions'

export type AttachmentDecisionResult = { ok: boolean; message: string }

const REFUSALS: Record<string, string> = {
  mail_attachment_decision_forbidden: 'Endast plattformens granskare kan besluta om bilagor.',
  mail_attachment_message_not_found: 'Mejlet finns inte längre.',
  mail_attachment_message_owned_by_company: 'Hela mejlet tillhör redan ett bolag. Bilagan kan inte tilldelas separat.',
  mail_attachment_part_not_unique: 'Bilagan kan inte pekas ut entydigt i mejlet.',
  mail_attachment_original_incomplete: 'Originalfilen är inte komplett. Komplettera den innan du beslutar.',
  mail_attachment_content_changed: 'Bilagan har ändrats sedan sidan öppnades. Ladda om sidan och granska den igen.',
  mail_attachment_company_not_available: 'Bolaget är inte aktivt. Välj ett annat bolag.',
  mail_attachment_decision_changed: 'Någon annan har beslutat om bilagan. Ladda om sidan och granska beslutet.',
}
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i

/** One decision for one attachment. An empty company keeps the attachment in platform custody. */
export async function decideMailAttachmentAction(_previous: AttachmentDecisionResult | null, form: FormData): Promise<AttachmentDecisionResult> {
  const guard = await requirePlatformAdminActionAccess()
  const text = (name: string) => String(form.get(name) ?? '').trim()
  const messageId = text('message_id'), part = text('mime_part'), sha256 = text('sha256'), choice = text('company'), reason = text('reason'), expected = text('expected_decision_id')
  if (!uuid.test(messageId) || !/^\d{1,5}$/.test(part) || !/^[a-f\d]{64}$/.test(sha256) || (expected && !uuid.test(expected))) return { ok: false, message: 'Ogiltig bilagereferens. Ladda om sidan.' }
  if (choice !== 'central' && !uuid.test(choice)) return { ok: false, message: 'Välj ett bolag eller att bilagan hålls centralt.' }
  if (reason.length < 3 || reason.length > 500) return { ok: false, message: 'Skriv vad beslutet bygger på (3–500 tecken).' }
  try {
    await decideMailAttachment({ actorUserId: guard.userId, messageId, mimePart: Number(part), sha256,
      companyId: choice === 'central' ? null : choice.toLowerCase(), reason, expectedDecisionId: expected || null })
  } catch (error) {
    const known = REFUSALS[(error as { message?: string })?.message ?? '']
    if (!known) traceApiError('mail_attachment_decision', error)
    return { ok: false, message: known ?? adminProblem('GX-MAIL-REVIEW-D124', 'Beslutet kunde inte sparas. Försök igen.', 'verify') }
  }
  revalidatePath(`/admin/mail-review/${messageId}`)
  return { ok: true, message: choice === 'central' ? 'Bilagan hålls centralt.' : 'Bilagan är tilldelad bolaget.' }
}

/** The reviewer who assigned the attachment says which customer it concerns. The database checks both. */
export async function linkReviewedAttachmentCustomerAction(_previous: AttachmentDecisionResult | null, form: FormData): Promise<AttachmentDecisionResult> {
  const guard = await requirePlatformAdminActionAccess()
  const decisionId = String(form.get('decision_id') ?? '').trim(), customerNumber = String(form.get('customer_number') ?? '').trim()
  if (!uuid.test(decisionId) || !customerNumber) return { ok: false, message: 'Ange kundnumret.' }
  const result = await linkMailAttachmentCustomer({ actorUserId: guard.userId, decisionId, customerNumber })
  revalidatePath('/admin/mail-review/[id]', 'page')
  return result
}
