import { verifiedMeteringSmtp } from '@/lib/ediel/gridOwnerMailbox'
import { isDeepStrictEqual } from 'node:util'
import { certificateMessageScopeBlocker } from '@/lib/ediel/certificateScope'
import { evaluateProductionTransportSecurity, type EdielRouteRuntimeRow } from '@/lib/ediel/config'
import { failureText } from '@/lib/failureText'
import { readRegistryRouteSource, requireRegistryDispatchSource } from '@/lib/actor-registry/registryMarketSource'
import { EdielExecutionFailure } from '@/lib/ediel/core/failureDisposition'
import { resolveCanonicalActorContext } from '@/lib/ediel/core/actorRegistry'
import { operationalProfileRole, processActorRole, routeActorBinding } from '@/lib/ediel/core/marketRole'
import { gridOwnerReceiptTlsAllowed, gridOwnerUtiltsProtection, gridOwnerUtiltsTlsAllowed } from '@/lib/ediel/gridOwnerTransport'
import { isEdielAckPlaintextTlsFamily, resolveRouteTransportSecurityMode } from '@/lib/ediel/partyRegistry'
import { RECIPIENT_CERTIFICATE_PROBLEMS, type RecipientCertificateProblem } from '@/lib/ediel/recipientCertificateProblems'
import { REPLY_ROUTE_FAMILY } from '@/lib/ediel/replyRoutes'
import { listedUtiltsReference } from '@/lib/ediel/rulebook/operationalGuideProjection'
import { resolveSenderSettings, senderSettingProductionLockStatus, type SenderSettingRow } from '@/lib/ediel/senderSettingsResolver'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { describeCertificate, resolveOutboundRecipientCertificate, routeReceiverSubaddress } from '@/lib/ediel/security/outboundRecipientCertificate'
import { fetchReceiverCertificatesFromExpisoft } from '@/lib/ediel/security/expisoftCertificateDirectory'
import { recipientCertificateInventory, recipientPlaintextDecision } from '@/lib/ediel/security/recipientCertificatePlaintext'
import type { EdielEnvironment } from '@/lib/ediel/types'

type JsonRecord = Record<string, unknown>

type ReadinessSeverity = 'blocking' | 'warning'

export type RouteProfileProductionReadinessIssue = {
  code: string
  message: string
  severity: ReadinessSeverity
  metadata?: JsonRecord
}

export type RouteProfileProductionReadinessResult = {
  routeProfileId: string
  ready: boolean
  status: 'ready' | 'blocked' | 'warning'
  blockers: RouteProfileProductionReadinessIssue[]
  warnings: RouteProfileProductionReadinessIssue[]
  updates: JsonRecord
  evidence: JsonRecord
}

export type RouteProfileProductionReadinessInput = {
  routeProfileId: string
  actorUserId?: string | null
  applyFixes?: boolean
  approveProduction?: boolean
  /** Ask the certificate directory when no valid certificate is registered (TR.15, at most once per address and hour).
   * An approval always asks. */
  searchDirectory?: boolean
}

type RouteProfileRow = JsonRecord & {
  id: string
  company_id?: string | null
  communication_route_id?: string | null
  is_enabled?: boolean | null
  is_active?: boolean | null
  is_production_ready?: boolean | null
  production_mode?: string | null
  environment?: string | null
  environment_type?: string | null
  transport_mode?: string | null
  transport_type?: string | null
  smtp_to?: string | null
  receiver_email?: string | null
  encryption_mode?: string | null
  certificate_required?: boolean | null
  receiver_certificate_id?: string | null
  certificate_id?: string | null
  allow_unencrypted_production?: boolean | null
  security_policy_status?: string | null
  receiver_ediel_id?: string | null
  counterparty_ediel_id?: string | null
  receiver_subaddress?: string | null
  receiver_sub_address?: string | null
  message_family?: string | null
  message_code?: string | null
  application_reference?: string | null
  sender_ediel_id?: string | null
  own_ediel_id?: string | null
  metadata?: JsonRecord | null
}

type CommunicationRouteRow = JsonRecord & {
  id: string
  endpoint?: string | null
  target_email?: string | null
  target_system?: string | null
  route_type?: string | null
  is_active?: boolean | null
  counterparty_ediel_id?: string | null
  environment?: string | null
  environment_type?: string | null
}

type CertificateRow = JsonRecord & {
  id: string
  status?: string | null
  encryption_status?: string | null
  owner_ediel_id?: string | null
  owner_party_id?: string | null
  owner_subaddress?: string | null
  message_family?: string | null
  message_type?: string | null
  environment?: string | null
  purpose?: string | null
  usage?: string | null
  valid_to?: string | null
  certificate_valid_to?: string | null
  public_certificate_pem?: string | null
  fingerprint_sha256?: string | null
  certificate_fingerprint?: string | null
  metadata?: JsonRecord | null
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function lower(value: unknown): string {
  return String(value ?? '').trim().toLowerCase()
}

function upper(value: unknown): string {
  return String(value ?? '').trim().toUpperCase()
}

function metadata(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}
}

function bool(value: unknown): boolean | null {
  if (value === true) return true
  if (value === false) return false
  return null
}

function addIssue(target: RouteProfileProductionReadinessIssue[], code: string, message: string, metadata?: JsonRecord) {
  target.push({ code, message, severity: 'blocking', ...(metadata ? { metadata } : {}) })
}

function bestReceiverEmail(profile: RouteProfileRow, route: CommunicationRouteRow | null): string | null {
  return text(profile.smtp_to) ?? text(profile.receiver_email) ?? text(route?.target_email) ?? text(route?.endpoint)
}

function receiverEdielId(profile: RouteProfileRow, route: CommunicationRouteRow | null): string | null {
  return text(profile.receiver_ediel_id) ?? text(profile.counterparty_ediel_id) ?? text(route?.counterparty_ediel_id)
}

function messageFamily(profile: RouteProfileRow): string {
  return upper(profile.message_family) || 'PRODAT'
}

function environmentFor(profile: RouteProfileRow): EdielEnvironment {
  return lower(profile.environment) === 'test' ? 'test' : 'production'
}

function certText(row: CertificateRow | null | undefined, key: string, ...metaKeys: string[]): string | null {
  if (!row) return null
  const direct = text(row[key])
  if (direct) return direct
  const meta = metadata(row.metadata)
  for (const metaKey of metaKeys) {
    const hit = text(meta[metaKey])
    if (hit) return hit
  }
  return null
}

