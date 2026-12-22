'use server'

// Beslut om en rättad mätuppgift för ett fakturerat, exporterat eller låst underlag. Bolaget kommer
// från uppgiften, aldrig från formuläret, och behörigheten prövas i just det bolaget.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess, requireCompanyScopedActionAccess } from '@/lib/admin/guards'
import { decideUnderlayCorrection, UnderlayCorrectionRefused } from '@/lib/billing/underlayCorrectionDecision'
import { UNDERLAY_CORRECTION_TASK_TYPE } from '@/lib/billing/underlayCorrectionTask'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import { isUuid } from '@/lib/validation/uuid'

const PAGE = '/admin/operations/tasks'
const PERMISSION = ['billing_underlay.write']

function text(formData: FormData, key: string): string {
  const value = formData.get(key)
  return typeof value === 'string' ? value.trim() : ''
}

function done(code: string): never {
  redirect(`${PAGE}?decision=${encodeURIComponent(code)}`)
}

export async function decideUnderlayCorrectionAction(formData: FormData): Promise<void> {
  const context = await requireAdminActionAccess(PERMISSION)
  const taskId = text(formData, 'task_id'), decision = text(formData, 'decision')
  if (!isUuid(taskId) || (decision !== 'invoice_stands' && decision !== 'credited')) done('billing_correction_decision_invalid')
  const scope = await resolveAdminTenantReadScope(context)
  const supabase = await createSupabaseServerClient()
  let query = supabase.from('customer_operation_tasks').select('company_id').eq('id', taskId).eq('task_type', UNDERLAY_CORRECTION_TASK_TYPE)
  if (scope.companyId) query = query.eq('company_id', scope.companyId)
  const { data: task, error } = await query.maybeSingle()
  if (error) throw error
  if (!task?.company_id) done('billing_correction_task_not_found')
  await requireCompanyScopedActionAccess(task.company_id, PERMISSION)
  let refusal: string | null = null
  try {
    await decideUnderlayCorrection({ companyId: task.company_id, taskId, actorUserId: context.userId, decision,
      reason: text(formData, 'reason'), creditReference: decision === 'credited' ? text(formData, 'credit_reference') || null : null })
  } catch (failure) {
    if (!(failure instanceof UnderlayCorrectionRefused)) throw failure
    refusal = failure.code
  }
  if (refusal) done(refusal)
  revalidatePath(PAGE)
  revalidatePath('/admin/work-queue')
  revalidatePath('/admin/billing')
  done(decision)
}
