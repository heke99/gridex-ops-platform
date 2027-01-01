import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import 'server-only'
import { supabaseService } from '@/lib/supabase/service'
import { isUuid } from '@/lib/validation/uuid'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
export type AnswerAlarmTaskStatus = { taskId: string; mail: 'sent' | 'waiting' | 'failed' | 'not_sent'; ownerMissing: boolean; mayAnswer: string[] }
export type AnswerAlarmRecipientView = { currentUserId: string | null; chosenUnavailable: boolean; owners: string[]; notSent: number; candidates: { userId: string; name: string }[] }

const ANSWER_TASKS = ['ediel_answer_review', 'ediel_response_risk', 'ediel_supply_reception', 'last_resort_notice']
const OPEN = ['open', 'in_progress', 'blocked', 'action_required']

/** Mejlets läge för sidans uppgifter, läst bolag för bolag. `null` betyder att det inte gick att läsa. */
export async function readAnswerAlarmStatus(tasks: readonly { id: string; company_id?: string | null; task_type: string; status: string }[]): Promise<Map<string, AnswerAlarmTaskStatus> | null> {
  const byCompany = new Map<string, string[]>()
  for (const task of tasks) if (task.company_id && ANSWER_TASKS.includes(task.task_type) && OPEN.includes(task.status)) byCompany.set(task.company_id, [...byCompany.get(task.company_id) ?? [], task.id])
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as Rpc
  try {
    const read = await mapWithConcurrency([...byCompany], 6, async ([companyId, ids]) => {
      const { data, error } = await rpc('gridex_answer_alarm_task_status_v1', { p_company: companyId, p_task_ids: ids })
      if (error || !Array.isArray(data)) throw new Error('answer_alarm_status_unavailable')
      return (data as AnswerAlarmTaskStatus[]).filter(row => ids.includes(row.taskId))
    })
    return new Map(read.flat().map(row => [row.taskId, row]))
  } catch { return null }
}

// Databasen prövar den inloggades egen session. Tjänstekontot kan inte välja någon.
async function sessionRpc(): Promise<Rpc> {
  const { createSupabaseServerClient } = await import('@/lib/supabase/server')
  const session = await createSupabaseServerClient()
  return session.rpc.bind(session) as unknown as Rpc
}
export async function readAnswerAlarmRecipient(companyId: string): Promise<AnswerAlarmRecipientView> {
  if (!isUuid(companyId)) throw new Error('answer_alarm_company_required')
  const { data, error } = await (await sessionRpc())('gridex_answer_alarm_recipient_view_v1', { p_company: companyId })
  const view = data as (AnswerAlarmRecipientView & { companyId?: string }) | null
  if (error || !view || view.companyId !== companyId || !Array.isArray(view.candidates) || !Array.isArray(view.owners)) throw new Error('answer_alarm_recipient_unavailable')
  return { currentUserId: view.currentUserId, chosenUnavailable: view.chosenUnavailable, owners: view.owners, notSent: view.notSent, candidates: view.candidates }
}
/** Tomt val betyder att larmen går till bolagets ägare. */
export async function saveAnswerAlarmRecipient(companyId: string, userId: string | null): Promise<'saved' | 'unchanged'> {
  if (!isUuid(companyId) || (userId !== null && !isUuid(userId))) throw new Error('answer_alarm_recipient_required')
  const { data, error } = await (await sessionRpc())('gridex_save_answer_alarm_recipient_v1', { p_company: companyId, p_user: userId })
  if (error || (data !== 'saved' && data !== 'unchanged')) throw new Error('answer_alarm_recipient_unverified')
  return data
}
