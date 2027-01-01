import type { CustomerProcessType } from '@/lib/customer-operations/customerSiteProcessContext'
import { isNormalSwitchRequest } from '@/lib/operations/switchRequestReadiness'
import { UUID_PATTERN, postgrestEq } from '@/lib/ediel/matching/postgrestFilter'
import type { CompanyRouteReadinessRow } from '@/lib/ediel/companyRouteReadiness'
import { supabaseService } from '@/lib/supabase/service'

export type VerifiedSupplierSwitch = {
  companyId: string
  gridOwnerId: string
  registryRouteId: string
  communicationRouteId: string
  routeProfileId: string
  sourceSha256: string
  capabilityFingerprint: string
  applicationReference: string
  ackMode: string
  routeReadiness: CompanyRouteReadinessRow
}

export function normalizeProcessType(value: unknown): CustomerProcessType | null {
  const normalized = String(value ?? '').trim().toLowerCase()
  if (['supplier_switch_existing_site', 'supplier_switch', 'switch', 'existing_site'].includes(normalized)) return 'supplier_switch_existing_site'
  if (['move_in', 'move-in', 'inflytt'].includes(normalized)) return 'move_in'
  if (['move_out', 'move-out', 'utflytt'].includes(normalized)) return 'move_out'
  if (['takeover', 'overtagande', 'övertagande'].includes(normalized)) return 'takeover'
  if (normalized === 'unknown') return 'unknown'
  return null
}

// Ett redan skapat ärende har sin egen variant. Vid nyregistrering
// finns inget ärende än och en flytt har ett separat flöde.
export function normalSupplierSwitch(request: unknown, site: { move_in_date?: unknown; move_out_date?: unknown; metadata?: unknown; process_type?: unknown }, contract?: unknown) {
  // Samma processfält som kundvyn. Motstridiga uppgifter får inte
  // ge ett nytt godkännande genom att en annan källa läses först.
  for (const source of [request, site, contract]) {
    if (!source || typeof source !== 'object') continue
    for (const details of [source, 'metadata' in source && source.metadata]) {
      if (!details || typeof details !== 'object') continue
      for (const key of ['process_type', 'processType', 'customer_process_type', 'customerProcessType']) {
        const value = (details as Record<string, unknown>)[key]
        if (value != null && normalizeProcessType(value) !== 'supplier_switch_existing_site') return false
      }
    }
  }
  if (request == null) return !site.move_in_date && !site.move_out_date
  return typeof request === 'object' && isNormalSwitchRequest(request as Parameters<typeof isNormalSwitchRequest>[0])
}

// Undantaget från technical_owner_only gäller bara en verifierad Z03 i
// produktion. Ett svar för fel bolag, annan version eller annan process
// får inte ersätta ett uteblivet besked. Inget resultat sparas mellan anrop.
export async function verifiedSupplierSwitch(companyId: string, gridOwnerId: string): Promise<VerifiedSupplierSwitch | null> {
  if (!UUID_PATTERN.test(companyId) || !UUID_PATTERN.test(gridOwnerId)) return null
  // Ett avbrutet anrop eller ofullständigt bygge kan aldrig ge grönt.
  return readSwitchProof(companyId, gridOwnerId).catch(() => null)
}

