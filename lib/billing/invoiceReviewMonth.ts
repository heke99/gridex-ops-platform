import { supabaseService } from '@/lib/supabase/service'
import { readInvoiceReviewPages } from './invoiceReviewPages'

type Row = Record<string, unknown>
const parts = ['customers', 'contracts', 'items', 'invoices', 'runs'] as const
type Inputs = Record<(typeof parts)[number] | 'underlays', Row[]>

export async function readInvoiceReviewMonth(company: string, year: number, month: number): Promise<Inputs> {
  const result: Inputs = { underlays: [], customers: [], contracts: [], items: [], invoices: [], runs: [] }
  // Ett JSON-svar per sida. Ingen gräns för antalet utkast eller fakturor inom sidan.
  result.underlays = await readInvoiceReviewPages(async afterId => {
    const { error, data } = await supabaseService.rpc('gridex_invoice_review_inputs_v1' as never, {
      p_company_id: company, p_year: year, p_month: month, p_after_id: afterId,
    } as never)
    if (error) throw error
    const page = data as unknown as (Inputs & { company: string }) | null
    if (page?.company !== company) throw new Error('invoice_review_invalid_page')
    for (const part of parts) {
      if (!Array.isArray(page[part])) throw new Error('invoice_review_invalid_page')
      for (const row of page[part]) result[part].push(row)
    }
    return { data: page.underlays, error: null }
  }, 'invoice_review_underlay_cursor_not_advanced')
  return result
}
