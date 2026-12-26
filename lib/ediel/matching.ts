// lib/ediel/matching.ts

import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { GridOwnerDataRequestRow } from '@/lib/cis/types'
import type { SupplierSwitchRequestRow } from '@/lib/operations/types'
import { pointsWithOwnId } from '@/lib/ediel/prodat/productDirection'
import { quotePostgrestValue } from '@/lib/ediel/matching/postgrestFilter'
import type { Database } from '@/supabase/database.types'

function stringOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function uniqueStrings(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))]
}

function messageCompanyId(message: EdielMessageRow): string | null {
  return stringOrNull(message.company_id)
}

// U-19: an RFF+TN PRODAT case reference (field 226) is an optional
// correlation hint only, never a mandatory authorization key.
function parsedProdatCaseReferences(message: EdielMessageRow): string[] {
  const references = (message.parsed_payload ?? {}).references
  // edielEmailParser persists references keyed by qualifier: { TN: [...] }.
  if (references && typeof references === 'object' && !Array.isArray(references)) {
    const tn = (references as Record<string, unknown>).TN
    return uniqueStrings(Array.isArray(tn) ? tn.map((value) => stringOrNull(value)) : [])
  }
  if (!Array.isArray(references)) return []
  return uniqueStrings(references.map((reference) => {
    const entry = reference as { qualifier?: unknown; value?: unknown } | null
    return String(entry?.qualifier ?? '').trim().toUpperCase() === 'TN' ? stringOrNull(entry?.value) : null
  }))
}

function parsedText(message: EdielMessageRow, ...keys: string[]): string[] {
  const payload = message.parsed_payload ?? {}
  return uniqueStrings(keys.map((key) => stringOrNull(payload[key])))
}

export async function matchMeteringPointIdByIdentifier(params: {
  companyId: string
  identifiers: string[]
  requireUnique?: boolean
}): Promise<string | null> {
  const identifiers = params.identifiers
  if (identifiers.length === 0) return null

  const { data, error } = await supabaseService
    .from('metering_points')
    .select('id,company_id,meter_point_id,metering_point_id,site_facility_id,ediel_reference,product_direction,measurement_type')
    .eq('company_id', params.companyId)
    .or(
      identifiers
        .map((identifier) => {
          const safe = identifier.replace(/,/g, '')
          return `meter_point_id.eq.${safe},metering_point_id.eq.${safe},ediel_reference.eq.${safe}`
        })
        .join(',')
    )
    .limit(5)

  if (error) throw error
  const points = pointsWithOwnId((data ?? []) as Array<{ id: string }>, identifiers)
  if (params.requireUnique && points.length !== 1) return null
  return points[0]?.id ?? null
}

type E66Point = Pick<Database['public']['Tables']['metering_points']['Row'],
  'id' | 'company_id' | 'meter_point_id' | 'metering_point_id' | 'site_facility_id' | 'ediel_reference' |
  'product_direction' | 'measurement_type' | 'site_id' | 'grid_owner_id'>
type E66Match = { meteringPointId: string; siteId: string | null; gridOwnerId: string | null; customerId: string | null }

const pointKeys = ['meter_point_id', 'metering_point_id', 'ediel_reference'] as const
function pointFilter(ids: string[]) {
  const values = ids.map(quotePostgrestValue).join(',')
  return pointKeys.map(column => column + '.in.(' + values + ')').join(',')
}

/** Leave room for select, the company and pagination in the URL. Measure the encoded
 * filter, since an identifier can also contain punctuation and non-ASCII text. */
function* pointGroups(ids: string[]) {
  let group: string[] = []
  const fits = (batch: string[]) => new URLSearchParams({ or: '(' + pointFilter(batch) + ')' }).toString().length <= 4096
  for (const id of new Set(ids)) {
    if (group.length && (group.length === 32 || !fits([...group, id]))) {
      yield group
      group = []
    }
    group.push(id)
  }
  if (group.length) yield group
}

