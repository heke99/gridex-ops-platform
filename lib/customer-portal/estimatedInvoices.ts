import { ESTIMATED_LINE_PREFIX } from '@/lib/billing/estimatedConsumptionText'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

/** N26: which of the customer's invoices contain estimated consumption, from the invoices' own stored lines. */
export async function readEstimatedInvoiceIds(companyId: string | null, invoiceIds: readonly string[]): Promise<Set<string>> {
  if (!companyId || invoiceIds.length === 0) return new Set()
  const { data, error } = await tenantSelect(companyId, 'customer_invoice_lines', 'invoice_id').in('invoice_id', [...invoiceIds]).like('description', `${ESTIMATED_LINE_PREFIX}%`).limit(1000)
  if (error) throw error
  return new Set(((data ?? []) as unknown as Array<{ invoice_id: string }>).map(row => row.invoice_id))
}
