import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { isCancelledOrCreditedInvoice } from './format'

/** Märker fakturor som är bestridda hos leverantören. Kan statusen inte läsas visas fakturan som tidigare. */
export async function withInvoiceDisputes<Row extends { id: string; status: string }>(
  companyId: string | null | undefined,
  invoices: Row[],
): Promise<Array<Row & { disputed?: boolean }>> {
  const open = invoices.filter((invoice) => !isCancelledOrCreditedInvoice(invoice.status)).map((invoice) => invoice.id)
  if (!companyId || open.length === 0) return invoices
  try {
    const { data: links, error } = await tenantSelect(companyId, 'customer_invoices', 'id,invoice_export_item_id,canonical_export_item_id').in('id', open)
    if (error) throw error
    const itemByInvoice = new Map(((links ?? []) as Array<{ id: string; invoice_export_item_id: string | null; canonical_export_item_id: string | null }>)
      .map((row) => [row.id, row.canonical_export_item_id ?? row.invoice_export_item_id]))
    const itemIds = [...itemByInvoice.values()].filter((id): id is string => Boolean(id))
    if (itemIds.length === 0) return invoices
    const { data: items, error: itemError } = await tenantSelect(companyId, 'invoice_export_items', 'id').eq('provider_status', 'disputed').in('id', itemIds)
    if (itemError) throw itemError
    const disputed = new Set(((items ?? []) as Array<{ id: string }>).map((row) => row.id))
    return invoices.map((invoice) => disputed.has(itemByInvoice.get(invoice.id) ?? '') ? { ...invoice, disputed: true } : invoice)
  } catch {
    console.warn('[portal-invoices] dispute status unavailable')
    return invoices
  }
}

// CustomerInvoice.status är en öppen sträng. Inga interna kvitton ingår i svaret.
export async function withPublicInvoiceDisputes<Row extends { id?: unknown; status?: unknown }>(
  companyId: string, rows: Row[],
) {
  const keys = rows.flatMap(row => typeof row.id === 'string' && typeof row.status === 'string'
    ? [{ id: row.id, status: row.status }] : [])
  const states = await withInvoiceDisputes(companyId, keys)
  const disputed = new Set(states.filter(row => row.disputed).map(row => row.id))
  return rows.map(row => typeof row.id === 'string' && disputed.has(row.id) ? { ...row, status: 'disputed' } : row)
}
