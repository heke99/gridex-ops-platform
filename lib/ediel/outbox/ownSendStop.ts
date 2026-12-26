// r4456: V28-FRIST-06, T27, T28, VS-4201, VS-4203, NY.62
// Sista prövningen av ett eget meddelande som har väntat i kön. Bytet av balansansvarig ska vara anmält en månad i
// förväg, men inte när anmälan följer en ny leverans eller återställer ett bortfall. Då skickas den snarast.
// Meddelandet säger inte vilket fall det är. Det vet databasen, som har ändringen som meddelandet gjordes av.
import { OWN_SEND_DEADLINE_PASSED, isBalanceChangeNotice, ownSendDeadlinePassed } from '@/lib/ediel/outbox/ownSendDeadline'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { supabaseService } from '@/lib/supabase/service'

export const OWN_SEND_CHECK_UNAVAILABLE = 'ediel_own_send_check_unavailable'
const EXEMPTIONS: readonly unknown[] = ['brp_loss_restoration', 'late_z04_same_start', 'z04_supply_start']
type Message = Pick<EdielMessageRow, 'id' | 'company_id' | 'direction' | 'message_family' | 'message_code' | 'raw_payload' | 'created_at'>

/** Null: får sändas. deadline: fristen har gått ut. unavailable: frågan kunde inte besvaras och prövas igen. */
export async function ownSendStop(message: Message, now: Date = new Date()): Promise<{ kind: 'deadline' | 'unavailable'; reason: string } | null> {
  const passed = ownSendDeadlinePassed(message, now)
  if (!passed) return null
  const deadline = { kind: 'deadline', reason: `${OWN_SEND_DEADLINE_PASSED}: ${passed}` } as const
  if (!message.company_id || !isBalanceChangeNotice(message)) return deadline
  const unavailable = { kind: 'unavailable', reason: OWN_SEND_CHECK_UNAVAILABLE } as const
  try {
    const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: 'ediel_brp_change_message_exemption_v1', args: { p_company_id: string; p_message_id: string }) => PromiseLike<{ data: unknown; error: unknown }>
    const { data, error } = await rpc('ediel_brp_change_message_exemption_v1', { p_company_id: message.company_id, p_message_id: message.id })
    if (error) return unavailable
    return EXEMPTIONS.includes(data) ? null : deadline
  } catch { return unavailable }
}
