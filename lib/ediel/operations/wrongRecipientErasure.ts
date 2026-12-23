// SV.11: ta bort innehållet i ett PRODAT till fel mottagare när svaret är sänt. Inställningen är av tills en
// plattformsadministratör slår på den. Databasen avgör vad som får tas bort.
import { supabaseService } from '@/lib/supabase/service'

export type WrongRecipientErasureSetting = { enabled: boolean; changedAt: string | null; reason: string | null }
type Rpc = (name: 'ediel_erase_wrong_recipient_content_v1' | 'ediel_set_wrong_recipient_erasure_v1', args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
type Settings = { from(table: 'ediel_wrong_recipient_erasure_settings'): { select(columns: string): { maybeSingle(): PromiseLike<{ data: { enabled: boolean; changed_at: string | null; reason: string | null } | null; error: { message?: string } | null }> } } }
const rpc: Rpc = (name, args) => (supabaseService.rpc as unknown as Rpc).call(supabaseService, name, args)

/** Tömmer de meddelanden vars svar är bekräftat sända. Gör ingenting när inställningen är av. */
export async function eraseAnsweredWrongRecipientContent(): Promise<{ erased: number }> {
  const { data, error } = await rpc('ediel_erase_wrong_recipient_content_v1', { p_limit: 25 })
  if (error) throw new Error(error.message ?? 'wrong_recipient_erasure_unavailable')
  const result = (data ?? {}) as { erased?: number; failures?: unknown[] }
  if (result.failures?.length) console.warn('[wrong-recipient-erasure] Innehållet kunde inte tas bort', result.failures)
  return { erased: result.erased ?? 0 }
}

export async function readWrongRecipientErasureSetting(): Promise<WrongRecipientErasureSetting | null> {
  const { data, error } = await (supabaseService as unknown as Settings).from('ediel_wrong_recipient_erasure_settings').select('enabled,changed_at,reason').maybeSingle()
  return error || !data ? null : { enabled: data.enabled, changedAt: data.changed_at, reason: data.reason }
}

export async function saveWrongRecipientErasureSetting(input: { enabled: boolean; reason: string; actorUserId: string }): Promise<'saved' | 'invalid' | 'not_saved'> {
  const length = input.reason.trim().length
  if (length < 5 || length > 500) return 'invalid'
  const { error } = await rpc('ediel_set_wrong_recipient_erasure_v1', { p_actor_user_id: input.actorUserId, p_enabled: input.enabled, p_reason: input.reason })
  return error ? 'not_saved' : 'saved'
}
