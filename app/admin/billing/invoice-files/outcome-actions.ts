'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { confirmInvoiceFileDelivered, InvoiceFileOutcomeError, rejectInvoiceFile } from '@/lib/billing/invoiceFileOutcome'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'

export type InvoiceFileOutcomeState = { status: 'idle' | 'success' | 'error'; message: string }
const PERMISSION = 'billing_underlay.export'
const failed = (message: string): InvoiceFileOutcomeState => ({ status: 'error', message })
const invoiceCount = (n: number) => `${n} ${n === 1 ? 'faktura' : 'fakturor'}`

/** "Filen är skickad" issues the invoices in the file; "avvisade filen" frees them. The database checks everything again. */
export async function invoiceFileOutcomeAction(_previous: InvoiceFileOutcomeState, formData: FormData): Promise<InvoiceFileOutcomeState> {
  const fileId = String(formData.get('file_id') ?? ''), decision = formData.get('decision')
  const deliveredOn = String(formData.get('delivered_on') ?? ''), reason = String(formData.get('reason') ?? '').trim()
  if (!UUID_PATTERN.test(fileId) || (decision !== 'delivered' && decision !== 'rejected')) return failed('Ingenting sparades. Läs om sidan och försök igen.')
  if (decision === 'delivered' && !/^\d{4}-\d{2}-\d{2}$/.test(deliveredOn)) return failed('Ange vilken dag filen skickades.')
  try {
    const base = await requireAdminActionAccess([PERMISSION])
    const { companyId } = await resolveAdminSelectedCompanyReadScope(base, { allowMissing: true })
    if (!companyId) return failed('Välj ett bolag först.')
    const actor = await requireCompanyOperationalActionAccess(companyId, [PERMISSION])
    const scope = { companyId, fileId: fileId.toLowerCase(), actorUserId: actor.userId }
    const result = decision === 'delivered' ? await confirmInvoiceFileDelivered({ ...scope, deliveredOn }) : await rejectInvoiceFile({ ...scope, reason })
    for (const path of ['/admin/billing', '/admin/billing/invoices/[id]', '/admin/customers/[id]']) revalidatePath(path, 'page')
    if (result.outcome === 'rejected') return { status: 'success', message: `Filen är markerad som avvisad. ${invoiceCount(result.released)} kan läggas i en ny fil. Ingen av dem är utfärdad.` }
    const short = result.shortNotice > 0
      ? ` ${invoiceCount(result.shortNotice)} har kortare betaltid än 20 dagar räknat från dagen filen skickades. Be fakturaleverantören flytta förfallodagen.` : ''
    return { status: 'success', message: `Filen är markerad som skickad. ${invoiceCount(result.issued)} är nu ${result.issued === 1 ? 'utfärdad' : 'utfärdade'}.${short}` }
  } catch (error) {
    if (error instanceof InvoiceFileOutcomeError) return failed(error.message)
    if (error instanceof Error && (['Unauthorized', 'Forbidden'].includes(error.message) || error.message.startsWith('Du saknar'))) return failed('Du saknar behörighet att lämna besked om fakturafiler i bolaget.')
    console.error('invoice_file_outcome_failed', { code: (error as { code?: unknown })?.code ?? null })
    return failed('Svaret kunde inte bekräftas. Försök igen: samma besked kan inte sparas två gånger.')
  }
}
