import { gridOwnerUtiltsProtection } from '@/lib/ediel/gridOwnerTransport'
import { approveRouteProfileForProduction, findRecipientCertificate } from '@/lib/ediel/routeProfileProductionReadiness'
import { openCompanyReplyRoutes, openTestSystemReplyRoutes, type ReplyRouteOpening, type TestSystemRouteOpening } from '@/lib/ediel/replyRoutes'
import { UTILTS_ROUTE_QUARANTINE, utiltsRouteBlockerText } from '@/lib/ediel/utiltsRouteQuarantine'
import { tenantDb } from '@/lib/supabase/tenantDb'

export type OpenedRoute = { routeProfileId: string; messageFamily: string; receiverEdielId: string | null; opened: boolean; reasons: string[] }
export type ProductionRouteOpening = { results: OpenedRoute[]; remaining: number; replies: ReplyRouteOpening; testSystem: TestSystemRouteOpening }

type Row = { id: string; message_family: string | null; receiver_ediel_id: string | null; route_version: number; is_enabled: boolean | null; production_mode: string; metadata: unknown }
const COLUMNS = 'id,message_family,receiver_ediel_id,route_version,is_enabled,production_mode,metadata'
const LISTED = 1000
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null

/** Every closed production route of one company, the one that has waited longest first. Quarantined UTILTS routes are
 * switched off. Other switched-off routes are somebody's choice and are left alone. */
async function closedRoutes(companyId: string, managedFamilies: readonly string[] = []): Promise<Row[]> {
  const base = () => tenantDb(companyId).unscoped().from('ediel_route_profiles').select(COLUMNS).eq('company_id', companyId).eq('environment', 'production').or('is_active.is.null,is_active.eq.true')
    .order('updated_at', { ascending: true }).order('id').limit(LISTED)
  const [quarantined, closed] = await Promise.all([
    base().eq('is_enabled', false).eq('message_family', 'UTILTS').eq('metadata->>quarantineReason', UTILTS_ROUTE_QUARANTINE),
    base().or('is_enabled.is.null,is_enabled.eq.true').in('message_family', ['PRODAT', 'UTILTS']).or('production_mode.eq.disabled,is_production_ready.eq.false'),
  ])
  if (quarantined.error) throw quarantined.error
  if (closed.error) throw closed.error
  const rows = [...(quarantined.data ?? []), ...(closed.data ?? [])] as unknown as Row[]
  // Ett nytt godkännande använder registerkontrollen även för äldre
  // genererade vägar. Den vanliga knappen får inte öppna dem en andra gång.
  return rows.filter(row => {
    const meta = row.metadata as Record<string, unknown> | null
    if (meta?.preparedForApproval === true) return false
    return !(row.is_enabled && row.production_mode === 'disabled' && managedFamilies.includes(row.message_family ?? '') &&
      meta?.platform_actor_route_id && meta.sender_settings_id)
  })
}

