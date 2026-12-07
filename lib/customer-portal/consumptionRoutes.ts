import { createHash } from 'node:crypto'
import type { NextRequest } from 'next/server'
import { ApiInputError } from '@/lib/api/strictRequest'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { customerPortalJson, handleCustomerPortalRouteError, logCustomerPortalSuccess, requireCustomerPortalApiContext } from '@/lib/customer-portal/externalApi'
import { publicPageInput, publicPortalMeteringPoint, publicPortalMeteringValue, publicPortalSite } from '@/lib/customer-portal/publicDto'
import { buildPortalDatabasePage, decodePortalCursor, portalPageLimit, PortalCursorError } from '@/lib/customer-portal/keysetPagination'
import { PlatformSchemaNotReadyError } from '@/lib/platform/schemaReadiness'
import { strictIsoDate } from '@/lib/time/stockholm'
import { CONSUMPTION_VERSION, consumptionWindows, meterValueWithinSupply, needsVerifiedSupplyEnd, type ConsumptionRow, type ConsumptionScope } from './consumptionAccess'

type ScopedSelect = ReturnType<ReturnType<typeof supabaseService.from>['select']>
function select(scope: ConsumptionScope, table: string, columns: string, options?: { count: 'exact' }): ScopedSelect {
  return tenantDb(scope.companyId).from(table).select(columns, options) as ScopedSelect
}

async function readConsumptionQuery<T>(query: PromiseLike<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  const cancellable = query as PromiseLike<T> & { abortSignal?: (signal: AbortSignal) => PromiseLike<T> }
  const result = await (typeof cancellable.abortSignal === 'function' ? cancellable.abortSignal(signal) : query)
  signal.throwIfAborted()
  return result
}

const METER_CACHE_TTL_MS = 15_000
const MAX_METER_CACHE_PAGES = 64
const meterPages = new Map<string, { expiresAt: number; body: Record<string, unknown>; resultCount: number }>()

async function readMeterRevision(scope: ConsumptionScope, facility: string, signal: AbortSignal) {
  const result = await readConsumptionQuery(select(scope, 'customer_consumption_cache_revisions', 'revision')
    .eq('customer_id', scope.customerId).eq('facility_id', facility).maybeSingle(), signal)
  const value = result.error ? null : (result.data as { revision?: unknown } | null)?.revision
  return typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value) ? value : null
}

function validateQuery(request: NextRequest, allowed: string[]) {
  for (const key of request.nextUrl.searchParams.keys()) if (!allowed.includes(key) || request.nextUrl.searchParams.getAll(key).length !== 1) throw new ApiInputError('Ogiltig frågeparameter.', 'invalid_query_parameter', 400, key)
  const limit = request.nextUrl.searchParams.get('limit')
  if (limit !== null && (!/^[1-9]\d{0,2}$/.test(limit) || Number(limit) > 100)) throw new ApiInputError('limit ska vara 1–100.', 'invalid_limit', 400)
  const cursor = request.nextUrl.searchParams.get('cursor')
  if (cursor !== null && (!cursor || cursor.length > 2048)) throw new ApiInputError('Ogiltig sidmarkör.', 'invalid_cursor', 400)
}
function authorityRows(data: unknown, count: unknown): ConsumptionRow[] {
  if (!Array.isArray(data) || data.length > 1000 || count !== data.length
    || data.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
    throw new PlatformSchemaNotReadyError('Consumption authority is unavailable or incomplete.')
  }
  return data
}
/** Confirmed supply windows for at most 100 of the customer's sites (one RPC snapshot).
 * consumption-v1 and the Portal Bundle metering section share this authority. */
