'use server'

// GDPR art. 18 (owner decision 2026-12-02, docs/gdpr/erasure-flow.md): a held invoice
// ("Spärrad – för granskning") is released when the restriction no longer covers invoice
// export (lifted, or an art. 18.2 exception documented for invoice_export). It returns to
// the approved selection and is exported separately; already sent invoices are never touched.
// The database re-checks billing_underlay.export, the tenant and the restriction.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'

import { requireAdminActionAccess } from '@/lib/admin/guards'
import { InvoiceExportRestrictionError, releaseRestrictedInvoiceExports } from '@/lib/gdpr/invoiceExportRestriction'
import { assertUserCanOperateCompany } from '@/lib/tenant/scope'
import { isUuid } from '@/lib/validation/uuid'

function field(formData: FormData, name: string): string {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

export async function releaseRestrictedInvoiceAction(formData: FormData): Promise<void> {
  const month = field(formData, 'billing_month')
  const query = new URLSearchParams(/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? { month } : {})
  try {
    const access = await requireAdminActionAccess({ allOf: ['billing_underlay.export'] })
    if (!access.companyId) throw new InvoiceExportRestrictionError('invoice_export_hold_forbidden')
    const companyId = await assertUserCanOperateCompany(access.userId, access.companyId)
    const itemId = field(formData, 'invoice_export_item_id')
    const groupInvoiceId = field(formData, 'group_invoice_id')
    if ((itemId && !isUuid(itemId)) || (groupInvoiceId && !isUuid(groupInvoiceId)) || (!itemId) === (!groupInvoiceId)) {
      throw new InvoiceExportRestrictionError('invoice_export_hold_invalid')
    }
    const result = await releaseRestrictedInvoiceExports({
      companyId, actorUserId: access.userId,
      itemIds: itemId ? [itemId] : [], groupInvoiceIds: groupInvoiceId ? [groupInvoiceId] : [],
    })
    query.set('released', String(result.releasedItemIds.length + result.releasedGroupInvoiceIds.length))
    if (result.stillRestrictedIds.length) query.set('still_restricted', String(result.stillRestrictedIds.length))
    revalidatePath('/admin/billing')
  } catch (error) {
    query.set('release_error', error instanceof InvoiceExportRestrictionError ? error.code : 'unknown')
  }
  redirect(`/admin/billing?${query.toString()}#restricted-invoices-heading`)
}