function certValidTo(row: CertificateRow | null | undefined): string | null {
  return certText(row, 'valid_to', 'validTo') ?? certText(row, 'certificate_valid_to', 'certificateValidTo')
}

async function loadRouteProfile(routeProfileId: string): Promise<RouteProfileRow | null> {
  const { data, error } = await supabaseService
    .from('ediel_route_profiles')
    .select('*')
    .eq('id', routeProfileId)
    .maybeSingle()
  if (error) throw error
  return (data as RouteProfileRow | null) ?? null
}

async function loadCommunicationRoute(routeId: string | null, companyId: string | null): Promise<CommunicationRouteRow | null> {
  if (!routeId || !companyId) return null
  const { data, error } = await tenantDb(companyId).unscoped()
    .from('communication_routes')
    .select('*')
    .eq('id', routeId)
    .or(`company_id.eq.${companyId},company_id.is.null`)
    .maybeSingle()
  if (error) throw error
  const route = (data as CommunicationRouteRow | null) ?? null
  // Another company's route is never used. A route without a company is shared.
  return route && text(route.company_id) && text(route.company_id) !== companyId ? null : route
}

type RecipientCertificateParams = {
  profile: RouteProfileRow
  receiverEdielId: string | null
  receiverEmail: string | null
  environment: EdielEnvironment
  messageFamily: string
}

/** Ett läsfel säger inget om certifikatet. Då får rutten inte ändras. */
export class RecipientCertificateReadError extends Error {
  constructor(cause: unknown) { super('Mottagarens certifikat kunde inte läsas just nu. Inget har ändrats. Försök igen.', { cause }); this.name = 'RecipientCertificateReadError' }
}
function isReadError(error: unknown): boolean {
  if (error instanceof EdielExecutionFailure) return false
  return !(error instanceof Error) || error instanceof TypeError || ['AbortError', 'TimeoutError', 'PostgrestError'].includes(error.name) || 'details' in error
}

async function findBestRecipientCertificate(params: RecipientCertificateParams): Promise<{ certificate: CertificateRow; reason: null } | { certificate: null; reason: string }> {
  try {
    const resolved = await resolveOutboundRecipientCertificate({
      companyId: params.profile.company_id,
      routeProfileId: params.profile.id,
      certificateId: text(params.profile.receiver_certificate_id) ?? text(params.profile.certificate_id),
      receiverEdielId: params.receiverEdielId,
      receiverSubaddress: routeReceiverSubaddress(params.profile),
      messageFamily: params.messageFamily,
      businessCode: text(params.profile.business_code) ?? text(params.profile.message_code),
      environment: params.environment,
      certificateEnvironment: params.environment,
      smtpTo: params.receiverEmail,
      ownEdielId: text(params.profile.own_ediel_id) ?? text(params.profile.sender_ediel_id),
    })
    return { certificate: { ...resolved.raw, fingerprint_sha256: resolved.fingerprintSha256 } as CertificateRow, reason: null }
  } catch (error) {
    if (isReadError(error)) throw new RecipientCertificateReadError(error)
    return { certificate: null, reason: error instanceof Error ? error.message : 'receiver_certificate_check_failed' }
  }
}

/** The certificate that sending would accept, or why there is none. With `search`, the directory is asked when no valid
 * certificate is registered. A certificate from the directory still needs its own approval before it can be used. */
export async function findRecipientCertificate(params: RecipientCertificateParams & { search: boolean }): Promise<
  { certificate: CertificateRow; problem: null; message: null; reason: null } | { certificate: null; problem: RecipientCertificateProblem; message: string; reason: string }> {
  let found = await findBestRecipientCertificate(params)
  const problem = (value: RecipientCertificateProblem) => ({ certificate: null, problem: value, message: RECIPIENT_CERTIFICATE_PROBLEMS[value], reason: found.reason ?? value })
  if (found.certificate) return { certificate: found.certificate, problem: null, message: null, reason: null }
  const companyId = text(params.profile.company_id)
  if (!companyId || !params.receiverEdielId) return problem('missing')
  const state = (address?: string | null) => recipientCertificateInventory({
    companyId, receiverEdielId: params.receiverEdielId, routeCertificateId: text(params.profile.receiver_certificate_id),
  }, address)
  let current: Awaited<ReturnType<typeof state>>
  try { current = await state(params.search ? params.receiverEmail : null) } catch (error) { throw new RecipientCertificateReadError(error) }
  if (params.search && params.receiverEmail && (current.state === 'missing' || current.state === 'expired' || current.otherAddressesOnly)) {
    try {
      const lookup = await fetchReceiverCertificatesFromExpisoft({ smtpEmail: params.receiverEmail, edielId: params.receiverEdielId, subaddress: routeReceiverSubaddress(params.profile), companyId })
      if (lookup.certificatesFound > 0) {
        found = await findBestRecipientCertificate(params)
        if (found.certificate) return { certificate: found.certificate, problem: null, message: null, reason: null }
        current = await state()
      }
    } catch (error) {
      if (error instanceof RecipientCertificateReadError) throw error
      return problem('directory_unavailable')
    }
  }
  return problem(current.state === 'present' ? 'not_approved' : current.state)
}

function certificateEvidence(certificate: CertificateRow | null): JsonRecord {
  if (!certificate) return {}
  const described = describeCertificate(certificate)
  return {
    id: certificate.id,
    status: certificate.status ?? null,
    encryptionStatus: certificate.encryption_status ?? null,
    ownerEdielId: certText(certificate, 'owner_ediel_id', 'ownerEdielId', 'owner_ediel_id'),
    messageFamily: certText(certificate, 'message_family', 'messageFamily') ?? certText(certificate, 'message_type', 'messageType'),
    environment: certText(certificate, 'environment', 'environment'),
    validTo: certValidTo(certificate),
    fingerprintSha256: certText(certificate, 'fingerprint_sha256', 'fingerprintSha256', 'certificate_fingerprint'),
    usage: certText(certificate, 'usage', 'usage'),
    purpose: certText(certificate, 'purpose', 'purpose'),
    subject: described.subject ?? null,
    hasPrivateMaterial: described.hasPrivateMaterial ?? false,
  }
}

