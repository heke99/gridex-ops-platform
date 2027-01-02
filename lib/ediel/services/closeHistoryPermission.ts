import { readListRows } from '@/lib/db/readListRows'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'

/** NY.42, NY.45: Z15VH uteblir och en handläggare stänger Z13VH hos oss. Inget meddelande skickas och
 * nätföretagets tillstånd ändras inte. Behörighet, bolag och läge prövas i databasen. */
export const closeHistoryPermissionFields = { permissionId: z.string().uuid(), reason: z.string().trim().min(3).max(1000) }

/** Säger samma sak om nätföretaget som sidan gör. Går läget inte att läsa står bara det vi vet: stängningen är sparad. */
function closedText(state: HistoryPermissionState | undefined): string {
  if (!state) return 'Stängningen är sparad, men bara hos er. Inget meddelande har skickats.'
  const request = state.rejected || state.answer !== null
  return `${request ? 'Begäran är stängd' : 'Tillståndet är stängt'}, men bara hos er. Inget meddelande har skickats. ${gridOwnerStateText(state)}${request ? '' : ' Sparad historik finns kvar.'}`
}
const REFUSED: Record<string, string> = {
  history_permission_required: 'Bara ett tillstånd för historiska mätvärden kan stängas här.',
  history_permission_not_open: 'Tillståndet är varken öppet eller godkänt, så det finns inget att stänga.',
  history_request_not_sent: 'Begäran har inte skickats ännu, så det finns inget slutbesked att vänta på.',
  history_delivery_end_unhandled: 'Ett slutbesked från nätföretaget har kommit men är inte infört. En plattformsadministratör behöver hantera det mottagna meddelandet innan tillståndet kan stängas.',
  history_delivery_end_unreadable: 'Ett meddelande från nätföretaget med ärendets referens har kommit men går inte att läsa. Det kan vara slutbeskedet. En plattformsadministratör behöver hantera meddelandet innan tillståndet kan stängas.',
  history_delivery_end_received: 'Nätföretagets slutbesked har redan kommit, så tillståndet behöver inte stängas för hand.',
}

export type CloseHistoryPermissionResult =
  | { status: 'closed_locally'; permissionId: string; alreadyClosed: boolean; closedAt: string; reason: string; message: string }
  | { status: 'held'; missing: string[]; message: string }

export async function closeHistoryPermissionLocally(input: { companyId: string; actorUserId: string; permissionId: string; reason: string }): Promise<CloseHistoryPermissionResult> {
  const { data, error } = await supabaseService.rpc('ediel_close_history_permission_locally_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_permission_id: input.permissionId, p_reason: input.reason,
  })
  if (error) throw error
  if (data?.status === 'held' && REFUSED[data.missing?.[0]]) return { status: 'held', missing: data.missing, message: REFUSED[data.missing[0]] }
  if (data?.status !== 'closed_locally' || data.permissionId !== input.permissionId) throw new Error('ediel_history_closure_result_invalid')
  // Stängningen är redan sparad här, så ett läsfel får inte visas som att den misslyckades.
  const states = await readHistoryPermissionStates(input.companyId, [input.permissionId]).catch(() => undefined)
  return { ...data, message: closedText(states?.get(input.permissionId)) }
}

const historyPermissionState = z.object({
  permissionId: z.string().uuid(),
  closure: z.object({ reason: z.string(), closedAt: z.string(), awaitingAnswer: z.boolean() }).nullable(),
  approved: z.boolean(), rejected: z.boolean(),
  // Bara för en begäran som inte var besvarad vid stängningen och inte är det än.
  answer: z.enum(['none', 'received', 'request_refused', 'answer_refused']).nullable(),
  ended: z.boolean(), partlyEnded: z.boolean(),
  unhandledEnds: z.array(z.object({ messageId: z.string().uuid(), receivedAt: z.string(), readable: z.boolean() })),
})
export type HistoryPermissionState = z.infer<typeof historyPermissionState>
/** Stängningar, nätföretagets besked och ohanterade slutbesked för tillstånden på sidan, bara det egna bolagets. */
export async function readHistoryPermissionStates(companyId: string, permissionIds: readonly string[]): Promise<Map<string, HistoryPermissionState>> {
  if (!permissionIds.length) return new Map()
  const { data, error } = await supabaseService.rpc('ediel_history_permission_states_v1', { p_company_id: companyId, p_permission_ids: [...permissionIds] })
  if (error) throw error
  const requested = new Set(permissionIds)
  const states = new Map<string, HistoryPermissionState>()
  // Count identities before validating the remaining fields. A malformed copy
  // must not turn a conflicting pair into an apparently unique decision.
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  if (Array.isArray(data)) for (const raw of data) {
    const id = raw?.permissionId
    if (typeof id !== 'string') continue
    if (seen.has(id)) duplicates.add(id)
    seen.add(id)
  }
  for (const state of readListRows<HistoryPermissionState>('history_permissions', data, historyPermissionState)) {
    if (!requested.has(state.permissionId) || duplicates.has(state.permissionId)) {
      states.delete(state.permissionId)
      console.error('gridex_history_permission_ambiguous')
      continue
    }
    states.set(state.permissionId, state)
  }
  return states
}

const ANSWER: Record<NonNullable<HistoryPermissionState['answer']>, string> = {
  none: 'Nätföretaget har inte svarat på begäran.',
  received: 'Ett svar från nätföretaget har kommit och väntar på granskning.',
  request_refused: 'Nätföretaget har avvisat begäran.',
  answer_refused: 'Nätföretaget har svarat, men vi har avvisat svaret. Inget nytt svar har kommit.',
}
/** Vad nätföretaget har gjort med ett tillstånd som är stängt hos oss. */
export function gridOwnerStateText(state: HistoryPermissionState): string {
  if (state.ended) return 'Nätföretaget har avslutat tillståndet.'
  // Ett nekat tillstånd går inte att stänga hos oss, så nekandet har alltid kommit efter stängningen.
  if (state.rejected) return 'Nätföretaget har nekat begäran efter stängningen.'
  if (state.answer) return ANSWER[state.answer]
  const approval = state.closure?.awaitingAnswer && state.approved ? 'Nätföretaget har godkänt begäran efter stängningen. ' : ''
  return approval + (state.partlyEnded ? 'Nätföretaget har avslutat tillståndet för några av anläggningarna.' : 'Nätföretagets tillstånd är inte avslutat.')
}

/** Knappen visas för ett Z13VH som kan vara öppet eller godkänt. Databasen avgör om det får stängas. */
export function mayCloseHistoryPermission(permission: { status: string; permission_scope?: string | null }): boolean {
  return permission.permission_scope === 'VH' && ['z13_ready', 'z13_sent', 'waiting_for_customer_approval', 'z14_received', 'approved', 'partially_approved', 'active'].includes(permission.status)
}
