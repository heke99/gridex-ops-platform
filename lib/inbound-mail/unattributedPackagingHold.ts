import { supabaseService } from '@/lib/supabase/service'

export async function holdUnattributedPackaging(input: {
  inboundEmailMessageId: string
  version: string
  matchPayload: Record<string, unknown>
  interchangeService: unknown
}) {
  // service-role-undantag COMPANY_ID_NULL_UTTRYCKLIGT: Håll bara det olänkade originalet om version och bolagsstatus är oförändrade.
  const { data: held, error: holdError } = await supabaseService.from('inbound_email_messages')
    .update({
      processing_status: 'manual_review',
      match_status: 'utilts_packaging_review',
      error_message: 'Kontrollera meddelandepaketeringen före fördelning av utbytet.',
      match_payload: { ...input.matchPayload, authorizesBusinessEffect: false, interchangeService: input.interchangeService },
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.inboundEmailMessageId)
    .is('company_id', null)
    .eq('updated_at', input.version)
    .select('id').maybeSingle()
  if (holdError) throw holdError
  if (!held || held.id !== input.inboundEmailMessageId) throw new Error('inbound_packaging_source_changed')
}
