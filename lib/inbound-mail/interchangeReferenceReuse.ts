// A-UNB-DUBBLETT på ombudsnivå (steg 8, del 1). Ett återanvänt UNB/0020 från
// samma avsändare i samma miljö är en dubblett på överföringsnivå och avvisas
// med negativ CONTRL (T 24.A r7 s. 13, 24), inte med APERAK 103 som gäller
// BGM/1004 (P 26.A r4 s. 95). Kontrollen görs innan bolaget är känt.
import type { InboundServiceFinding } from '@/lib/ediel/core/inboundServiceChecks'
import { supabaseService } from '@/lib/supabase/service'

export async function findInterchangeReferenceReuse(input: {
  requireOwnReception?: boolean
  requireSuccessfulRead?: boolean
  requireStoredMatch?: boolean
  inboundEmailMessageId: string
  environment: 'test' | 'production'
  senderEdielId: string | null
  interchangeReference: string | null
}): Promise<InboundServiceFinding[]> {
  const requireOwn = input.requireOwnReception || input.requireStoredMatch
  if (requireOwn && (!input.inboundEmailMessageId?.trim() || !input.senderEdielId?.trim() || !input.interchangeReference?.trim())) {
    throw new Error('interchange_reception_scope_required')
  }
  if (!input.senderEdielId || !input.interchangeReference) return []
  // service-role-undantag BOLAGSUPPLOSNING_FORE_KANT_BOLAG: överföringens UNB/0020 prövas på ombudsnivå innan bolaget är känt; bara id läses.
  const { data, error } = await supabaseService.from('inbound_email_messages').select('id')
    .eq('environment', input.environment)
    .eq('sender_ediel_id', input.senderEdielId)
    .eq('interchange_reference', input.interchangeReference)
    .limit(2)
  if ((input.requireSuccessfulRead || requireOwn) && (error || !Array.isArray(data) ||
      (requireOwn && !data.some(row => row?.id === input.inboundEmailMessageId)) ||
      data.some(row => typeof row?.id !== 'string' || !row.id.trim()))) {
    throw new Error('interchange_reception_unproven')
  }
  if (error || !Array.isArray(data)) return []
  const earlier = (data as Array<{ id?: unknown }>).some(row => typeof row.id === 'string' && row.id !== input.inboundEmailMessageId)
  return earlier ? [Object.freeze({ defectId: 'A-UNB-DUBBLETT', code: 'interchange_reference_reused',
    message: 'UNB/0020 har redan tagits emot från samma avsändare i samma miljö.', syntaxErrorCode: '26' })] : []
}