export async function readConsumptionAuthority(scope: ConsumptionScope, sites: ConsumptionRow[], signal: AbortSignal) {
  if (!sites.length) return { points: [], windows: [] }
  const siteIds = new Set<string>()
  for (const site of sites) {
    if (site.company_id !== scope.companyId || site.customer_id !== scope.customerId
      || typeof site.id !== 'string' || siteIds.has(site.id)) {
      throw new PlatformSchemaNotReadyError('Invalid consumption site scope.')
    }
    siteIds.add(site.id)
  }

  type AuthorityRpc = (name: 'gridex_portal_consumption_authority_v1', params: {
    p_company_id: string; p_customer_id: string; p_site_ids: string[]
  }) => PromiseLike<{ data: unknown; error: unknown }>
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as AuthorityRpc
  const { data, error } = await readConsumptionQuery(rpc('gridex_portal_consumption_authority_v1', {
    p_company_id: scope.companyId, p_customer_id: scope.customerId, p_site_ids: [...siteIds],
  }), signal)
  if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
    throw new PlatformSchemaNotReadyError('Consumption authority is unavailable or incomplete.')
  }
  const snapshot = data as Record<string, unknown>
  const points = authorityRows(snapshot.points, snapshot.point_count)
  const periods = authorityRows(snapshot.periods, snapshot.period_count)
  const pointIds = new Set<string>()
  for (const point of points) {
    const siteId = point.customer_site_id ?? point.site_id
    if (point.company_id !== scope.companyId || (point.customer_id != null && point.customer_id !== scope.customerId)
      || typeof siteId !== 'string' || !siteIds.has(siteId) || typeof point.id !== 'string' || pointIds.has(point.id)) {
      throw new PlatformSchemaNotReadyError('Invalid consumption point scope.')
    }
    pointIds.add(point.id)
  }

  const periodIds = new Set<string>()
  for (const period of periods.filter(needsVerifiedSupplyEnd)) {
    if (period.company_id !== scope.companyId || period.customer_id !== scope.customerId
      || typeof period.metering_point_id !== 'string' || !pointIds.has(period.metering_point_id) || typeof period.id !== 'string' || periodIds.has(period.id)) {
      throw new PlatformSchemaNotReadyError('Invalid supply-end scope.')
    }
    periodIds.add(period.id)
  }

  let projection: ConsumptionRow[] = []
  if (periodIds.size) {
    type VerifiedEndRpc = (name: 'gridex_portal_verified_supply_ends_v1', params: {
      p_company_id: string; p_customer_id: string; p_period_ids: string[]
    }) => PromiseLike<{ data: unknown; error: unknown }>
    const rpc = supabaseService.rpc.bind(supabaseService) as unknown as VerifiedEndRpc
    const result = await readConsumptionQuery(rpc('gridex_portal_verified_supply_ends_v1', {
      p_company_id: scope.companyId, p_customer_id: scope.customerId, p_period_ids: [...periodIds],
    }), signal)
    if (result.error || !Array.isArray(result.data)) throw new PlatformSchemaNotReadyError('Verified supply end is unavailable.')
    projection = result.data
  }
  return { points, windows: consumptionWindows(scope, sites, points, periods, projection) }
}
function respond(body: Record<string, unknown>) {
  return customerPortalJson(body, { headers: { 'Cache-Control': 'private, no-store', 'X-Gridex-Consumption-Version': CONSUMPTION_VERSION } })
}
async function sitesHandler(request: NextRequest) {
  request.signal.throwIfAborted()
  const context = await requireCustomerPortalApiContext(request, ['customer_sites.read', 'customer_metering.read'], { enforceBinding: true })
  request.signal.throwIfAborted()
  if (!context.ok) return context.response
  try {
    validateQuery(request, ['limit', 'cursor'])
    const scope = { companyId: context.client.company_id, customerId: context.identity.customer_id }
    const pageInput = publicPageInput(request.nextUrl.searchParams), limit = portalPageLimit(pageInput.limit)
    const resource = 'consumption-sites-v1'
    const cursor = decodePortalCursor({ ...scope, resource, cursor: pageInput.cursor })
    let query = select(scope, 'customer_sites', 'id,company_id,customer_id,facility_reference,facility_id,status,site_name,site_type,street,postal_code,city,country,price_area_code,grid_area_code,created_at').eq('customer_id', scope.customerId).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit + 1)
    if (cursor) query = query.or(`created_at.lt.${cursor.orderValue},and(created_at.eq.${cursor.orderValue},id.lt.${cursor.id})`)
    const result = await readConsumptionQuery(query, request.signal)
    if (result.error || !Array.isArray(result.data)) throw new PlatformSchemaNotReadyError('Consumption sites are unavailable.')
    const sites = buildPortalDatabasePage(result.data as ConsumptionRow[], { ...scope, resource, limit, orderColumn: 'created_at' })
    const access = await readConsumptionAuthority(scope, sites.items, request.signal)
    const publicSites = sites.items.map(site => publicPortalSite(scope.companyId, site))
    const publicPoints = access.points.filter(point => access.windows.some(window => window.metering_point_reference === publicPortalMeteringPoint(scope.companyId, point).metering_point_reference)).map(point => {
      const dto = publicPortalMeteringPoint(scope.companyId, point)
      const site = sites.items.find(site => site.id === (point.customer_site_id ?? point.site_id))!
      return { ...dto, facility_reference: publicPortalSite(scope.companyId, site).facility_reference }
    })
    await logCustomerPortalSuccess({ request, client: context.client, startedAt: context.startedAt, resultCount: sites.items.length })
    return respond({ data: { sites: publicSites, metering_points: publicPoints, delivery_access: { version: 'customer-supply-periods-v1', complete: true, windows: access.windows } }, page: { sites: sites.page } })
  } catch (error) { return consumptionError(request, context.client, context.startedAt, error) }
}
function instant(value: string | null): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) throw new ApiInputError('Ogiltig tidsperiod.', 'invalid_period', 400)
  try { strictIsoDate(value.slice(0, 10)); const time = value.slice(11, 19).split(':').map(Number); if (time[0] > 23 || time[1] > 59 || time[2] > 59) throw new Error('Invalid time') } catch { throw new ApiInputError('Ogiltig tidsperiod.', 'invalid_period', 400) }
  return new Date(value).toISOString()
}
async function valuesHandler(request: NextRequest) {
  request.signal.throwIfAborted()
  const context = await requireCustomerPortalApiContext(request, ['customer_sites.read', 'customer_metering.read'], { enforceBinding: true })
  request.signal.throwIfAborted()
  if (!context.ok) return context.response
  try {
    validateQuery(request, ['limit', 'cursor', 'from', 'to', 'facility_id'])
    const from = instant(request.nextUrl.searchParams.get('from')), to = instant(request.nextUrl.searchParams.get('to'))
    if (from >= to || Date.parse(to) - Date.parse(from) > 32 * 86400000) throw new ApiInputError('Tidsperioden får vara högst 32 dygn.', 'invalid_period', 400)
    const facility = request.nextUrl.searchParams.get('facility_id')
    if (!facility || !/^[A-Za-z0-9_-]{1,64}$/.test(facility)) throw new ApiInputError('Ogiltigt anläggnings-ID.', 'invalid_facility', 400)
    const scope = { companyId: context.client.company_id, customerId: context.identity.customer_id }
    const siteResult = await readConsumptionQuery(select(scope, 'customer_sites', 'id,company_id,customer_id,facility_id,facility_reference', { count: 'exact' }).eq('customer_id', scope.customerId).eq('facility_id', facility).limit(2), request.signal)
    if (siteResult.error) throw new PlatformSchemaNotReadyError('Consumption facility is unavailable.')
    if (siteResult.count !== 1 || !siteResult.data || siteResult.data.length !== 1) throw new ApiInputError('Anläggningen saknas.', 'facility_not_found', 404)
    const sites = siteResult.data as ConsumptionRow[]
    const access = await readConsumptionAuthority(scope, sites, request.signal)
    const pageInput = publicPageInput(request.nextUrl.searchParams), limit = portalPageLimit(pageInput.limit)
    const resource = `consumption-v1:${facility}:${from}:${to}`
    const cursor = decodePortalCursor({ ...scope, resource, cursor: pageInput.cursor })
    const principal = context.identity.auth_user_id ?? context.identity.customer_portal_user_id
    const revision = principal ? await readMeterRevision(scope, facility, request.signal) : null
    const cacheKey = revision ? createHash('sha256').update(JSON.stringify([
      context.client.id, scope.companyId, scope.customerId, principal, sites[0].id,
      resource, limit, cursor, revision, access.windows.map(window => JSON.stringify(window)).sort(),
    ])).digest('hex') : null
    const cached = cacheKey ? meterPages.get(cacheKey) : undefined
    if (cached && cached.expiresAt > Date.now()) {
      await logCustomerPortalSuccess({ request, client: context.client, startedAt: context.startedAt, resultCount: cached.resultCount })
      request.signal.throwIfAborted()
      return respond(cached.body)
    }
    let query = select(scope, 'normalized_metering_values', 'id,company_id,customer_id,metering_point_id,period_start,period_end,resolution,quantity_kwh,quality_status,status,created_at,revision_status,direction,unit').eq('customer_id', scope.customerId).eq('facility_id', facility).eq('direction', 'consumption').eq('unit', 'kWh').gte('period_start', from).lte('period_end', to).order('period_start', { ascending: false }).order('id', { ascending: false }).limit(limit + 1)
    if (cursor) query = query.or(`period_start.lt.${cursor.orderValue},and(period_start.eq.${cursor.orderValue},id.lt.${cursor.id})`)
    const result = await readConsumptionQuery(query, request.signal)
    if (result.error || !Array.isArray(result.data)) throw new PlatformSchemaNotReadyError('Consumption values are unavailable.')
    const page = buildPortalDatabasePage(result.data as ConsumptionRow[], { ...scope, resource, limit, orderColumn: 'period_start' })
    // Keep the cursor of the scanned page, even when every row is outside actual supply.
    const data = page.items.filter(row => meterValueWithinSupply(scope, row, access.windows)).map(row => ({ ...publicPortalMeteringValue(scope.companyId, row), revision_status: row.revision_status, direction: row.direction, unit: row.unit }))
    const body = { data, page: { ...page.page, returned: data.length } }
    await logCustomerPortalSuccess({ request, client: context.client, startedAt: context.startedAt, resultCount: data.length })
    request.signal.throwIfAborted()
    if (cacheKey) {
      meterPages.delete(cacheKey)
      if (meterPages.size >= MAX_METER_CACHE_PAGES) {
        const oldest = meterPages.keys().next()
        if (!oldest.done) meterPages.delete(oldest.value)
      }
      meterPages.set(cacheKey, { expiresAt: Date.now() + METER_CACHE_TTL_MS, body, resultCount: data.length })
    }
    return respond(body)
  } catch (error) { return consumptionError(request, context.client, context.startedAt, error) }
}

function consumptionError(request: NextRequest, client: Parameters<typeof handleCustomerPortalRouteError>[0]['client'], startedAt: number, error: unknown) {
  if (request.signal.aborted) return new Response(null, { status: 499 })
  const safe = error instanceof ApiInputError ? error : error instanceof PortalCursorError
    ? new ApiInputError('Ogiltig sidmarkör.', 'invalid_cursor', 400)
    : new ApiInputError('Förbrukningsuppgifter är tillfälligt otillgängliga.', 'consumption_unavailable', 503)
  return handleCustomerPortalRouteError({ request, client, startedAt, error: safe })
}
function privateHandler(handler: (request: NextRequest) => Promise<Response>) {
  return async (request: NextRequest) => {
    let response: Response
    try { response = await handler(request) } catch (error) { response = consumptionError(request, null, Date.now(), error) }
    response.headers.set('Cache-Control', 'private, no-store')
    response.headers.set('X-Gridex-Consumption-Version', CONSUMPTION_VERSION)
    return response
  }
}
export const customerConsumptionSites = privateHandler(sitesHandler)
export const customerConsumptionMeteringValues = privateHandler(valuesHandler)