async function readPointGroup(companyId: string, ids: string[], mayRead: () => boolean) {
  const filter = pointFilter(ids)
  if (new URLSearchParams({ or: '(' + filter + ')' }).toString().length > 4096) throw new Error('e66_point_filter_too_long')
  const rows = new Map<string, E66Point>()
  let total: number | null = null
  do {
    if (!mayRead()) return null
    // Several points can carry the same reference. A truncated page can never prove uniqueness.
    const { data, error, count } = await tenantSelect(companyId, 'metering_points',
      'id,company_id,meter_point_id,metering_point_id,site_facility_id,ediel_reference,product_direction,measurement_type,site_id,grid_owner_id', { count: 'exact' })
      .or(filter).order('id').range(rows.size, rows.size + 199)
    if (error) throw error
    if (!Array.isArray(data) || count === null || !Number.isSafeInteger(count) || count < 0 ||
        (total !== null && count !== total) || (!data.length && count > 0)) throw new Error('e66_point_read_incomplete')
    total = count
    for (const row of data as E66Point[]) {
      if (row.company_id !== companyId || !row.id || rows.has(row.id)) throw new Error('e66_point_read_invalid')
      rows.set(row.id, row)
    }
    if (rows.size > total) throw new Error('e66_point_read_invalid')
  } while (rows.size < total)
  return [...rows.values()]
}

/** Multi-IDE E66, scoped to one company. A null result means the whole read must
 * be repeated, never that a point was absent. Only unique matches are returned. */
export async function matchE66Points(params: {
  companyId: string; identifiers: string[]; onPointReadError: (point: string) => void; mayRead: () => boolean
}): Promise<Map<string, E66Match> | null> {
  const matches = new Map<string, E66Match>()
  for (const group of pointGroups(params.identifiers)) {
    let rows: E66Point[] | null
    try {
      rows = await readPointGroup(params.companyId, group, params.mayRead)
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === '42501') throw error
      for (const id of group) params.onPointReadError(id)
      continue
    }
    if (!rows) return null
    const unique = new Map<string, E66Point>()
    for (const id of group) {
      const own = rows.filter(row => pointKeys.some(key => row[key] === id))
      const points = pointsWithOwnId(own, [id])
      if (points.length === 1) unique.set(id, points[0])
    }
    const sites = uniqueStrings([...unique.values()].map(point => point.site_id))
    const customers = new Map<string, string | null>()
    if (sites.length) {
      if (!params.mayRead()) return null
      const { data, error, count } = await tenantSelect(params.companyId, 'customer_sites',
        'id,company_id,customer_id', { count: 'exact' }).in('id', sites)
      if (error) throw error
      if (!data || data.length !== count) throw new Error('e66_site_read_incomplete')
      for (const site of data as Array<{ id: string; company_id: string; customer_id: string | null }>) {
        if (site.company_id !== params.companyId || !sites.includes(site.id) || customers.has(site.id)) throw new Error('e66_site_read_invalid')
        customers.set(site.id, site.customer_id)
      }
    }
    for (const [id, point] of unique) {
      matches.set(id, { meteringPointId: point.id, siteId: point.site_id ?? null,
        gridOwnerId: point.grid_owner_id ?? null, customerId: customers.get(point.site_id) ?? null })
    }
  }
  return matches
}

export async function matchMeteringPointForEdielMessage(
  message: EdielMessageRow
): Promise<string | null> {
  const companyId = messageCompanyId(message)
  if (!companyId) return null

  if (message.metering_point_id) {
    const { data, error } = await supabaseService
      .from('metering_points')
      .select('id')
      .eq('id', message.metering_point_id)
      .eq('company_id', companyId)
      .maybeSingle()

    if (error) throw error
    return (data as { id: string } | null)?.id ?? null
  }

  const identifiers = uniqueStrings([
    ...parsedText(
      message,
      'meterPointId',
      'meteringPointId',
      'edielReference',
      'installationId',
      'facilityId'
    ),
    stringOrNull(message.external_reference),
    stringOrNull(message.transaction_reference),
  ])

  return matchMeteringPointIdByIdentifier({ companyId, identifiers })
}

