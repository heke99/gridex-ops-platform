'use server'

// Lagkrav från 2027-01-01: kvitto för den skriftliga anmälan av en annan uppsägning än hävning
// (SV.07, T26), ansvarig person för uppgiften och kvartalsinformation till kunder med anvisat avtal.
// Hävning anmäls med Z08H och stängs av positivt APERAK, inte här. Bolaget kommer från uppgiften och prövas med gridex_can_write_company.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { MASTERDATA_PERMISSIONS } from '@/lib/admin/masterdataPermissions'
import {
  assignTerminationNotice, completeGridTerminationNotice, GRID_TERMINATION_NOTICE_TASK_TYPE,
} from '@/lib/customer-contracts/terminationGridNotice'
import { retryContractConfirmation } from '@/lib/customer-contracts/confirmationDelivery'
import { listPendingCompanySigners, refuseCompanySigner, setSignerAuthorityMode } from '@/lib/customer-contracts/companySigner'
import { isSignerAuthorityMode } from '@/lib/customer-contracts/organizationSigning'
import { ASSIGNED_SUPPLY_INFO_TASK_TYPE, sendAssignedSupplyQuarterlyInformation } from '@/lib/customer-notifications/assignedSupplyInformation'
import { canWriteOperationTaskCompany } from '@/lib/operations/db'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { supabaseService } from '@/lib/supabase/service'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import { stockholmDateTimeInputToUtc } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

