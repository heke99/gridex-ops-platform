import { createReceivedProdatCommittedEffectAcks } from '@/lib/ediel/flows/receivedProdatStructuralAcks'
import type { EdielInboundCaseRow } from '@/lib/ediel/inboundCases'
import { assertEdielTenantActor } from '@/lib/ediel/services/authorization'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { evidenceHash } from '@/lib/ediel/utilts/durableSourceDiscovery'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'

/** En befintlig leverans kan ha börjat innan nätets bekräftelser lästes in.
 * Registrera i så fall bara det daterade mätarbytet, aldrig en påhittad Z04. */
export async function recordInitialMeterExchange(message: EdielMessageRow, row: EdielInboundCaseRow,
  actorUserId: string): Promise<boolean> {
  const companyId = message.company_id
  if (!companyId || !message.raw_payload || row.company_id !== companyId || row.ediel_message_id !== message.id) return false
  await assertEdielTenantActor({ companyId, actorUserId, permission: 'communication.write' })
  const { data, error } = await supabaseService.rpc('ediel_record_initial_meter_exchange_v1', {
    p_company_id: companyId, p_message_id: message.id, p_case_id: row.id, p_actor_user_id: actorUserId,
    p_expected_hash: evidenceHash(message.raw_payload),
  })
  if (error) throw error
  if (data !== true) return false
  const ackIds = await createReceivedProdatCommittedEffectAcks({ companyId, sourceMessageId: message.id, actorUserId })
  if (ackIds.length !== 1) return false
  const at = new Date().toISOString()
  type Update = ReturnType<ReturnType<typeof supabaseService.from>['update']>
  const saved = await (tenantDb(companyId).from('ediel_inbound_cases').update({
    status: 'applied', applied_at: at, reviewed_at: at, reviewed_by: actorUserId, updated_by: actorUserId,
    review_decision: { note: 'Automatiskt mätarbyte för en pågående leverans. Tidigare leveransbesked saknas.',
      initialMeterExchange: { sourceMessageId: message.id, ackIds } },
  }) as Update).eq('id', row.id).eq('ediel_message_id', message.id).eq('status', 'pending_review')
    .eq('updated_at', row.updated_at).select('id').maybeSingle()
  if (saved.error) throw saved.error
  return saved.data?.id === row.id
}
