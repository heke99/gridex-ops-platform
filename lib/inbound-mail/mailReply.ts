import type { createSupabaseServerClient } from '@/lib/supabase/server'

type Session = Awaited<ReturnType<typeof createSupabaseServerClient>>
export type SentReply = { id: string; at: string; status: string; sentAt: string | null; text?: string | null; to?: string; by?: string | null }
export type ReplyDraft = {
  stop?: string; gridOwnerId?: string; to?: string; otherSender?: boolean; from?: string; fromName?: string; shared?: boolean; mailboxChanged?: boolean
  subject?: string; text?: string; basis?: string; replies: SentReply[]
}
export type CustomerMail = { id: string; subject: string | null; receivedAt: string; canReply: boolean; replies: SentReply[] }

const TEXTS: Record<string, string> = {
  reply_forbidden: 'Du kan läsa mejlet. Be bolagets ägare svara eller kontakta Gridex för hjälp.',
  reply_message_missing: 'Mejlet saknas eller så får du inte läsa det. Kontrollera att du har valt rätt bolag.',
  reply_case_missing: 'Mejlet är inte kopplat till ett ärende. Koppla det först, sedan kan du svara.',
  reply_not_grid_owner: 'Här kan du bara svara nätägare. Öppna ärendet med elhandlaren för att följa upp mejlet.',
  reply_case_closed: 'Ärendet är avslutat. Öppna ärendet och kontrollera tidigare svar innan du kontaktar nätägaren.',
  reply_test_company: 'Bolaget är inte i drift. Inget mejl skickas. Kontrollera att du har valt rätt bolag.',
  reply_contact_missing: 'Nätägarens godkända mejladress saknas. Lägg in och kontrollera adressen, sedan kan du svara.',
  reply_mailbox_missing: 'Brevlådan som tog emot mejlet används inte längre. Be Gridex kontrollera och ansluta bolagets egen brevlåda.',
  reply_thread_missing: 'Mejlet saknar uppgiften som håller ihop tråden. Svara från den vanliga brevlådan.',
  reply_text_missing: 'Skriv ett svar.',
  grid_owner_mail_identity_forbidden: 'Svaret innehåller kundens person- eller organisationsnummer och har inte skickats. Ta bort numret. Nätägaren hämtar kundens uppgifter via den säkra länken.',
  reply_text_too_long: 'Svaret är för långt. Skriv högst 5 000 tecken.',
  reply_changed: 'Något har ändrats sedan du såg svaret. Läs igenom det en gång till och skicka sedan.',
}
export class MailReplyError extends Error {}
export const mailReplyMessage = (code: string | undefined) => TEXTS[code ?? ''] ?? 'Det gick inte att bekräfta svarets status. Kontrollera tidigare svar i mejltråden innan du försöker igen.'

export function replyStatusText(status: string) {
  if (status === 'sent') return 'Skickat'
  if (status === 'queued' || status === 'sending') return 'Väntar på att skickas'
  if (status === 'delivery_uncertain') return 'Oklart om svaret kom fram. Kontrollera med mottagaren innan du svarar igen'
  if (status === 'blocked_tenant_state') return 'Svaret är stoppat. Kontrollera om bolaget är i drift och om mejlet behöver godkännas'
  return 'Svaret kunde inte skickas. Kontrollera mottagarens adress och kontakta Gridex om felet kvarstår'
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
