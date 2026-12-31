import type { createSupabaseServerClient } from '@/lib/supabase/server'

type Session = Awaited<ReturnType<typeof createSupabaseServerClient>>
export type SentReply = { id: string; at: string; status: string; sentAt: string | null; text?: string | null; to?: string; by?: string | null }
export type ReplyDraft = {
  stop?: string; gridOwnerId?: string; to?: string; otherSender?: boolean; from?: string; fromName?: string; shared?: boolean; mailboxChanged?: boolean
  subject?: string; text?: string; basis?: string; replies: SentReply[]
}
export type CustomerMail = { id: string; subject: string | null; receivedAt: string; canReply: boolean; replies: SentReply[] }

const TEXTS: Record<string, string> = {
  reply_forbidden: 'Bolagets ägare och superadmin får svara. Du kan läsa mejlet.',
  reply_message_missing: 'Mejlet finns inte i bolaget, eller så får du inte läsa det.',
  reply_case_missing: 'Mejlet är inte kopplat till ett ärende. Koppla det först, sedan kan du svara.',
  reply_not_grid_owner: 'Mejlet hör till ett ärende med en annan elhandlare. Här kan du bara svara nätägare.',
  reply_case_closed: 'Ärendet är avslutat. Det går inte att svara här.',
  reply_test_company: 'Bolaget är inte i skarp drift. Inget mejl skickas.',
  reply_contact_missing: 'Nätägarens godkända mejladress saknas. Lägg in och kontrollera adressen, sedan kan du svara.',
  reply_mailbox_missing: 'Brevlådan som mejlet kom till används inte längre, och bolaget har ingen egen kontrollerad brevlåda.',
  reply_thread_missing: 'Mejlet saknar uppgiften som håller ihop tråden. Svara från den vanliga brevlådan.',
  reply_text_missing: 'Skriv ett svar.',
  reply_text_too_long: 'Svaret är för långt. Skriv högst 5 000 tecken.',
  reply_changed: 'Något har ändrats sedan du såg svaret. Läs igenom det en gång till och skicka sedan.',
}
export class MailReplyError extends Error {}
export const mailReplyMessage = (code: string | undefined) => TEXTS[code ?? ''] ?? 'Det gick inte att lägga svaret i kön. Inget har skickats. Försök igen.'

export function replyStatusText(status: string) {
  if (status === 'sent') return 'Skickat'
  if (status === 'queued' || status === 'sending') return 'Väntar på att skickas'
  if (status === 'delivery_uncertain') return 'Oklart om det kom fram. Kontrollera innan du svarar igen.'
  if (status === 'blocked_tenant_state') return 'Stoppat och inte skickat. Det kan behöva godkännas först.'
  return 'Gick inte att skicka'
}

/** Alltid med användarens egen inloggning. Databasen prövar bolag, person och kundskydd. */
function call<T>(db: Session, name: string, args: Record<string, unknown>) {
  return (db.rpc as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: T | null; error: { message?: string } | null }>).call(db, name, args)
}

export async function previewMailReply(db: Session, companyId: string, messageId: string, text: string): Promise<ReplyDraft> {
  const { data, error } = await call<ReplyDraft>(db, 'gridex_preview_mail_reply_v1', { p_company: companyId, p_message: messageId, p_text: text })
  if (error || !data) throw new MailReplyError(mailReplyMessage(error?.message))
  return data
}

export async function queueMailReply(db: Session, input: { companyId: string; messageId: string; text: string; basis: string }): Promise<string> {
  const { data, error } = await call<string>(db, 'gridex_queue_mail_reply_v1', { p_company: input.companyId, p_message: input.messageId, p_text: input.text, p_basis: input.basis })
  if (error || !data) throw new MailReplyError(mailReplyMessage(error?.message))
  return data
}

/** null betyder att listan inte kunde läsas. Det ska synas, inte se ut som att mejl saknas. */
export async function readCustomerMail(db: Session, companyId: string, customerId: string): Promise<CustomerMail[] | null> {
  const { data, error } = await call<CustomerMail[]>(db, 'gridex_customer_mail_thread_v1', { p_company: companyId, p_customer: customerId })
  return error || !Array.isArray(data) ? null : data
}
