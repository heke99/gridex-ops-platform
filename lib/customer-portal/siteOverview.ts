import { createHash } from 'node:crypto'
import { listFormerSupplyPoints, takenOverSiteIds, withOwnFacilityId } from '@/lib/customer-portal/formerSupplyPoints'
import { decodePortalCursor, encodePortalCursor, PortalCursorError, type PortalCursorTuple } from '@/lib/customer-portal/keysetPagination'
import type { CustomerPortalContext, CustomerPortalMeteringPointRow, CustomerPortalSiteRow } from '@/lib/customer-portal/types'
import { InvalidReadModelResponseError } from '@/lib/read-models/readResult'
import { supabaseService } from '@/lib/supabase/service'
import { isUuid } from '@/lib/validation/uuid'

const SITE_PAGE_SIZE = 24
const POINT_BATCH_SIZE = 250
const SITE_COLUMNS = 'id,company_id,customer_id,created_at,site_name,facility_id,former_facility_id,street,postal_code,city,grid_owner_id,price_area_code,status,annual_consumption_kwh'
const POINT_COLUMNS = 'id,company_id,customer_id,site_id,created_at,meter_point_id,grid_owner_id,price_area_code,status'

function tuple(row: { id: string; created_at: string }): PortalCursorTuple {
  if (!isUuid(row.id) || typeof row.created_at !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(row.created_at)
    || !Number.isFinite(Date.parse(row.created_at))) throw new InvalidReadModelResponseError()
  return { id: row.id, orderValue: row.created_at }
}

function afterFilter({ id, orderValue: time }: PortalCursorTuple): string {
  return `created_at.lt.${time},and(created_at.eq.${time},id.gt.${id})`
}

function checkPage(data: unknown, count: number | null, limit: number): number {
  if (!Array.isArray(data) || count === null || !Number.isSafeInteger(count)
    || count < data.length || data.length > limit || (!data.length && count !== 0)) {
    throw new InvalidReadModelResponseError()
  }
  return count
}

export async function listPortalSiteOverviewPage(context: CustomerPortalContext, cursor?: string | string[]): Promise<{
  sites: CustomerPortalSiteRow[]; nextCursor: string | null
}> {
  if (!context.companyId || !context.customerIds.length) return { sites: [], nextCursor: null }
  const scope = {
    companyId: context.companyId,
    customerId: createHash('sha256').update([...context.customerIds].sort().join(',')).digest('hex'),
    resource: 'portal-site-overview',
  }
  if (cursor !== undefined && (typeof cursor !== 'string' || cursor.length > 1024 || cursor.length === 0)) throw new PortalCursorError()
  const after = decodePortalCursor({ ...scope, cursor })
  let query = supabaseService.from('customer_sites').select(SITE_COLUMNS, { count: 'exact' })
    .eq('company_id', scope.companyId).in('customer_id', context.customerIds)
    .order('created_at', { ascending: false }).order('id').limit(SITE_PAGE_SIZE)
  if (after) query = query.or(afterFilter(after))
  const { data, count, error } = await query
  if (error) throw error
  const total = checkPage(data, count, SITE_PAGE_SIZE)
  const seen = new Set<string>(after ? [after.id] : [])
  let last: PortalCursorTuple | null = null
  for (const row of data) {
    if (!row || row.company_id !== scope.companyId || !row.customer_id || !context.customerIds.includes(row.customer_id)
      || seen.has(row.id)) throw new InvalidReadModelResponseError()
    last = tuple(row)
    seen.add(row.id)
  }
  const sites = (data as CustomerPortalSiteRow[]).map(withOwnFacilityId)
  return { sites, nextCursor: last && total > data.length ? encodePortalCursor({ ...scope, tuple: last }) : null }
}

export async function listPortalSiteOverviewMeteringPoints(
  context: CustomerPortalContext,
  sites: CustomerPortalSiteRow[],
): Promise<CustomerPortalMeteringPointRow[]> {
  const companyId = context.companyId
  if (!companyId || !sites.length) return []
  const siteCustomers = new Map(sites.map(site => [site.id, site.customer_id]))
  if (sites.some(site => !isUuid(site.id) || !context.customerIds.includes(site.customer_id))) throw new InvalidReadModelResponseError()
  const loadPage = (position: PortalCursorTuple | null) => {
    const query = supabaseService.from('metering_points').select(POINT_COLUMNS, { count: 'exact' })
      .eq('company_id', companyId).in('site_id', [...siteCustomers.keys()])
      .order('created_at', { ascending: false }).order('id').limit(POINT_BATCH_SIZE)
    return position ? query.or(afterFilter(position)) : query
  }

  const points: CustomerPortalMeteringPointRow[] = []
  const seen = new Set<string>()
  let after: PortalCursorTuple | null = null
  for (;;) {
    const { data, count, error } = await loadPage(after)
    if (error) throw error
    const total = checkPage(data, count, POINT_BATCH_SIZE)
    for (const row of data) {
      if (!row || row.company_id !== companyId || !row.site_id || !siteCustomers.has(row.site_id)
        || (row.customer_id !== null && row.customer_id !== siteCustomers.get(row.site_id)) || seen.has(row.id)) {
        throw new InvalidReadModelResponseError()
      }
      after = tuple(row)
      seen.add(row.id)
      points.push(row)
    }
    if (total === data.length) break
  }
  const former = await listFormerSupplyPoints<CustomerPortalMeteringPointRow & { customer_id: string }>({
    companyId, customerIds: [...new Set(siteCustomers.values())], siteIds: takenOverSiteIds(sites), columns: POINT_COLUMNS,
  })
  return [...points, ...former.filter(point => !seen.has(point.id) && point.site_id !== null && siteCustomers.get(point.site_id) === point.customer_id)]
}

/** Tenant-scoped display names of the grid owners referenced by the given sites. Unreadable or foreign rows are omitted. */
export async function listPortalGridOwnerNames(
  context: CustomerPortalContext,
  sites: Array<Pick<CustomerPortalSiteRow, 'grid_owner_id'>>,
): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  const ids = Array.from(new Set(sites.flatMap(site => site.grid_owner_id && isUuid(site.grid_owner_id) ? [site.grid_owner_id] : [])))
  if (!context.companyId || !ids.length) return names
  const { data, error } = await supabaseService.from('grid_owners').select('id,company_id,name')
    .eq('company_id', context.companyId).in('id', ids).limit(ids.length)
  if (error || !Array.isArray(data)) return names
  for (const row of data) {
    if (row.company_id === context.companyId && ids.includes(row.id) && typeof row.name === 'string' && row.name.trim()) {
      names.set(row.id, row.name.trim())
    }
  }
  return names
}