async function readSwitchProof(companyId: string, gridOwnerId: string): Promise<VerifiedSupplierSwitch | null> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, string>) =>
    PromiseLike<{ data: VerifiedSupplierSwitch | null; error: unknown }>
  const { data: proof, error } = await rpc('ediel_verified_grid_owner_switch_v1', {
    p_company_id: companyId, p_grid_owner_id: gridOwnerId,
  })
  if (error || !proof || proof.companyId !== companyId || proof.gridOwnerId !== gridOwnerId ||
      !/^[0-9a-f]{64}$/.test(proof.sourceSha256)) return null
  const route = proof.routeReadiness
  if (route?.company_id !== companyId || route.grid_owner_id !== gridOwnerId || route.environment !== 'production' ||
      !/^[0-9]{5}$/.test(route.grid_owner_ediel_id ?? '') ||
      route.message_family !== 'PRODAT' || route.message_code !== 'Z03' || route.blocker_code !== null ||
      route.send_ready !== true || route.operational_route_ready !== true || route.actor_registry_ready !== true ||
      route.platform_route_ready !== true || route.production_send_lock_status !== 'approved' ||
      route.ediel_route_profile_id !== proof.routeProfileId || route.communication_route_id !== proof.communicationRouteId ||
      route.platform_actor_route_id !== proof.registryRouteId || ![proof.routeProfileId, proof.communicationRouteId,
        proof.registryRouteId, route.platform_market_actor_id, route.company_market_party_route_id, route.sender_settings_id]
        .every(value => typeof value === 'string' && UUID_PATTERN.test(value))) return null
  const [{ currentEdielCapabilityFingerprint }, { resolveApplicationReference }, { projectCanonicalAckMode }, { resolveSwitchRuntimeEnvironment }] = await Promise.all([
    import('@/lib/ediel/capabilityFingerprint'), import('@/lib/ediel/core/applicationReferenceResolver'),
    import('@/lib/ediel/ack/routeAckModeProjection'), import('@/lib/ediel/flows/switchEnvironment'),
  ])
  const messageFamily = 'PRODAT', messageCode = 'Z03'
  if (proof.capabilityFingerprint !== currentEdielCapabilityFingerprint() ||
      await resolveSwitchRuntimeEnvironment({ companyId }) !== 'production' ||
      proof.applicationReference !== resolveApplicationReference({ messageFamily, businessCode: messageCode }) ||
      proof.ackMode !== projectCanonicalAckMode({ messageFamily, messageCode })) return null
  return proof
}

// Statusen technical_owner_only säger inget om varifrån vägen kommer.
// En registerkoppling gäller även när ett äldre kundbeslut redan är positivt.
// Läs också aktörens deklarationer utan att filtrera bort spärrade vägar.
// Äldre egna vägar utan registerkoppling behåller sin tidigare prövning.
export async function requiresRegistrySwitchProof(owner: {
  technical_owner_only?: unknown; platform_market_actor_id?: unknown; verification_metadata?: unknown
}): Promise<boolean> {
  if (owner.technical_owner_only !== false) return true
  const meta = owner.verification_metadata
  if (meta && typeof meta === 'object' && 'verified_registry_routes' in meta) return true
  const actor = owner.platform_market_actor_id
  if (actor == null) return false
  if (typeof actor !== 'string' || !UUID_PATTERN.test(actor)) return true
  const { data, error, count } = await supabaseService.from('platform_actor_routes')
    .select('source,registry_market,metadata', { count: 'exact' })
    .eq('actor_id', actor).eq('environment', 'production').eq('message_family', 'PRODAT')
    .limit(100)
  if (error || !data || (count != null && count !== data.length)) return true
  return data.some(route => route.registry_market != null || route.source === 'xml_import' || route.source === 'companies_xml' ||
    route.metadata?.sourceSha256 != null || route.metadata?.market != null)
}

/** Nätägaren är bolagets egen eller gemensam. Ett läsfel ger nej. */
export async function gridOwnerInCompanyScope(companyId: string, gridOwnerId: string): Promise<boolean> {
  const { data, error } = await supabaseService.from('grid_owners').select('id').eq('id', gridOwnerId)
    .or(`company_id.is.null,${postgrestEq('company_id', companyId)}`).maybeSingle()
  return !error && data?.id === gridOwnerId
}

export async function needsSupplierSwitchProof(companyId: string, gridOwnerId: string): Promise<boolean> {
  const { data, error } = await supabaseService.from('grid_owners')
    .select('id,technical_owner_only,platform_market_actor_id,verification_metadata')
    .eq('id', gridOwnerId)
    .or(`company_id.is.null,${postgrestEq('company_id', companyId)}`)
    .maybeSingle()
  return Boolean(error) || data?.id !== gridOwnerId || requiresRegistrySwitchProof(data)
}
