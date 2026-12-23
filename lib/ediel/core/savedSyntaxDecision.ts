import { createHash } from 'node:crypto'
import { checkInboundInterchangeService, INBOUND_SERVICE_CHECK_MODES } from '@/lib/ediel/core/inboundServiceChecks'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { supabaseService } from '@/lib/supabase/service'

type Source = Pick<EdielMessageRow, 'id' | 'direction' | 'message_standard' | 'raw_payload'>
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>

/**
 * TR.37, KQ14: an answer that was already decided is never turned into its opposite. A message whose
 * exact bytes were decided without the leading-zero rule keeps that outcome and its reasons when it is
 * processed again, and the zeros are recorded only. The saved decision is read only when the rule would reject. A failed
 * read stops the processing, so that no receipt is given on an unknown history.
 */
export async function inboundServiceModesForSource(message: Source) {
  if (message.direction !== 'inbound' || message.message_standard !== 'edifact' || !message.raw_payload || !message.id
    || !checkInboundInterchangeService(message.raw_payload).some(finding => finding.defectId === 'A-NUM-NOLLOR' && !finding.recordOnly)) return INBOUND_SERVICE_CHECK_MODES
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as Rpc
  const { data, error } = await rpc('gridex_ediel_source_decided_without_zero_rule_v1', {
    p_source_message_id: message.id, p_payload_sha256: createHash('sha256').update(message.raw_payload, 'utf8').digest('hex') })
  if (error || typeof data !== 'boolean') throw new Error('ediel_saved_syntax_decision_unavailable', { cause: error })
  return data ? { ...INBOUND_SERVICE_CHECK_MODES, 'A-NUM-NOLLOR': 'logg' as const } : INBOUND_SERVICE_CHECK_MODES
}
