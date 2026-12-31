import { tenantSelect } from '@/lib/supabase/tenantQuery'

const PAGE = 500
const GROUP = 100

/** En godkänd självfaktura för kundens elproduktion. Den hör inte hemma i filen med kundfakturor. */
export type SelfBillingInvoiceHold = { invoiceExportItemId: string; invoiceNumber: string | null; customerId: string | null; customerNumber: string | null }

/** Månadens godkända självfakturor som väntar på fil. Listan styr både urvalet till filen och texten till personalen. */
export async function listSelfBillingInvoiceHolds(input: {
  companyId: string; billingMonth: string; provider: string; environment: string
}): Promise<SelfBillingInvoiceHold[]> {
  const [year, month] = input.billingMonth.split('-').map(Number)
  const underlayIds: string[] = []
  let after: string | null = null
  for (;;) {
    let query = tenantSelect(input.companyId, 'billing_underlays', 'id')
      .eq('settlement_type', 'self_billing').eq('underlay_year', year).eq('underlay_month', month)
    if (after) query = query.gt('id', after)
    const { data, error } = await query.order('id', { ascending: true }).limit(PAGE)
    if (error) throw error
    const page = (data ?? []) as Array<{ id: string }>
    const last = page.at(-1)?.id
    if (!last || last === after) break
    underlayIds.push(...page.map((row) => row.id))
    after = last
  }
  const holds: SelfBillingInvoiceHold[] = []
  for (let index = 0; index < underlayIds.length; index += GROUP) {
    const items = await tenantSelect(input.companyId, 'invoice_export_items', 'id,customer_id,provider_invoice_number')
      .eq('provider', input.provider).eq('environment', input.environment)
      .eq('status', 'pending').is('export_file_id', null).eq('metadata->approval->>status', 'approved')
      .in('billing_underlay_id', underlayIds.slice(index, index + GROUP))
    if (items.error) throw items.error
    const rows = (items.data ?? []) as Array<{ id: string; customer_id: string | null; provider_invoice_number: string | null }>
    const customerIds = [...new Set(rows.flatMap((row) => row.customer_id ? [row.customer_id] : []))]
    const customers = customerIds.length
      ? await tenantSelect(input.companyId, 'customers', 'id,customer_number').in('id', customerIds)
      : { data: [], error: null }
    if (customers.error) throw customers.error
    const numbers = new Map(((customers.data ?? []) as Array<{ id: string; customer_number: string | null }>).map((row) => [row.id, row.customer_number]))
    holds.push(...rows.map((row) => ({ invoiceExportItemId: row.id, invoiceNumber: row.provider_invoice_number ?? null, customerId: row.customer_id, customerNumber: row.customer_id ? numbers.get(row.customer_id) ?? null : null })))
  }
  return holds
}
