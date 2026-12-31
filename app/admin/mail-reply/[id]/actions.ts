'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { MailReplyError, mailReplyMessage, previewMailReply, queueMailReply, type ReplyDraft } from '@/lib/inbound-mail/mailReply'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { assertUserCanOperateCompany } from '@/lib/tenant/scope'

export type MailReplyState = { text: string; preview?: ReplyDraft; error?: string; done?: boolean }
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** Första knappen visar svaret. Den andra lägger exakt det visade svaret i kön. */
export async function mailReplyAction(_previous: MailReplyState, form: FormData): Promise<MailReplyState> {
  const value = (key: string) => String(form.get(key) ?? '')
  const companyId = value('company'), messageId = value('message'), text = value('text')
  const { userId } = await requireAdminActionAccess()
  if (!UUID.test(companyId) || !UUID.test(messageId)) return { text, error: mailReplyMessage('reply_message_missing') }
  if (value('step') === 'edit') return { text }
  try {
    if (await assertUserCanOperateCompany(userId, companyId) !== companyId) return { text, error: mailReplyMessage('reply_message_missing') }
    const db = await createSupabaseServerClient()
    if (value('step') !== 'send') {
      const preview = await previewMailReply(db, companyId, messageId, text)
      return preview.stop ? { text, error: mailReplyMessage(preview.stop) } : { text, preview }
    }
    await queueMailReply(db, { companyId, messageId, text, basis: value('basis') })
    revalidatePath(`/admin/mail-reply/${messageId}`)
    return { text: '', done: true }
  } catch (error) {
    return { text, error: error instanceof MailReplyError ? error.message : mailReplyMessage(undefined) }
  }
}
