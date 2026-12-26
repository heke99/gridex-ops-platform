import 'server-only'
import { readSettledInvoice, settledInvoiceDocument } from '@/lib/billing/settledInvoiceDelivery'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { supabaseService } from '@/lib/supabase/service'

const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" }
const answer = (message: string, status: number) => new Response(message, { status, headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' } })

/** Fakturan bakom fakturaposten, i det egna bolaget. */
export async function settledInvoiceIdForItem(companyId: string | null, itemId: string): Promise<string | null> {
  if (!companyId || !UUID_PATTERN.test(itemId)) return null
  const { data, error } = await supabaseService.from('customer_invoices').select('id').eq('company_id', companyId).eq('invoice_export_item_id', itemId).maybeSingle()
  if (error) throw error
  return data?.id ?? null
}

/** Den som anropar har redan prövat behörigheten till bolaget. */
export async function settledInvoiceResponse(companyId: string | null, invoiceId: string | null): Promise<Response> {
  if (!companyId || !invoiceId || !UUID_PATTERN.test(invoiceId)) return answer('Fakturan hittades inte.', 404)
  try {
    const settled = await readSettledInvoice(companyId, invoiceId)
    if (!settled) return answer('Fakturan hittades inte.', 404)
    const { html } = await settledInvoiceDocument(settled)
    return new Response(html, { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } })
  } catch {
    return answer('Fakturan kan inte visas just nu. Försök igen om en stund.', 503)
  }
}
