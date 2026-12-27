import { supabaseService } from '@/lib/supabase/service'
import type { CommunicationRouteRow, CommunicationRouteScope, OutboundRequestType } from '@/lib/cis/types'
import { matchesQuery, normalizeQuery } from './db-shared'

export async function listCommunicationRoutes(options: {
  companyId?: string | null
  scope?: string | null
  routeScope?: string | null
  routeType?: string | null
  query?: string | null
  includePlatformGlobal?: boolean
} = {}): Promise<CommunicationRouteRow[]> {
  let queryBuilder = supabaseService
    .from('communication_routes')
    .select('*')
    .order('created_at', { ascending: false })

  const resolvedScope = options.routeScope ?? options.scope ?? null

  if (options.companyId) {
    queryBuilder = options.includePlatformGlobal === true
      ? queryBuilder.or(`company_id.is.null,company_id.eq.${options.companyId}`)
      : queryBuilder.eq('company_id', options.companyId)
  } else if (options.includePlatformGlobal !== true) {
    queryBuilder = queryBuilder.not('company_id', 'is', null)
  }

  if (resolvedScope && resolvedScope !== 'all') {
    queryBuilder = queryBuilder.eq('route_scope', resolvedScope)
  }

  if (options.routeType && options.routeType !== 'all') {
    queryBuilder = queryBuilder.eq('route_type', options.routeType)
  }

  const { data, error } = await queryBuilder
  if (error) throw error

  const rows = (data ?? []) as CommunicationRouteRow[]
  const query = normalizeQuery(options.query)

  return rows.filter((row) =>
    matchesQuery(
      [
        row.id,
        row.route_name,
        row.route_scope,
        row.route_type,
        row.target_system,
        row.endpoint,
        row.target_email,
        row.grid_owner_id,
        row.notes,
      ],
      query
    )
  )
}

type RouteState = Pick<CommunicationRouteRow,
  'is_active' | 'route_scope' | 'route_type' | 'target_system' | 'grid_owner_id' | 'updated_at'
> & {
  environment_type: string | null
  market_party_role: string | null
  route_group: string | null
}

const routeStateKeys = [
  'is_active', 'environment_type', 'target_system', 'route_scope', 'route_type',
  'grid_owner_id', 'market_party_role', 'route_group', 'updated_at',
] as const

// Jämför både den sparade vägen och ändringen. Ett manuellt stopp får
// inte kringgås genom att först byta typ eller ta bort nätägaren.
export function communicationRouteWriteConditions(
  current: RouteState | null,
  change: Pick<RouteState, 'is_active'> & Partial<Pick<RouteState, 'route_scope' | 'route_type' | 'target_system' | 'grid_owner_id'>>,
) {
  const next = { ...current, ...change }
  const production = (row: Partial<RouteState>) =>
    row.environment_type === 'production' || row.target_system === 'production_ediel'
  const network = (row: Partial<RouteState>) =>
    production(row) && row.route_scope === 'meter_values' &&
    (row.grid_owner_id != null || row.market_party_role === 'grid_owner' || row.route_group === 'grid_owner')

  if ([current, next].some(row => row?.route_scope === 'ediel_ack' && production(row))) {
    throw new Error('Använd den ordinarie prövningen av registrerade kvittensvägar.')
  }
  if ((current && network(current)) || network(next)) {
    if (!current || current.route_scope !== next.route_scope || current.route_type !== next.route_type ||
        current.grid_owner_id !== next.grid_owner_id || current.target_system !== next.target_system ||
        (next.is_active && current.is_active !== true)) {
      throw new Error('Öppna spärrade vägar genom den ordinarie kontrollen.')
    }
  }

  // Samma villkor ingår i UPDATE. En senare paus eller ändrad tillhörighet
  // får därmed företräde även om formuläret precis har läst en aktiv väg.
  return current ? routeStateKeys.map(key => [key, current[key]] as const) : []
}

