// r4456: NY.03
// Mejlsteget frågar bara om svaret ska vänta. Beslutet och dess verkningar ligger i contrlAfterResend.ts.
import { supabaseService } from '@/lib/supabase/service'

/** true: svaret väntar på ett beslut, eller är avgjort som att den första filen togs emot. Då avvisas inget. */
export async function holdContrlAfterResend(input: {
  companyId: string; ackMessageId: string; messageId: string | null; outboundRequestId: string | null; context: Record<string, unknown>
}): Promise<boolean> {
  const { data, error } = await (supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>)('gridex_hold_contrl_after_resend_v1', {
    p_company_id: input.companyId, p_ack_message_id: input.ackMessageId, p_message_id: input.messageId, p_outbound_request_id: input.outboundRequestId, p_context: input.context,
  })
  if (error) throw new Error('ediel_contrl_after_resend_check_required', { cause: error })
  return data === 'open' || data === 'first_received'
}