import {
  safeMessage, noticeAssignRefusal, noticeReceiptRefusal, ASSIGN_CHOOSE, ASSIGN_FAILURE, NOTICE_CHANNEL_REQUIRED, NOTICE_FIELDS_REQUIRED, NOTICE_LOG_FAILURE, QUARTERLY_LOG_FAILURE, NOTICE_FAILURE, QUARTERLY_FAILURE,
  CONFIRMATION_RETRY_FAILURE, SIGNER_FAILURE, SIGNER_NOT_WAITING,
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
    const channelId = text(formData, 'channel_id')
    const receiptReference = text(formData, 'receipt_reference')
    const recipientEdielId = text(formData, 'recipient_ediel_id')
    const content = text(formData, 'content')
    if (!content || !receiptReference || !recipientEdielId) throw new Error(NOTICE_FIELDS_REQUIRED)
    // Kontaktvägen är id för en godkänd kontaktväg hos nätföretaget, aldrig fri text.
    if (!isUuid(channelId)) throw new Error(NOTICE_CHANNEL_REQUIRED)
    // Databasen prövar mottagare, kontaktvägens godkännande för nätföretaget, uppsägningstid,
    // innehåll och köbesked; uppgiften förblir öppen vid avslag.
    const result = await completeGridTerminationNotice({
      companyId: task.company_id, taskId: task.id, notifiedAt, channelId, receiptReference, recipientEdielId, content,
      actorUserId: context.userId, recordedAt: new Date().toISOString(),
    }).catch((error: unknown) => {
      const refusal = noticeReceiptRefusal(error)
      throw refusal ? new Error(refusal) : error
    })
    message = result.onTime ? 'notice-within' : 'notice-after'
    await audit({ actorUserId: context.userId, companyId: task.company_id, entityId: task.id,
      action: 'grid_termination_notice_receipt_registered',
      metadata: { contractId: result.contractId, notifiedAt, channelId, receiptReference, recipientEdielId, onTime: result.onTime } })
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

/** Behörig person utser eller byter ansvarig. Databasen prövar båda personerna och loggar bytet. */
export async function assignGridTerminationNoticeAction(formData: FormData): Promise<void> {
  try {
    const { context, task } = await writableTask(text(formData, 'task_id'), GRID_TERMINATION_NOTICE_TASK_TYPE)
    const responsibleUserId = text(formData, 'responsible_user_id')
    if (!isUuid(responsibleUserId)) throw new Error(ASSIGN_CHOOSE)
    await assignTerminationNotice({ companyId: task.company_id, actorUserId: context.userId, taskId: task.id, responsibleUserId }).catch((error: unknown) => {
      const refused = noticeAssignRefusal(error)
      throw refused ? new Error(refused) : error
    })
  } catch (error) {
    done('error', safeMessage(error, ASSIGN_FAILURE))
  }
  revalidatePath(PAGE)
  revalidatePath('/admin/operations/tasks')
  done('ok', 'notice-assigned')
}

export async function sendAssignedSupplyQuarterlyInformationAction(formData: FormData): Promise<void> {
  let message: string | undefined
  try {
    const { context, task } = await writableTask(text(formData, 'task_id'), ASSIGNED_SUPPLY_INFO_TASK_TYPE)
    if (!task.customer_id) throw new Error('Uppgiften saknar kund.')
    const stillAssigned = text(formData, 'still_assigned') === 'yes'
    await sendAssignedSupplyQuarterlyInformation({
      companyId: task.company_id, taskId: task.id, customerId: task.customer_id, siteId: task.site_id,
      meteringPointId: task.metering_point_id, sentAt: new Date().toISOString(), stillAssigned, actorUserId: context.userId,
    })
    message = stillAssigned ? 'quarterly-next' : 'quarterly-end'
    await audit({ actorUserId: context.userId, companyId: task.company_id, entityId: task.id,
      action: 'assigned_supply_quarterly_information_queued',
      metadata: { customerId: task.customer_id, stillAssigned } })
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

/** PROD-84: starta om en avtalsbekräftelse som slutat försöka. Databasen prövar kopplingen och loggar vem. */
export async function retryContractConfirmationAction(formData: FormData): Promise<void> {
  let restarted = false
  try {
    const context = await requireAdminActionAccess(['contracts.write'])
    const [companyId, contractId, requestId] = ['company_id', 'contract_id', 'request_id'].map((key) => text(formData, key))
    if (![companyId, contractId, requestId].every(isUuid)) throw new Error(CONFIRMATION_RETRY_FAILURE)
    const scope = await resolveAdminTenantReadScope(context)
    if ((scope.companyId && scope.companyId !== companyId) || !await canWriteOperationTaskCompany(await createSupabaseServerClient(), companyId)) {
      throw new Error('Uppgiften kan inte ändras i det här bolaget.')
    }
    restarted = await retryContractConfirmation({ companyId, contractId, requestId, actorUserId: context.userId })
  } catch (error) {
    done('error', safeMessage(error, CONFIRMATION_RETRY_FAILURE))
  }
  revalidatePath(PAGE)
  done('ok', restarted ? 'confirmation-retry' : 'confirmation-running')
}

async function signerContext(formData: FormData, permissions: string[]) {
  const context = await requireAdminActionAccess(permissions)
  const companyId = text(formData, 'company_id')
  if (!isUuid(companyId)) throw new Error(SIGNER_FAILURE)
  const scope = await resolveAdminTenantReadScope(context)
  const client = await createSupabaseServerClient()
  if ((scope.companyId && scope.companyId !== companyId) || !await canWriteOperationTaskCompany(client, companyId)) {
    throw new Error('Uppgiften kan inte ändras i det här bolaget.')
  }
  return { companyId, client, actorUserId: context.userId }
}

/** Fullmakten måste vara en företagsfullmakt i valt bolag som väntar på just den här kontrollen. */
async function pendingSigner(companyId: string, formData: FormData): Promise<string> {
  const id = text(formData, 'power_of_attorney_id')
  if (!isUuid(id) || !(await listPendingCompanySigners(companyId)).some((row) => row.powerOfAttorneyId === id)) throw new Error(SIGNER_NOT_WAITING)
  return id
}

export async function setSignerAuthorityModeAction(formData: FormData): Promise<void> {
  try {
    const { companyId, actorUserId } = await signerContext(formData, ['contracts.write'])
    const mode = text(formData, 'mode')
    if (!isSignerAuthorityMode(mode)) throw new Error(SIGNER_FAILURE)
    await setSignerAuthorityMode({ companyId, actorUserId, mode })
  } catch (error) {
    done('error', safeMessage(error, SIGNER_FAILURE))
  }
  revalidatePath(PAGE)
  done('ok', 'signer-mode')
}

export async function confirmCompanySignerAction(formData: FormData): Promise<void> {
  try {
    const { companyId, client } = await signerContext(formData, ['customers.write'])
    const id = await pendingSigner(companyId, formData)
    // Samma beslut som på kundkortet: databasen prövar den inloggade och skriver vem som kontrollerade.
    const { data, error } = await client.rpc('gridex_verify_power_of_attorney_v1' as never, { p_power_of_attorney_id: id, p_decision_reason: null } as never)
    if (error) throw error
    if ((data as { status?: string } | null)?.status !== 'signed') throw new Error(SIGNER_FAILURE)
  } catch (error) {
    done('error', safeMessage(error, SIGNER_FAILURE))
  }
  revalidatePath(PAGE)
  done('ok', 'signer-confirmed')
}

export async function refuseCompanySignerAction(formData: FormData): Promise<void> {
  try {
    const { companyId, actorUserId } = await signerContext(formData, ['customers.write'])
    await refuseCompanySigner({ companyId, actorUserId, powerOfAttorneyId: await pendingSigner(companyId, formData) })
  } catch (error) {
    done('error', safeMessage(error, SIGNER_FAILURE))
  }
  revalidatePath(PAGE)
  done('ok', 'signer-refused')
}
