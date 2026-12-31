import type { SupabaseClient } from '@supabase/supabase-js'
import type { CustomerCaseRow } from '@/lib/customer-cases/types'
import { isUuid } from '@/lib/validation/uuid'

const PLACES = {
  site: { table: 'customer_sites', columns: 'id, customer_id' },
  metering_point: { table: 'metering_points', columns: 'id, customer_id, site_id, customer_site_id' },
  contract: { table: 'customer_contracts', columns: 'id, customer_id, site_id, customer_site_id, metering_point_id' },
} as const
type Place = { id: string; customer_id: string | null; site_id?: string | null; customer_site_id?: string | null; metering_point_id?: string | null }

/** Hör kortet till ärendets kund, direkt eller genom att korten har slagits ihop? */
async function belongsToCustomer(supabase: SupabaseClient, companyId: string, cardId: string | null, customerId: string): Promise<boolean> {
  const seen = new Set<string>()
  // query-loop-budget: ett kort slås sällan ihop mer än en gång, och varje kort läses högst en gång
  for (let card = cardId; card && !seen.has(card);) {
    if (card === customerId) return true
    seen.add(card)
    const { data, error } = await supabase.from('customers').select('merged_into_customer_id').eq('company_id', companyId).eq('id', card).maybeSingle()
    if (error) throw error
    card = (data as { merged_into_customer_id?: string | null } | null)?.merged_into_customer_id ?? null
  }
  return false
}

/**
 * Ångerns omfattning, samma regel som databasens withdrawal_place_v1. Ett uttryckligt val som hör till kunden gäller bara den
 * platsen, mätpunkten eller det avtalet, även när ärendet pekar på en annan plats. Saknas id, är det ogiltigt eller hör det inte
 * till kunden är det inget val: då gäller ångern hela kunden. Ärendet som lämnas tillbaka bär den prövade omfattningen.
 */
export async function withVerifiedWithdrawalScope(supabase: SupabaseClient, caseRow: CustomerCaseRow): Promise<CustomerCaseRow> {
  if (caseRow.case_type !== 'withdrawal' || caseRow.customer_contract_id) return caseRow
  const { scopeType, scopeId } = (caseRow.metadata ?? {}) as Record<string, unknown>
  const id = typeof scopeId === 'string' && isUuid(scopeId) ? scopeId.trim().toLowerCase() : null
  if (id && (scopeType === 'site' || scopeType === 'metering_point' || scopeType === 'contract')) {
    const { table, columns } = PLACES[scopeType]
    const { data, error } = await supabase.from(table).select(columns).eq('company_id', caseRow.company_id).eq('id', id).maybeSingle()
    if (error) throw error
    const place = data as Place | null
    if (place && await belongsToCustomer(supabase, caseRow.company_id, place.customer_id, caseRow.customer_id)) {
      const site = place.site_id ?? place.customer_site_id ?? null, metadata = { ...caseRow.metadata, scopeId: id }
      if (scopeType === 'contract') return { ...caseRow, metadata, customer_contract_id: id, site_id: site, metering_point_id: place.metering_point_id ?? null }
      return { ...caseRow, metadata, site_id: scopeType === 'site' ? id : site, metering_point_id: scopeType === 'site' ? null : id }
    }
  }
  return { ...caseRow, site_id: null, metering_point_id: null, metadata: { ...caseRow.metadata, scopeType: 'customer', scopeId: null } }
}
