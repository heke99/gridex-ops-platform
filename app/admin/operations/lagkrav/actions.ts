'use server'

// Lagkrav från 2027-01-01 (rättningsplanen steg 3, spår C): kvitto för anmälan av
// uppsägning till nätföretaget och kvartalsinformation till kunder med anvisat
// avtal. Bolaget kommer från uppgiften och prövas med gridex_can_write_company.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { MASTERDATA_PERMISSIONS } from '@/lib/admin/masterdataPermissions'
import { completeGridTerminationNotice, GRID_TERMINATION_NOTICE_TASK_TYPE } from '@/lib/customer-contracts/terminationGridNotice'
import { canWriteOperationTaskCompany } from '@/lib/operations/db'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { supabaseService } from '@/lib/supabase/service'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import { stockholmDateTimeInputToUtc } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

const PAGE = '/admin/operations/lagkrav'

function text(formData: FormData, key: string): string {
  const value = formData.get(key)
  return typeof value === 'string' ? value.trim() : ''
}

function done(status: 'ok' | 'error', message: string): never {
  redirect(`${PAGE}?status=${status}&message=${encodeURIComponent(message)}`)
}

/** Läser uppgiften i användarens behörighet och kräver skrivrätt i uppgiftens bolag. */
async function writableTask(taskId: string, taskType: string) {
  const context = await requireAdminActionAccess([MASTERDATA_PERMISSIONS.WRITE])
  const scope = await resolveAdminTenantReadScope(context)
  if (!isUuid(taskId)) throw new Error('Uppgiften saknas.')
  const supabase = await createSupabaseServerClient()
  let query = supabase.from('customer_operation_tasks').select('id,company_id,customer_id,task_type,status,metadata')
    .eq('id', taskId).eq('task_type', taskType)
  if (scope.companyId) query = query.eq('company_id', scope.companyId)
  const { data: task, error } = await query.maybeSingle()
  if (error) throw error
  if (!task?.company_id || !await canWriteOperationTaskCompany(supabase, task.company_id)) {
    throw new Error('Uppgiften kan inte ändras i det här bolaget.')
  }
  return { context, task: task as { id: string; company_id: string; customer_id: string | null; status: string; metadata: Record<string, unknown> | null } }
}

async function audit(input: { actorUserId: string; companyId: string; entityId: string; action: string; metadata: Record<string, unknown> }) {
  const { error } = await supabaseService.from('audit_logs').insert({
    actor_user_id: input.actorUserId, company_id: input.companyId, entity_type: 'customer_operation_task',
    entity_id: input.entityId, action: input.action, metadata: input.metadata,
  })
  if (error) throw error
}

export async function registerGridTerminationNoticeReceiptAction(formData: FormData): Promise<void> {
  let message: string
  try {
    const { context, task } = await writableTask(text(formData, 'task_id'), GRID_TERMINATION_NOTICE_TASK_TYPE)
    const notifiedAt = stockholmDateTimeInputToUtc(text(formData, 'notified_at'), text(formData, 'offset') || null)
    const channel = text(formData, 'channel')
    const receiptReference = text(formData, 'receipt_reference')
    if (!channel || !receiptReference) throw new Error('Ange kanal och kvittoreferens.')
    const result = await completeGridTerminationNotice({
      companyId: task.company_id, taskId: task.id, notifiedAt, channel, receiptReference,
      actorUserId: context.userId, recordedAt: new Date().toISOString(),
    })
    await audit({ actorUserId: context.userId, companyId: task.company_id, entityId: task.id,
      action: 'grid_termination_notice_receipt_registered',
      metadata: { contractId: result.contractId, notifiedAt, channel, receiptReference, onTime: result.onTime } })
    message = result.onTime ? 'Anmälan är registrerad i tid.' : 'Anmälan är registrerad, men efter fristen.'
  } catch (error) {
    done('error', error instanceof Error ? error.message : 'Kvittot kunde inte sparas.')
  }
  revalidatePath(PAGE)
  revalidatePath('/admin/operations/tasks')
  done('ok', message)
}
