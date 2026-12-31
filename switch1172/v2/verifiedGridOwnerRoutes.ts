import { verifiedMeteringSmtp } from '@/lib/ediel/gridOwnerMailbox'
import { z } from 'zod'
import { requireElRegistryRouteSource } from '@/lib/actor-registry/registryMarketSource'
import { supabaseService } from '@/lib/supabase/service'
import { currentEdielCapabilityFingerprint } from './capabilityFingerprint'
import { projectCanonicalAckMode } from './ack/routeAckModeProjection'
import { validateRouteDeclaredApplicationReference } from './core/applicationReferenceResolver'
import { resolveCanonicalActorContext } from './core/actorRegistry'
import { processActorRole } from './core/marketRole'
import { routeScopeForProcess } from './routeMatrix'
import { checkPlannedProductionRoute } from './routeProfileProductionReadiness'
import { assertEdielSmtpReadiness } from './mailReadiness'
import { listedUtiltsReference } from './rulebook/operationalGuideProjection'

const siblingRoute = z.strictObject({
  profile: z.uuid(), channel: z.uuid(), mapping: z.uuid(), version: z.int().positive(),
})

type Target = {
  siblingZ01?: unknown; siblingDGI?: unknown; materialized?: boolean; version?: number | null; stateVersion?: number
  company: string; registry: string; source: string; actor: string; family: 'PRODAT' | 'UTILTS'
  receiverScopes: Record<string, string> | null; approver: string
  role: 'supplier' | 'esco'; mailbox: string; sender: string; setting: string; receiver: string; subaddress: string | null
  unb: string; address: string; application: string | null; code: string | null; codes: string[]; prepared: string | null; live: boolean
}

type Input = { companyId?: string; actorUserId?: string; limit?: number; timeMs?: number }

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const call = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
  const { data, error } = await call(name, args)
  if (error) throw error
  return data as T
}

// Bara en helt ny familjeväg får väljas för godkänt leverantörsbyte.
// Z01 och Z03 har olika kvittenser. Databasen låser den nya profilen
// till samma kod och kontrollerar mottagare, referens och kvittens. UTILTS
// utan deklarerad referens får den först vid sändning, från begärt svar.
function project(target: Target) {
  const messageFamily = target.family
  const newSwitch = messageFamily === 'PRODAT' && target.role === 'supplier' && !target.prepared && target.codes.includes('Z03')
  const messageCode = target.code ?? (messageFamily === 'UTILTS' ? 'E73' : newSwitch ? 'Z03' : target.codes[0])
  if (!messageCode || !target.codes.includes(messageCode)) return null
  // En gemensam nätägaradress får avse båda medgivandeprocesserna
  // endast när deras normala projektioner sammanfaller. Behåll koden
  // från registret även när ingen kod är deklarerad.
  const permissions = messageFamily === 'PRODAT' && target.role === 'esco'
  if (messageFamily === 'PRODAT' && !newSwitch && !permissions && !target.code && target.codes.length !== 1) return null
  if (messageFamily === 'UTILTS' && (target.subaddress || (target.code && target.code !== 'E73') ||
    !target.codes.includes('E73') || !target.receiverScopes || Object.keys(target.receiverScopes).length)) return null
  let application = target.application
  if (messageFamily === 'PRODAT') {
    const policy = validateRouteDeclaredApplicationReference({
      messageFamily, businessCode: messageCode, routeProfile: { applicationReference: application },
    })
    if (!policy.ok) return null
    application = policy.policyApplicationReference
  } else if (messageFamily !== 'UTILTS' || (application && !listedUtiltsReference(application))) return null
  if (application && processActorRole(application) !== (target.role === 'supplier' ? 'supplier' : 'energy_service_company')) return null
  const scope = routeScopeForProcess({ messageFamily, messageCode, applicationReference: application })
  const ack = projectCanonicalAckMode({ messageFamily, messageCode })
  if (permissions) {
    for (const code of target.code ? [target.code] : target.codes) {
      if (code !== 'Z13' && code !== 'Z18') return null
      const reference = validateRouteDeclaredApplicationReference({
        messageFamily, businessCode: code, routeProfile: { applicationReference: target.application },
      })
      if (!reference.ok || reference.policyApplicationReference !== application ||
        routeScopeForProcess({ messageFamily, messageCode: code, applicationReference: application }) !== scope ||
        projectCanonicalAckMode({ messageFamily, messageCode: code }) !== ack) return null
    }
  }
  return scope ? { application, scope, ack, messageCode: newSwitch ? messageCode : target.code } : null
}

