'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { voidInvoiceDraftForAdmin } from '@/lib/billing/invoiceDraftVoid'
import { INVOICE_DRAFT_VOIDED } from '@/lib/billing/invoiceDraftVoidMessages'

function text(formData: FormData, key: string): string {
  const value = formData.get(key)
  return typeof value === 'string' ? value.trim() : ''
}

/** Makulerar utkastet. Sidan för ett makulerat utkast är tom, så personen kommer till månadens fakturor. */
export async function voidInvoiceDraftAction(formData: FormData): Promise<void> {
  const rejection = text(formData, 'decision') === 'void_rejected'
    ? { itemId: text(formData, 'item_id'), partnerChecked: text(formData, 'partner_checked') === 'yes' }
    : undefined
  const code = await voidInvoiceDraftForAdmin({ invoiceId: text(formData, 'invoice_id'), reason: text(formData, 'reason'), rejection })
  const query = new URLSearchParams({ draft_void: code })
  if (!INVOICE_DRAFT_VOIDED.includes(code)) redirect(`/admin/billing/invoices/${encodeURIComponent(text(formData, 'item_id'))}?${query}`)
  const month = text(formData, 'billing_month')
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) query.set('month', month)
  revalidatePath('/admin/billing')
  redirect(`/admin/billing?${query}`)
}