export async function matchSiteAndCustomerForMeteringPoint(params: {
  meteringPointId: string | null
  companyId?: string | null
}): Promise<{
  siteId: string | null
  customerId: string | null
  gridOwnerId: string | null
} | null> {
  if (!params.meteringPointId) return null

  const { data, error } = await supabaseService
    .from('metering_points')
    .select('id,company_id,site_id,grid_owner_id')
    .eq('id', params.meteringPointId)
    .eq('company_id', params.companyId ?? '')
    .maybeSingle()

  if (error) throw error
  if (!data?.site_id) {
    return {
      siteId: null,
      customerId: null,
      gridOwnerId: (data as { grid_owner_id?: string | null } | null)?.grid_owner_id ?? null,
    }
  }

  const siteId = data.site_id as string
  const gridOwnerId = (data as { grid_owner_id?: string | null }).grid_owner_id ?? null

  const siteRes = await supabaseService
    .from('customer_sites')
    .select('id,customer_id')
    .eq('id', siteId)
    .eq('company_id', params.companyId ?? '')
    .maybeSingle()

  if (siteRes.error) throw siteRes.error

  return {
    siteId,
    customerId: (siteRes.data as { customer_id?: string | null } | null)?.customer_id ?? null,
    gridOwnerId,
  }
}

export async function findMatchingSupplierSwitchRequest(
  message: EdielMessageRow
): Promise<SupplierSwitchRequestRow | null> {
  const companyId = messageCompanyId(message)
  if (!companyId) return null

  if (message.switch_request_id) {
    const { data, error } = await supabaseService
      .from('supplier_switch_requests')
      .select('*')
      .eq('id', message.switch_request_id)
      .eq('company_id', companyId)
      .maybeSingle()

    if (error) throw error
    return (data as SupplierSwitchRequestRow | null) ?? null
  }

  const meteringPointId =
    message.metering_point_id ?? (await matchMeteringPointForEdielMessage(message))

  const references = uniqueStrings([
    stringOrNull(message.external_reference),
    stringOrNull(message.transaction_reference),
    ...parsedText(message, 'externalReference', 'transactionReference'),
  ])

  if (references.length > 0) {
    const byReference = await supabaseService
      .from('supplier_switch_requests')
      .select('*')
      .eq('company_id', companyId)
      .in('external_reference', references)
      .order('created_at', { ascending: false })
      .limit(1)

    if (byReference.error) throw byReference.error
    let hit = (byReference.data?.[0] as SupplierSwitchRequestRow | undefined) ?? null
    if (hit) return hit

    const byRffLi = await supabaseService
      .from('supplier_switch_requests')
      .select('*')
      .eq('company_id', companyId)
      .in('rff_li_reference', references)
      .order('created_at', { ascending: false })
      .limit(1)

    if (byRffLi.error) throw byRffLi.error
    hit = (byRffLi.data?.[0] as SupplierSwitchRequestRow | undefined) ?? null
    if (hit) return hit
  }

  if (!meteringPointId) return null

  const { data, error } = await supabaseService
    .from('supplier_switch_requests')
    .select('*')
    .eq('company_id', companyId)
    .eq('metering_point_id', meteringPointId)
    .order('created_at', { ascending: false })
    .limit(1)

  if (error) throw error
  return (data?.[0] as SupplierSwitchRequestRow | undefined) ?? null
}

export type E66RequestReferenceIssue = 'missing_reference' | 'ambiguous_reference' |
  'unknown_reference' | 'point_mismatch' | 'inactive_request' | 'disjoint_period' | 'unverified_period'

