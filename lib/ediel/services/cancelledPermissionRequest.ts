import { supabaseService } from '@/lib/supabase/service'
import { createCustomerDataTask } from '@/lib/customers/dataTasks'

/** En ny begäran kan ge tillbaka ett Z13 eller Z18V som är annullerat. Då sänds inget. Handläggaren
 * får en uppgift som säger det, och svaret bär samma text. Null när meddelandet inte är annullerat
 * eller redan har gått ut. */
export async function cancelledPermissionRequestNotice(input: { companyId: string; actorUserId: string; messageId: string; code: 'Z13' | 'Z18' }): Promise<string | null> {
  const { data, error } = await supabaseService.from('ediel_messages').select('status,message_sent_at,customer_id,transaction_reference')
    .eq('company_id', input.companyId).eq('id', input.messageId).maybeSingle()
  if (error) throw error
  const message = data as { status: string; message_sent_at: string | null; customer_id: string | null; transaction_reference: string | null } | null
  if (message?.status !== 'cancelled' || message.message_sent_at) return null
  const reference = message.transaction_reference ?? input.messageId
  const notice = input.code === 'Z18'
    ? `Inget nytt Z18V skapades. Dagens Z18V med referens ${reference} är annullerat, och en ny begäran samma dag ger tillbaka det. Begär uppsägningen igen i morgon om den fortfarande ska skickas.`
    : `Inget nytt Z13 skapades. Z13 med referens ${reference} är annullerat, och en ny begäran för samma tillstånd ger tillbaka det. Nätföretaget får alltså ingen begäran.`
  if (message.customer_id) await createCustomerDataTask({ companyId: input.companyId, customerId: message.customer_id, taskType: 'cancelled_permission_request',
    priority: 'high', requirePersisted: true, matchDescription: true, actorUserId: input.actorUserId, description: notice })
  return notice
}
