import { requireInvoiceActionScope } from '@/lib/billing/consolidatedInvoiceAdmin'
import { INVOICE_DRAFT_VOID_MESSAGES } from '@/lib/billing/invoiceDraftVoidMessages'
import { isUnderlayWriteBusy } from '@/lib/billing/underlayPeriodOverlap'
import { supabaseService } from '@/lib/supabase/service'
import { isUuid } from '@/lib/validation/uuid'

/** Makulerar ett enskilt fakturautkast som aldrig har lämnat systemet och släpper dess låsta pris. Databasen prövar
 * behörighet, bolag och att inget är skickat. Svarar med koden för beskedet. */
export async function voidInvoiceDraftForAdmin(input: { invoiceId: string; reason: string }): Promise<string> {
  const { user, companyId } = await requireInvoiceActionScope()
  if (!isUuid(input.invoiceId)) return 'invoice_draft_void_not_found'
  const { data, error } = await supabaseService.rpc('gridex_void_invoice_draft_v1' as never, {
    p_company_id: companyId, p_invoice_id: input.invoiceId, p_actor_user_id: user.id, p_reason: input.reason,
  } as never)
  if (error) {
    if (Object.hasOwn(INVOICE_DRAFT_VOID_MESSAGES, error.message)) return error.message
    if (isUnderlayWriteBusy(error)) return 'invoice_correction_source_busy'
    throw error
  }
  return (data as { remainingHold?: string | null } | null)?.remainingHold ? 'voided_still_held' : 'voided'
}