async function senderMatches(target: Target, verified: Set<string>) {
  // Bara under denna omgång. Skrivfunktionen kontrollerar ändå aktuell
  // avsändare, fullmakt, roll och driftläge för varje enskild väg.
  const key = [target.company, target.setting, target.sender, target.unb, target.role, target.family].join('|')
  if (verified.has(key)) return true
  const role = target.role === 'supplier' ? 'supplier' : 'energy_service_company'
  const context = await resolveCanonicalActorContext('production', target.company, role, target.family)
  const matches = context.actor.id === target.setting && context.actorRole === role &&
    context.legalActorEdielId === target.sender && context.transportActorEdielId === target.unb.split(':')[0]
  if (matches) verified.add(key)
  return matches
}

// Endast en separat ny bytesväg. SQL låser och omprövar båda befintliga
// profilerna och deras versioner. Kvittona får aldrig ge egen sändrätt.
function switchPeers(target: Target): Set<string> | false | null {
  if (!('siblingZ01' in target) && !('siblingDGI' in target)) return null
  if (target.live !== true || target.role !== 'supplier' || target.family !== 'PRODAT' ||
      target.code !== 'Z03' || !Array.isArray(target.codes) || !target.codes.includes('Z01') || !target.codes.includes(target.code) ||
      target.application !== null || target.prepared !== null || target.materialized !== false ||
      target.version !== null || !z.int().positive().safeParse(target.stateVersion).success) return false
  const master = siblingRoute.safeParse(target.siblingZ01)
  const permission = siblingRoute.safeParse(target.siblingDGI)
  if (!master.success || !permission.success) return false
  const ids = new Set([master.data, permission.data].flatMap(({ profile, channel, mapping }) =>
    [profile, channel, mapping].map(id => id.toLowerCase())))
  return ids.size === 6 ? ids : false
}

async function provision(target: Target, actor: string | null, fingerprint: string, senders: Set<string>) {
  const peers = switchPeers(target)
  if (peers === false) return false
  const projection = project(target)
  if (!projection) return false
  const source = await requireElRegistryRouteSource(target.registry)
  const { wire } = source
  if (source.sourceSha256 !== target.source || source.actorId !== target.actor || !source.roles.includes('grid_owner') ||
    wire.environment !== 'production' || wire.family !== target.family || wire.address !== target.address || wire.transport.toLowerCase() !== 'smtp' ||
    wire.partyId !== target.receiver || wire.interchangePartyId !== target.receiver || (wire.subaddress || null) !== target.subaddress ||
    wire.applicationReference !== target.application) return false

  if (!await senderMatches(target, senders)) return false
  // Nätägarnas E73 kräver TLS. S/MIME och certifikatval hör till PRODAT.
  // Kontrollera källan och avsändaren ovan, sedan låser RPC:n samma kandidat.
  if (target.family === 'UTILTS') {
    const smtp = verifiedMeteringSmtp(target.mailbox)
    if (!smtp) return false
    const saved = await rpc<{ status: string; companyId?: string; routeProfileId?: string }>('ediel_open_verified_grid_owner_route_v1', {
      p_company_id: target.company, p_actor_user_id: actor, p_capability_fingerprint: fingerprint, p_candidate: target,
      p_certificate_id: null, p_certificate_fingerprint: null, p_projection: { ...projection, smtp },
    })
    return saved.companyId === target.company && saved.status === (target.live ? 'opened' : 'prepared') &&
      z.uuid().safeParse(saved.routeProfileId).success
  }
  const result = await checkPlannedProductionRoute({
    id: target.prepared ?? '', company_id: target.company, environment: 'production', is_active: true, is_enabled: true,
    message_family: target.family, message_code: projection.messageCode, application_reference: projection.application, message_standard: 'edifact',
    metadata: { sender_settings_id: target.setting }, sender_ediel_id: target.sender, own_ediel_id: target.sender,
    receiver_ediel_id: target.receiver, receiver_subaddress: target.subaddress, receiver_email: target.address, smtp_to: target.address,
    transport_type: 'smtp', encryption_mode: 'smime', transport_security_mode: 'required_encrypted', certificate_required: true,
    allow_unencrypted_production: false, tls_required: true,
  })
  // Före första godkännandet ska sändlåset vara kvar. En skuggprofil är
  // underlag för ordinarie provkörning. Den är inte öppen för sändning.
  if (!result.ready && (target.live || result.blockers.some(issue => issue.code !== 'production_send_locked'))) return false
  const id = result.updates.receiver_certificate_id
  const certificate = result.evidence.certificate as { fingerprintSha256?: string } | undefined
  if (typeof id !== 'string' || !certificate?.fingerprintSha256 || result.updates.security_policy_status !== 'approved') return false
  if (peers) {
    const scope = target.receiverScopes?.[id]
    if (result.ready !== true || !Array.isArray(result.blockers) || result.blockers.length !== 0 ||
        !z.uuid().safeParse(id).success || typeof scope !== 'string' || !/^[a-f0-9]{64}$/.test(scope)) return false
  }
  // Skicka aldrig inloggningsuppgifter till databasen.
  const { host, from, port } = assertEdielSmtpReadiness()
  const saved = await rpc<{ status: string; companyId?: string; routeProfileId?: string }>('ediel_open_verified_grid_owner_route_v1', {
    p_company_id: target.company, p_actor_user_id: actor, p_capability_fingerprint: fingerprint, p_candidate: target,
    p_certificate_id: id, p_certificate_fingerprint: certificate.fingerprintSha256, p_projection: { ...projection, smtp: { host, from, port } },
  })
  if (peers && (!saved.routeProfileId || !z.uuid().safeParse(saved.routeProfileId).success ||
      peers.has(saved.routeProfileId.toLowerCase()))) return false
  return saved.companyId === target.company && saved.status === (target.live ? 'opened' : 'prepared')
}

