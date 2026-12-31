import 'server-only'
import { readAllRows } from '@/lib/db/completeRead'
import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { listPlatformCompanies } from '@/lib/tenant/scope'
import { caseNextStep, plainText } from './casePresentation'
import type { CaseSourceRow, CaseSourceScope } from './caseSources'
import type { CaseTab, CaseType } from './caseTypes'

type Blocker = { id: string; company_id: string; customer_id: string; blocker_type: string; severity: string; status: string; title: string; description: string | null
  created_at: string; updated_at: string; resolved_at: string | null; resolved_by: string | null }

/** Samma indelning som databasens gridex_case_overview.type_v1. */
export function blockerType(kind: string): CaseType {
  if (kind.startsWith('route_')) return 'ovrigt'
  if (/withdraw|rescission/.test(kind)) return 'anger'
  if (/invoice|billing|underlay|credit|compensation|vat_/.test(kind)) return 'faktura'
  if (/meter_value|metering_value|metering_access|meter_reading/.test(kind)) return 'matvarden'
  if (/switch|supply_end|termination|move_|binding_period/.test(kind)) return 'byte'
  if (/facility|metering_point|meter_point|grid_owner|grid_area|price_area|site_data|masterdata|customer_data|grid_contract|current_supplier/.test(kind)) return 'anlaggning'
  return /support|portal|contact_customer|customer_contact/.test(kind) ? 'kundkontakt' : 'ovrigt'
}
const DONE = new Set(['resolved', 'dismissed', 'cancelled'])

/**
 * Det som stoppar en kund. Radregeln släpper bara servern, så bolagets rader läses här med bolaget låst.
 * Skyddade kunder tas bort av databasen: listan visar bara rader för kunder som läsaren själv får se.
 */
export async function customerBlockerCases(scope: CaseSourceScope): Promise<CaseSourceRow[]> {
  const companies = scope.companyId ? [scope.companyId] : scope.isPlatformAdmin ? (await listPlatformCompanies()).map(company => company.id) : []
  const read = await mapWithConcurrency(companies, 6, companyId => readAllRows<Blocker>((from, to) => {
    let query = tenantSelect(companyId, 'customer_blockers',
      'id,company_id,customer_id,blocker_type,severity,status,title,description,created_at,updated_at,resolved_at,resolved_by')
    if (scope.customerId) query = query.eq('customer_id', scope.customerId)
    return query.order('id').range(from, to)
  }))
  return read.flat().map((row): CaseSourceRow => {
    const type = blockerType(row.blocker_type), tab: CaseTab = DONE.has(row.status) ? 'arkiv' : 'atgard'
    const facts = { source: 'customer_operation_tasks', type, tab, kind: row.blocker_type, party: null, title: row.title, status: 'open', message: row.description }
    const { step, who } = caseNextStep(facts), reason = plainText(row.description)
    return {
      id: row.id, type, kind: row.blocker_type, companyId: row.company_id, customerId: row.customer_id, gridOwnerId: null, title: row.title, tab,
      status: tab === 'arkiv' ? row.status === 'resolved' ? 'Klar' : 'Avskriven' : row.status === 'pending_review' ? 'Behöver granskas' : 'Uppgift saknas',
      step, who, priority: row.severity === 'critical' ? 'critical' : row.severity === 'info' ? 'normal' : 'high',
      reason: reason === step ? null : row.description, createdAt: row.created_at, updatedAt: row.updated_at,
      resolvedAt: tab === 'arkiv' ? row.resolved_at : null, resolvedBy: tab === 'arkiv' ? row.resolved_by : null, href: `/admin/customers/${row.customer_id}`,
    }
  })
}
