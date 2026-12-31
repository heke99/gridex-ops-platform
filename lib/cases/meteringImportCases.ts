import 'server-only'
import { readE66ImportProgress } from '@/lib/ediel/operations/e66ImportProgress'
import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { listPlatformCompanies } from '@/lib/tenant/scope'
import type { CaseSourceRow, CaseSourceScope } from './caseSources'

/** Mätvärden som har kommit men inte är färdigt inlästa. Raden ersätter begäran, som annars skulle se löst ut. */
export async function meteringImportCases(scope: CaseSourceScope): Promise<CaseSourceRow[]> {
  const supabase = await createSupabaseServerClient()
  const companies = scope.companyId ? [scope.companyId] : scope.isPlatformAdmin ? (await listPlatformCompanies()).map(company => company.id) : []
  const read = await mapWithConcurrency(companies, 6, companyId => readE66ImportProgress(supabase, companyId))
  return read.flat().filter(row => !scope.customerId || row.customer_id === scope.customerId).map((row): CaseSourceRow => ({
    id: `${row.request_id}:${row.environment}`, type: 'matvarden', companyId: row.company_id, customerId: row.customer_id, gridOwnerId: null,
    title: row.environment === 'test' ? 'Inläsning av mätvärden (prov)' : 'Inläsning av mätvärden',
    tab: row.retry_required ? 'atgard' : 'pagar', status: row.retry_required ? 'Inläsningen avbröts' : 'Mätvärdena läses in',
    step: row.retry_required ? 'Öppna begäran och se vad som stoppade inläsningen.' : 'Systemet går vidare av sig självt.',
    who: row.retry_required ? 'Handläggare' : 'Systemet', priority: row.retry_required ? 'high' : 'normal', reason: null,
    createdAt: row.started_at, updatedAt: row.started_at, resolvedAt: null,
    href: `/admin/operations/grid-owner-requests/${row.request_id}`, replaces: [`grid_owner_data_requests:${row.request_id}`],
  }))
}
