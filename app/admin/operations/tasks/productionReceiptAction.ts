'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { getEdielMessageById } from '@/lib/ediel/db'
import { isReceivedProduction, registerReceivedProduction } from '@/lib/ediel/production/productionReceipt'
import { canWriteOperationTaskCompany } from '@/lib/operations/db'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'

export type ProductionReceiptState = { registered: boolean; reasons: string[] } | null

/** NY.62: the handler has added what a received Z04D was waiting for and registers the rest of it from the task. */
export async function registerProductionReceiptAction(_previous: ProductionReceiptState, formData: FormData): Promise<ProductionReceiptState> {
  const context = await requireAdminActionAccess(['communication.write'])
  const scope = await resolveAdminTenantReadScope(context)
  const taskId = formData.get('task_id')
  if (typeof taskId !== 'string' || !taskId) throw new Error('Uppgiften saknas.')
  const supabase = await createSupabaseServerClient()
  let query = supabase.from('customer_operation_tasks').select('company_id,task_type,metadata').eq('id', taskId)
  if (scope.companyId) query = query.eq('company_id', scope.companyId)
  const { data: task, error } = await query.maybeSingle()
  if (error) throw error
  if (!task?.company_id || task.task_type !== 'ediel_supply_reception' || !await canWriteOperationTaskCompany(supabase, task.company_id)) {
    throw new Error('Uppgiften kan inte ändras i det här bolaget.')
  }
  const messageId = (task.metadata as Record<string, unknown> | null)?.lastResortMessageId
  const message = typeof messageId === 'string' ? await getEdielMessageById(messageId) : null
  // The task belongs to the company, so its message must too.
  if (!isReceivedProduction(message) || message.company_id !== task.company_id) throw new Error('Uppgiften gäller inte en mottagning av el.')
  const reasons = await registerReceivedProduction({ actorUserId: context.userId, message })
  revalidatePath('/admin/operations/tasks')
  revalidatePath('/admin/customers')
  return { registered: reasons.length === 0, reasons }
}
