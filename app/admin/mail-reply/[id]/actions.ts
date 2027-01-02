'use server'
import { adminProblem } from '@/lib/admin/adminProblem'

import { revalidatePath } from 'next/cache'
import { canOpenCustomerDetail } from '@/lib/admin/accessModel'
import { searchReplyPoints } from '@/lib/customers/answerPointSearch'
import { isPlatformAdminContext, requireAdminActionAccess } from '@/lib/admin/guards'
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

export type PointSearchResult = { labels: string[]; message: string }

export async function searchMailPoints(companyId: string, messageId: string, _previous: PointSearchResult, form: FormData): Promise<PointSearchResult> {
  const admin = await requireAdminActionAccess()
  const denied = { labels: [], message: 'Det går inte att söka från det här mejlet. Kontrollera att du har valt rätt bolag och får svara på mejlet.' }
  if (typeof companyId !== 'string' || typeof messageId !== 'string' || !UUID.test(companyId) || !UUID.test(messageId)) return denied
  const query = String(form.get('query') ?? '').trim()
  if (query.length < 2 || query.length > 120) return { labels: [], message: 'Skriv minst två och högst 120 tecken.' }
  try {
    if (await assertUserCanOperateCompany(admin.userId, companyId) !== companyId) return denied
    const db = await createSupabaseServerClient()
    const preview = await previewMailReply(db, companyId, messageId, '')
    if (preview.stop !== 'reply_text_missing') return denied
    const isPlatformAdmin = isPlatformAdminContext(admin)
    const groups = await searchReplyPoints(db, { companyId, companyName: '' }, {
      isPlatformAdmin, canReadCustomer: isPlatformAdmin || canOpenCustomerDetail(admin.permissions),
    }, query)
    const labels = groups.flatMap(({ company, options }) => options.map(option =>
      company.id === companyId ? option.label : company.name + ' · ' + option.label))
    const none = isPlatformAdmin ? 'Ingen träff i något bolag. Kontrollera numret och sök igen.' : 'Ingen träff hos er. Kontrollera numret och sök igen.'
    const more = labels.length > 25 || groups.some(group => group.more)
    return { labels: labels.slice(0, 25), message: !labels.length ? none : more ? 'Fler träffar finns. Skriv mer för att hitta rätt.' : 'Sökningen är klar.' }
  } catch {
    return { labels: [], message: adminProblem('GX-MAIL-REPLY-D123', 'Sökningen kunde inte göras. Försök igen.') }
  }
}
