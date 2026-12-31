import 'server-only'

import { supabaseService } from '@/lib/supabase/service'
import { isCancelledOrCreditedInvoice } from './format'

/** Märker fakturor som är bestridda hos leverantören. Kan statusen inte läsas visas fakturan som tidigare. */
export async function withInvoiceDisputes<Row extends { id: string; status: string }>(
  companyId: string | null | undefined,
  invoices: Row[],
): Promise<Array<Row & { disputed?: boolean }>> {
  const open = invoices.filter((invoice) => !isCancelledOrCreditedInvoice(invoice.status)).map((invoice) => invoice.id)
  if (!companyId || open.length === 0) return invoices
  try {
    const { data: links, error } = await supabaseService.from('customer_invoices')
      .select('id,invoice_export_item_id,canonical_export_item_id').eq('company_id', companyId).in('id', open)
    if (error) throw error
    const itemByInvoice = new Map((links ?? []).map((row) => [row.id as string, (row.canonical_export_item_id ?? row.invoice_export_item_id) as string | null]))
    const itemIds = [...itemByInvoice.values()].filter((id): id is string => Boolean(id))
    if (itemIds.length === 0) return invoices
    const { data: items, error: itemError } = await supabaseService.from('invoice_export_items')
      .select('id').eq('company_id', companyId).eq('provider_status', 'disputed').in('id', itemIds)
    if (itemError) throw itemError
    const disputed = new Set((items ?? []).map((row) => row.id as string))
    return invoices.map((invoice) => disputed.has(itemByInvoice.get(invoice.id) ?? '') ? { ...invoice, disputed: true } : invoice)
  } catch {
    console.warn('[portal-invoices] dispute status unavailable')
    return invoices
  }
}
