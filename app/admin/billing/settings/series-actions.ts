'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { BILLING_SETTINGS_PERMISSION } from '@/lib/billing/billingSettingsModel'
import { InvoiceNumberSeriesError, saveInvoiceNumberSeries } from '@/lib/billing/invoiceNumberSeries'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'

export type InvoiceSeriesActionState = { status: 'idle' | 'saved' | 'error'; message: string }
const failed = (message: string): InvoiceSeriesActionState => ({ status: 'error', message })
const field = (formData: FormData, name: string) => {
  const values = formData.getAll(name)
  return values.length === 1 && typeof values[0] === 'string' ? values[0].trim() : ''
}

/** Saves the selected company's number series for invoices. The database checks permission, environment and numbers again. */
export async function saveInvoiceNumberSeriesAction(_previous: InvoiceSeriesActionState, formData: FormData): Promise<InvoiceSeriesActionState> {
  let actor: Awaited<ReturnType<typeof requireAdminActionAccess>>
  try {
    actor = await requireAdminActionAccess([BILLING_SETTINGS_PERMISSION])
  } catch {
    return failed('Du saknar behörighet att ändra faktureringsinställningar för bolaget.')
  }
  const { companyId } = await resolveAdminSelectedCompanyReadScope(actor, { allowMissing: true })
  if (!companyId || field(formData, 'expected_company_id') !== companyId) {
    return failed('Bolagsvalet har ändrats sedan sidan visades. Ladda om sidan och försök igen.')
  }
  const prefix = field(formData, 'prefix').toUpperCase(), next = field(formData, 'next_number'), expected = field(formData, 'expected_next')
  if (!/^[A-Z]{2,8}$/.test(prefix)) return failed('Ange en förkortning med 2–8 bokstäver, A–Z.')
  if (!/^[0-9]{1,9}$/.test(next) || Number(next) < 1) return failed('Ange nästa nummer som ett heltal, minst 1.')
  if (!/^[0-9]{0,12}$/.test(expected)) return failed('Ladda om sidan och försök igen.')
  try {
    await requireCompanyOperationalForWrites(companyId)
    const { changed } = await saveInvoiceNumberSeries({
      companyId, actorUserId: actor.userId, environment: field(formData, 'expected_environment'),
      prefix, nextNumber: Number(next), expectedNext: expected ? Number(expected) : null,
    })
    for (const path of ['/admin/billing/settings', '/admin/billing', '/admin/platform/legal-readiness']) revalidatePath(path)
    return { status: 'saved', message: changed ? 'Nummerserien är sparad och används för nya fakturor.' : 'Inga ändringar att spara.' }
  } catch (error) {
    if (error instanceof InvoiceNumberSeriesError) return failed(error.message)
    console.error('invoice_number_series_save_failed', { code: (error as { code?: unknown })?.code ?? null })
    return failed('Nummerserien kunde inte sparas. Ladda om sidan och försök igen.')
  }
}
