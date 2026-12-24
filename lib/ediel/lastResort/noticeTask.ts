// Mottagen Z04A eller Z04D: kvitto på mottagningen och en uppgift till en handläggare samma dag.
// Kvittot ger rätt till ett positivt APERAK. Leveransen kräver fortfarande sitt eget underlag.
// Omkörning av samma meddelande ger samma kvitto och samma uppgift.
import { reviewTask } from './applicationReview'
import { readSupplyReceptionNotice, supplyReceptionTask, type SupplyAnswer, type SupplyReceptionState } from '@/lib/ediel/lastResort/supplyReception'
import { supabaseService } from '@/lib/supabase/service'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpc: Rpc = (name, args) => (supabaseService.rpc as unknown as Rpc)(name, args)

export type SupplyReception = { periods: string[]; answerable: boolean; taskId: string | null; taskStatus: 'created' | 'existing' | 'registered' }

/** `refresh: false` skapar kvitto och uppgift men ändrar inget i en uppgift som redan finns. Med true får
 * uppgiften aktuellt läge; det en handläggare har ändrat står alltid kvar. Null när meddelandet inte är ett Z04A eller Z04D. */
export async function recordSupplyReception(input: { companyId: string; messageId: string; rawPayload: string; receivedAt: string; state: SupplyReceptionState; answer: SupplyAnswer; refresh: boolean }): Promise<SupplyReception | null> {
  const notice = readSupplyReceptionNotice(input.rawPayload)
  if (!notice) return null
  const ordinary = supplyReceptionTask(notice, input.state, input.answer, input.receivedAt)
  const task = notice.subtype === 'A' && ['missing', 'unrouted'].includes(input.answer)
    ? await reviewTask(input, notice, ordinary.dueAt) ?? ordinary : ordinary
  const { data, error } = await rpc('ediel_record_supply_reception_v1', { p_company_id: input.companyId, p_message_id: input.messageId,
    p_title: task.title, p_description: task.description, p_due_at: task.dueAt,
    p_urgent: input.answer !== 'positive' && input.answer !== 'partial', p_refresh: input.refresh })
  if (error) throw new Error(`supply_reception_failed:${error.message ?? 'okänt fel'}`)
  const result = data as { version?: unknown; messageId?: unknown; companyId?: unknown; periods?: unknown; receivedLines?: unknown; taskId?: unknown; taskStatus?: unknown } | null
  if (result?.version !== 1 || result.messageId !== input.messageId || result.companyId !== input.companyId || !Array.isArray(result.periods)
    || !Array.isArray(result.receivedLines) || !['created', 'existing', 'registered'].includes(String(result.taskStatus))
    || (result.taskId === null) !== (result.taskStatus === 'registered')) throw new Error('supply_reception_unexpected_result')
  return { periods: result.periods as string[], answerable: result.receivedLines.length > 0, taskId: result.taskId as string | null,
    taskStatus: result.taskStatus as SupplyReception['taskStatus'] }
}
