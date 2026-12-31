import 'server-only'
import { firstMailKind, type FirstMailChannel } from '@/lib/email/firstMailApproval'
import { isUuid } from '@/lib/validation/uuid'

type Rpc = (name: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>
export type StoppedMail = {
  id: string; channel: FirstMailChannel; companyId: string; companyName: string; kind: string; since: string | null
  reason: string; canRetry: boolean; canCancel: boolean
}
export type StoppedMailView = { total: number; mails: StoppedMail[] }
export type StoppedMailAnswer = 'cancelled' | 'queued' | 'unchanged' | 'busy' | 'refused' | 'unknown'

// Databasen prövar den inloggades egen session. Tjänstekontot kan inte avbryta eller skicka om något.
async function sessionRpc(): Promise<Rpc> {
  const { createSupabaseServerClient } = await import('@/lib/supabase/server')
  const session = await createSupabaseServerClient()
  return session.rpc.bind(session) as unknown as Rpc
}

export async function readStoppedMail(page = 1): Promise<StoppedMailView> {
  const { data, error } = await (await sessionRpc())('gridex_stopped_mail_v1', { p_page: page })
  const view = data as { total?: unknown; mails?: unknown } | null
  if (error || !view || typeof view.total !== 'number' || !Array.isArray(view.mails)) throw new Error('stopped_mail_unavailable')
  return { total: view.total, mails: view.mails.map((mail: Record<string, unknown>) => ({
    id: String(mail.id), channel: mail.channel as FirstMailChannel, companyId: String(mail.companyId), companyName: typeof mail.companyName === 'string' ? mail.companyName : 'Bolaget saknar namn',
    kind: firstMailKind(mail.purpose, mail.channel as FirstMailChannel), since: typeof mail.since === 'string' ? mail.since : null,
    reason: String(mail.reason), canRetry: mail.canRetry === true, canCancel: mail.canCancel === true,
  })) }
}

export async function changeStoppedMail(action: 'cancel' | 'retry', companyId: string, channel: string, id: string): Promise<StoppedMailAnswer> {
  if (!isUuid(companyId) || !isUuid(id) || !['customer_email', 'manual_email'].includes(channel)) return 'refused'
  const session = await sessionRpc()
  const name = action === 'cancel' ? 'gridex_cancel_mail_v1' : 'gridex_retry_stopped_mail_v1'
  try {
    const { data, error } = await session(name, { p_company: companyId, p_channel: channel, p_id: id, p_confirm: true })
    if (error) return error.code === '55P03' ? 'busy' : ['42501', '23514', 'P0002'].includes(error.code ?? '') ? 'refused' : 'unknown'
    return data === 'cancelled' || data === 'queued' || data === 'unchanged' ? data : 'unknown'
  } catch {
    // Svaret försvann. Ändringen kan vara sparad, så listan får visa vad som gäller.
    return 'unknown'
  }
}
