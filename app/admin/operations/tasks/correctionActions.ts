'use server'

// Beslut om en rättad mätuppgift för ett fakturerat, exporterat eller låst underlag. Bolaget kommer
// från uppgiften, aldrig från formuläret, och behörigheten prövas i just det bolaget.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess, requireCompanyScopedActionAccess } from '@/lib/admin/guards'
import { decideUnderlayCorrection, releaseCorrectedUnderlay, UnderlayCorrectionRefused } from '@/lib/billing/underlayCorrectionDecision'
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

/** Uppgiftens bolag, efter att behörigheten har prövats i just det bolaget. */
async function taskCompany(context: Awaited<ReturnType<typeof requireAdminActionAccess>>, taskId: string) {
  const scope = await resolveAdminTenantReadScope(context)
  const supabase = await createSupabaseServerClient()
  let query = supabase.from('customer_operation_tasks').select('company_id').eq('id', taskId).eq('task_type', UNDERLAY_CORRECTION_TASK_TYPE)
  if (scope.companyId) query = query.eq('company_id', scope.companyId)
  const { data: task, error } = await query.maybeSingle()
  if (error) throw error
  if (!task?.company_id) done('billing_correction_task_not_found')
  await requireCompanyScopedActionAccess(task.company_id, PERMISSION)
  return task.company_id as string
}

async function finish(save: () => Promise<string>): Promise<never> {
  let code: string, saved = true
  try {
    code = await save()
  } catch (failure) {
    if (!(failure instanceof UnderlayCorrectionRefused)) throw failure
    code = failure.code
    saved = false
  }
  if (saved) for (const path of [PAGE, '/admin/work-queue', '/admin/billing']) revalidatePath(path)
  done(code)
}

export async function decideUnderlayCorrectionAction(formData: FormData): Promise<void> {
  const context = await requireAdminActionAccess(PERMISSION)
  const taskId = text(formData, 'task_id'), decision = text(formData, 'decision')
  if (!isUuid(taskId) || (decision !== 'invoice_stands' && decision !== 'credited')) done('billing_correction_decision_invalid')
  const companyId = await taskCompany(context, taskId)
  await finish(async () => {
    await decideUnderlayCorrection({ companyId, taskId, actorUserId: context.userId, decision,
      reason: text(formData, 'reason'), creditReference: decision === 'credited' ? text(formData, 'credit_reference') || null : null })
    return decision
  })
}

/** Makulerar utkastet, avbryter den stoppade exporten eller släpper priset. Formuläret bär det underlag som personen
 * såg; databasen prövar att det är uppgiftens eget och att inget har lämnat systemet. */
export async function releaseCorrectedUnderlayAction(formData: FormData): Promise<void> {
  const context = await requireAdminActionAccess(PERMISSION)
  const taskId = text(formData, 'task_id'), underlayId = text(formData, 'underlay_id'), action = text(formData, 'action')
  if (!isUuid(taskId) || !isUuid(underlayId) || (action !== 'void_draft' && action !== 'cancel_export' && action !== 'release_price')) done('corrected_release_invalid')
  const companyId = await taskCompany(context, taskId)
  await finish(async () => {
    const { recalculable } = await releaseCorrectedUnderlay({ companyId, taskId, underlayId, actorUserId: context.userId, action,
      reason: text(formData, 'reason'), partnerChecked: formData.get('partner_checked') === 'yes' })
    return recalculable ? action : 'released_still_held'
  })
}
