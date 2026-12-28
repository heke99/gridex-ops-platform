import { resolveApplicationReference } from '@/lib/ediel/core/applicationReferenceResolver'
import { postgrestEq, UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'

type JsonRecord = Record<string, unknown>

function missingSchema(error: unknown): boolean {
  const code = String((error as { code?: unknown } | null)?.code ?? '')
  const message = String((error as { message?: unknown } | null)?.message ?? '')
  return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(code) || /schema cache|does not exist|column .* does not exist/i.test(message)
}

/**
 * Resolves a platform grid owner row when the caller may hold either namespace:
 * customer_sites.grid_owner_id stores the OPS `grid_owners.id`, while Ediel
 * routing needs the `platform_grid_owners` row. The bridge is
 * platform_grid_owners.ops_grid_owner_id (batch O grid owner verification).
 *
 * Lookup order: platform id first, then the OPS bridge. Returns null when no
 * platform row matches either namespace.
 */
export async function resolvePlatformGridOwnerByAnyId(input: {
  gridOwnerId: string | null | undefined
  select?: string
}): Promise<JsonRecord | null> {
  const id = typeof input.gridOwnerId === 'string' && input.gridOwnerId.trim() ? input.gridOwnerId.trim() : null
  if (!id) return null

  const select = input.select ?? 'id,name,ediel_id,owner_code,platform_market_actor_id,ops_grid_owner_id'

  const byPlatformId = await supabaseService
    .from('platform_grid_owners')
    .select(select)
    .eq('id', id)
    .maybeSingle()

  if (byPlatformId.error) {
    if (!missingSchema(byPlatformId.error)) throw byPlatformId.error
    return null
  }
  if (byPlatformId.data) return byPlatformId.data as unknown as JsonRecord

  const byOpsId = await supabaseService
    .from('platform_grid_owners')
    .select(select)
    .eq('ops_grid_owner_id', id)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (byOpsId.error) {
    if (missingSchema(byOpsId.error)) return null
    throw byOpsId.error
  }
  return (byOpsId.data as unknown as JsonRecord | null) ?? null
}

/**
 * Grid owner rows a tenant may use for an exact key such as an Ediel id or a
 * grid area code (FINDINGS F101 variants; same rule as F58 below): the
 * tenant's own rows first and, only when it has none, the shared registry rows
 * (company_id null). Another tenant's row is never returned. The result is the
 * first non-empty tier (at most `limit` rows), so every caller keeps its own
 * "exactly one, never guess" rule and an ambiguous own tier never falls
 * through to a shared row.
 */
export async function selectTenantUsableGridOwners<T>(input: {
  companyId: string
  select: string
  match: Record<string, string | boolean>
  limit?: number
}): Promise<T[]> {
  const limit = input.limit ?? 2
  const db = tenantDb(input.companyId)
  const scoped = (shared: boolean) => {
    // The shared registry tier is deliberate; it must not inherit an own-company predicate.
    let query = (shared
      ? db.unscoped().from('grid_owners').select(input.select).is('company_id', null)
      : db.from('grid_owners').select(input.select)) as ReturnType<ReturnType<typeof supabaseService.from>['select']>
    for (const [column, value] of Object.entries(input.match)) query = query.eq(column, value)
    return query.limit(limit)
  }
  const own = await scoped(false)
  if (own.error) throw own.error
  if (own.data?.length) return own.data as unknown as T[]
  const shared = await scoped(true)
  if (shared.error) throw shared.error
  return (shared.data ?? []) as unknown as T[]
}

/** Current admission date for Swedish registry lifecycle checks. This clock is
 * not a claimed message receipt date or source/tenant authorization. */
export function currentGridRegistryDate(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

/**
 * The grid owner a tenant may use for a wire grid area code (FINDINGS F114). In the registry model (F41) grid owner
 * rows carry `owner_code` = the Ediel id, so an area code no longer names a grid owner row; the area is mapped by
 * platform_grid_areas (active, inside its validity window) -> platform_grid_owners (active) -> ops_grid_owner_id.
 *   1. The tenant's own grid_owners row whose owner_code is the area code (the legacy convention), when one exists.
 *      Two own rows are ambiguous and never fall through.
 *   2. Otherwise every shared candidate: a shared row (company_id null) whose owner_code is the area code, and, with
 *      `registryArea`, the area's mapped grid owner when that row is the tenant's own or a shared row.
 * Exactly one distinct candidate is returned; none or several give null. Another tenant's row is never returned.
 */
export async function selectTenantGridOwnerIdForGridArea(input: {
  companyId: string
  gridAreaCode: string | null | undefined
  registryArea: boolean
  today?: string
}): Promise<string | null> {
  const code = typeof input.gridAreaCode === 'string' ? input.gridAreaCode.trim() : ''
  if (!code) return null
  const today = input.today ?? currentGridRegistryDate()
  const byCode = await selectTenantUsableGridOwners<{ id: string; company_id: string | null }>({
    companyId: input.companyId, select: 'id,company_id', match: { owner_code: code, is_active: true },
  })
  if (byCode.some(row => row.company_id === input.companyId)) return byCode.length === 1 ? byCode[0].id : null
  const candidates = new Set(byCode.map(row => row.id))
  if (candidates.size > 1) return null
  if (input.registryArea) {
    const mapped = await selectRegistryAreaGridOwnerId(input.companyId, code.replace(/\s+/g, '').toUpperCase(), today)
    if (mapped === 'ambiguous') return null
    if (mapped) {
      const usable = await selectTenantUsableGridOwners<{ id: string }>({
        companyId: input.companyId, select: 'id', match: { id: mapped, is_active: true },
      })
      for (const row of usable) candidates.add(row.id)
    }
  }
  return candidates.size === 1 ? [...candidates][0] : null
}

/** OPS grid owner id the platform registry maps an area code to, unscoped; tenant usability is checked by the caller. */
async function selectRegistryAreaGridOwnerId(companyId: string, code: string, today: string): Promise<string | 'ambiguous' | null> {
  // These platform catalogs have no company_id; the caller checks the mapped OPS row's tenant usability.
  const areas = await tenantDb(companyId).unscoped()
    .from('platform_grid_areas')
    .select('grid_owner_id,valid_from,valid_to')
    .eq('grid_area_code', code)
    .eq('is_active', true)
    .limit(2)
  if (areas.error) throw areas.error
  const current = ((areas.data ?? []) as Array<{ grid_owner_id: string | null; valid_from: string | null; valid_to: string | null }>)
    .filter(area => (!area.valid_from || area.valid_from <= today) && (!area.valid_to || area.valid_to >= today))
  if (current.length > 1) return 'ambiguous'
  const platformId = current[0]?.grid_owner_id
  if (!platformId) return null
  const owner = await tenantDb(companyId).unscoped()
    .from('platform_grid_owners')
    .select('ops_grid_owner_id')
    .eq('id', platformId)
    .eq('is_active', true)
    .maybeSingle()
  if (owner.error) throw owner.error
  const opsId = (owner.data as { ops_grid_owner_id?: string | null } | null)?.ops_grid_owner_id
  return typeof opsId === 'string' && opsId.trim() ? opsId.trim() : null
}

export type OpsGridOwnerNormalization = {
  opsGridOwnerId: string | null
  source: 'ops' | 'platform_mapped' | 'platform_unmapped' | 'unknown' | 'none'
  warnings: string[]
}

async function usableOpsId(id: string, companyId?: string | null): Promise<boolean> {
  let query = supabaseService.from('grid_owners').select('id').eq('id', id)
  if (companyId) query = query.eq('company_id', companyId)
  const ops = await query.maybeSingle()
  if (ops.error && !missingSchema(ops.error)) throw ops.error
  if (ops.data) return true
  if (!companyId) return false

  // A local restriction on this actor must also apply to its shared id.
  return (await intakeGridOwnerEdielId(companyId, id)) !== null
}

/**
 * Normalizes any submitted grid owner id to the OPS namespace.
 *
 * customer_sites.grid_owner_id must ALWAYS reference grid_owners.id (OPS).
 * Callers can receive a platform_grid_owners.id from external input; that id
 * must be bridged via platform_grid_owners.ops_grid_owner_id, never written
 * directly. Unknown or unmappable ids resolve to null with a precise warning
 * so downstream readiness surfaces the correct blocker instead of storing a
 * wrong-namespace id.
 */
export async function normalizeGridOwnerIdToOps(input: {
  gridOwnerId: string | null | undefined
  companyId?: string | null
}): Promise<OpsGridOwnerNormalization> {
  const id = typeof input.gridOwnerId === 'string' && input.gridOwnerId.trim() ? input.gridOwnerId.trim() : null
  if (!id) return { opsGridOwnerId: null, source: 'none', warnings: [] }

  if (await usableOpsId(id, input.companyId)) return { opsGridOwnerId: id, source: 'ops', warnings: [] }

  const platform = await supabaseService
    .from('platform_grid_owners')
    .select('id,ops_grid_owner_id')
    .eq('id', id)
    .maybeSingle()
  if (platform.error && !missingSchema(platform.error)) throw platform.error
  const platformRow = platform.data as { id?: string; ops_grid_owner_id?: string | null } | null
  if (platformRow?.id) {
    const opsId = typeof platformRow.ops_grid_owner_id === 'string' && platformRow.ops_grid_owner_id.trim()
      ? platformRow.ops_grid_owner_id.trim()
      : null
    if (opsId && (!input.companyId || await usableOpsId(opsId, input.companyId))) {
      return { opsGridOwnerId: opsId, source: 'platform_mapped', warnings: ['explicit_platform_grid_owner_id_mapped_to_ops'] }
    }
    return { opsGridOwnerId: null, source: 'platform_unmapped', warnings: ['platform_to_ops_grid_owner_mapping_missing'] }
  }

  return { opsGridOwnerId: null, source: 'unknown', warnings: ['explicit_grid_owner_id_not_in_ops_masterdata'] }
}

type VerifiedIntakeOwner = { id: string; name: string; edielId: string }

/** The list, the submitted id and the contract use the same tenant decision.
 * The RPC returns no route, address, certificate or other tenant's data. */
export async function verifiedIntakeGridOwners(companyId: string, ownerId: string | null): Promise<VerifiedIntakeOwner[]> {
  const db = tenantDb(companyId)
  if (ownerId !== null && !ownerId.trim()) return []
  const { data, error } = await db.unscoped().rpc('ediel_verified_intake_grid_owners_v1', {
    p_company_id: db.companyId, p_grid_owner_id: ownerId,
  })
  if (error) throw error
  if (!Array.isArray(data)) throw new Error('Nätägarregistret kunde inte läsas.')
  const choices = new Map<string, VerifiedIntakeOwner | null>()
  for (const row of data) {
    if (!row || typeof row.id !== 'string' || !row.id || (ownerId !== null && row.id !== ownerId)) continue
    const name = typeof row.name === 'string' ? row.name.trim() : ''
    const edielId = row.edielId
    const other = choices.get(row.id)
    if (!name || typeof edielId !== 'string' || !/^[0-9]{5}$/.test(edielId)
      || other === null || (other && (other.edielId !== edielId || other.name !== name))) {
      choices.set(row.id, null)
    } else {
      choices.set(row.id, { id: row.id, name, edielId })
    }
  }
  return [...choices.values()].filter((row): row is VerifiedIntakeOwner => row !== null)
}

/** The grid area alone does not identify a network in the signed contract. */
export async function intakeGridOwnerEdielId(companyId: string, ownerId: string): Promise<string | null> {
  const choices = await verifiedIntakeGridOwners(companyId, ownerId)
  return choices.length === 1 ? choices[0].edielId : null
}

export type Z01TestBinding = Readonly<{
  companyId: string; ownerId: string; edielId: string; senderEdielId: string
  routeProfileId: string; communicationRouteId: string; sourceSha256: string
}>

/** A bilateral Z01 test uses the site's own test distributor. This proof
 * cannot admit an intake owner, a switch or a production destination. */
export async function verifiedZ01TestGridOwner(companyId: string, ownerId: string): Promise<Z01TestBinding | null> {
  if (process.env.GRIDEX_CUSTOMER_DATA_EDIEL_ENVIRONMENT !== 'test'
    || (process.env.GRIDEX_EDIEL_ENVIRONMENT !== undefined && process.env.GRIDEX_EDIEL_ENVIRONMENT !== 'test')
    || !UUID_PATTERN.test(companyId) || !UUID_PATTERN.test(ownerId)) return null

  const db = tenantDb(companyId).unscoped()
  const scoped = <C extends string>(table: string, columns: C) => db.from(table).select(columns).eq('company_id', companyId)
  const { resolveCustomerInfoOperationEnvironment } = await import('@/lib/ediel/customerInfoEnvironmentResolver')
  // An explicit override alone must not select test over a viable production lane.
  const environment = await resolveCustomerInfoOperationEnvironment({ companyId, messageFamily: 'PRODAT', messageCode: 'Z01' })
  if (environment.status !== 'resolved' || environment.environment !== 'test'
    || !environment.routeProfileId || !environment.actorSettingId) return null

  const [company, tenant, owner, verification, setting, profile] = await Promise.all([
    db.from('companies').select('id').eq('id', companyId).eq('status', 'active').eq('is_active', true).eq('is_paused', false).single(),
    scoped('tenant_ediel_profiles', 'environment,valid_from,valid_to').eq('market', 'electricity').eq('is_enabled', true).single(),
    scoped('grid_owners', 'ediel_id,platform_market_actor_id').eq('id', ownerId).eq('environment', 'test').eq('country', 'SE')
      .eq('is_active', true).eq('lifecycle_status', 'active').eq('technical_owner_only', false)
      .eq('excluded_from_electricity_scope', false).eq('not_seen_in_latest_import', false)
      .eq('manual_review_required', false).is('manual_review_reason', null).eq('duplicate_count', 0)
      .in('actor_registry_status', ['under_review', 'verified']).in('verification_status', ['needs_ediel_id', 'verified']).single(),
    scoped('gridex_verified_grid_owners_v', 'ediel_id').eq('grid_owner_id', ownerId).eq('environment', 'test')
      .eq('verification_status', 'verified').eq('verified_for_customer_flow', true).eq('can_use_for_prodat', true)
      .eq('duplicate_count', 1).single(),
    scoped('ediel_actor_settings', 'id,ediel_id,actor_ediel_id').eq('environment', 'test').eq('is_active', true).single(),
    scoped('ediel_route_profiles', 'id,communication_route_id,actor_setting_id,sender_ediel_id,receiver_ediel_id,smtp_to,receiver_email,valid_from,valid_to')
      .eq('environment', 'test').eq('environment_type', 'bilateral_test').eq('is_enabled', true).eq('is_active', true)
      .eq('is_test_route', true).eq('is_production_route', false).eq('is_production_ready', false).eq('production_mode', 'disabled')
      .eq('message_family', 'PRODAT').eq('message_code', 'Z01').eq('business_code', 'Z01')
      .eq('receiver_source', 'selected_metering_point_grid_owner').single(),
  ])
  if ([company, tenant, owner, verification, setting, profile].some(r => r.error || !r.data)) return null
  const p = profile.data, actorId = owner.data?.platform_market_actor_id, edielId = owner.data?.ediel_id
  const now = Date.now()
  const current = (row: { valid_from: string | null; valid_to: string | null }) =>
    (row.valid_from === null || Date.parse(row.valid_from) <= now) && (row.valid_to === null || now < Date.parse(row.valid_to))
  if (!p || !actorId || !UUID_PATTERN.test(actorId) || !edielId || !/^[0-9]{5}$/.test(edielId)
    || ['91100', '91109'].includes(edielId) || verification.data?.ediel_id !== edielId
    || tenant.data?.environment !== 'test' || !current(tenant.data) || !current(p)
    || setting.data?.id !== environment.actorSettingId || p.id !== environment.routeProfileId
    || (p.actor_setting_id !== null && p.actor_setting_id !== setting.data.id)
    || p.sender_ediel_id !== setting.data.ediel_id || p.sender_ediel_id !== setting.data.actor_ediel_id
    || !/^[0-9]{5}$/.test(p.sender_ediel_id) || p.sender_ediel_id === edielId || p.receiver_ediel_id !== edielId) return null

  // Check global identity uniqueness and local stops independently. A missing
  // result on a conflict lookup is not evidence that the stop list is empty.
  const blocking = (table: string) => db.from(table).select('id').eq('severity', 'blocking').in('status', ['open', 'acknowledged'])
  const byActorOrOwner = (key: string) => [postgrestEq(key, actorId), postgrestEq('grid_owner_id', ownerId)].join(',')
  const [actor, identity, registry, route, ...stops] = await Promise.all([
    db.from('platform_market_actors').select('id').eq('id', actorId).eq('status', 'active')
      .eq('match_status', 'verified').eq('country_code', 'SE').eq('not_seen_in_latest_import', false).single(),
    db.from('platform_actor_identifiers').select('actor_id,identifier_type,identifier_value,is_verified')
      .in('identifier_type', ['EdielId', 'ediel_id']).or([postgrestEq('actor_id', actorId), postgrestEq('identifier_value', edielId)].join(',')).single(),
    db.from('platform_actor_routes').select('id').eq('actor_id', actorId).eq('message_family', 'PRODAT').eq('environment', 'test')
      .eq('status', 'active').eq('is_verified', true).eq('source', 'xml_import').eq('auto_send_allowed', false).single(),
    scoped('communication_routes', 'id,target_email').eq('id', p.communication_route_id).eq('grid_owner_id', ownerId)
      .eq('environment_type', 'bilateral_test').eq('target_system', 'ediel').eq('route_scope', 'customer_masterdata').eq('is_active', true).single(),
    db.from('tenant_actor_identifiers').select('id').eq('identifier_type', 'EdielId').eq('identifier_value', edielId).limit(1),
    db.from('grid_owners').select('id').eq('platform_market_actor_id', actorId).neq('id', ownerId)
      .or('company_id.is.null,' + postgrestEq('company_id', companyId)).limit(1),
    db.from('platform_actor_routes').select('id').eq('actor_id', actorId).eq('environment', 'production')
      .ilike('communication_address', p.smtp_to).limit(1),
    blocking('actor_registry_conflicts').or(byActorOrOwner('actor_id')).or('company_id.is.null,' + postgrestEq('company_id', companyId)).limit(1),
    blocking('grid_owner_verification_reviews').or(byActorOrOwner('platform_market_actor_id')).limit(1),
    blocking('platform_actor_import_issues').eq('actor_id', actorId).limit(1),
  ])
  if ([actor, identity, registry, route].some(r => r.error || !r.data)
    || stops.some(r => r.error || !Array.isArray(r.data) || r.data.length !== 0)
    || identity.data?.actor_id !== actorId || identity.data?.identifier_type !== 'EdielId'
    || identity.data?.identifier_value !== edielId || identity.data?.is_verified !== true) return null

  const { requireRegistryDispatchSource } = await import('@/lib/actor-registry/registryMarketSource')
  const applicationReference = resolveApplicationReference({ messageFamily: 'PRODAT', messageType: 'Z01' })
  const source = await requireRegistryDispatchSource({ companyId, communicationRouteId: p.communication_route_id,
    routeProfileId: p.id, environment: 'test', messageFamily: 'PRODAT', applicationReference })
  if (source.status !== 'source_qualified' || source.market !== 'EL' || source.wire.actorId !== actorId
    || source.actorId !== actorId || source.routeId !== registry.data?.id || source.countryCode !== 'SE'
    || !Array.isArray(source.roles) || !source.roles.includes('grid_owner') || source.legalEdielId !== edielId || source.wire.interchangePartyId !== edielId
    || source.wire.applicationReference !== applicationReference || source.wire.address !== route.data?.target_email
    || source.wire.address !== p.smtp_to || source.wire.address !== p.receiver_email) return null
  return { companyId, ownerId, edielId, senderEdielId: p.sender_ediel_id,
    routeProfileId: source.routeProfileId, communicationRouteId: source.communicationRouteId, sourceSha256: source.sourceSha256 }
}

/** Re-read the scoped facility and the immutable source before using a test
 * route. A prior check or a direct caller's expected tuple is not authority. */
export async function requireZ01TestBinding(input: {
  companyId: string; customerId: string | null; siteId: string | null; ownerId: string | null
  environment: string | null; routeId?: string | null; expected?: Z01TestBinding
}): Promise<Z01TestBinding> {
  const { companyId, customerId, siteId, ownerId, expected } = input
  const stop = 'environment_not_resolved: Verifierad testväg för Z01 saknas eller har ändrats.'
  if (input.environment !== 'test' || !ownerId || !siteId || !customerId) throw new Error(stop)
  const { data, error } = await tenantDb(companyId).unscoped().from('customer_sites').select('id')
    .eq('company_id', companyId).eq('customer_id', customerId).eq('id', siteId).eq('grid_owner_id', ownerId).single()
  if (error || data?.id !== siteId) throw new Error(stop)
  const current = await verifiedZ01TestGridOwner(companyId, ownerId).catch(() => null)
  if (!current || (input.routeId != null && input.routeId !== current.communicationRouteId)
    || (expected && (Object.keys(current) as (keyof Z01TestBinding)[]).some(k => current[k] !== expected[k]))) throw new Error(stop)
  return current
}
