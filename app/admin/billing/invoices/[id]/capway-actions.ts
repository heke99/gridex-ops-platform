'use server'

import { revalidatePath } from 'next/cache'
import { redirect, unstable_rethrow } from 'next/navigation'
import { requireInvoiceActionScope } from '@/lib/billing/consolidatedInvoiceAdmin'
import { retryCapwayInvoice } from '@/lib/billing/invoiceApprovedDispatch'
import { customerFileAccess } from '@/lib/customers/protectedIdentity'
import { isUuid } from '@/lib/validation/uuid'

export async function retryCapwayInvoiceAction(form: FormData) {
  const { user, companyId } = await requireInvoiceActionScope()
  const itemId = String(form.get('item') ?? '')
  const invoiceId = String(form.get('invoice') ?? '')
  const taskId = String(form.get('task') ?? '')
  const updatedAt = String(form.get('version') ?? '')
  if (form.get('company') !== companyId || ![itemId, invoiceId, taskId].every(isUuid) || !updatedAt ||
    await customerFileAccess({ companyId, userId: user.id }, itemId, 'invoice') === 'denied') {
    throw Error('Kontrollera bolag och faktura.')
  }
  let result = 'check'
  try {
    result = await retryCapwayInvoice({ companyId, itemId, actorUserId: user.id }, { taskId, updatedAt, invoiceId })
  } catch (error) {
    unstable_rethrow(error)
    // Vid osäkert besked ska personen först stämma av fakturan.
  }
  const path = '/admin/billing/invoices/' + itemId
  revalidatePath('/admin/billing')
  revalidatePath(path)
  redirect(path + '?capway=' + encodeURIComponent(result))
}
