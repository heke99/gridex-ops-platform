// Ett bekräftat leverantörsbyte som ännu inte har börjat stoppar kundens avslut tills bytet är återtaget (25.18).
// Databasen avgör. Här finns bara läsningen, texterna och vägen för den som ändå avslutar med en skriven orsak.
import { supabaseService } from '@/lib/supabase/service'

type Json = Record<string, unknown>
type Rpc = (name: string, args: Json) => PromiseLike<{ data: unknown; error: { message: string; code?: string; details?: string | null } | null }>
const rpc: Rpc = (name, args) => (supabaseService.rpc as unknown as Rpc).call(supabaseService, name, args)

export const CONFIRMED_SWITCH_AHEAD_CODE = 'customer_confirmed_switch_ahead'
export const CONFIRMED_SWITCH_DECISION_MESSAGE = 'Kunden har ett bekräftat leverantörsbyte som inte har börjat. Beslutet är inte sparat. Välj avtalet i stället för hela kunden, så startar återtagandet av bytet. Avsluta kunden när bytet är återtaget.'

const startDates = (switches: unknown): string[] => (Array.isArray(switches) ? switches : [])
  .map(row => (row as Json | null)?.startDate).filter((date): date is string => typeof date === 'string')

export function confirmedSwitchMessage(switches: unknown): string {
  const dates = [...new Set(startDates(switches))]
  return `Kunden har ett bekräftat leverantörsbyte som börjar ${dates.length ? dates.join(' och ') : 'ett datum som saknas'}. Inget är ändrat. `
    + 'Återta bytet först och avsluta kunden sedan. Du kan också avsluta kunden nu om du skriver varför. Då står bytet kvar och någon måste återta det i dag.'
}

/** Texten när databasen stoppade avslutet för ett bekräftat byte. Annars null. */
export function confirmedSwitchRefusal(error: { message: string; details?: string | null }): string | null {
  if (error.message !== CONFIRMED_SWITCH_AHEAD_CODE) return null
  let switches: unknown = null
  try { switches = JSON.parse(error.details ?? '') } catch { /* Texten går att visa utan datum. */ }
  return confirmedSwitchMessage(switches)
}

export async function hasConfirmedSwitchAhead(input: { companyId: string; customerId: string }): Promise<boolean> {
  const { data, error } = await rpc('gridex_confirmed_switch_ahead_v1', { p_company_id: input.companyId, p_customer_id: input.customerId })
  if (error) throw Object.assign(new Error(error.message, { cause: error }), { code: error.code })
  if (!Array.isArray(data)) throw new Error('confirmed_switch_read_invalid')
  return data.length > 0
}

export const endCustomerKeepingSwitch = (input: {
  companyId: string; customerId: string; actorUserId: string; switchReason: string; endedBy: string | null; mode: 'terminate' | 'move_out' | 'archive'
  reason: string | null; moveOutDate?: string; note?: string; createFollowUpTask?: boolean
}) => rpc('gridex_end_customer_keep_switch_v1', {
  p_company_id: input.companyId, p_customer_id: input.customerId, p_actor_user_id: input.actorUserId, p_switch_reason: input.switchReason,
  p_ended_by: input.endedBy, p_mode: input.mode, p_reason: input.reason, p_move_out_date: input.moveOutDate ?? null,
  p_note: input.note ?? null, p_create_follow_up_task: input.createFollowUpTask ?? false,
})
