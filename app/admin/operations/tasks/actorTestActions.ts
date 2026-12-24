'use server'

// NY.68: handläggaren avslutar ett ärende om ett hållet meddelande eller en avvisning med kod 110.
// Bolaget kommer från uppgiften, aldrig från formuläret, och behörigheten prövas i just det bolaget.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess, requireCompanyScopedActionAccess } from '@/lib/admin/guards'
import { ACTOR_TEST_CASE_SAVED, ACTOR_TEST_TASK_TYPE, closeActorTestCase, type ActorTestOutcome } from '@/lib/ediel/sla/actorTestWatch'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import { isUuid } from '@/lib/validation/uuid'

const PAGE = '/admin/operations/tasks'
const PERMISSION = ['communication.write']
const text = (formData: FormData, key: string) => { const value = formData.get(key); return typeof value === 'string' ? value.trim() : '' }
const done = (code: string): never => redirect(`${PAGE}?actorTest=${encodeURIComponent(code)}`)

function readOutcome(formData: FormData): ActorTestOutcome | null {
  const outcome = text(formData, 'outcome'), note = text(formData, 'note')
  if (outcome === 'notified_in_writing') return { outcome, note, notifiedOn: text(formData, 'notified_on') }
  return outcome === 'not_needed' || outcome === 'handled' ? { outcome, note } : null
}

export async function closeActorTestCaseAction(formData: FormData): Promise<void> {
  const context = await requireAdminActionAccess(PERMISSION)
  const taskId = text(formData, 'task_id'), outcome = readOutcome(formData)
  if (!isUuid(taskId) || !outcome) return done('actor_test_case_input_invalid')
  const scope = await resolveAdminTenantReadScope(context)
  const supabase = await createSupabaseServerClient()
  let query = supabase.from('customer_operation_tasks').select('company_id').eq('id', taskId).eq('task_type', ACTOR_TEST_TASK_TYPE)
  if (scope.companyId) query = query.eq('company_id', scope.companyId)
  const { data: task, error } = await query.maybeSingle()
  if (error) throw error
  if (!task?.company_id) return done('actor_test_case_not_open')
  await requireCompanyScopedActionAccess(task.company_id, PERMISSION)
  const code = await closeActorTestCase({ companyId: task.company_id, actorUserId: context.userId, taskId, outcome })
  if (code === ACTOR_TEST_CASE_SAVED) for (const path of [PAGE, '/admin/work-queue']) revalidatePath(path)
  done(code)
}
