// 25.27b: samma mejl ligger i två brevlådor, och den som inte kan svara lästes först. Innehållet är redan behandlat, men filens svar kunde inte
// sändas. När mejlet har kommit till brevlådan som svaren sänds från köas svaret från originalet. Inget innehåll behandlas igen.
import { queueHeldFileContrl } from '@/lib/ediel/ack/heldPackagingContrl'
import { readEdielTechnicalSourceEndpoint } from '@/lib/ediel/ack/technicalSyntaxAuthority'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { describeInterchangeFile } from '@/lib/inbound-mail/edielInboundProcessor'
import { describeHeldFile } from '@/lib/inbound-mail/unattributedPackagingHold'
import { recordHeldFileCase } from '@/lib/inbound-mail/heldFileCase'
import { listSameMail, originalOfSameMail, type SameMailScope } from '@/lib/inbound-mail/interchangeReferenceReuse'
import { hasOpenFileCase, INTERCHANGE_FILE_REJECTED } from '@/lib/inbound-mail/unreadableMailCase'
import { tenantDb, unattributedDb } from '@/lib/supabase/tenantDb'
import { tenantSelect, type TenantUpdateQuery } from '@/lib/supabase/tenantQuery'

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

type Copy = Awaited<ReturnType<typeof listSameMail>>[number]

/** Kvittensmotorn kan logga ett stopp utan att kasta fel. Först när utkorgen har tagit över är svaret klart här. */
async function answerOriginal(id: string, environment: SameMailScope['environment'], actorUserId: string): Promise<void> {
  await processInboundEdielMessage({ actorUserId, edielMessageId: id, answerOnly: true })
  const endpoint = await readEdielTechnicalSourceEndpoint(id, { actorUserId, phase: 'prepare' })
  if (!endpoint || endpoint.environment !== environment) throw new Error('same_mail_endpoint_unavailable')
  const { data, error } = await tenantSelect(endpoint.companyId, 'ediel_outbox', 'id')
    .eq('source_message_id', id).eq('environment', environment).eq('message_family', 'CONTRL').limit(1)
  if (error) throw error
  if (!data?.length) throw new Error('same_mail_contrl_not_queued')
}

/** Flytta ett misslyckat försök sist. En samtidig körnings kvitto eller ändring av mejlet får aldrig skrivas över. */
async function finishAttempt(copy: Copy, done: boolean): Promise<void> {
  if (!copy.mailbox_id || !copy.match_payload || typeof copy.match_payload !== 'object' || Array.isArray(copy.match_payload)) {
    throw new Error('same_mail_copy_invalid')
  }
  const db = copy.company_id ? tenantDb(copy.company_id) : unattributedDb()
  const update = db.from('inbound_email_messages').update({
    updated_at: new Date().toISOString(),
    ...(done ? { match_payload: { ...copy.match_payload, sameMailAnswerPending: false } } : {}),
  }) as TenantUpdateQuery
  const { error } = await update.eq('id', copy.id).eq('mailbox_id', copy.mailbox_id).eq('environment', copy.environment).eq('updated_at', copy.updated_at)
    .eq('processing_status', 'processed').eq('match_status', 'same_mail_again').eq('match_payload->>sameMailAnswerPending', 'true')
  if (error) throw error
}

/** Även om körningen bryts efter Seen finns det väntande svaret kvar. Originalets kvittens och köplats återanvänds. */
export async function answerSameMail(inboundEmailMessageIds: string[], actorUserId: string, until = Infinity, scope?: SameMailScope): Promise<string[]> {
  const failures: string[] = []
  for (const copy of await listSameMail(inboundEmailMessageIds, scope)) {
    if (Date.now() >= until) { failures.push(`same-mail ${copy.id}: tiden tog slut innan svaret köades`); continue }
    let done = false
    try {
      const original = await originalOfSameMail(copy.id, copy.environment)
      if (!original?.answersFor) throw new Error('same_mail_original_unavailable')
      if (original.matchStatus === INTERCHANGE_FILE_REJECTED || original.matchStatus === 'utilts_packaging_review') {
        await answerHeldOriginal(original.id, copy.environment, actorUserId)
      } else {
        if (!original.originals.length) throw new Error('same_mail_original_unavailable')
        for (const { id } of original.originals) await answerOriginal(id, copy.environment, actorUserId)
      }
      done = true
    } catch (cause) {
      failures.push(`same-mail ${copy.id}: ${cause instanceof Error ? cause.message : 'failed'}`)
    }
    await finishAttempt(copy, done).catch(() => failures.push(`same-mail ${copy.id}: svarsförsöket kunde inte sparas`))
  }
  return failures
}
