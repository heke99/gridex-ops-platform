'use server'

// Bolaget kommer från uppgiften, aldrig från formuläret, och behörigheten prövas i just det bolaget.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess, requireCompanyScopedActionAccess } from '@/lib/admin/guards'
import { PRODUCTION_CREDIT_TASK_TYPE } from '@/lib/billing/productionCreditDecision'
import { decideProductionCredit, ProductionCreditRefused } from '@/lib/billing/productionCreditTask'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import { isUuid } from '@/lib/validation/uuid'

const PAGE = '/admin/operations/tasks'
const PERMISSION = ['billing_underlay.write']

function done(code: string): never {
  redirect(`${PAGE}?decision=${encodeURIComponent(code)}`)
}

export async function decideProductionCreditAction(formData: FormData): Promise<void> {
  const context = await requireAdminActionAccess(PERMISSION)
  const taskId = String(formData.get('task_id') ?? '').trim(), decision = String(formData.get('decision') ?? '')
  if (!isUuid(taskId) || (decision !== 'whole' && decision !== 'own')) done('production_credit_decision_invalid')
  const scope = await resolveAdminTenantReadScope(context)
  const supabase = await createSupabaseServerClient()
  let query = supabase.from('customer_operation_tasks').select('company_id').eq('id', taskId).eq('task_type', PRODUCTION_CREDIT_TASK_TYPE)
  if (scope.companyId) query = query.eq('company_id', scope.companyId)
  const { data: task, error } = await query.maybeSingle()
  if (error) throw error
  if (!task?.company_id) done('production_credit_task_not_found')
  await requireCompanyScopedActionAccess(task.company_id, PERMISSION)
  try {
    await decideProductionCredit({ companyId: task.company_id, taskId, actorUserId: context.userId, decision, reason: String(formData.get('reason') ?? '').trim() })
  } catch (failure) {
    if (!(failure instanceof ProductionCreditRefused)) throw failure
    done(failure.code)
  }
  for (const path of [PAGE, '/admin/work-queue', '/admin/billing']) revalidatePath(path)
  done(`production_credit_${decision}`)
}