/** The company's sender setting decides. The copy on the route is from the day the route was created. */
async function productionLockStatus(profile: RouteProfileRow): Promise<string | null> {
  const meta = metadata(profile.metadata), settingId = text(meta.sender_settings_id) ?? text(meta.actor_setting_id), companyId = text(profile.company_id)
  if (!settingId || !companyId) return text(meta.production_send_lock_status)
  const { data, error } = await tenantDb(companyId).unscoped().from('ediel_actor_settings').select('id,is_active,production_send_lock_enabled,first_production_send_approved').eq('id', settingId).eq('company_id', companyId).maybeSingle()
  if (error) throw error
  return data?.is_active === true ? senderSettingProductionLockStatus(data as SenderSettingRow, environmentFor(profile)) : null
}

/** UTILTS has no reference of its own on the route: it follows the requested answer (U-02, VU-02) and is chosen at sending. */
function applicationReferenceIssue(profile: RouteProfileRow, family: string): [code: string, message: string] | null {
  const reference = text(profile.application_reference)
  // UTILTS-ERR is a receipt and repeats the reference of the message it answers.
  if (family !== 'UTILTS' || upper(text(profile.business_code) ?? text(profile.message_code)) === 'ERR') return reference ? null : ['application_reference_missing', 'Application reference saknas.']
  return !reference || listedUtiltsReference(reference) ? null : ['application_reference_not_for_utilts', 'Rutten har en applikationsreferens som inte gäller för UTILTS.']
}

/** TR.12 for a route check, by the same decision as at sending. The nightly check does not ask the directory: it leaves an
 * open route open, since sending asks for itself. */
async function plaintextApplies(input: { profile: RouteProfileRow; receiverId: string | null; receiverEmail: string | null; problem: RecipientCertificateProblem | null; search: boolean }): Promise<boolean> {
  const companyId = text(input.profile.company_id)
  if (!companyId || !input.receiverEmail || !(input.problem === 'missing' || input.problem === 'expired')) return false
  if (input.problem === 'missing' && !input.search) return input.profile.is_production_ready === true
  return await recipientPlaintextDecision({ companyId, receiverEdielId: input.receiverId, routeCertificateId: text(input.profile.receiver_certificate_id),
    receiverSubaddress: routeReceiverSubaddress(input.profile), smtpEmail: input.receiverEmail }) === 'plaintext'
}

const CHECK_ATTEMPTS = 5
class RouteChangedDuringCheck extends Error {}

async function applyRouteProfileUpdates(input: {
  profile: RouteProfileRow
  updates: JsonRecord
  metadataUpdates: JsonRecord
  approval?: boolean
  actorUserId?: string | null
}) {
  // Every write makes a new version of the route. A check that only repeats what is saved writes nothing.
  const saved = metadata(input.profile.metadata)
  const same = (values: JsonRecord, current: JsonRecord) => Object.entries(values).every(([key, value]) => isDeepStrictEqual(value ?? null, current[key] ?? null))
  if (!input.approval && same(input.updates, input.profile) && same(input.metadataUpdates, saved)) return
  const payload: JsonRecord = {
    ...input.updates,
    metadata: {
      ...metadata(input.profile.metadata),
      ...input.metadataUpdates,
      production_readiness_checked_at: new Date().toISOString(),
      production_readiness_source: 'route_profile_production_readiness_engine',
    },
    updated_at: new Date().toISOString(),
  }
  if (input.actorUserId) payload.updated_by = input.actorUserId

  // The decision holds for the row that was read. A route changed or removed meanwhile is not overwritten.
  const companyId = text(input.profile.company_id)
  if (!companyId) throw new Error('route_profile_company_missing')
  let query = tenantDb(companyId).unscoped().from('ediel_route_profiles').update(payload).eq('company_id', companyId).eq('id', input.profile.id)
  if (typeof input.profile.route_version === 'number') query = query.eq('route_version', input.profile.route_version)
  const { data, error } = await query.select('id')
  if (error) throw error
  if (data?.length !== 1) throw new RouteChangedDuringCheck('route_profile_changed_during_check')
}

/** A check that met a change of the route is made again on the new row. An approval is not: the admin reads the page again. */
export async function evaluateRouteProfileProductionReadiness(
  input: RouteProfileProductionReadinessInput,
): Promise<RouteProfileProductionReadinessResult> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await evaluateOnce(input)
    } catch (error) {
      if (input.approveProduction || attempt >= CHECK_ATTEMPTS || !(error instanceof RouteChangedDuringCheck)) throw error
    }
  }
}

// Compare every spelling accepted by grid_owner_utilts_tls_v1. A
// contradictory declaration must never be treated as an absent declaration.
const registryTlsValues = new Map<string, unknown>([
  ['tlsrequired', true], ['bilateralsmimeexception', false], ['allownonprodatsmime', false],
  ['encryptionmode', 'none'], ['signingmode', 'none'], ['transportsecuritymode', 'unencrypted'],
  ['certificaterequired', false], ['requirescertificate', false], ['receivercertificateid', null], ['certificateid', null],
])

function registryTlsReady(record: JsonRecord): boolean {
  return Object.entries(record).every(([key, value]) => {
    const name = key.replaceAll('_', '').toLowerCase()
    return !registryTlsValues.has(name) || registryTlsValues.get(name) === value
  }) && (record.sourceTargetConflict ?? false) === false
    && (record.representation_requires_mandate ?? false) === false
}

// A network E73 profile can be prepared without a recipient certificate.
// Its approval still binds the current company, actor, registry source,
// communication route and exactly one active company mapping.
async function boundMeteringRole(companyId: string, profile: RouteProfileRow) {
  const binding = routeActorBinding(profile)
  if (!binding) return null
  const { data, error } = await tenantDb(companyId).unscoped().from('ediel_actor_settings').select('actor_role,role')
    .eq('id', binding).eq('company_id', companyId).eq('environment', 'production').eq('is_active', true).maybeSingle()
  if (error) throw error
  return data ? operationalProfileRole(data) : null
}

