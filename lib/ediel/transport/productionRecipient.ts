import { tenantDb } from '@/lib/supabase/tenantDb'
import type { supabaseService } from '@/lib/supabase/service'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { edielRecipientAddresses } from '@/lib/ediel/core/productionGuards'
import { isSentByTestSystem, isTestSystemReply } from '@/lib/ediel/core/testSystem'

/** NY.68: an answer may only go to the test system when the stored original came from it. */
async function assertTestSystemOriginal(message: EdielMessageRow): Promise<void> {
  // service-role-undantag BOLAGSUPPLOSNING_FORE_KANT_BOLAG: Filoriginal kan sakna bolag. Uppslaget gäller endast svarets original och ett annat bolag nekas direkt.
  const query = tenantDb(message.company_id).unscoped().from('ediel_messages').select('company_id,raw_payload')
    .eq('id', message.related_message_id!).eq('direction', 'inbound').eq('environment', 'production')
  const { data, error } = await query.maybeSingle()
  if (error) throw error
  const original = data as { company_id?: string | null; raw_payload?: string | null } | null
  // A received file's own original has no company. The answer's owner is checked where the answer is created.
  if (!original || (original.company_id && original.company_id !== message.company_id) || !isSentByTestSystem(original.raw_payload)) {
    throw new Error('ediel_test_system_reply_original_required: Svaret går till testsystemet men originalet kom inte därifrån. Utskicket stoppas.')
  }
}

/** Read current tenant test-portal aliases before a fresh production attempt. */
export async function assertNoConfiguredPortalRecipient(message: EdielMessageRow): Promise<void> {
  if (message.environment !== 'production') return
  if (isTestSystemReply(message)) return assertTestSystemOriginal(message)
  const query = tenantDb(message.company_id).from('ediel_counterparties')
    .select('email,email_address') as ReturnType<ReturnType<typeof supabaseService.from>['select']>
  const { data, error } = await query.eq('environment', 'test').eq('is_active', true)
    .or('role.eq.test_portal,counterparty_role.eq.test_portal')
  if (error) throw error
  const rows = (data ?? []) as Array<{ email?: string | null; email_address?: string | null }>
  const portals = new Set(rows.flatMap(row => [
    ...edielRecipientAddresses(row.email), ...edielRecipientAddresses(row.email_address),
  ]))
  if (edielRecipientAddresses(message.receiver_email).some(address => portals.has(address))) {
    throw new Error('ediel_portal_email_in_production: Produktionsruntime innehåller en konfigurerad testportal som SMTP-mottagare. Live-send stoppas.')
  }
}
