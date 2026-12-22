'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { createInvoiceCorrectionTask } from '@/lib/billing/invoiceCreditFlow'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'

export type CorrectionTaskState = { status: 'idle' | 'success' | 'error'; message: string }

export async function createInvoiceCorrectionTaskAction(_previous: CorrectionTaskState, formData: FormData): Promise<CorrectionTaskState> {
  const invoiceId = String(formData.get('invoice_id') ?? ''), reason = String(formData.get('reason') ?? '').trim()
  if (!UUID_PATTERN.test(invoiceId)) return { status: 'error', message: 'Fakturan hittades inte. Läs om sidan.' }
  if (!reason || Array.from(reason).length > 1000) return { status: 'error', message: 'Beskriv felet med högst 1 000 tecken.' }
  try {
    const base = await requireAdminActionAccess(['billing_underlay.export'])
    const { companyId } = await resolveAdminSelectedCompanyReadScope(base, { allowMissing: true })
    if (!companyId) return { status: 'error', message: 'Välj ett bolag först.' }
    const actor = await requireCompanyOperationalActionAccess(companyId, ['billing_underlay.export'])
    const { created } = await createInvoiceCorrectionTask({ companyId, invoiceId, actorUserId: actor.userId, reason })
    revalidatePath('/admin/billing/invoices/[id]', 'page')
    return { status: 'success', message: created ? 'Uppgiften är skapad och finns under Uppgifter.' : 'En öppen uppgift finns redan för fakturan.' }
  } catch (error) {
    if (error instanceof Error && (['Unauthorized', 'Forbidden'].includes(error.message) || error.message.startsWith('Du saknar'))) {
      return { status: 'error', message: 'Du saknar behörighet att skapa uppgiften.' }
    }
    console.error('invoice_correction_task_failed', { code: (error as { code?: unknown })?.code ?? null })
    return { status: 'error', message: 'Uppgiften kunde inte skapas. Försök igen.' }
  }
}