/** Med aktör bara ett nytt, uttryckligt godkännande. Utan aktör bara bolag som
 * redan är i drift. Ett fel får varken stoppa nästa mottagare eller öppna vägen. */
export async function syncVerifiedGridOwnerRoutes(input: Input = {}) {
  const actor = input.actorUserId ?? null
  if (actor && !input.companyId) throw Error('verified_routes_company_required')
  const fingerprint = currentEdielCapabilityFingerprint()
  const deadline = Date.now() + (input.timeMs ?? 20_000)
  const batch = await rpc<{ targets: Target[]; total: number }>('ediel_verified_grid_owner_routes_v1', {
    p_company_id: input.companyId ?? null, p_actor_user_id: actor,
    p_capability_fingerprint: fingerprint, p_limit: input.limit ?? 50,
  })
  if (!Array.isArray(batch?.targets) || !Number.isInteger(batch.total)) throw Error('verified_routes_response_missing')
  const result = { prepared: 0, opened: 0, held: 0, failed: 0, remaining: batch.total }
  const staged = new Set<string>()
  const senders = new Set<string>()
  for (const target of batch.targets) {
    if (Date.now() >= deadline) break
    const key = [target.company, target.role, target.family].join('|')
    // En enda förberedelse per saknad roll och familj räcker för provkörningen.
    if (!target.live && staged.has(key)) continue
    result.remaining--
    try {
      if ((input.companyId && target.company !== input.companyId) || target.live !== !actor || (actor && target.approver !== actor) ||
          !(await provision(target, actor, fingerprint, senders))) result.held++
      else if (target.live) result.opened++
      else { staged.add(key); result.prepared++ }
    } catch {
      result.failed++
      console.error('[verified-grid-owner-routes] route check failed')
    }
  }
  return result
}

// Ett överhoppat anrop kan ge ok: true vid en äldre schemaversion.
const confirmedBlankSubaddresses = z.object({
  ok: z.literal(true), source: z.literal('nightly_backfill'), actor_id: z.null(),
  skipped: z.literal(false).optional(),
  routes_confirmed: z.int().nonnegative(),
  prodat_routes_confirmed: z.int().nonnegative(),
  utilts_routes_confirmed: z.int().nonnegative(),
  grid_owner_prodat_rows_updated: z.int().nonnegative(),
  grid_owner_utilts_rows_updated: z.int().nonnegative(),
})

type ReadinessStep = { ok: boolean; run_id?: string }
type ReadinessChecks = {
  ok: boolean
  blankSubaddresses: { ok: boolean }
  backfill: ReadinessStep
  certificates: ReadinessStep & { external_certificate_lookup: { failed: number } }
  routeProfiles: { errors: unknown[] }
  autoSend: ReadinessStep
}

/** Sista steget i full körning. En spärrad profil är ett beslut för just den
 * vägen. Fel i själva kontrollen gör däremot att hela körningen får vänta. */
export async function finishVerifiedGridOwnerReadiness<T extends ReadinessChecks>(checks: T) {
  const complete = [checks.backfill, checks.certificates, checks.autoSend]
    .every(step => step.ok === true && z.uuid().safeParse(step.run_id).success)
  if (!complete || checks.ok !== true || !confirmedBlankSubaddresses.safeParse(checks.blankSubaddresses).success ||
    checks.certificates.external_certificate_lookup.failed !== 0 || checks.routeProfiles.errors.length !== 0) {
    return { ...checks, ok: false, approvals: null, gridOwnerRoutes: null }
  }
  const { retryPendingProductionApprovals } = await import('./productionAttestation')
  const approvals = await retryPendingProductionApprovals({ timeMs: 30_000 })
  const gridOwnerRoutes = await syncVerifiedGridOwnerRoutes()
  return { ...checks, ok: approvals.failed === 0 && gridOwnerRoutes.failed === 0, approvals, gridOwnerRoutes }
}
