'use server'

// Lagkrav från 2027-01-01 (rättningsplanen steg 3, spår C): kvitto för anmälan av
// leverantörens uppsägning till systemansvarig (T26) och kvartalsinformation till kunder med anvisat
// avtal. Bolaget kommer från uppgiften och prövas med gridex_can_write_company.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { MASTERDATA_PERMISSIONS } from '@/lib/admin/masterdataPermissions'
import {
  completeGridTerminationNotice, EDIEL_TERMINATION_NOTICE_CHANNEL, GRID_TERMINATION_NOTICE_TASK_TYPE,
} from '@/lib/customer-contracts/terminationGridNotice'
import { ASSIGNED_SUPPLY_INFO_TASK_TYPE, sendAssignedSupplyQuarterlyInformation } from '@/lib/customer-notifications/assignedSupplyInformation'
import { canWriteOperationTaskCompany } from '@/lib/operations/db'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { supabaseService } from '@/lib/supabase/service'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import { stockholmDateTimeInputToUtc } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

import {
  safeMessage, noticeReceiptRefusal, NOTICE_CHANNEL_REQUIRED, NOTICE_LOG_FAILURE, QUARTERLY_LOG_FAILURE, NOTICE_FAILURE, QUARTERLY_FAILURE,
} from './feedback'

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
  let query = supabase.from('customer_operation_tasks').select('id,company_id,customer_id,site_id,metering_point_id,task_type,status,metadata')
    .eq('id', taskId).eq('task_type', taskType)
  if (scope.companyId) query = query.eq('company_id', scope.companyId)
  const { data: task, error } = await query.maybeSingle()
  if (error) throw error
  if (!task?.company_id || !await canWriteOperationTaskCompany(supabase, task.company_id)) {
    throw new Error('Uppgiften kan inte ändras i det här bolaget.')
  }
  return { context, task: task as { id: string; company_id: string; customer_id: string | null; site_id: string | null; metering_point_id: string | null; status: string; metadata: Record<string, unknown> | null } }
}

async function audit(input: { actorUserId: string; companyId: string; entityId: string; action: string; metadata: Record<string, unknown> }) {
  const { error } = await supabaseService.from('audit_logs').insert({
    actor_user_id: input.actorUserId, company_id: input.companyId, entity_type: 'customer_operation_task',
    entity_id: input.entityId, action: input.action, metadata: input.metadata,
  })
  if (error) throw error
}

export async function registerGridTerminationNoticeReceiptAction(formData: FormData): Promise<void> {
  let message: string | undefined
  try {
    const { context, task } = await writableTask(text(formData, 'task_id'), GRID_TERMINATION_NOTICE_TASK_TYPE)
    const notifiedAt = stockholmDateTimeInputToUtc(text(formData, 'notified_at'), text(formData, 'offset') || null)
    const channel = text(formData, 'channel')
    const receiptReference = text(formData, 'receipt_reference')
    const recipientEdielId = text(formData, 'recipient_ediel_id')
    if (!channel || !receiptReference || !recipientEdielId) throw new Error('Ange mottagare, kanal och kvittoreferens.')
    // Kanalen är ett kontrollerat val: Ediel eller id för en godkänd kanal, aldrig fri text.
    if (channel !== EDIEL_TERMINATION_NOTICE_CHANNEL && !isUuid(channel)) throw new Error(NOTICE_CHANNEL_REQUIRED)
    // Databasen prövar mottagare, kanalens godkännande för nätägaren, uppsägningstid och
    // köbesked; uppgiften förblir öppen vid avslag.
    const result = await completeGridTerminationNotice({
      companyId: task.company_id, taskId: task.id, notifiedAt, channel, receiptReference, recipientEdielId,
      actorUserId: context.userId, recordedAt: new Date().toISOString(),
    }).catch((error: unknown) => {
      const refusal = noticeReceiptRefusal(error)
      throw refusal ? new Error(refusal) : error
    })
    message = result.onTime ? 'notice-within' : 'notice-after'
    await audit({ actorUserId: context.userId, companyId: task.company_id, entityId: task.id,
      action: 'grid_termination_notice_receipt_registered',
      metadata: { contractId: result.contractId, notifiedAt, channel, receiptReference, recipientEdielId, onTime: result.onTime } })
  } catch (error) {
    if (message) {
      revalidatePath(PAGE)
      revalidatePath('/admin/operations/tasks')
      done('error', NOTICE_LOG_FAILURE)
    }
    done('error', safeMessage(error, NOTICE_FAILURE))
  }
  revalidatePath(PAGE)
  revalidatePath('/admin/operations/tasks')
  done('ok', message)
}

export async function sendAssignedSupplyQuarterlyInformationAction(formData: FormData): Promise<void> {
  let message: string | undefined
  try {
    const { context, task } = await writableTask(text(formData, 'task_id'), ASSIGNED_SUPPLY_INFO_TASK_TYPE)
    if (!task.customer_id) throw new Error('Uppgiften saknar kund.')
    const stillAssigned = text(formData, 'still_assigned') === 'yes'
    const result = await sendAssignedSupplyQuarterlyInformation({
      companyId: task.company_id, taskId: task.id, customerId: task.customer_id, siteId: task.site_id,
      meteringPointId: task.metering_point_id, sentAt: new Date().toISOString(), stillAssigned, actorUserId: context.userId,
    })
    message = result.nextTaskId ? 'quarterly-next' : 'quarterly-end'
    await audit({ actorUserId: context.userId, companyId: task.company_id, entityId: task.id,
      action: 'assigned_supply_quarterly_information_sent',
      metadata: { customerId: task.customer_id, nextTaskId: result.nextTaskId, onTime: result.onTime, stillAssigned } })
  } catch (error) {
    if (message) {
      revalidatePath(PAGE)
      revalidatePath('/admin/operations/tasks')
      done('error', QUARTERLY_LOG_FAILURE)
    }
    done('error', safeMessage(error, QUARTERLY_FAILURE))
  }
  revalidatePath(PAGE)
  revalidatePath('/admin/operations/tasks')
  done('ok', message)
}
