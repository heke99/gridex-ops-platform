import 'server-only'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export type SelfTestSource = {
  companyId: string
  messageId: string
  validated: EdielMessageRow
}

// The session confirms that the just-validated version is still visible. The ACK
// uses the server's own update result, never a payload read through that session.
export async function checkedSelfTestSource({ companyId, messageId, validated }: SelfTestSource) {
  const missing = () => new Error('Kunde inte hitta källmeddelandet för kvittens')
  if (!companyId || !messageId || validated.company_id !== companyId || validated.id !== messageId ||
    validated.process_type !== 'selftest' || validated.environment !== 'test' || validated.test_flag !== 1 ||
    validated.direction !== 'inbound' || validated.status !== 'validated' || !validated.updated_at) throw missing()

  const session = await createSupabaseServerClient()
  const { data, error } = await session.from('ediel_messages')
    .select('id,company_id,updated_at')
    .eq('company_id', companyId).eq('id', messageId).eq('environment', 'test')
    .eq('test_flag', 1).eq('direction', 'inbound').eq('process_type', 'selftest')
    .eq('status', 'validated').eq('updated_at', validated.updated_at).maybeSingle()
  if (error) throw error
  if (data?.id !== messageId || data.company_id !== companyId || data.updated_at !== validated.updated_at) throw missing()
  return validated
}
