// 25.27b: samma mejl ligger i två brevlådor, och den som inte kan svara lästes först. Innehållet är redan behandlat, men filens svar kunde inte
// sändas. När mejlet har kommit till brevlådan som svaren sänds från köas svaret från originalet. Inget innehåll behandlas igen.
import { queueHeldFileContrl } from '@/lib/ediel/ack/heldPackagingContrl'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { describeInterchangeFile } from '@/lib/inbound-mail/edielInboundProcessor'
import { describeHeldFile } from '@/lib/inbound-mail/unattributedPackagingHold'
import { recordHeldFileCase } from '@/lib/inbound-mail/heldFileCase'
import { listSameMail, originalOfSameMail } from '@/lib/inbound-mail/interchangeReferenceReuse'
import { hasOpenFileCase, INTERCHANGE_FILE_REJECTED } from '@/lib/inbound-mail/unreadableMailCase'
import { unattributedDb } from '@/lib/supabase/tenantDb'

type HeldRow = { mailbox_id: string | null; received_at: string | null; raw_edifact_payload: string | null; match_payload: { interchangeService?: { ombudContrl?: { outcome?: unknown } | null } } | null }
type HeldRead = { eq: (column: string, value: string) => { maybeSingle: () => PromiseLike<{ data: HeldRow | null; error: unknown }> } }

/** En fil som hölls i sin helhet har sitt svar planerat. Det köas som det är, och ärendet säger att svaret är köat. */
async function answerHeldOriginal(inboundEmailMessageId: string, environment: 'test' | 'production', actorUserId: string): Promise<void> {
  await queueHeldFileContrl({ inboundEmailMessageId, actorUserId })
  // Har en person avslutat ärendet öppnas det inte igen.
  if (!await hasOpenFileCase(inboundEmailMessageId)) return
  const { data: held, error } = await (unattributedDb().from('inbound_email_messages').select('mailbox_id,received_at,raw_edifact_payload,match_payload') as unknown as HeldRead)
    .eq('id', inboundEmailMessageId).maybeSingle()
  if (error) throw error
  const service = held?.match_payload?.interchangeService
  if (!held?.raw_edifact_payload || !service) return
  await describeHeldFile(inboundEmailMessageId, await recordHeldFileCase({ mailId: inboundEmailMessageId, mailboxId: held.mailbox_id, environment, receivedAt: held.received_at,
    messageCount: describeInterchangeFile(held.raw_edifact_payload).messageCount, interchangeService: service, cause: 'interchange_file_content_held',
    reply: { state: 'queued', outcome: service.ombudContrl?.outcome === 'positive' ? 'positive' : 'negative' } }))
}

/** Mejlen är körningens hämtade. Ett oläst mejl kommer med i nästa körning igen, så ett avbrutet svar görs då. Säker att köra om. */
export async function answerSameMail(inboundEmailMessageIds: string[], actorUserId: string, until = Infinity): Promise<string[]> {
  const failures: string[] = []
  for (const copy of inboundEmailMessageIds.length ? await listSameMail(inboundEmailMessageIds) : []) {
    if (Date.now() >= until) { failures.push(`same-mail ${copy.id}: tiden tog slut innan svaret köades`); continue }
    try {
      const original = await originalOfSameMail(copy.id, copy.environment)
      if (!original?.answersFor) continue
      if (original.matchStatus === INTERCHANGE_FILE_REJECTED || original.matchStatus === 'utilts_packaging_review') {
        await answerHeldOriginal(original.id, copy.environment, actorUserId)
        continue
      }
      for (const { id } of original.originals) await processInboundEdielMessage({ actorUserId, edielMessageId: id, answerOnly: true })
    } catch (cause) {
      failures.push(`same-mail ${copy.id}: ${cause instanceof Error ? cause.message : 'failed'}`)
    }
  }
  return failures
}
