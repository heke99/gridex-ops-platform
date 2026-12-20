import { supabaseService } from '@/lib/supabase/service'
import type { EdielMessageRow } from '@/lib/ediel/types'

// These diagnostic notes cannot change a transport refusal or an APERAK decision.
export async function recordScopedEdielManualNote(
  source: Pick<EdielMessageRow, 'id' | 'company_id'>,
  note: {
    event_status: 'warning' | 'error'
    message: string
    payload: Record<string, unknown>
    created_by?: string | null
  },
): Promise<void> {
  const { id, company_id: companyId } = source
  if (!id?.trim() || !companyId?.trim()) return
  try {
    const { data: parent, error } = await supabaseService.from('ediel_messages')
      .select('id,company_id').eq('id', id).eq('company_id', companyId).maybeSingle()
    if (error || parent?.id !== id || parent.company_id !== companyId) return
    await supabaseService.from('ediel_message_events').insert({
      ...note,
      event_type: 'manual_note',
      company_id: parent.company_id,
      ediel_message_id: parent.id,
      message_id: parent.id,
    })
  } catch {
    // Best effort only. Never retry a failed lookup without its company filter.
  }
}