/** The database locks and verifies the registry, company and transport policy again before release. */
async function releaseQuarantined(input: { companyId: string; actorUserId: string; row: Row }): Promise<string[]> {
  const db = tenantDb(input.companyId).unscoped()
  const { data: profile, error } = await db.from('ediel_route_profiles').select('*').eq('company_id', input.companyId).eq('id', input.row.id).maybeSingle()
  if (error) throw error
  if (!profile) return [utiltsRouteBlockerText('changed')]
  const current = profile as unknown as Record<string, unknown> & { id: string; communication_route_id: string | null; route_version: number }
  if (current.route_version !== input.row.route_version) return [utiltsRouteBlockerText('changed')]
  const route = current.communication_route_id
    ? await db.from('communication_routes').select('target_email,grid_owner_id,market_party_role,route_group').eq('company_id', input.companyId).eq('id', current.communication_route_id).maybeSingle() : null
  if (route?.error) throw route.error
  const channel = route?.data
  if (!channel) return [utiltsRouteBlockerText('route_settings_wrong')]
  // A hint only. The locked rows and the verified EL source decide in the RPC.
  const owner = channel.grid_owner_id != null || channel.market_party_role === 'grid_owner' || channel.route_group === 'grid_owner'
  // Legacy quarantined routes can have a NULL transport mode. Match the
  // release RPC's intended TLS-only profile. This never updates the row or
  // relaxes any of the agreement, certificate or encryption checks.
  const protection = owner ? gridOwnerUtiltsProtection({
    ...profile, transport_security_mode: profile.transport_security_mode ?? 'unencrypted',
  }, channel.grid_owner_id) : null
  if (owner && !protection) return [utiltsRouteBlockerText('transport_security_unverified')]
  const found = protection?.mode === 'none' ? { certificate: null, problem: null, message: null }
    : await findRecipientCertificate({ profile: { ...current, company_id: input.companyId } as never, receiverEdielId: text(current.receiver_ediel_id),
      receiverEmail: text(channel.target_email), environment: 'production', messageFamily: 'UTILTS', search: !owner })
  if (protection?.mode === 'smime' && found.certificate?.id !== protection.certificateId) {
    return [found.message ?? utiltsRouteBlockerText('receiver_certificate_missing')]
  }
  const rpc = db.rpc.bind(db) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
  const released = await rpc('ediel_release_utilts_route_v1', { p_actor_user_id: input.actorUserId, p_company_id: input.companyId, p_route_profile_id: current.id,
    p_route_version: current.route_version, p_certificate_id: found.certificate?.id ?? null, p_certificate_problem: found.problem })
  if (released.error) throw released.error
  const result = released.data as { status?: string; blockers?: string[] } | null
  if (result?.status === 'opened') return []
  if (result?.status !== 'held') return [utiltsRouteBlockerText('changed')]
  return (result.blockers ?? []).map(code => code === 'receiver_certificate_missing' && found.message ? found.message : utiltsRouteBlockerText(code))
}

/** Tries every closed production route of one company, on a platform administrator's order. Each route is judged on its
 * own, with the same requirements as when it is approved by itself, and stays closed with its reasons if one is missing.
 * Missing receipt routes are created and tried too. Nothing is sent. What does not fit in the time is counted in `remaining`: a tried route goes to the end of the line. */
export async function openCompanyProductionRoutes(input: { companyId: string; actorUserId: string; managedFamilies?: readonly string[]; limit?: number; timeMs?: number }): Promise<ProductionRouteOpening> {
  const timeMs = input.timeMs ?? 45_000, started = Date.now(), deadline = started + timeMs
  // Receipt routes are checked in the database alone. They get at most half of the time, so that both kinds move on.
  const replies = await openCompanyReplyRoutes({ companyId: input.companyId, actorUserId: input.actorUserId, deadline: started + timeMs / 2 })
  const testSystem = await openTestSystemReplyRoutes(input)
  const rows = await closedRoutes(input.companyId, input.managedFamilies), limit = input.limit ?? 200
  const results: OpenedRoute[] = []
  for (const row of rows) {
    if (results.length >= limit || (results.length > 0 && Date.now() >= deadline)) break
    const result: OpenedRoute = { routeProfileId: row.id, messageFamily: row.message_family ?? 'PRODAT', receiverEdielId: row.receiver_ediel_id, opened: false, reasons: [] }
    try {
      if (row.is_enabled === false) result.reasons = await releaseQuarantined({ ...input, row })
      if (result.reasons.length === 0) {
        const approval = await approveRouteProfileForProduction({ routeProfileId: row.id, actorUserId: input.actorUserId })
        result.opened = approval.ready
        result.reasons = approval.blockers.map(blocker => blocker.message)
      }
    } catch (error) {
      console.error('[production-routes] route could not be checked', { routeProfileId: row.id, error })
      result.reasons = ['Rutten kunde inte prövas. Försök igen.']
    }
    results.push(result)
  }
  return { results, remaining: rows.length - results.length, replies, testSystem }
}
