import { requireInvoiceActionScope } from '@/lib/billing/consolidatedInvoiceAdmin'
import { INVOICE_DRAFT_VOID_MESSAGES } from '@/lib/billing/invoiceDraftVoidMessages'
import { isUnderlayWriteBusy } from '@/lib/billing/underlayPeriodOverlap'
import { supabaseService } from '@/lib/supabase/service'
import { isUuid } from '@/lib/validation/uuid'

/** Makulerar ett oskickat eller bekräftat avvisat utkast. Databasen kontrollerar båda vägarna separat. */
export async function voidInvoiceDraftForAdmin(input: {
  invoiceId: string
  reason: string
  rejection?: { itemId: string; partnerChecked: boolean }
}): Promise<string> {
  const { user, companyId } = await requireInvoiceActionScope()
  if (!isUuid(input.invoiceId)) return 'invoice_draft_void_not_found'
  const { rejection } = input
  if (rejection && !isUuid(rejection.itemId)) return 'invoice_draft_void_not_found'
  if (rejection && rejection.partnerChecked !== true) return 'invoice_rejection_confirmation_required'
  const args = { p_company_id: companyId, p_invoice_id: input.invoiceId, p_actor_user_id: user.id, p_reason: input.reason }
  const { data, error } = rejection
    ? await supabaseService.rpc('gridex_void_rejected_invoice_v1' as never, {
      ...args, p_item_id: rejection.itemId, p_partner_checked: rejection.partnerChecked,
    } as never)
    : await supabaseService.rpc('gridex_void_invoice_draft_v1' as never, args as never)
  if (error) {
    if (Object.hasOwn(INVOICE_DRAFT_VOID_MESSAGES, error.message)) return error.message
    if (isUnderlayWriteBusy(error)) return 'invoice_correction_source_busy'
    throw error
  }
  return (data as { remainingHold?: string | null } | null)?.remainingHold ? 'voided_still_held' : 'voided'
}
