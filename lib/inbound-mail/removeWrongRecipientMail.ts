// SV.11: ett brev med ett PRODAT till fel mottagare tas bort ur brevlådan, men först när databasen har tömt
// innehållet, och det sker först när svaret är bekräftat sänt. Databasen väljer breven. Här jämförs brevets
// byte med det mottagna, så att ett annat brev aldrig tas bort.
import { createHash } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import type { InboundLeaseReceipt } from './edielMailboxPoller.part-1'

type RemovalClient = {
  fetchOne(uid: string, query: { uid: true; source: true }, options: { uid: true }): Promise<{ uid?: number; source?: Uint8Array } | false | undefined>
  search(query: { uid: string }, options: { uid: true }): Promise<number[] | false | undefined>
  messageDelete(uid: string, options: { uid: true }): Promise<boolean>
}
type Row = { mailId: string; uid: number; sha256: string; removed: boolean }
type Rpc = (name: 'ediel_wrong_recipient_mail_due_v1' | 'ediel_confirm_wrong_recipient_mail_removed_v1', args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>

/** `removed` är brev som inte längre ska bevakas. Ett fel stoppar inte hämtningen: brevet försöks igen nästa gång. */
export async function removeWrongRecipientMail(input: {
  client: unknown
  claim: InboundLeaseReceipt
  transport: { accountScope: string; folder: string; uidValidity: number }
  known: number[]
}): Promise<{ removed: number[]; failed: boolean }> {
  const client = input.client as RemovalClient
  const rpc = (supabaseService.rpc as unknown as Rpc).bind(supabaseService)
  const claim = { p_mailbox: input.claim.id, p_worker: input.claim.locked_by, p_claimed_at: input.claim.locked_at }
  const removed: number[] = []
  let failed = false
  let due: Row[]
  try {
    const { data, error } = await rpc('ediel_wrong_recipient_mail_due_v1', { ...claim, p_scope: input.transport.accountScope, p_folder: input.transport.folder,
      p_validity: input.transport.uidValidity, p_known: input.known })
    if (error || !Array.isArray(data)) return { removed, failed: true }
    due = data as Row[]
  } catch { return { removed, failed: true } }
  const present = async (uid: number) => {
    const found = await client.search({ uid: `${uid}:${uid}` }, { uid: true })
    if (!Array.isArray(found)) throw new Error('imap_search_failed')
    return found.includes(uid)
  }
  for (const row of due) {
    if (row.removed) { removed.push(row.uid); continue }
    try {
      if (await present(row.uid)) {
        const message = await client.fetchOne(String(row.uid), { uid: true, source: true }, { uid: true })
        if (!message || message.uid !== row.uid || !message.source || createHash('sha256').update(message.source).digest('hex') !== row.sha256) { failed = true; continue }
        await client.messageDelete(String(row.uid), { uid: true })
        if (await present(row.uid)) { failed = true; continue }
      }
      const { data, error } = await rpc('ediel_confirm_wrong_recipient_mail_removed_v1', { ...claim, p_mail: row.mailId })
      if (error || data !== true) { failed = true; continue }
      removed.push(row.uid)
    } catch { failed = true }
  }
  return { removed, failed }
}