async function evaluateNetworkRequest(
  input: RouteProfileProductionReadinessInput, profile: RouteProfileRow, route: CommunicationRouteRow,
): Promise<RouteProfileProductionReadinessResult> {
  const companyId = text(profile.company_id), ownerId = text(route.grid_owner_id)
  const saved = metadata(profile.metadata), channel = metadata(route.auth_config)
  const held = (code: string, message: string): RouteProfileProductionReadinessResult => ({
    routeProfileId: profile.id, ready: false, status: 'blocked', warnings: [], updates: {}, evidence: {},
    blockers: [{ code, message, severity: 'blocking' }],
  })
  const live = profile.is_production_ready === true && profile.production_mode === 'live'
  const approval = input.approveProduction === true && !live
  // The attestation flow exclusively owns the version of a prepared profile.
  if (!companyId || !ownerId || profile.id !== input.routeProfileId || profile.communication_route_id !== route.id ||
    route.company_id !== companyId || route.environment_type !== 'production' || profile.environment_type !== 'production' ||
    route.route_group !== 'grid_owner' || route.market_party_role !== 'grid_owner' || route.is_active !== true ||
    profile.is_active !== true || profile.is_enabled !== true || profile.is_test_route === true ||
    profile.is_production_route === false || profile.transport_profile_id != null || profile.transport_type !== 'smtp' ||
    (profile.direction != null && profile.direction !== 'outbound') ||
    typeof profile.route_version !== 'number' || 'preparedForApproval' in saved || 'quarantineReason' in saved ||
    (!live && (!approval || !text(input.actorUserId) || profile.production_mode !== 'disabled' || profile.is_production_ready !== false))) {
    return held('production_route_profile_not_ready', 'Kontrollera att rätt bolag, profil och kanal är aktiva och att vägen får öppnas.')
  }
  const now = Date.now()
  if ((profile.valid_from != null && !(Date.parse(String(profile.valid_from)) <= now)) ||
    (profile.valid_to != null && !(Date.parse(String(profile.valid_to)) > now))) {
    return held('production_route_profile_not_ready', 'Profilen gäller inte vid kontrollen.')
  }
  const policy = approval && profile.security_policy_status === 'not_checked' ? 'approved' : profile.security_policy_status
  const runtime = {
    ...profile, route_profile_id: profile.id, grid_owner_id: ownerId, communication_route_active: route.is_active,
    route_scope: route.route_scope, route_type: route.route_type, target_system: route.target_system,
    endpoint: route.endpoint, target_email: route.target_email, security_policy_status: policy,
  } as Partial<EdielRouteRuntimeRow>
  if (!gridOwnerUtiltsTlsAllowed(runtime) || (profile.message_code != null && profile.message_code !== 'E73') ||
    ['91100', '91109'].includes(profile.receiver_ediel_id ?? '') ||
    !/^[0-9]{5}$/.test(profile.sender_ediel_id ?? '') || !/^[0-9]{5}$/.test(profile.receiver_ediel_id ?? '') ||
    !/^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(route.target_email ?? '') ||
    route.target_email !== route.endpoint || profile.smtp_to !== route.target_email || profile.receiver_email !== route.target_email ||
    route.counterparty_ediel_id !== profile.receiver_ediel_id || (saved.blank_subaddress_requires_review ?? false) !== false ||
    (saved.receiver_subaddress_status != null && saved.receiver_subaddress_status !== 'not_required_confirmed')) {
    return held('grid_owner_utilts_tls_required', 'Kontrollera nätägarens adress, obligatorisk TLS och eventuellt S/MIME-avtal.')
  }

  // En väg utan referens är bunden till en av bolagets profiler. Har bolaget två roller avgör den bindningen rollen.
  const role = processActorRole(profile.application_reference) ?? await boundMeteringRole(companyId, profile)
  const sender = await resolveSenderSettings({ companyId, environment: 'production', messageFamily: 'UTILTS', messageCode: 'E73',
    senderEdielId: profile.sender_ediel_id, applicationReference: profile.application_reference, actorRole: role })
  if (sender.status !== 'resolved' || sender.matches.length !== 1 ||
    senderSettingProductionLockStatus(sender.setting, 'production') !== 'approved') {
    return held('production_send_locked', 'Bolagets sändningsinställning är inte entydig och godkänd.')
  }
  const selected = sender.setting
  const actorRole = operationalProfileRole(selected)
  if (!actorRole || (role && role !== actorRole)) return held('sender_mismatch', 'Kontrollera att rätt marknadsroll är vald.')
  const actor = await resolveCanonicalActorContext('production', companyId, actorRole, 'UTILTS')
  if (selected.company_id !== companyId || selected.environment !== 'production' || actor.actorRole !== actorRole ||
    !/^[0-9]{5}$/.test(actor.senderEdielId) || selected.id !== actor.actor.id || actor.legalActorEdielId !== profile.sender_ediel_id ||
    actor.legalActorEdielId === profile.receiver_ediel_id || actor.senderEdielId === profile.receiver_ediel_id ||
    (profile.actor_setting_id == null && saved.sender_settings_id == null) ||
    [profile.actor_setting_id, saved.sender_settings_id, saved.actor_setting_id].some(id => id != null && id !== selected.id)) {
    return held('sender_mismatch', 'Kontrollera bolagets eget Ediel-id och eventuellt ombud.')
  }

  const problem = () => held('registry_route_not_verified', 'Kontrollera nätägarens adress i det senaste registret för el och se att bolaget använder rätt väg till nätägaren.')
  // Registret svarar med ett eget fel när vägen inte längre gäller, till exempel när nätägaren har bytt adress.
  // Det är ett besked om just den här vägen och får inte avbryta kontrollen av alla andra.
  const source = await requireRegistryDispatchSource({
    companyId, communicationRouteId: route.id, routeProfileId: profile.id, environment: 'production',
    messageFamily: 'UTILTS', applicationReference: profile.application_reference ?? null,
  }).catch((error: { code?: unknown; message?: unknown }) => {
    if (error?.message === 'ediel_registry_current_el_dispatch_source_required' ||
      (error?.code === 'P0001' && String(error.message).startsWith('ediel_registry_'))) return null
    throw error
  })
  if (!source) return problem()
  if (source.routeId !== channel.platform_actor_route_id || source.routeId !== saved.platform_actor_route_id ||
    source.market !== 'EL' || !source.roles.includes('grid_owner') || source.legalEdielId !== profile.receiver_ediel_id ||
    source.actorId !== source.wire.actorId || source.wire.interchangePartyId !== profile.receiver_ediel_id ||
    source.wire.environment !== 'production' || source.wire.family !== 'UTILTS' || source.wire.partyId !== source.legalEdielId ||
    source.wire.subaddress !== null || source.wire.address !== route.target_email || lower(source.wire.transport) !== 'smtp' ||
    (source.wire.applicationReference !== null && source.wire.applicationReference !== profile.application_reference) ||
    [channel.platform_market_actor_id, saved.platform_market_actor_id].some(id => id != null && source.actorId !== id)) return problem()

  const db = tenantDb(companyId).unscoped()
  const { getPlatformActorRoute } = await import('@/lib/ediel/routeMaterializer')
  const [partner, registry, mapping, company, mailboxes] = await Promise.all([
    db.from('grid_owners')
      .select('id,company_id,ediel_id,platform_market_actor_id,actor_registry_status,manual_review_required,manual_review_reason,excluded_from_electricity_scope,utilts_ready_for_metering_flow,default_utilts_subaddress')
      .eq('id', ownerId).eq('environment', 'production').eq('is_active', true).eq('lifecycle_status', 'active')
      .eq('not_seen_in_latest_import', false).or(`company_id.eq.${companyId},company_id.is.null`).maybeSingle(),
    getPlatformActorRoute(source.routeId),
    db.from('company_market_party_routes')
      .select('id,company_id,route_profile_id,communication_route_id,platform_actor_route_id,market_party_id,active,message_family,message_code,environment,metadata')
      // En avstängd koppling, till exempel till nätägarens gamla adress, räknas inte. Databasen kräver ändå ett enda par.
      .eq('company_id', companyId).eq('active', true)
      .or([`route_profile_id.eq.${profile.id}`, `communication_route_id.eq.${route.id}`,
        `and(market_party_id.eq.${source.actorId},message_family.eq.UTILTS,or(environment.eq.production,and(environment.is.null,metadata->>environment.eq.production)))`,
        `and(platform_actor_route_id.eq.${source.routeId},or(message_family.is.null,message_family.neq.EDIEL_ACK))`,
      ].join(','))
      .maybeSingle(),
    db.from('companies').select('id,production_mailbox,ediel_shared_transport_mode').eq('id', companyId).maybeSingle(),
    db.from('ediel_mailboxes').select('id,company_id,email_address,is_shared_platform_mailbox')
      .eq('environment', 'production').eq('is_active', true)
      .or(`company_id.eq.${companyId},and(company_id.is.null,is_shared_platform_mailbox.eq.true)`),
  ])
  const error = partner.error ?? mapping.error ?? company.error ?? mailboxes.error
  if (error) throw error
  const owner = partner.data, link = mapping.data
  const mailbox = lower(profile.mailbox)
  const mode = company.data?.ediel_shared_transport_mode
  // current_portal_identity_v1 gives the company's own active addresses
  // precedence over shared ones before checking the selected address.
  const available = (mailboxes.data ?? []).filter(box => text(box.email_address) &&
    (box.company_id === companyId || (box.company_id === null && box.is_shared_platform_mailbox === true)))
  const own = available.filter(box => box.company_id === companyId)
  const preferred = own.length ? own : available
  const boxes = available.filter(box => lower(box.email_address) === mailbox)
  if (!company.data || company.data.id !== companyId || !['shared_platform_mailbox', 'company_specific_mailbox'].includes(mode ?? '') ||
    preferred.length !== 1 || lower(preferred[0].email_address) !== mailbox ||
    boxes.length !== 1 || (mode === 'company_specific_mailbox' && boxes[0].company_id !== companyId) ||
    !/^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(mailbox) || profile.mailbox !== mailbox || mailbox === lower(route.target_email) ||
    (profile.mailbox_id != null && profile.mailbox_id !== boxes[0].id) ||
    (text(actor.mailbox) && lower(actor.mailbox) !== mailbox) ||
    (actorRole === 'supplier' && text(company.data.production_mailbox) && lower(company.data.production_mailbox) !== mailbox)) {
    return held('missing_production_transport', 'Kontrollera bolagets aktiva Ediel-brevlåda och avsändaradress.')
  }
  const registerCode = registry?.metadata?.message_code ?? ''
  const effectiveCode = link?.message_code ?? metadata(link?.metadata).message_code ?? ''
  const day = new Date().toISOString().slice(0, 10)
  if (!owner || owner.id !== ownerId || owner.platform_market_actor_id !== source.actorId || owner.ediel_id !== profile.receiver_ediel_id ||
    owner.actor_registry_status !== 'verified' || owner.manual_review_required !== false || owner.manual_review_reason != null ||
    owner.excluded_from_electricity_scope !== false || text(owner.default_utilts_subaddress) ||
    (owner.company_id === null ? owner.utilts_ready_for_metering_flow !== true : owner.company_id !== companyId) ||
    !registry || registry.id !== source.routeId || registry.actor_id !== source.actorId || registry.registry_market !== 'EL' ||
    registry.environment !== 'production' || registry.message_family !== 'UTILTS' || registry.status !== 'active' ||
    registry.is_verified !== true || registry.auto_send_allowed !== true || registry.communication_address !== route.target_email ||
    registry.interchange_party_id !== profile.receiver_ediel_id || registry.party_id !== profile.receiver_ediel_id ||
    registry.application_reference !== source.wire.applicationReference || lower(registry.communication_type) !== 'smtp' ||
    registry.subaddress !== null || registry.metadata?.subaddress_status !== 'not_required_confirmed' ||
    (registry.metadata?.blank_subaddress_requires_review ?? false) !== false ||
    !registryTlsReady(metadata(registry.metadata)) ||
    registerCode !== (link?.message_code ?? '') || registerCode !== effectiveCode ||
    (registry.valid_from != null && registry.valid_from > day) || (registry.valid_to != null && registry.valid_to < day) ||
    !link || link.company_id !== companyId || link.active !== true || link.communication_route_id !== route.id ||
    link.route_profile_id !== profile.id || link.market_party_id !== source.actorId || link.platform_actor_route_id !== source.routeId ||
    link.message_family !== 'UTILTS' || link.environment !== 'production' ||
    (link.message_code != null && link.message_code !== 'E73')) return problem()

  const protection = gridOwnerUtiltsProtection(profile, ownerId)
  if (!protection) return held('grid_owner_utilts_tls_required', 'Kontrollera nätägarens transportavtal.')
  let certificate: CertificateRow | null = null
  if (protection.mode === 'smime') {
    const found = await findBestRecipientCertificate({ profile: { ...profile, business_code: 'E73' },
      receiverEdielId: source.legalEdielId, receiverEmail: route.target_email, environment: 'production', messageFamily: 'UTILTS' })
    if (!found.certificate || found.certificate.id !== protection.certificateId) {
      return held('receiver_certificate_missing', 'Kontrollera mottagarcertifikatet för avtalad S/MIME till nätägaren.')
    }
    certificate = found.certificate
  }
  const updates: JsonRecord = {}
  if (approval) {
    let verified = false
    try { verified = !!verifiedMeteringSmtp(mailbox) } catch { /* En ofullständig miljö får inte öppna vägen. */ }
    if (!verified) return held('missing_production_transport', 'Kontrollera SMTP-kontot för bolagets Ediel-brevlåda.')
    Object.assign(updates, { security_policy_status: 'approved', is_production_ready: true, production_mode: 'live' })
    await applyRouteProfileUpdates({ profile, updates, actorUserId: input.actorUserId, approval: true,
      metadataUpdates: { production_ready_approved_at: new Date().toISOString(), production_readiness_blockers: [],
        receiver_subaddress_status: 'not_required_confirmed', blank_subaddress_requires_review: false } })
  }
  return { routeProfileId: profile.id, ready: true, status: 'ready', blockers: [], warnings: [], updates,
    evidence: { routeProfileId: profile.id, communicationRouteId: route.id, companyMarketPartyRouteId: link.id,
      platformActorRouteId: source.routeId, sourceSha256: source.sourceSha256, messageFamily: 'UTILTS',
      receiverEdielId: profile.receiver_ediel_id, senderEdielId: actor.legalActorEdielId, receiverEmail: route.target_email,
      environment: 'production', productionSendLockStatus: 'approved', encryptionMode: protection.mode,
      certificate: certificateEvidence(certificate) } }
}

