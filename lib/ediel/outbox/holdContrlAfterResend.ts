// r4456: NY.03
// Mejlsteget frågar bara om svaret ska vänta. Beslutet och dess verkningar ligger i contrlAfterResend.ts.
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

/** En senare eller avslutad omkö får inte ta bort den enskilda kvittensens beslut. */
export async function hasContrlAfterResend(companyId: string, ackMessageId: string): Promise<boolean> {
  const prior = await tenantSelect(companyId, 'ediel_manual_review_items', 'id')
    .eq('ediel_message_id', ackMessageId).eq('issue_type', 'ediel_contrl_after_resend').maybeSingle()
  if (prior.error) throw prior.error
  return Boolean(prior.data)
}

/** En vanlig omläsning får aldrig verkställa ett manuellt beslut. */
export async function holdContrlAfterResend(input: {
  companyId: string; ackMessageId: string; messageId: string | null; outboundRequestId: string | null; context: Record<string, unknown>
  decidedContrlMessageId?: string
}): Promise<boolean> {
  const { data, error } = await (supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>)('gridex_hold_contrl_after_resend_v1', {
    p_company_id: input.companyId, p_ack_message_id: input.ackMessageId, p_message_id: input.messageId, p_outbound_request_id: input.outboundRequestId, p_context: input.context,
  })
  if (error) throw new Error('ediel_contrl_after_resend_check_required', { cause: error })
  if (!input.decidedContrlMessageId) return data !== null || hasContrlAfterResend(input.companyId, input.ackMessageId)
  if (data !== 'rejected' || input.decidedContrlMessageId !== input.messageId) return true
  // Bara slutförandet för det sparade originalet får gå vidare på den lagrade kvittensvägen.
  const saved = await tenantSelect(input.companyId, 'ediel_manual_review_items', 'id')
    .eq('ediel_message_id', input.ackMessageId).eq('issue_type', 'ediel_contrl_after_resend').eq('status', 'resolved')
    .contains('payload', { originalMessageId: input.decidedContrlMessageId, decision: { outcome: 'rejected' } }).maybeSingle()
  if (saved.error) throw saved.error
  return !saved.data
}
