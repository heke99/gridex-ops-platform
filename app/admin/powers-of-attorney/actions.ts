'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { assertCompanyAccessForGuard } from '@/lib/tenant/entityGuards'
import { assertUserCanOperateCompany } from '@/lib/tenant/scope'
import { linkMailAttachmentCustomer } from '@/lib/customers/mailAttachmentCustomer'
import { tenantInsert } from '@/lib/supabase/tenantQuery'
import { ensurePoaPdfArchive } from '@/lib/customers/poaDocuments'
import { isUuid } from '@/lib/validation/uuid'
import { resolveManualReplyReview } from '@/lib/inbound-mail/manualReplyReview'

export async function resolvePoaReplyAction(form: FormData) {
  const guard = await requireAdminActionAccess(['poa.write', 'customers.write'])
  const requestId = String(form.get('request_id') ?? '')
  const powerOfAttorneyId = String(form.get('poa_id') ?? '')
  if (!guard.isPlatformAdmin && !guard.companyId) throw new Error('Bolagskoppling saknas.')
  const client = await createSupabaseServerClient()
  let query = client.from('grid_owner_information_requests').select('id,company_id,customer_id,poa_id').eq('id', requestId).eq('poa_id', powerOfAttorneyId)
  if (!guard.isPlatformAdmin) query = query.eq('company_id', guard.companyId!)
  const { data, error } = await query.maybeSingle()
  if (error) throw error
  if (!data?.company_id) throw new Error('Ärendet hittades inte.')
  await assertCompanyAccessForGuard(data.company_id, guard)
  await assertUserCanOperateCompany(guard.userId, data.company_id)
  await resolveManualReplyReview({ companyId: data.company_id, requestId, powerOfAttorneyId, actorUserId: guard.userId,
    note: String(form.get('resolution_note') ?? '') })
  revalidatePath('/admin/powers-of-attorney')
  revalidatePath('/admin/manual-requests')
  if (data.customer_id) revalidatePath(`/admin/customers/${data.customer_id}`)
}

/** Skapar den saknade PDF:en från det sparade godkännandet. Själva läsningen av en fullmakt skriver aldrig något. */
export async function createPoaDocumentAction(form: FormData) {
  const guard = await requireAdminActionAccess(['poa.write', 'customers.write'])
  const powerOfAttorneyId = String(form.get('poa_id') ?? '')
  if (!isUuid(powerOfAttorneyId)) throw new Error('Ogiltig fullmaktsreferens.')
  if (!guard.isPlatformAdmin && !guard.companyId) throw new Error('Bolagskoppling saknas.')
  const client = await createSupabaseServerClient()
  let query = client.from('powers_of_attorney').select('company_id,customer_id').eq('id', powerOfAttorneyId)
  if (!guard.isPlatformAdmin) query = query.eq('company_id', guard.companyId!)
  const { data, error } = await query.maybeSingle()
  if (error) throw error
  if (!data?.company_id || !data.customer_id) throw new Error('Fullmakten hittades inte.')
  await assertCompanyAccessForGuard(data.company_id, guard)
  await assertUserCanOperateCompany(guard.userId, data.company_id)
  const document = await ensurePoaPdfArchive({ companyId: data.company_id, customerId: data.customer_id, powerOfAttorneyId })
  const logged = await tenantInsert(data.company_id, 'audit_logs', { actor_user_id: guard.userId,
    action: 'POWER_OF_ATTORNEY_PDF_CREATED', entity_type: 'powers_of_attorney', entity_id: powerOfAttorneyId, new_values: { document_path: document.path } })
  if (logged.error) throw new Error('PDF:en är sparad, men åtgärden kunde inte loggas. Läs om sidan och meddela driften.')
  revalidatePath('/admin/powers-of-attorney')
}

/** PROV.A05 / R19: the database checks that the person holds customers.protected_identity.manage in the attachment's company. */
export async function linkMailAttachmentCustomerAction(_previous: { ok: boolean; message: string } | null, form: FormData) {
  const guard = await requireAdminActionAccess(['documents.read'])
  const decisionId = String(form.get('decision_id') ?? ''), customerNumber = String(form.get('customer_number') ?? '').trim()
  if (!isUuid(decisionId) || !customerNumber) return { ok: false, message: 'Ange kundnumret.' }
  const result = await linkMailAttachmentCustomer({ actorUserId: guard.userId, decisionId, customerNumber })
  revalidatePath('/admin/powers-of-attorney')
  return result
}
