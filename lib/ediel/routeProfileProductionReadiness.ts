import { isDeepStrictEqual } from 'node:util'
import { certificateMessageScopeBlocker } from '@/lib/ediel/certificateScope'
import { evaluateProductionTransportSecurity } from '@/lib/ediel/config'
import { resolveRouteTransportSecurityMode } from '@/lib/ediel/partyRegistry'
import { RECIPIENT_CERTIFICATE_PROBLEMS, type RecipientCertificateProblem } from '@/lib/ediel/recipientCertificateProblems'
import { REPLY_ROUTE_FAMILY } from '@/lib/ediel/replyRoutes'
import { listedUtiltsReference } from '@/lib/ediel/rulebook/operationalGuideProjection'
import { senderSettingProductionLockStatus, type SenderSettingRow } from '@/lib/ediel/senderSettingsResolver'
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

function isMissingSchema(error: unknown): boolean {
  const code = String((error as { code?: unknown } | null)?.code ?? '')
  const message = String((error as { message?: unknown } | null)?.message ?? '')
  return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(code) || /schema cache|does not exist|column .* does not exist/i.test(message)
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
  try { current = await state(params.search ? params.receiverEmail : null) } catch { return problem('not_approved') }
  if (params.search && params.receiverEmail && (current.state === 'missing' || current.state === 'expired' || current.otherAddressesOnly)) {
    try {
      const lookup = await fetchReceiverCertificatesFromExpisoft({ smtpEmail: params.receiverEmail, edielId: params.receiverEdielId, subaddress: routeReceiverSubaddress(params.profile), companyId })
      if (lookup.certificatesFound > 0) {
        found = await findBestRecipientCertificate(params)
        if (found.certificate) return { certificate: found.certificate, problem: null, message: null, reason: null }
        current = await state()
      }
    } catch { return problem('directory_unavailable') }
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

  if (upper(profile.message_family) === REPLY_ROUTE_FAMILY) {
    // TR.11: a receipt has other rules than a business message. This check never changes such a route.
    const ready = profile.is_enabled === true && profile.is_production_ready === true
    return { routeProfileId: input.routeProfileId, ready, status: ready ? 'ready' : 'blocked', warnings: [], updates: {}, evidence: {},
      blockers: ready ? [] : [{ code: 'reply_route_closed', message: 'Kvittensrutten är stängd. Pröva den med knappen för bolagets produktionsrutter.', severity: 'blocking' }] }
  }
  const route = await loadCommunicationRoute(text(profile.communication_route_id), text(profile.company_id))
  const blockers: RouteProfileProductionReadinessIssue[] = []
  const warnings: RouteProfileProductionReadinessIssue[] = []
  const updates: JsonRecord = {}
  const metaUpdates: JsonRecord = {}
  const env = environmentFor(profile)
  const family = messageFamily(profile)
  const receiverId = receiverEdielId(profile, route)
  const receiverEmail = bestReceiverEmail(profile, route)
  const production = env === 'production'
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
  // Approval requires what sending requires: S/MIME, except for the receipts. The certificate is checked below.
  if (production && input.approveProduction) {
    const { issues } = evaluateProductionTransportSecurity({ messageFamily: family === 'UTILTS' && (text(profile.business_code) ?? text(profile.message_code))?.toUpperCase() === 'ERR' ? 'UTILTS_ERR' : family,
      runtime: { ...profile, environment: 'production', allow_unencrypted_production: false } as never })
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
    plaintext = !found.certificate && family === 'PRODAT' && production && profile.tls_required === true && lower(profile.transport_security_mode) !== 'needs_verification' &&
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
  if (input.applyFixes || input.approveProduction || bindNow) {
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
  const { data, error } = await supabaseService
    .from('ediel_route_profiles')
    .select('id')
    .eq('environment', 'production')
    // Receipt routes from the registry are tried by openCompanyReplyRoutes, not by the rules for business messages.
    .or('message_family.is.null,message_family.neq.EDIEL_ACK')
    .limit(input?.limit ?? 500)
  if (error) {
    if (isMissingSchema(error)) return { checked: 0, ready: 0, blocked: 0, errors: [] }
    throw error
  }

  let checked = 0
  let ready = 0
  let blocked = 0
  const errors: Array<{ routeProfileId: string; error: string }> = []
  for (const row of (data ?? []) as Array<{ id: string }>) {
    if (!row.id) continue
    try {
      const result = await evaluateRouteProfileProductionReadiness({ routeProfileId: row.id, actorUserId: input?.actorUserId ?? null, applyFixes: true })
      checked += 1
      if (result.ready) ready += 1
      else blocked += 1
    } catch (err) {
      errors.push({ routeProfileId: row.id, error: err instanceof Error ? err.message : String(err) })
    }
  }
  return { checked, ready, blocked, errors }
}