async function evaluateOnce(
  input: RouteProfileProductionReadinessInput,
): Promise<RouteProfileProductionReadinessResult> {
  const profile = await loadRouteProfile(input.routeProfileId)
  if (!profile) {
    return {
      routeProfileId: input.routeProfileId,
      ready: false,
      status: 'blocked',
      blockers: [{ code: 'route_profile_missing', message: 'Route profile hittades inte.', severity: 'blocking' }],
      warnings: [],
      updates: {},
      evidence: {},
    }
  }

  // En automatisk förberedelse får inte avslutas av nattens kontroll
  // eller en separat knapp. Den nya vägen prövas på nytt mot hela registret.
  if (profile.metadata?.preparedForApproval === true) {
    return { routeProfileId: input.routeProfileId, ready: false, status: 'blocked', warnings: [], updates: {}, evidence: {},
      blockers: [{ code: 'waiting_for_verified_grid_owner_route', message: 'Vägen öppnas efter bolagets godkännande och en ny kontroll mot registret.', severity: 'blocking' }] }
  }
  if (upper(profile.message_family) === REPLY_ROUTE_FAMILY) {
    // TR.11: a receipt has other rules than a business message. This check never changes such a route.
    const production = environmentFor(profile) === 'production'
    const ready = profile.is_enabled === true && profile.is_production_ready === true && (!production ||
      (profile.environment === 'production' && profile.production_mode === 'live' && profile.is_active === true &&
        profile.is_test_route !== true && profile.is_production_route !== false && profile.default_test_flag === 0 &&
        profile.transport_security_mode === 'unencrypted' &&
        gridOwnerReceiptTlsAllowed(profile as Parameters<typeof gridOwnerReceiptTlsAllowed>[0])))
    return { routeProfileId: input.routeProfileId, ready, status: ready ? 'ready' : 'blocked', warnings: [], updates: {}, evidence: {},
      blockers: ready ? [] : [{ code: 'reply_route_closed', message: 'Kvittensrutten är stängd. Pröva den med knappen för bolagets produktionsrutter.', severity: 'blocking' }] }
  }
  const route = await loadCommunicationRoute(text(profile.communication_route_id), text(profile.company_id))
  return checkBusinessRoute(input, profile, route, true)
}

