'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { changeInvoiceFileHandoff } from '@/lib/billing/invoiceFileHandoff'
import { assertUserCanOperateCompany } from '@/lib/tenant/scope'
import { isUuid } from '@/lib/validation/uuid'

export async function changeInvoiceFileHandoffAction(formData: FormData): Promise<void> {
  const field = (name: string) => { const value = formData.get(name); return typeof value === 'string' ? value.trim() : '' }
  const month = field('billing_month'), fileId = field('file_id'), undo = field('intent') === 'undo'
  const query = new URLSearchParams(/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? { month } : {})
  if (isUuid(fileId)) query.set('file', fileId)
  try {
    const access = await requireAdminActionAccess({ allOf: ['billing_underlay.export'] })
    if (!access.companyId || !isUuid(fileId) || (!undo && field('intent') !== 'confirm')) throw new Error('invoice_file_not_found')
    const companyId = await assertUserCanOperateCompany(access.userId, access.companyId)
    await changeInvoiceFileHandoff({ companyId, fileId, actorUserId: access.userId, undo })
    query.set('handoff', undo ? 'undone' : 'confirmed')
    revalidatePath('/admin/billing')
  } catch (error) {
    query.set('handoff_error', error instanceof Error && /^invoice_file_[a-z_]+$/.test(error.message) ? error.message : 'unknown')
  }
  redirect(`/admin/billing?${query.toString()}#invoice-file-heading`)
}