export async function saveCommunicationRoute(input: {
  actorUserId: string
  companyId?: string | null
  id?: string
  routeName: string
  isActive: boolean
  routeScope: CommunicationRouteScope
  routeType: 'partner_api' | 'ediel_partner' | 'file_export' | 'email_manual'
  gridOwnerId?: string | null
  targetSystem: string
  endpoint?: string | null
  targetEmail?: string | null
  supportedPayloadVersion?: string | null
  notes?: string | null
}): Promise<CommunicationRouteRow> {
  const payload = {
    company_id: input.companyId ?? null,
    route_name: input.routeName,
    is_active: input.isActive,
    route_scope: input.routeScope,
    route_type: input.routeType,
    grid_owner_id: input.gridOwnerId ?? null,
    target_system: input.targetSystem,
    endpoint: input.endpoint ?? null,
    target_email: input.targetEmail ?? null,
    supported_payload_version: input.supportedPayloadVersion ?? null,
    notes: input.notes ?? null,
    updated_by: input.actorUserId,
  }

  if (input.id) {
    let lookup = supabaseService.from('communication_routes')
      .select('id,company_id,is_active,environment_type,target_system,route_scope,route_type,grid_owner_id,market_party_role,route_group,updated_at')
      .eq('id', input.id)
    lookup = input.companyId ? lookup.eq('company_id', input.companyId) : lookup.is('company_id', null)
    const { data: current, error: lookupError } = await lookup.maybeSingle()
    if (lookupError) throw lookupError
    if (!current || current.company_id !== payload.company_id) throw new Error('Route saknas eller tillhör ett annat bolag.')

    const conditions = communicationRouteWriteConditions(current, payload)
    let query = supabaseService.from('communication_routes').update(payload).eq('id', input.id)
    query = input.companyId ? query.eq('company_id', input.companyId) : query.is('company_id', null)
    for (const [key, value] of conditions) {
      query = value == null ? query.is(key, null) : query.eq(key, value)
    }

    const { data, error } = await query.select('*').maybeSingle()
    if (error) throw error
    if (!data) throw new Error('Vägen har ändrats. Läs in den på nytt.')
    return data as CommunicationRouteRow
  }

  communicationRouteWriteConditions(null, payload)
  const { data, error } = await supabaseService
    .from('communication_routes')
    .insert({ ...payload, created_by: input.actorUserId })
    .select('*')
    .single()

  if (error) throw error
  return data as CommunicationRouteRow
}

export async function findBestCommunicationRoute(params: {
  companyId?: string | null
  requestType: OutboundRequestType
  gridOwnerId?: string | null
  environment?: 'test' | 'production' | null
}): Promise<CommunicationRouteRow | null> {
  const companyId = String(params.companyId ?? '').trim()
  if (!companyId) throw new Error('communication_route_company_required')

  const load = async (gridOwnerId: string | null): Promise<CommunicationRouteRow[]> => {
    let query = supabaseService
      .from('communication_routes')
      .select('*')
      .eq('company_id', companyId)
      .eq('route_scope', params.requestType)
      .eq('is_active', true)

    if (params.environment === 'production') {
      query = query.eq('environment_type', 'production')
    } else if (params.environment === 'test') {
      query = query.in('environment_type', ['tgt_test', 'agt_test', 'bilateral_test'])
    } else if (params.environment === null) {
      query = query.is('environment_type', null)
    }

    // A receipt route made from the registry belongs to one counterparty and is never the company's general one.
    if (params.requestType === 'ediel_ack') query = query.is('auth_config->>replyFamily', null)

    query = gridOwnerId ? query.eq('grid_owner_id', gridOwnerId) : query.is('grid_owner_id', null)
    const { data, error } = await query.order('updated_at', { ascending: false }).limit(20)
    if (error) throw error
    const rows = (data ?? []) as CommunicationRouteRow[]
    if (rows.length > 1) {
      throw new Error(`communication_route_ambiguous:${params.environment ?? 'unspecified'}:${gridOwnerId ? 'grid_owner' : 'generic'}:${rows.map((row) => row.id).join(',')}`)
    }
    return rows
  }

  if (params.gridOwnerId) {
    const exact = await load(params.gridOwnerId)
    if (exact[0]) return exact[0]
  }
  return (await load(null))[0] ?? null
}