export async function findE66GridOwnerDataRequest(params: {
  companyId: string
  environment: 'test' | 'production'
  actorUserId: string
  reference: string | null
  hasAmbiguousReferences: boolean
  meteringPointId: string | null
  /** The points of a file with several series. One of them has to be the requested point. */
  meteringPointIds?: readonly string[]
}) {
  const pending = supabaseService.from('grid_owner_data_requests').select('*')
    .eq('company_id', params.companyId)
    .in('request_scope', ['meter_values', 'billing_underlay'])
  if (params.hasAmbiguousReferences) return {request: null, issue: 'ambiguous_reference' as const}
  if (!params.reference) {
    if (!params.meteringPointId) return {request: null, issue: null}
    // En fil utan hänvisning är en vanlig leverans. En öppen begäran för punkten hindrar aldrig att den lagras.
    const {data, error} = await pending.eq('metering_point_id', params.meteringPointId).in('status',['pending','sent']).limit(1)
    if (error) throw error
    return {request: null, issue: null, openRequest: Boolean(data?.length)}
  }

  const match = await supabaseService.rpc('gridex_match_e66_to_sent_e73_reference_v1',{
    p_company_id:params.companyId, p_environment:params.environment,
    p_actor_user_id:params.actorUserId, p_reference:params.reference,
  })
  if (match.error) throw match.error
  const ids: unknown = match.data
  if (!Array.isArray(ids) || ids.some(id=>typeof id!=='string')) throw new Error('e66_sent_e73_reference_invalid')
  if (!ids.length) return {request: null, issue: 'unknown_reference' as const}
  if (ids.length!==1) return {request: null, issue: 'ambiguous_reference' as const}
  const {data,error} = await pending.eq('id',ids[0]).maybeSingle()
  if (error) throw error
  if (!data) return {request:null,issue:'unknown_reference' as const}
  const request = data as GridOwnerDataRequestRow
  const points = params.meteringPointIds ?? (params.meteringPointId ? [params.meteringPointId] : [])
  if (!request.metering_point_id || !points.includes(request.metering_point_id)) {
    return {request: null, issue: 'point_mismatch' as const}
  }
  if (request.status !== 'sent' && request.status !== 'received') {
    return {request: null, issue: 'inactive_request' as const}
  }
  return {request, issue: null}
}

export async function findMatchingGridOwnerDataRequest(
  message: EdielMessageRow
): Promise<GridOwnerDataRequestRow | null> {
  const companyId = messageCompanyId(message)
  if (!companyId) return null

  if (message.grid_owner_data_request_id) {
    const { data, error } = await supabaseService
      .from('grid_owner_data_requests')
      .select('*')
      .eq('id', message.grid_owner_data_request_id)
      .eq('company_id', companyId)
      .maybeSingle()

    if (error) throw error
    return (data as GridOwnerDataRequestRow | null) ?? null
  }

  const meteringPointId =
    message.metering_point_id ?? (await matchMeteringPointForEdielMessage(message))

  const references = uniqueStrings([
    stringOrNull(message.external_reference),
    stringOrNull(message.transaction_reference),
    ...parsedText(message, 'externalReference', 'transactionReference'),
    ...parsedProdatCaseReferences(message),
  ])

  if (references.length > 0) {
    const byReference = await supabaseService
      .from('grid_owner_data_requests')
      .select('*')
      .eq('company_id', companyId)
      .in('external_reference', references)
      .order('created_at', { ascending: false })
      .limit(2)

    if (byReference.error) throw byReference.error
    // external_reference is not unique per company: bind only an unambiguous
    // hit that does not name another metering point than the one resolved.
    const hits = (byReference.data ?? []) as GridOwnerDataRequestRow[]
    const hit = hits.length === 1 ? hits[0] : null
    const hitPoint = stringOrNull((hit as { metering_point_id?: unknown } | null)?.metering_point_id)
    if (hit && (!meteringPointId || !hitPoint || hitPoint === meteringPointId)) return hit
  }

  if (!meteringPointId) return null

  const { data, error } = await supabaseService
    .from('grid_owner_data_requests')
    .select('*')
    .eq('company_id', companyId)
    .eq('metering_point_id', meteringPointId)
    .order('created_at', { ascending: false })
    .limit(1)

  if (error) throw error
  return (data?.[0] as GridOwnerDataRequestRow | undefined) ?? null
}