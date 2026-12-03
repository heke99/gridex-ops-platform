import { supabaseService } from '@/lib/supabase/service'
import { ApiInputError } from '@/lib/api/strictRequest'

function missingRelation(error: unknown): boolean {
  const maybe = error as { code?: string; message?: string } | null
  return Boolean(maybe && (maybe.code === '42P01' || maybe.code === 'PGRST205' || /does not exist|schema cache/i.test(maybe.message ?? '')))
}

export async function getInvoiceExportRun(input: { companyId: string; exportRunId: string }) {
  const run = await supabaseService.from('invoice_export_runs').select('*')
    .eq('company_id', input.companyId).eq('id', input.exportRunId).maybeSingle()
  if (run.error) throw run.error
  if (!run.data) throw new ApiInputError('Fakturaexporten hittades inte.', 'invoice_export_not_found', 404)

  const pageSize = 1_000
  const items: Record<string, unknown>[] = []
  const ids = new Set<string>()
  // The live row count also covers historical runs with a stale stored total.
  let total: number | null = null
  do {
    const { data: page, count, error } = await supabaseService
      .from('invoice_export_items')
      .select('*', { count: 'exact' })
      .eq('company_id', input.companyId)
      .eq('export_run_id', input.exportRunId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(items.length, items.length + pageSize - 1)
    if (error) throw error
    if (count === null || !Number.isSafeInteger(count) || count < 0 ||
        (total !== null && count !== total) || !Array.isArray(page) ||
        page.length > Math.min(pageSize, count - items.length) ||
        (page.length === 0 && items.length < count)) {
      throw new Error('invoice_export_items_incomplete')
    }
    total = count

    for (const row of page) {
      if (!row || typeof row.id !== 'string' || !row.id || ids.has(row.id) ||
          row.company_id !== run.data.company_id || row.export_run_id !== run.data.id) {
        throw new Error('invoice_export_items_incomplete')
      }
      ids.add(row.id)
      items.push(row)
    }
  } while (items.length < total)

  return { run: run.data, items }
}

export async function resetFailedInvoiceExportItems(input: { companyId: string; exportRunId: string }) {
  const { error } = await supabaseService
    .from('invoice_export_items')
    .update({
      status: 'pending',
      error_payload: {},
      error_code: null,
      next_retry_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq('company_id', input.companyId)
    .eq('export_run_id', input.exportRunId)
    .in('status', ['failed', 'failed_retryable', 'configuration_error', 'needs_review'])
  if (!error) return
  if (!missingRelation(error)) throw error

  const { error: legacyError } = await supabaseService
    .from('invoice_export_items')
    .update({ status: 'pending', error_payload: {}, updated_at: new Date().toISOString() })
    .eq('company_id', input.companyId)
    .eq('export_run_id', input.exportRunId)
    .eq('status', 'failed')
  if (legacyError) throw legacyError
}
