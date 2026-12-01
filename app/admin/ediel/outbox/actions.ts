'use server'

import { getOperationalCompanyScope } from '@/lib/tenant/scope'
import { revalidatePath } from 'next/cache'
import { requireEdielSendActionAccess } from '@/lib/ediel/actionAccess'
import { processEdielOutbox } from '@/lib/ediel/outbox/processEdielOutbox'
import { sendOutboxItem } from '@/lib/ediel/outbox/sendOutboxItem'
import { supabaseService } from '@/lib/supabase/service'

function formString(value: FormDataEntryValue | null): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function readOutboxLimit(formData: FormData): number {
  const values = formData.getAll('limit')
  const [value] = values
  const limit = typeof value === 'string' ? Number(value) : NaN
  if (values.length !== 1 || !Number.isSafeInteger(limit) || limit < 1) {
    throw new Error('Ange ett positivt heltal för Ediel-kön.')
  }
  return Math.min(limit, 100)
}

function readOutboxEnvironment(formData: FormData): 'test' | 'production' | null {
  const values = formData.getAll('environment')
  const [environment] = values
  if (values.length !== 1 || (environment !== '' && environment !== 'test' && environment !== 'production')) {
    throw new Error('Välj en giltig miljö för Ediel-kön.')
  }
  return environment === '' ? null : environment
}

async function requireSelectedOutboxCompany(context: { userId: string; companyId?: string | null }): Promise<string> {
  // The guard's canonical company is the authorization scope; it must be an
  // explicit company and match the operational view before any queue run.
  const companyId = context.companyId ?? null
  if (!companyId) throw new Error('Välj ett bolag för att processa utkorgen.')
  const companyScope = await getOperationalCompanyScope(context.userId)
  if (companyScope.companyId !== companyId) {
    throw new Error('Ladda om utkorgen och kontrollera valt bolag före körning.')
  }
  return companyId
}

export async function processEdielOutboxAction(formData: FormData) {
  const context = await requireEdielSendActionAccess()
  const companyId = await requireSelectedOutboxCompany(context)
  const environment = readOutboxEnvironment(formData)
  const limit = readOutboxLimit(formData)

  await processEdielOutbox({
    actorUserId: context.userId,
    companyId,
    environment,
    limit,
  })

  revalidatePath('/admin/ediel/outbox')
  revalidatePath('/admin/ediel/automation')
  revalidatePath('/admin/ediel/messages')
}

export async function processEdielOutboxWithResultAction(
  _previous: { processed: number; sent: number; failed: number; blocked: number; deliveryUncertain: number; stoppedBy: string | null } | null,
  formData: FormData,
) {
  const context = await requireEdielSendActionAccess()
  const companyId = await requireSelectedOutboxCompany(context)
  const environment = readOutboxEnvironment(formData)
  const limit = readOutboxLimit(formData)
  const run = await processEdielOutbox({
    actorUserId: context.userId,
    companyId,
    environment,
    limit,
  })
  revalidatePath('/admin/ediel/outbox')
  revalidatePath('/admin/ediel/automation')
  revalidatePath('/admin/ediel/messages')
  return { processed: run.processed, sent: run.sent, failed: run.failed, blocked: run.blocked,
    deliveryUncertain: run.deliveryUncertain, stoppedBy: run.stoppedBy }
}

export async function sendSingleEdielOutboxItemAction(formData: FormData) {
  const context = await requireEdielSendActionAccess()
  const outboxItemId = formString(formData.get('outboxItemId'))
  if (!outboxItemId) throw new Error('outboxItemId saknas')
  const companyId = await requireSelectedOutboxCompany(context)
  // The item must belong to the selected company before it is claimed.
  const { data: owned, error } = await supabaseService
    .from('ediel_outbox')
    .select('id')
    .eq('id', outboxItemId)
    .eq('company_id', companyId)
    .maybeSingle()
  if (error) throw error
  if (!owned) throw new Error('Utkorgsposten hittades inte för valt bolag.')

  await sendOutboxItem({ actorUserId: context.userId, outboxItemId })

  revalidatePath('/admin/ediel/outbox')
  revalidatePath('/admin/ediel/automation')
  revalidatePath('/admin/ediel/messages')
}