/** A registry route is checked before it exists. No profile is saved by this
 * check. The caller must commit it atomically against the same registry row,
 * company, sender, address and certificate. Never fall back to plaintext. */
export async function checkPlannedProductionRoute(profile: RouteProfileRow): Promise<RouteProfileProductionReadinessResult> {
  const route = { id: '', is_active: true, target_email: profile.receiver_email }
  return checkBusinessRoute({ routeProfileId: profile.id, approveProduction: true }, profile, route, false)
}

async function checkBusinessRoute(
  input: RouteProfileProductionReadinessInput, profile: RouteProfileRow, route: CommunicationRouteRow | null, persist: boolean,
): Promise<RouteProfileProductionReadinessResult> {
  const blockers: RouteProfileProductionReadinessIssue[] = []
  const warnings: RouteProfileProductionReadinessIssue[] = []
  const updates: JsonRecord = {}
  const metaUpdates: JsonRecord = {}
  const env = environmentFor(profile)
  const family = messageFamily(profile)
  const receiverId = receiverEdielId(profile, route)
  const receiverEmail = bestReceiverEmail(profile, route)
  const production = env === 'production'
  const transportFamily = family === 'UTILTS' && upper(text(profile.business_code) ?? text(profile.message_code)) === 'ERR' ? 'UTILTS_ERR' : family
  const owner = route && (route.grid_owner_id != null || route.market_party_role === 'grid_owner' || route.route_group === 'grid_owner')
  // En borttagen märkning på profilen tar inte bort kopplingen till registret.
  const registryId = text(metadata(profile.metadata).platform_actor_route_id) ?? text(metadata(route?.auth_config).platform_actor_route_id)
  if (production && transportFamily === 'UTILTS' && !owner && registryId) {
    // A registry id alone does not establish a grid-owner relationship.
    // Preserve the established S/MIME checks for other qualified parties.
    const source = await readRegistryRouteSource(registryId).catch(() => null)
    if (!route || route.company_id !== profile.company_id || !source || source.status !== 'source_qualified' ||
      source.market !== 'EL' || !source.roles.length || source.roles.includes('grid_owner') ||
      source.wire.family !== 'UTILTS' || source.wire.environment !== 'production' ||
      source.wire.interchangePartyId !== profile.receiver_ediel_id || source.wire.address !== route.target_email ||
      profile.encryption_mode !== 'smime') {
      return { routeProfileId: profile.id, ready: false, status: 'blocked', warnings: [], updates: {}, evidence: {},
        blockers: [{ code: 'registry_route_not_verified', message: 'Registrerad UTILTS-profil saknar styrkt kanal.', severity: 'blocking' }] }
    }
  }
  if (production && transportFamily === 'UTILTS' && owner && route) {
    return evaluateNetworkRequest(input, profile, route)
  }
  if (production && owner && isEdielAckPlaintextTlsFamily(transportFamily) &&
    (!gridOwnerReceiptTlsAllowed(profile as Parameters<typeof gridOwnerReceiptTlsAllowed>[0]) ||
      (transportFamily === 'UTILTS_ERR' && [profile.message_code, profile.business_code]
        .some(code => text(code) && !['ERR', 'UTILTS_ERR'].includes(upper(code)))))) {
    return { routeProfileId: profile.id, ready: false, status: 'blocked', warnings: [], updates: {}, evidence: {},
      blockers: [{ code: 'grid_owner_receipt_tls_required', message: 'Kvittensvägen kräver TLS utan S/MIME.', severity: 'blocking' }] }
  }
  // Before an approval the mode that sending uses decides, and a plaintext permission counts only for PRODAT.
  const agreedMode = resolveRouteTransportSecurityMode({ transportSecurityMode: text(profile.transport_security_mode), encryptionMode: text(profile.encryption_mode) })
  const approvalNeedsSmime = input.approveProduction === true && ['required_encrypted', 'encrypted'].includes(agreedMode) &&
    (profile.allow_unencrypted_production !== true || family !== 'PRODAT')
  const smimeRequired = production && (approvalNeedsSmime || (lower(profile.encryption_mode) === 'smime' && profile.allow_unencrypted_production !== true))

  if (profile.is_enabled === false) addIssue(blockers, 'route_profile_disabled', 'Route profile är avstängd.')
  if (profile.is_active === false) addIssue(blockers, 'route_profile_inactive', 'Route profile är inte aktiv.')
  // Switched off is what an approval changes, so it cannot be a reason against that approval. Every other requirement is the
  // same each time. Checks and the nightly job never switch a route on.
  if (production && !input.approveProduction && (profile.is_production_ready === false || lower(profile.production_mode) === 'disabled')) {
    addIssue(blockers, 'production_route_profile_not_ready', 'Route profile finns och är kopplad till routen men är inte produktionsklar.', {
      isProductionReady: profile.is_production_ready ?? null,
      productionMode: profile.production_mode ?? null,
    })
  }
  // Approval uses the same channel scope and transport policy as sending.
  if (production && input.approveProduction) {
    const { issues } = evaluateProductionTransportSecurity({ messageFamily: transportFamily,
      runtime: { ...profile, environment: 'production', allow_unencrypted_production: false,
        grid_owner_id: route?.grid_owner_id, route_scope: route?.route_scope } as never })
    for (const issue of issues) if (issue.key !== 'certificate_missing') addIssue(blockers, issue.key, issue.label)
  }
  if (!route) addIssue(blockers, 'communication_route_missing', 'Communication route saknas för profilen.')
  if (route?.is_active === false) addIssue(blockers, 'communication_route_inactive', 'Communication route är inte aktiv.')
  if (production && lower(profile.environment) !== 'production') addIssue(blockers, 'route_profile_not_production', 'Production kräver production route profile.')
  if (!text(profile.transport_mode) && !text(profile.transport_type)) addIssue(blockers, 'transport_mode_missing', 'Route profile saknar transportläge.')
  if (!text(profile.sender_ediel_id) && !text(profile.own_ediel_id)) addIssue(blockers, 'sender_ediel_id_missing', 'Avsändarens Ediel-ID saknas.')
  if (!receiverId) addIssue(blockers, 'receiver_ediel_id_missing', 'Mottagarens Ediel-ID saknas.')
  const referenceIssue = applicationReferenceIssue(profile, family)
  if (referenceIssue) addIssue(blockers, ...referenceIssue)
  if (!receiverEmail) addIssue(blockers, 'receiver_email_missing', 'SMTP-mottagare saknas.')
  const lockStatus = await productionLockStatus(profile)
  if (production && lockStatus !== 'approved') {
    addIssue(blockers, 'production_send_locked', 'Production send lock är inte godkänt.', { productionSendLockStatus: lockStatus })
  }

  if (receiverEmail) {
    if (!text(profile.smtp_to)) updates.smtp_to = receiverEmail
    if (!text(profile.receiver_email)) updates.receiver_email = receiverEmail
    metaUpdates.receiver_email_source = text(profile.smtp_to) || text(profile.receiver_email) ? 'route_profile' : 'communication_route'
  }

  let certificate: CertificateRow | null = null
  let plaintext = false
  if (smimeRequired) {
    updates.certificate_required = true
    const search = input.searchDirectory === true || input.approveProduction === true
    const found = await findRecipientCertificate({ profile, receiverEdielId: receiverId, receiverEmail, environment: env, messageFamily: family, search })
    certificate = found.certificate
    plaintext = persist && !found.certificate && family === 'PRODAT' && production && profile.tls_required === true && lower(profile.transport_security_mode) !== 'needs_verification' &&
      await plaintextApplies({ profile, receiverId, receiverEmail, problem: found.problem, search })
    if (found.problem && plaintext) {
      // TR.12: the message goes over TLS with an alarm. Sending asks again and encrypts as soon as there is a valid certificate.
      warnings.push({ code: 'receiver_certificate_missing_tls_only', message: `${found.message} PRODAT sänds då med TLS och larm.`, severity: 'warning' })
      metaUpdates.receiver_certificate_status = 'blocked'
      metaUpdates.receiver_certificate_problem = found.problem
    } else if (!certificate) {
      addIssue(blockers, 'receiver_certificate_missing', found.message ?? RECIPIENT_CERTIFICATE_PROBLEMS.missing, { problem: found.problem, reason: found.reason })
      metaUpdates.receiver_certificate_problem = found.problem
      updates.security_policy_status = 'blocked'
      metaUpdates.receiver_certificate_status = 'blocked'
      metaUpdates.receiver_certificate_id = null
      metaUpdates.receiver_certificate_fingerprint = null
    } else {
      const certEvidence = certificateEvidence(certificate)
      const certOwner = text(certEvidence.ownerEdielId)
      const certEnv = lower(certEvidence.environment)
      if (receiverId && certOwner && certOwner !== receiverId) addIssue(blockers, 'receiver_certificate_owner_mismatch', 'Mottagarcertifikatets Ediel-ID matchar inte route.', { receiverId, certOwner })
      const familyBlocker = certificateMessageScopeBlocker(
        { message_family: certText(certificate, 'message_family', 'messageFamily'), message_type: certText(certificate, 'message_type', 'messageType') },
        { message_family: family, message_code: text(profile.business_code) ?? text(profile.message_code) },
      )
      if (familyBlocker) addIssue(blockers, 'receiver_certificate_family_mismatch', 'Mottagarcertifikatet är inte för rätt meddelandefamilj.', { expected: family, actual: certEvidence.messageFamily ?? null })
      if (certEnv && certEnv !== env) addIssue(blockers, 'receiver_certificate_environment_mismatch', 'Mottagarcertifikatet är inte för rätt miljö.', { expected: env, actual: certEnv })
      if (blockers.length === 0 || !blockers.some((issue) => issue.code.startsWith('receiver_certificate_'))) {
        updates.receiver_certificate_id = certificate.id
        updates.security_policy_status = 'approved'
        metaUpdates.receiver_certificate_status = 'approved'
        metaUpdates.receiver_certificate_problem = null
        metaUpdates.receiver_certificate_id = certificate.id
        metaUpdates.receiver_certificate_fingerprint = certEvidence.fingerprintSha256 ?? null
        metaUpdates.receiver_certificate_owner_ediel_id = certEvidence.ownerEdielId ?? receiverId
        metaUpdates.receiver_certificate_valid_to = certEvidence.validTo ?? null
        metaUpdates.receiver_certificate_source = certificate.source ?? metadata(certificate.metadata).source ?? 'ediel_certificates'
        metaUpdates.receiver_certificate_usage = certEvidence.usage ?? 'outbound_recipient'
        metaUpdates.receiver_certificate_purpose = certEvidence.purpose ?? 'encryption'
      }
    }
  }

  if (production && smimeRequired && !plaintext && lower(updates.security_policy_status ?? profile.security_policy_status) !== 'approved') {
    addIssue(blockers, 'security_policy_not_approved', 'Security policy är inte godkänd för produktion.')
  }

  const ready = blockers.length === 0
  if (input.approveProduction) {
    if (ready) {
      updates.is_production_ready = true
      updates.production_mode = 'live'
      metaUpdates.production_ready_approved_at = new Date().toISOString()
      metaUpdates.production_readiness_blockers = []
      metaUpdates.production_ready_reason = 'Route profile production readiness approved by guarded engine.'
    } else {
      updates.is_production_ready = false
      updates.production_mode = 'disabled'
      metaUpdates.production_readiness_blockers = blockers
    }
  } else if (!ready) {
    updates.is_production_ready = false
    updates.production_mode = 'disabled'
    metaUpdates.production_readiness_blockers = blockers
  }

  // Sending requires the certificate on the route. A route that is ready gets it now instead of in the nightly check.
  const bindNow = input.searchDirectory === true && ready && certificate !== null && !text(profile.receiver_certificate_id)
  if (persist && (input.applyFixes || input.approveProduction || bindNow)) {
    const safeUpdates = Object.fromEntries(Object.entries(updates).filter(([, value]) => value !== undefined))
    if (Object.keys(safeUpdates).length > 0 || Object.keys(metaUpdates).length > 0) {
      await applyRouteProfileUpdates({ profile, updates: safeUpdates, metadataUpdates: metaUpdates, approval: input.approveProduction, actorUserId: input.actorUserId ?? null })
    }
  }

  return {
    routeProfileId: profile.id,
    ready,
    status: ready ? 'ready' : blockers.length > 0 ? 'blocked' : 'warning',
    blockers,
    warnings,
    updates,
    evidence: {
      routeProfileId: profile.id,
      communicationRouteId: text(profile.communication_route_id),
      communicationRouteTargetEmail: text(route?.target_email),
      communicationRouteEndpoint: text(route?.endpoint),
      receiverEmail,
      receiverEdielId: receiverId,
      senderEdielId: text(profile.sender_ediel_id) ?? text(profile.own_ediel_id),
      messageFamily: family,
      environment: env,
      productionSendLockStatus: lockStatus,
      encryptionMode: text(profile.encryption_mode),
      allowUnencryptedProduction: bool(profile.allow_unencrypted_production),
      certificate: certificateEvidence(certificate),
    },
  }
}

