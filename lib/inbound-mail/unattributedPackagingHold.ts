import { INTERCHANGE_FILE_REJECTED } from './unreadableMailCase'
import { supabaseService } from '@/lib/supabase/service'
import { unattributedDb } from '@/lib/supabase/tenantDb'

export async function holdUnattributedPackaging(input: {
  inboundEmailMessageId: string
  version: string
  reuseUnavailable?: boolean
  /** Filen har flera meddelanden och stoppades av ett fel. Texten säger vilket. */
  fileRejection?: string
  matchPayload: Record<string, unknown>
  interchangeService: unknown
}) {
  // service-role-undantag COMPANY_ID_NULL_UTTRYCKLIGT: Håll bara det olänkade originalet om version och bolagsstatus är oförändrade.
  const { data: held, error: holdError } = await supabaseService.from('inbound_email_messages')
    .update({
      processing_status: 'manual_review',
      match_status: input.reuseUnavailable ? 'interchange_reuse_review' : input.fileRejection ? INTERCHANGE_FILE_REJECTED : 'utilts_packaging_review',
      error_message: input.reuseUnavailable
        ? 'Kontrollera om utbytesreferensen redan tagits emot före fortsatt behandling.'
        : input.fileRejection ?? 'Kontrollera meddelandepaketeringen före fördelning av utbytet.',
      match_payload: { ...input.matchPayload, authorizesBusinessEffect: false, interchangeService: input.interchangeService },
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.inboundEmailMessageId)
    .is('company_id', null)
    .eq('updated_at', input.version)
    .select('id').maybeSingle()
  if (holdError) throw holdError
  if (!held || held.id !== input.inboundEmailMessageId) throw new Error(input.reuseUnavailable ? 'inbound_reuse_source_changed' : 'inbound_packaging_source_changed')
}

type HeldUpdate = { eq: (column: string, value: string) => { eq: (column: string, value: string) => PromiseLike<{ error: unknown }> } }
/** Mejlets text följer ärendets. Bara texten ändras, och bara på en fil som fortfarande hålls utan bolag. */
export async function describeHeldFile(inboundEmailMessageId: string, reason: string): Promise<void> {
  const { error } = await (unattributedDb().from('inbound_email_messages').update({ error_message: reason }) as unknown as HeldUpdate)
    .eq('id', inboundEmailMessageId).eq('match_status', INTERCHANGE_FILE_REJECTED)
  if (error) throw error
}
