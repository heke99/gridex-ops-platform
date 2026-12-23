import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

/** NY.42, NY.45: Z15VH uteblir och en handläggare stänger Z13VH hos oss. Inget meddelande skickas och
 * nätföretagets tillstånd ändras inte. Behörighet, bolag och läge prövas i databasen. */
export const closeHistoryPermissionFields = { permissionId: z.string().uuid(), reason: z.string().trim().min(3).max(1000) }

export const CLOSED_LOCALLY_TEXT = 'Tillståndet är stängt, men bara hos er. Inget meddelande har skickats och nätföretagets tillstånd är inte avslutat. Sparad historik finns kvar.'
const REFUSED: Record<string, string> = {
  history_permission_required: 'Bara ett tillstånd för historiska mätvärden kan stängas här.',
  history_permission_not_open: 'Tillståndet är varken öppet eller godkänt, så det finns inget att stänga.',
  history_request_not_sent: 'Begäran har inte skickats ännu, så det finns inget slutbesked att vänta på.',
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
  return { ...data, message: CLOSED_LOCALLY_TEXT }
}

export type HistoryPermissionClosure = { permission_id: string; reason: string; closed_at: string }
/** Stängningarna för tillstånden på sidan, bara det egna bolagets. */
export async function readHistoryPermissionClosures(companyId: string, permissionIds: readonly string[]): Promise<Map<string, HistoryPermissionClosure>> {
  if (!permissionIds.length) return new Map()
  const { data, error } = await tenantSelect(companyId, 'ediel_history_permission_local_closures', 'permission_id,reason,closed_at').in('permission_id', [...permissionIds])
  if (error) throw error
  return new Map((data as unknown as HistoryPermissionClosure[]).map(row => [row.permission_id, row]))
}

/** Knappen visas för ett Z13VH som kan vara öppet eller godkänt. Databasen avgör om det får stängas. */
export function mayCloseHistoryPermission(permission: { status: string; permission_scope?: string | null }): boolean {
  return permission.permission_scope === 'VH' && ['z13_ready', 'z13_sent', 'waiting_for_customer_approval', 'z14_received', 'approved', 'partially_approved', 'active'].includes(permission.status)
}
