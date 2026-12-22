'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { INVOICE_REBILL_PERMISSION, InvoiceRebillError, rebillCreditedInvoice, recalculateUninvoicedUnderlay } from '@/lib/billing/invoiceRebill'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'

export type RebillState = { status: 'idle' | 'success' | 'error'; message: string; underlays: Array<{ underlayId: string; month: string }> }

const failed = (message: string): RebillState => ({ status: 'error', message, underlays: [] })

/** Staff invoice a fully credited invoice again, or recalculate a basis that was never invoiced. The database checks everything again. */
export async function rebillAction(_previous: RebillState, formData: FormData): Promise<RebillState> {
  const invoiceId = String(formData.get('invoice_id') ?? ''), underlayId = String(formData.get('underlay_id') ?? '')
  const requestKey = String(formData.get('request_key') ?? ''), reason = String(formData.get('reason') ?? '')
  if (Boolean(invoiceId) === Boolean(underlayId) || !UUID_PATTERN.test(invoiceId || underlayId) || !UUID_PATTERN.test(requestKey)) {
    return failed('Ingenting sparades. Läs om sidan och försök igen.')
  }
  try {
    const base = await requireAdminActionAccess([INVOICE_REBILL_PERMISSION])
    const { companyId } = await resolveAdminSelectedCompanyReadScope(base, { allowMissing: true })
    if (!companyId) return failed('Välj ett bolag först.')
    const actor = await requireCompanyOperationalActionAccess(companyId, [INVOICE_REBILL_PERMISSION])
    const request = { companyId, actorUserId: actor.userId, requestKey: `rebill-${requestKey}`, reason }
    const { underlays } = invoiceId ? await rebillCreditedInvoice({ ...request, invoiceId }) : await recalculateUninvoicedUnderlay({ ...request, underlayId })
    for (const path of ['/admin/billing/invoices/[id]', '/admin/billing/underlays/[id]', '/admin/customers/[id]']) revalidatePath(path, 'page')
    return {
      status: 'success', underlays: underlays.map(({ underlayId: id, month }) => ({ underlayId: id, month })),
      message: 'Det nya underlaget är skapat. Prisberäkna, granska och godkänn fakturan som vanligt: inget skickas till kunden förrän den är godkänd.',
    }
  } catch (error) {
    if (error instanceof InvoiceRebillError) return failed(error.message)
    if (error instanceof Error && (['Unauthorized', 'Forbidden'].includes(error.message) || error.message.startsWith('Du saknar'))) {
      return failed('Du saknar behörighet att fakturera om i bolaget. Det görs av den som får besluta om kredit.')
    }
    console.error('invoice_rebill_failed', { code: (error as { code?: unknown })?.code ?? null })
    return failed('Svaret kunde inte bekräftas. Försök igen med samma knapp: perioden kan inte faktureras om två gånger.')
  }
}