export async function approveRouteProfileForProduction(input: {
  routeProfileId: string
  actorUserId?: string | null
}): Promise<RouteProfileProductionReadinessResult> {
  return evaluateRouteProfileProductionReadiness({
    routeProfileId: input.routeProfileId,
    actorUserId: input.actorUserId ?? null,
    applyFixes: true,
    approveProduction: true,
  })
}

export async function refreshProductionRouteProfileReadiness(input?: {
  actorUserId?: string | null
  limit?: number
}): Promise<{ checked: number; ready: number; blocked: number; errors: Array<{ routeProfileId: string; error: string }> }> {
  // The limit is the page size. Every profile is read before any check starts.
  const pageSize = input?.limit ?? 500
  const profiles: Array<{ id: string }> = []
  let after: string | null = null
  for (;;) {
    let query = supabaseService
      .from('ediel_route_profiles')
      .select('id')
      .eq('environment', 'production')
      // Receipt routes from the registry are tried by openCompanyReplyRoutes, not by the rules for business messages.
      .or('message_family.is.null,message_family.neq.EDIEL_ACK')
    if (after !== null) query = query.gt('id', after)
    const { data, error } = await query.order('id', { ascending: true }).limit(pageSize)
    if (error) throw error
    if (!Array.isArray(data) || data.some(row => !row?.id)) throw new Error('ediel_profile_inventory_missing')
    if (data.length === 0) break
    const last: string = data[data.length - 1].id
    if (after !== null && last <= after) throw new Error('ediel_profile_page_not_advancing')
    profiles.push(...data)
    after = last
  }

  let checked = 0
  let ready = 0
  let blocked = 0
  const errors: Array<{ routeProfileId: string; error: string }> = []
  for (const row of profiles) {
    try {
      const result = await evaluateRouteProfileProductionReadiness({ routeProfileId: row.id, actorUserId: input?.actorUserId ?? null, applyFixes: true })
      checked += 1
      if (result.ready) ready += 1
      else blocked += 1
    } catch (err) {
      errors.push({ routeProfileId: row.id, error: failureText(err) })
    }
  }
  return { checked, ready, blocked, errors }
}
