// R44.5.6 NY.54. An E73 is an authority for its request, never for a different customer.
import type { GridOwnerDataRequestRow } from '@/lib/cis/types'
import type { SentE73Period } from '../flows/utiltsDataRequest.part-1'

type ScopedSelect = ReturnType<ReturnType<typeof import('@/lib/supabase/service').supabaseService.from>['select']>

export async function supplyOwner(company: string, point: string, from: string, until: string, checkTime?: () => void) {
  const { supabaseService } = await import('@/lib/supabase/service')
  checkTime?.()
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
export async function requestOwners(company: string, point: string, period: SentE73Period, checkTime?: () => void) {
  const start = Date.parse(period.from), end = Date.parse(period.until)
  const owners = new Map<string, string>()
  if (!(start < end)) return owners
  const whole = await supplyOwner(company, point, period.from, period.until, checkTime)
  if (whole) return owners.set(whole.periodId, whole.customerId)
  // Narrow the query by point. Filter the overlapping periods by their exact instants,
  // so an unbounded interval and a last day ending at the handover are distinct.
  const { tenantDb } = await import('@/lib/supabase/tenantDb')
  checkTime?.()
  const { data, error } = await (tenantDb(company).from('customer_supply_periods')
    .select('id,customer_id,market_start_at,market_end_at') as ScopedSelect)
    .eq('metering_point_id', point)
    .in('status', ['active','confirmed_by_grid_owner','ending','ended'])
    .lt('market_start_at', new Date(end).toISOString()).or('market_end_at.is.null,market_end_at.gt.' + new Date(start).toISOString())
  if (error) throw error
  for (const row of (data ?? []) as unknown as Array<{ id: string; customer_id: string | null; market_start_at: string | null; market_end_at: string | null }>) {
    const from = Math.max(start, Date.parse(row.market_start_at ?? ''))
    const until = Math.min(end, row.market_end_at ? Date.parse(row.market_end_at) : end)
    if (!(from < until)) continue
    const owner = await supplyOwner(company, point, new Date(from).toISOString(), new Date(until).toISOString(), checkTime)
    if (owner && owner.periodId === row.id) owners.set(owner.periodId, owner.customerId)
  }
  return owners
}

/** One read per file and qualification attempt. The lookup is shared by the
 * request match and its IDEs, never between runs or across different files. */
export class E66SupplyRead {
  private readonly intervals = new Map<string, ReadonlyMap<string, string>>()
  private readonly verified = new Map<string, Awaited<ReturnType<typeof verifyContract>>>()

  constructor(private readonly checkTime?: () => void) {}

  async owners(company: string, point: string, period: SentE73Period) {
    this.checkTime?.()
    const key = JSON.stringify([company, point, period.from, period.until])
    const existing = this.intervals.get(key)
    if (existing) return existing
    const owners = await requestOwners(company, point, period, this.checkTime)
    this.checkTime?.()
    this.intervals.set(key, owners)
    return owners
  }

  async previous(company: string, point: string, gridOwnerId: string | null,
    request: GridOwnerDataRequestRow, period: SentE73Period) {
    if (request.company_id !== company || request.metering_point_id !== point ||
        request.grid_owner_id !== gridOwnerId || !request.customer_id || !request.site_id) return null
    this.checkTime?.()
    const key = JSON.stringify([company, point, gridOwnerId, request.id, request.customer_id, request.site_id, period.from, period.until])
    const existing = this.verified.get(key)
    if (existing !== undefined) return existing
    const owners = await this.owners(company, point, period)
    const verified = await verifyContract(company, point, gridOwnerId, request, owners, this.checkTime)
    this.checkTime?.()
    this.verified.set(key, verified)
    return verified
  }
}

export function historicalRequestOwner(company: string, point: string, gridOwnerId: string | null,
  request: GridOwnerDataRequestRow, period: SentE73Period, read = new E66SupplyRead()) {
  return read.previous(company, point, gridOwnerId, request, period)
}

async function verifyContract(company: string, point: string, gridOwnerId: string | null,
  request: GridOwnerDataRequestRow, owners: ReadonlyMap<string, string>, checkTime?: () => void) {
  if (!request.customer_id || !request.site_id) return null
  const ids = [...owners].filter(([, customer]) => customer === request.customer_id).map(([id]) => id)
  if (!ids.length) return null
  const { tenantDb } = await import('@/lib/supabase/tenantDb')
  const db = tenantDb(company)
  checkTime?.()
  const { data: periods, error } = await (db.from('customer_supply_periods')
    .select('contract_id') as ScopedSelect).eq('customer_id', request.customer_id)
    .eq('metering_point_id', point).in('id', ids)
  if (error) throw error
  const contracts = ((periods ?? []) as unknown as Array<{ contract_id: string | null }>).flatMap(p => p.contract_id ? [p.contract_id] : [])
  if (!contracts.length) return null
  checkTime?.()
  const { data, error: contractError } = await (db.from('customer_contracts')
    .select('site_id,customer_site_id') as ScopedSelect).eq('customer_id', request.customer_id)
    .eq('metering_point_id', point).in('id', contracts)
  if (contractError) throw contractError
  return ((data ?? []) as unknown as Array<{ site_id: string | null; customer_site_id: string | null }>).some(c => (c.site_id ?? c.customer_site_id) === request.site_id)
    ? Object.freeze({ customerId: request.customer_id, siteId: request.site_id, gridOwnerId }) : null
}
