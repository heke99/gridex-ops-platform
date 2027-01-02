import 'server-only'
import { readAllRows } from '@/lib/db/completeRead'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import type { CaseSourceRow, CaseSourceScope } from './caseSources'

type Draft = {
  id: string; company_id: string; customer_id: string; invoice_export_item_id: string | null
  period_start: string | null; created_at: string; updated_at: string
}

/** Läs med handläggarens egna radregler. Även utkast som ännu saknar en exportrad ska synas. */
export async function invoiceDraftCases(scope: CaseSourceScope): Promise<CaseSourceRow[]> {
  // Översikten för alla kunder ska inte läsa in varje utkast i bolaget.
  const customerId = scope.customerId
  if (!customerId) return []
  if (!scope.companyId && !scope.isPlatformAdmin) throw new Error('Bolag saknas.')
  const client = await createSupabaseServerClient()
  const drafts = await readAllRows<Draft>((from, to) => {
    let query = client.from('customer_invoices')
      .select('id,company_id,customer_id,invoice_export_item_id,period_start,created_at,updated_at')
      .eq('customer_id', customerId).eq('status', 'draft')
    if (scope.companyId) query = query.eq('company_id', scope.companyId)
    return query.order('id').range(from, to)
  })
  return drafts.map(row => ({
    id: row.id, type: 'faktura', companyId: row.company_id, customerId: row.customer_id, gridOwnerId: null,
    title: row.period_start ? `Fakturautkast från ${row.period_start}` : 'Fakturautkast',
    tab: 'atgard', status: 'Utkast', step: 'Kontrollera fakturaunderlaget.', who: 'Handläggare',
    reason: null, createdAt: row.created_at, updatedAt: row.updated_at, resolvedAt: null,
    href: row.invoice_export_item_id ? `/admin/billing/invoices/${row.invoice_export_item_id}`
      : `/admin/customers/${row.customer_id}?tab=billing-metering`,
  }))
}
