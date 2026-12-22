// Mottagen Z04A från 2027-07-01: en uppgift för en person att registrera anmälan som ärende.
// Uppgiften är idempotent per meddelande och stängs när ärendet registreras.
import { lastResortStart } from '@/lib/ediel/rulebook/lastResort'
import { supabaseService } from '@/lib/supabase/service'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpc: Rpc = (name, args) => (supabaseService.rpc as unknown as Rpc)(name, args)

export async function ensureLastResortNoticeTask(input: { companyId: string; messageId: string; receivedAt: string }): Promise<'created' | 'existing' | 'registered' | 'not_applicable'> {
  if (stockholmDateForInstant(input.receivedAt) < lastResortStart) return 'not_applicable'
  const { data, error } = await rpc('gridex_last_resort_notice_task_v1', { p_company_id: input.companyId, p_message_id: input.messageId })
  if (error) throw new Error(`last_resort_notice_task_failed:${error.message ?? 'okänt fel'}`)
  if (data !== 'created' && data !== 'existing' && data !== 'registered' && data !== 'not_applicable') throw new Error('last_resort_notice_task_unexpected_result')
  return data
}
