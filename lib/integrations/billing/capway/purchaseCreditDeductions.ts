import { CapwayApiError } from '@/lib/integrations/billing/capway/client'
import { tenantDb } from '@/lib/supabase/tenantDb'

// QB21 (owner decision 2026-12-20): a credit note is deducted on the next invoice on every path, also when the
// invoice is sold to Capway (financing mode factoring_with_recourse / factoring_without_recourse, "köp efter
// skapande"). The create request carries the same credit rows as the direct path (capwayCreditDebtRows) and the
// reduced amount to pay; gridex_reserve_purchase_capway_invoice_v1 checks them and allocates them when the
// create is reserved.
//
// Capway has not confirmed that a purchasable (sold) debt may carry negative credit rows. The path fails
// closed: when Capway definitively rejects the create, the allocation is released, the invoice stays unsold
// and is parked for staff with CAPWAY_PURCHASE_CREDIT_REJECTED_MESSAGE. It is never retried or sold without
// the deduction. An uncertain outcome (network, timeout, 408/409/425/429, 5xx) releases nothing: it is
// reconciled like any other reserved partner effect.
//
// When Capway answers, adjust here and in capwayCreditDebtRows (payloadBuilder.ts):
//   * the Capway connection setting purchase_credit_rows = false makes the sale path stop before any partner
//     call when a credit is due (instead of sending credit rows): the invoice is parked and the credit waits;
//   * the row shape (itemReference, texts, extra fields) is free to change; the database checks only
//     rowReference, itemNetAmount, rowPrincipalAmount, vatAmount and includingVAT of the KR- rows and that the
//     debt totals are the sum of all rows.

/** Whether the sale path sends credit rows to Capway: yes unless the connection sets purchase_credit_rows = false. */
export function capwayPurchaseSendsCreditRows(rawSettings: Record<string, unknown> | null | undefined): boolean {
  return rawSettings?.purchase_credit_rows !== false
}

export const CAPWAY_PURCHASE_CREDIT_REJECTED = 'capway_purchase_credit_rejected'
export const CAPWAY_PURCHASE_CREDIT_REJECTED_MESSAGE =
  'Capway avvisade fakturan med kreditavdrag på försäljningsvägen. Fakturan är inte såld och inte skickad. '
  + 'Avdraget är frigjort och dras på kundens nästa faktura. Kontrollera fakturan innan den skickas på annat sätt.'

export const CAPWAY_PURCHASE_CREDIT_HELD = 'capway_purchase_credit_not_supported'
export const CAPWAY_PURCHASE_CREDIT_HELD_MESSAGE =
  'Fakturan har kreditavdrag och kan inte säljas till Capway förrän Capway bekräftat att en såld faktura får bära '
  + 'kreditrader. Fakturan skickades inte; avdraget väntar.'

export const CAPWAY_PURCHASE_REJECTED_WITH_CREDIT = 'capway_purchase_rejected_with_credit'
export const CAPWAY_PURCHASE_REJECTED_WITH_CREDIT_MESSAGE =
  'Capway skapade fakturan med kreditavdrag men avvisade köpet. Fakturan är inte såld. Avdraget ligger kvar på '
  + 'fakturan hos Capway och frigörs om fakturan makuleras.'

/** The HTTP status of a definitive Capway rejection (4xx except 408/409/425/429), otherwise null. */
export function definitiveCapwayRejection(error: unknown): number | null {
  if (!(error instanceof CapwayApiError) || error.kind !== 'http' || error.httpStatus === null) return null
  const status = error.httpStatus
  return status >= 400 && status <= 499 && ![408, 409, 425, 429].includes(status) ? status : null
}

/**
 * Releases the credit allocated to a sale-path create that Capway definitively rejected and parks the item for
 * staff, in one transaction (gridex_release_capway_purchase_credit_v1). Returns false when the database refused
 * (another effect, a partner receipt, a lost lease); the allocation then stays and the item is reconciled.
 */
export async function releaseRejectedPurchaseCredit(input: {
  companyId: string; itemId: string; entryId: string; lockToken: string; httpStatus: number
}): Promise<boolean> {
  // Company-scoped by its arguments; only callable by the service role. Not in the generated types yet.
  const db = tenantDb(input.companyId).unscoped()
  const rpc = db.rpc.bind(db) as unknown as (name: string, args: Record<string, unknown>) =>
    PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>
  const { data, error } = await rpc('gridex_release_capway_purchase_credit_v1', {
    p_company: input.companyId, p_item: input.itemId, p_entry: input.entryId, p_lease: input.lockToken,
    p_http_status: input.httpStatus, p_message: CAPWAY_PURCHASE_CREDIT_REJECTED_MESSAGE,
  })
  return !error && typeof data === 'number'
}
