// R44.5.6 NY.54. An E73 is an authority for its request, never for a different customer.
import type { supabaseService } from '@/lib/supabase/service'
import type { GridOwnerDataRequestRow } from '@/lib/cis/types'
import type { SentE73Period } from '../flows/utiltsDataRequest.part-1'

type ScopedSelect = ReturnType<ReturnType<typeof supabaseService.from>['select']>
type SupplyPeriod = { id: string; customer_id: string; market_start_at: string | null; market_end_at: string | null }
type PeriodContract = { contract_id: string | null }
type ContractSite = { site_id: string | null; customer_site_id: string | null }

export async function supplyOwner(company: string, point: string, from: string, until: string) {
  const { supabaseService } = await import('@/lib/supabase/service')
  const { data, error } = await supabaseService.rpc('gridex_metering_supply_period_match_v1', {
    p_company_id: company, p_metering_point_id: point, p_start: from, p_end: until,
  })
  if (error) throw error
  return data && typeof data === 'object' && !Array.isArray(data) && data.status === 'matched' &&
    typeof data.customerId === 'string' && typeof data.supplyPeriodId === 'string'
    ? { customerId: data.customerId, periodId: data.supplyPeriodId } : null
}

// Match only whole, unambiguous intersections with a sent interval. Only the database
// receipt can authorise a write. In particular no fallback chooses a new customer.
export async function requestOwners(company: string, point: string, period: SentE73Period) {
  const start = Date.parse(period.from), end = Date.parse(period.until)
  const owners = new Map<string, string>()
  if (!(start < end)) return owners
  const whole = await supplyOwner(company, point, period.from, period.until)
  if (whole) return owners.set(whole.periodId, whole.customerId)
  // Narrow the query by point. Filter the overlapping periods by their exact instants,
  // so an unbounded interval and a last day ending at the handover are distinct.
  const { tenantDb } = await import('@/lib/supabase/tenantDb')
  const { data, error } = await (tenantDb(company).from('customer_supply_periods')
    .select('id,customer_id,market_start_at,market_end_at') as ScopedSelect).eq('metering_point_id', point)
    .in('status', ['active','confirmed_by_grid_owner','ending','ended'])
    .lt('market_start_at', new Date(end).toISOString()).or('market_end_at.is.null,market_end_at.gt.' + new Date(start).toISOString())
  if (error) throw error
  for (const row of (data ?? []) as SupplyPeriod[]) {
    const from = Math.max(start, Date.parse(row.market_start_at ?? ''))
    const until = Math.min(end, row.market_end_at ? Date.parse(row.market_end_at) : end)
    if (!(from < until)) continue
    const owner = await supplyOwner(company, point, new Date(from).toISOString(), new Date(until).toISOString())
    if (owner && owner.periodId === row.id) owners.set(owner.periodId, owner.customerId)
  }
  return owners
}

export async function historicalRequestOwner(company: string, point: string, gridOwnerId: string | null,
  request: GridOwnerDataRequestRow, period: SentE73Period) {
  if (request.company_id !== company || request.metering_point_id !== point ||
      request.grid_owner_id !== gridOwnerId || !request.customer_id || !request.site_id) return null
  const owners = await requestOwners(company, point, period)
  const ids = [...owners].filter(([, customer]) => customer === request.customer_id).map(([id]) => id)
  if (!ids.length) return null
  const { tenantDb } = await import('@/lib/supabase/tenantDb')
  const { data: periods, error } = await (tenantDb(company).from('customer_supply_periods')
    .select('contract_id') as ScopedSelect).eq('customer_id', request.customer_id)
    .eq('metering_point_id', point).in('id', ids)
  if (error) throw error
  const contracts = ((periods ?? []) as PeriodContract[]).flatMap(p => p.contract_id ? [p.contract_id] : [])
  if (!contracts.length) return null
  const { data, error: contractError } = await (tenantDb(company).from('customer_contracts')
    .select('site_id,customer_site_id') as ScopedSelect).eq('customer_id', request.customer_id)
    .eq('metering_point_id', point).in('id', contracts)
  if (contractError) throw contractError
  return ((data ?? []) as ContractSite[]).some(c => (c.site_id ?? c.customer_site_id) === request.site_id)
    ? { customerId: request.customer_id, siteId: request.site_id, gridOwnerId } : null
}
