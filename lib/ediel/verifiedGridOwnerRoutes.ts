import { withServiceFetchGuard } from '@/lib/supabase/scopedServiceFetch'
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

type Target = {
  company: string; registry: string; source: string; actor: string; family: 'PRODAT' | 'UTILTS'
  receiverScopes: Record<string, string> | null; approver: string
  role: 'supplier' | 'esco'; mailbox: string; sender: string; setting: string; receiver: string; subaddress: string | null
  unb: string; address: string; application: string | null; code: string | null; codes: string[]; prepared: string | null; live: boolean
}

/** En väg till en registerrad som inte längre gäller, och skälet till att den inte har flyttats. */
type Unmoved = { company: string; family: string; receiver: string; reason: string }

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

class RouteBudgetElapsed extends Error {}

function checkBudget(deadline: number) {
  if (Date.now() >= deadline) throw new RouteBudgetElapsed()
}

async function provision(target: Target, actor: string | null, fingerprint: string, senders: Set<string>, deadline: number) {
  const projection = project(target)
  if (!projection) return false
  checkBudget(deadline)
  const source = await requireElRegistryRouteSource(target.registry)
  checkBudget(deadline)
  const { wire } = source
  if (source.sourceSha256 !== target.source || source.actorId !== target.actor || !source.roles.includes('grid_owner') ||
    wire.environment !== 'production' || wire.family !== target.family || wire.address !== target.address || wire.transport.toLowerCase() !== 'smtp' ||
    wire.partyId !== target.receiver || wire.interchangePartyId !== target.receiver || (wire.subaddress || null) !== target.subaddress ||
    wire.applicationReference !== target.application) return false

  checkBudget(deadline)
  const matches = await senderMatches(target, senders)
  checkBudget(deadline)
  if (!matches) return false
  // Nätägarnas E73 kräver TLS. S/MIME och certifikatval hör till PRODAT.
  // Kontrollera källan och avsändaren ovan, sedan låser RPC:n samma kandidat.
  if (target.family === 'UTILTS') {
    const smtp = verifiedMeteringSmtp(target.mailbox)
    if (!smtp) return false
    checkBudget(deadline)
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
  // Skicka aldrig inloggningsuppgifter till databasen.
  const { host, from, port } = assertEdielSmtpReadiness()
  checkBudget(deadline)
  const saved = await rpc<{ status: string; companyId?: string }>('ediel_open_verified_grid_owner_route_v1', {
    p_company_id: target.company, p_actor_user_id: actor, p_capability_fingerprint: fingerprint, p_candidate: target,
    p_certificate_id: id, p_certificate_fingerprint: certificate.fingerprintSha256, p_projection: { ...projection, smtp: { host, from, port } },
  })
  return saved.companyId === target.company && saved.status === (target.live ? 'opened' : 'prepared')
}

/** Med aktör bara ett nytt, uttryckligt godkännande. Utan aktör bara bolag som
 * redan är i drift. Ett fel får varken stoppa nästa mottagare eller öppna vägen. */
export async function syncVerifiedGridOwnerRoutes(input: Input = {}) {
  const deadline = Date.now() + (input.timeMs ?? 20_000)
  // Även anrop inuti hjälpfunktionerna omfattas. Ett startat steg har sin egen
  // tidsgräns, så att en skrivning inte avbryts vid omgångens slut.
  return withServiceFetchGuard(async (_url, request, init) => {
    checkBudget(deadline)
    const previous = init?.signal ?? (request instanceof Request ? request.signal : undefined)
    const timeout = AbortSignal.timeout(30_000)
    return { ...init, signal: previous ? AbortSignal.any([previous, timeout]) : timeout }
  }, () => syncBatch(input, deadline))
}

async function syncBatch(input: Input, deadline: number) {
  const actor = input.actorUserId ?? null
  if (actor && !input.companyId) throw Error('verified_routes_company_required')
  const fingerprint = currentEdielCapabilityFingerprint()
  const read = async () => {
    const batch = await rpc<{ targets: Target[]; total: number; unmoved?: Unmoved[] }>('ediel_verified_grid_owner_routes_v1', {
      p_company_id: input.companyId ?? null, p_actor_user_id: actor,
      p_capability_fingerprint: fingerprint, p_limit: input.limit ?? 50,
    })
    if (!Array.isArray(batch?.targets) || !Number.isInteger(batch.total)) throw Error('verified_routes_response_missing')
    return batch
  }
  const result = { prepared: 0, opened: 0, held: 0, failed: 0, remaining: 0, heldReasons: {} as Record<string, number> }
  if (Date.now() >= deadline) return result
  let batch = await read()
  result.remaining = batch.total
  const staged = new Set<string>()
  const senders = new Set<string>()
  const path = (item: { company: string; family: string; receiver: string }) => [item.company, item.family, item.receiver].join('|')
  const tried = new Set<string>(), checked = new Set<string>()
  // Många nätägare kan bli klara samtidigt. Fortsätt med nästa omgång så länge något öppnas och tiden räcker.
  for (let progress = true; progress;) {
    progress = false
    for (const target of batch.targets) {
      const candidate = [target.company, target.role, target.family, target.registry].join('|')
      if (tried.has(candidate)) continue
      if (Date.now() >= deadline) break
      const key = [target.company, target.role, target.family].join('|')
      // En enda förberedelse per saknad roll och familj räcker för provkörningen.
      if (!target.live && staged.has(key)) continue
      tried.add(candidate)
      result.remaining--
      try {
        if ((input.companyId && target.company !== input.companyId) || target.live !== !actor || (actor && target.approver !== actor) ||
            !(await provision(target, actor, fingerprint, senders, deadline))) { result.held++; checked.add(path(target)) }
        else if (target.live) { result.opened++; progress = true }
        else { staged.add(key); result.prepared++ }
      } catch (error) {
        if (error instanceof RouteBudgetElapsed) {
          result.remaining++
          break
        }
        result.failed++
        checked.add(path(target))
        console.error('[verified-grid-owner-routes] route check failed')
      }
    }
    if (!progress || input.limit || result.remaining <= 0 || Date.now() >= deadline) break
    batch = await read()
  }
  // En väg till en ersatt registerrad får inte passera tyst. En väg som redan räknats ovan räknas inte två gånger.
  if (batch.unmoved?.length && (result.opened || result.prepared)) {
    // Föregående lista är inte längre aktuell efter en skrivning.
    if (Date.now() >= deadline) return result
    batch = await read()
  }
  for (const item of batch.unmoved ?? []) {
    const counted = checked.has(path(item))
    const reason = item.reason !== 'waiting_for_check' ? item.reason : counted ? 'check_not_passed' : result.remaining > 0 ? 'next_run' : item.reason
    result.heldReasons[reason] = (result.heldReasons[reason] ?? 0) + 1
    if (!counted && reason !== 'next_run') result.held++
  }
  if (batch.unmoved?.length) console.warn('[verified-grid-owner-routes] routes not moved', result.heldReasons)
  return result
}

const unmoved = z.object({ total: z.int().nonnegative(), unmoved: z.array(z.object({ company: z.uuid(), family: z.enum(['PRODAT', 'UTILTS']), receiver: z.string(), reason: z.string() })) })

/** Hur många vägar som är kvar att öppna automatiskt, och nätägarna vars vägar ligger kvar på en adress som inte längre gäller,
 * med skäl och antal bolag. Läser bara. */
export async function readUnmovedGridOwnerRoutes() {
  const { total: opening, unmoved: items } = unmoved.parse(await rpc('ediel_verified_grid_owner_routes_v1', {
    p_company_id: null, p_actor_user_id: null, p_capability_fingerprint: currentEdielCapabilityFingerprint(), p_limit: 1,
  }))
  const groups = new Map<string, { receiver: string; family: 'PRODAT' | 'UTILTS'; reason: string; companies: Set<string> }>()
  for (const { company, family, receiver, reason } of items) {
    const key = [receiver, family, reason].join('|'), group = groups.get(key) ?? { receiver, family, reason, companies: new Set<string>() }
    groups.set(key, { ...group, companies: group.companies.add(company) })
  }
  return { opening, items: [...groups.values()].map(({ companies, ...group }) => ({ ...group, companies: companies.size })) }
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
