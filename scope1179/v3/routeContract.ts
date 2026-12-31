import { routeScopeForProcess } from '@/lib/ediel/routeMatrix'
import { activeSenderMatches } from '@/lib/ediel/outbox/outboundSenderSubaddress'
import { gridOwnerUtiltsProtection, gridOwnerUtiltsRoute } from '@/lib/ediel/gridOwnerTransport'
import { receiptTransportFamily } from '@/lib/ediel/transport/gridOwnerUtilts'
import { EDIEL_SYSTEM_TEST_PACKAGES } from '@/lib/ediel/systemTestPackages'
import type { EdielMessageRow } from '@/lib/ediel/types'
import {
  evaluateProductionTransportSecurity,
  isBoundEdielAck,
  matchesAckBusinessCode,
  resolveQueuedEdielAckRoute,
  getEdielRouteRuntimeByCommunicationRouteId,
  type EdielRouteRuntimeRow,
} from '@/lib/ediel/config'
import { outboundRecipientCertificateScopeBlocker, recipientCertificateHasEnded, recipientCertificateRowStatus, RECIPIENT_CERTIFICATE_READ_STATUSES } from '@/lib/ediel/security/outboundRecipientCertificate'
import { missingRecipientCertificatePlaintextApplies, recipientPlaintextDecision } from '@/lib/ediel/security/recipientCertificatePlaintext'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { expectedApplicationReference } from '@/lib/routes/routeReadiness'

type CertificateRow = {
  id: string
  environment?: string | null
  owner_ediel_id?: string | null
  owner_subaddress?: string | null
  message_family?: string | null
  message_type?: string | null
  usage?: string | null
  purpose?: string | null
  status?: string | null
  valid_from?: string | null
  valid_to?: string | null
  encryption_status?: string | null
  public_certificate_pem?: string | null
  last_validation_at?: string | null
  created_at?: string | null
  fingerprint_sha256?: string | null
  certificate_fingerprint?: string | null
}

export type EdielRouteContract = {
  ok: boolean
  blocker: string | null
  fingerprint: string | null
  routeId: string | null
  receiverEdielId: string | null
  receiverSubaddress: string | null
  receiverEmail: string | null
  certificateId: string | null
  certificateFingerprint: string | null
  checks: string[]
  /** TR.12: the receiver has no certificate that can be used, and this PRODAT goes in plaintext with an alarm. */
  certificatePlaintext?: true
}

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function upper(value: unknown): string | null {
  const output = clean(value)
  return output ? output.toUpperCase() : null
}

function same(a: unknown, b: unknown): boolean {
  const left = upper(a)
  const right = upper(b)
  return Boolean(left && right && left === right)
}

function requestTypeFor(message: EdielMessageRow): 'supplier_switch' | 'customer_masterdata' | 'metering_access' | 'meter_values' | 'billing_underlay' | 'ediel_ack' {
  const family = upper(receiptTransportFamily(message))
  const code = upper(message.message_code)
  if (family === 'PRODAT' && code === 'Z01') return 'customer_masterdata'
  if (family === 'PRODAT' && ['Z13', 'Z18'].includes(String(code))) return 'metering_access'
  if (family === 'UTILTS' && code === 'E66') return 'meter_values'
  if (family === 'UTILTS') return 'billing_underlay'
  if (family === 'APERAK' || family === 'CONTRL' || family === 'UTILTS_ERR') return 'ediel_ack'
  return 'supplier_switch'
}

function effectiveRuntimeSubaddress(runtime: EdielRouteRuntimeRow): string | null {
  return clean(runtime.receiver_message_subaddress) ?? clean(runtime.receiver_subaddress) ?? clean(runtime.receiver_sub_address)
}

function certificateRequired(runtime: EdielRouteRuntimeRow, message: EdielMessageRow): boolean {
  const security = evaluateProductionTransportSecurity({ runtime, messageFamily: receiptTransportFamily(message) })
  const smime = clean(runtime.encryption_mode)?.toLowerCase() === 'smime'
  return runtime.certificate_required === true || smime || security.issues.some((issue) => issue.key === 'certificate_missing')
}

// A logical AGT test uses the certificate environment of its registered
// portal package. Do not infer this from an address or a test flag alone.
function recipientCertificateEnvironment(message: EdielMessageRow, runtime: EdielRouteRuntimeRow) {
  if (message.environment !== 'test' || message.message_family !== 'PRODAT' ||
      !same(runtime.target_system, 'ediel_portalen_agt')) return message.environment
  if (runtime.environment !== 'test' || runtime.message_family !== 'PRODAT' ||
      !message.company_id || runtime.company_id !== message.company_id ||
      !message.route_profile_id || runtime.route_profile_id !== message.route_profile_id ||
      runtime.encryption_mode !== 'smime' || runtime.tls_required !== true ||
      !['required_encrypted','encrypted'].includes(runtime.transport_security_mode ?? '')) return null
  // Never select a portal certificate when legacy and message-level addresses disagree.
  const addresses = [runtime.receiver_message_subaddress, runtime.receiver_subaddress, runtime.receiver_sub_address]
    .map(clean).filter((value): value is string => value !== null)
  if (new Set(addresses).size !== 1) return null
  const registered = EDIEL_SYSTEM_TEST_PACKAGES.find(pkg =>
    pkg.testSuiteType === 'AGT' && pkg.messageFamily === 'PRODAT' &&
    pkg.targetSystem === runtime.target_system && pkg.encryptionMode === runtime.encryption_mode &&
    pkg.portalEdielId === runtime.receiver_ediel_id && pkg.portalEdielId === message.receiver_ediel_id &&
    pkg.receiverSubaddress === effectiveRuntimeSubaddress(runtime) && pkg.receiverSubaddress === message.receiver_sub_address &&
    pkg.applicationReference === runtime.application_reference && pkg.applicationReference === message.application_reference &&
    same(pkg.portalEmail, runtime.target_email) && same(pkg.portalEmail, message.receiver_email))
  return registered?.certificateEnvironment ?? null
}

const LIVE_STATUSES = ['valid', 'active', 'renewal_available']
const USABLE_STATUSES = [...LIVE_STATUSES, 'expiring', 'expires_soon', 'critical']

function certificateUsable(row: CertificateRow, message: EdielMessageRow, runtime: EdielRouteRuntimeRow, certificateEnvironment: string): string | null {
  const now = Date.now()
  const status = clean(row.status)?.toLowerCase()
  if (status && !USABLE_STATUSES.includes(status) && !recipientCertificateRowStatus(row).isUsableForSmime) return `receiver_certificate_status_${status}`
  const validFrom = clean(row.valid_from)
  if (validFrom && new Date(validFrom).getTime() > now) return 'receiver_certificate_not_yet_valid'
  const validTo = clean(row.valid_to)
  if (validTo && new Date(validTo).getTime() <= now) return 'receiver_certificate_expired'
  return certificateScopeBlocker(row, message, runtime, certificateEnvironment)
}

function certificateScopeBlocker(row: CertificateRow, message: EdielMessageRow, runtime: EdielRouteRuntimeRow, certificateEnvironment: string): string | null {
  return outboundRecipientCertificateScopeBlocker(row, {
    companyId: clean(message.company_id) ?? '',
    receiverEdielId: clean(runtime.receiver_ediel_id) ?? '',
    receiverSubaddress: effectiveRuntimeSubaddress(runtime),
    messageFamily: message.message_family,
    businessCode: message.message_code,
    certificateEnvironment,
  })
}

const CERTIFICATE_COLUMNS = 'id,company_id,scope,environment,owner_ediel_id,owner_subaddress,message_family,message_type,usage,purpose,subject,metadata,status,encryption_status,valid_from,valid_to,public_certificate_pem,last_validation_at,created_at,fingerprint_sha256,certificate_fingerprint'

/** TR.14: the route's own certificate has ended. Another usable one for the same receiver is enough here;
 * the recipient set decides from the certificates and the CRL when the message is encrypted. */
async function anotherCertificateUsable(row: CertificateRow, message: EdielMessageRow, runtime: EdielRouteRuntimeRow, certificateEnvironment: string): Promise<boolean> {
  const companyId = clean(message.company_id)?.toLowerCase(), receiverEdielId = clean(runtime.receiver_ediel_id)
  if (!companyId || !receiverEdielId || !recipientCertificateHasEnded(row) || certificateScopeBlocker(row, message, runtime, certificateEnvironment)) return false
  const { data, error } = await tenantDb(companyId).unscoped().from('ediel_certificates').select(CERTIFICATE_COLUMNS)
    .or(`company_id.eq.${companyId},and(company_id.is.null,scope.eq.platform_shared)`)
    .eq('environment', certificateEnvironment).eq('usage', 'outbound_recipient').eq('owner_ediel_id', receiverEdielId).in('purpose', ['encryption', 'both'])
    .in('status', RECIPIENT_CERTIFICATE_READ_STATUSES).order('valid_to', { ascending: false, nullsFirst: false }).limit(100)
  if (error) throw error
  return (data ?? []).some(other => other.id !== row.id && certificateUsable(other as CertificateRow, message, runtime, certificateEnvironment) === null)
}

/** TR.12: every certificate of the receiver has ended, or the directory says that there is none. A production PRODAT
 * then goes in plaintext over the verified TLS route with an alarm. The transport and the database make the same
 * decision again before anything is sent. */
async function certificatePlaintext(message: EdielMessageRow, runtime: EdielRouteRuntimeRow, routeCertificateId: string | null): Promise<'plaintext' | 'held' | 'revoked' | 'directory_unavailable'> {
  const companyId = clean(message.company_id), receiverEdielId = clean(runtime.receiver_ediel_id), smtpEmail = clean(runtime.target_email)
  if (!companyId || !receiverEdielId || !smtpEmail || runtime.tls_required !== true || clean(runtime.transport_security_mode)?.toLowerCase() === 'needs_verification') return 'held'
  const input = { environment: message.environment, messageFamily: message.message_family, hasTransportException: false, hasControlledBinding: false }
  if (!missingRecipientCertificatePlaintextApplies({ ...input, certificatePresent: false })) return 'held'
  return recipientPlaintextDecision({ companyId, receiverEdielId, routeCertificateId, receiverSubaddress: effectiveRuntimeSubaddress(runtime), smtpEmail })
}

async function loadCertificate(id: string, companyId: string | null): Promise<CertificateRow | null> {
  if (!companyId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(companyId)) return null
  const byId = () => supabaseService
    .from('ediel_certificates')
    .select(CERTIFICATE_COLUMNS)
    .eq('id', id)
  const own = await byId().eq('company_id', companyId).maybeSingle()
  if (own.error) throw own.error
  if (own.data) return own.data.company_id?.toLowerCase() === companyId.toLowerCase() ? own.data : null
  // Only an explicitly shared platform certificate may serve another company.
  const shared = await byId().is('company_id', null).eq('scope', 'platform_shared').maybeSingle()
  if (shared.error) throw shared.error
  return shared.data?.company_id === null && shared.data.scope === 'platform_shared' ? shared.data : null
}

// Controlled route-profile configuration errors from the runtime lookup
// (inactive/ambiguous profile); every other error keeps propagating.
function routeProfileConfigErrorCode(error: unknown, boundAck: boolean): string | null {
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : null
  if (boundAck) {
    if (code === 'PGRST116') return 'ediel_route_profile_ambiguous'
    if (error instanceof Error && ['ediel_ack_route_profile_basis_required', 'ediel_ack_route_profile_required',
      'ediel_ack_route_profile_scope_mismatch', 'ediel_original_mailbox_smtp_custody_required'].includes(error.message)) return error.message
  }
  return code === 'ediel_route_profile_inactive' || code === 'ediel_route_profile_ambiguous' ? code : null
}

export async function evaluateEdielRouteContract(message: EdielMessageRow): Promise<EdielRouteContract> {
  if (message.direction !== 'outbound') {
    return { ok: true, blocker: null, fingerprint: null, routeId: null, receiverEdielId: null, receiverSubaddress: null, receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: ['not_outbound'] }
  }

  const routeId = clean(message.communication_route_id)
  if (!routeId) return { ok: false, blocker: 'route_profile_missing', fingerprint: null, routeId: null, receiverEdielId: null, receiverSubaddress: null, receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: [] }
  const boundAck = isBoundEdielAck(message)
  let runtime: EdielRouteRuntimeRow | null
  try {
    runtime = boundAck
      ? (await resolveQueuedEdielAckRoute(message)).runtime
      : await getEdielRouteRuntimeByCommunicationRouteId(routeId, { companyId: message.company_id ?? null })
  } catch (error) {
    const blocker = routeProfileConfigErrorCode(error, boundAck)
    if (!blocker) throw error
    return { ok: false, blocker, fingerprint: null, routeId, receiverEdielId: null, receiverSubaddress: null, receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: [] }
  }
  if (!runtime || runtime.is_enabled !== true || runtime.communication_route_active !== true) {
    return { ok: false, blocker: 'route_not_active', fingerprint: null, routeId, receiverEdielId: null, receiverSubaddress: null, receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: [] }
  }
  if (runtime.environment !== message.environment) {
    return { ok: false, blocker: 'route_environment_mismatch', fingerprint: null, routeId, receiverEdielId: null, receiverSubaddress: null, receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: [] }
  }

  const receiverEdielId = clean(runtime.receiver_ediel_id)
  const receiverSubaddress = effectiveRuntimeSubaddress(runtime)
  if (!receiverEdielId) return { ok: false, blocker: 'route_receiver_ediel_id_missing', fingerprint: null, routeId, receiverEdielId, receiverSubaddress, receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: [] }
  if (clean(message.receiver_ediel_id) && !same(message.receiver_ediel_id, receiverEdielId)) {
    return { ok: false, blocker: 'route_receiver_ediel_id_mismatch', fingerprint: null, routeId, receiverEdielId, receiverSubaddress, receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: [] }
  }
  if (!boundAck && !await activeSenderMatches(message, runtime)) {
    return { ok: false, blocker: 'route_sender_subaddress_mismatch', fingerprint: null, routeId, receiverEdielId, receiverSubaddress,
      receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: [] }
  }
  if (runtime.subaddress_required === true && !receiverSubaddress) {
    return { ok: false, blocker: 'route_receiver_subaddress_missing', fingerprint: null, routeId, receiverEdielId, receiverSubaddress, receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: [] }
  }
  if (clean(message.receiver_sub_address) && receiverSubaddress && !same(message.receiver_sub_address, receiverSubaddress)) {
    return { ok: false, blocker: 'route_receiver_subaddress_mismatch', fingerprint: null, routeId, receiverEdielId, receiverSubaddress, receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: [] }
  }
  if (clean(runtime.message_family) && !same(runtime.message_family, message.message_family)) {
    return { ok: false, blocker: 'route_message_family_mismatch', fingerprint: null, routeId, receiverEdielId, receiverSubaddress, receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: [] }
  }
  if (!boundAck && message.environment === 'production' && runtime.grid_owner_id && upper(message.message_family) === 'PRODAT' &&
      ['Z01','Z03'].includes(upper(message.message_code) ?? '') &&
      runtime.route_scope !== routeScopeForProcess({ messageFamily: 'PRODAT', messageCode: message.message_code })) {
    return { ok: false, blocker: 'route_message_code_mismatch', fingerprint: null, routeId, receiverEdielId, receiverSubaddress, receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: [] }
  }
  if (clean(runtime.business_code) && !same(runtime.business_code, message.message_code)
    && !(boundAck && matchesAckBusinessCode(message.message_family, message.message_code, runtime.business_code))) {
    return { ok: false, blocker: 'route_message_code_mismatch', fingerprint: null, routeId, receiverEdielId, receiverSubaddress, receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: [] }
  }

  // Queued routing evidence must bind the actual SMTP destination, not just
  // the logical Ediel actor and certificate. Never silently retarget an older
  // attempt after a route edit; it requires a new reviewed routing decision.
  const receiverEmail = clean(runtime.target_email)
  if (!receiverEmail) {
    return { ok: false, blocker: 'route_receiver_email_missing', fingerprint: null, routeId, receiverEdielId, receiverSubaddress, receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: [] }
  }
  if (!clean(message.receiver_email)) {
    return { ok: false, blocker: 'message_receiver_email_missing', fingerprint: null, routeId, receiverEdielId, receiverSubaddress, receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: [] }
  }
  if (!same(message.receiver_email, receiverEmail)) {
    return { ok: false, blocker: 'route_receiver_email_mismatch', fingerprint: null, routeId, receiverEdielId, receiverSubaddress, receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: [] }
  }

  const requestType = requestTypeFor(message)
  const expectedReference = expectedApplicationReference(requestType)
  if (expectedReference && clean(message.application_reference) && !same(message.application_reference, expectedReference)) {
    return { ok: false, blocker: 'route_application_reference_mismatch', fingerprint: null, routeId, receiverEdielId, receiverSubaddress, receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: [] }
  }
  if (expectedReference && clean(runtime.application_reference) && !same(runtime.application_reference, expectedReference)) {
    return { ok: false, blocker: 'route_runtime_application_reference_mismatch', fingerprint: null, routeId, receiverEdielId, receiverSubaddress, receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: [] }
  }

  const transport = evaluateProductionTransportSecurity({ runtime, messageFamily: receiptTransportFamily(message) })
  const agreement = gridOwnerUtiltsRoute(runtime, receiptTransportFamily(message))
    ? gridOwnerUtiltsProtection(runtime, runtime.grid_owner_id)?.reference : null
  const certId = clean(runtime.receiver_certificate_id) ?? clean(runtime.certificate_id)
  let plaintext = false
  const otherFailure = transport.issues.find((issue) => issue.severity === 'error' && (certId || issue.key !== 'certificate_missing'))
  if (!certId && !otherFailure && certificateRequired(runtime, message)) {
    const decision = await certificatePlaintext(message, runtime, null)
    const blocker = decision === 'directory_unavailable' ? 'receiver_certificate_directory_unavailable' : decision === 'revoked' ? 'receiver_certificate_status_revoked' : null
    if (blocker) return { ok: false, blocker, fingerprint: null, routeId, receiverEdielId, receiverSubaddress, receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: [] }
    plaintext = decision === 'plaintext'
  }
  const transportFailure = plaintext ? undefined : transport.issues.find((issue) => issue.severity === 'error')
  if (transportFailure) return { ok: false, blocker: transportFailure.key, fingerprint: null, routeId, receiverEdielId, receiverSubaddress, receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: transport.issues.map((issue) => issue.key) }

  let certificateFingerprint: string | null = null
  const certificateEnvironment = recipientCertificateEnvironment(message, runtime)
  if (!certificateEnvironment) {
    return { ok:false, blocker:'route_certificate_environment_unresolved', fingerprint:null, routeId,
      receiverEdielId, receiverSubaddress, receiverEmail:null, certificateId:null, certificateFingerprint:null, checks:[] }
  }
  if (!plaintext && certificateRequired(runtime, message)) {
    if (!certId) return { ok: false, blocker: 'receiver_certificate_missing', fingerprint: null, routeId, receiverEdielId, receiverSubaddress, receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: [] }
    const cert = await loadCertificate(certId, clean(message.company_id))
    if (!cert) return { ok: false, blocker: 'receiver_certificate_not_found', fingerprint: null, routeId, receiverEdielId, receiverSubaddress, receiverEmail: null, certificateId: certId, certificateFingerprint: null, checks: [] }
    const certificateBlocker = certificateUsable(cert, message, runtime, certificateEnvironment)
    const held = certificateBlocker !== null &&
      (agreement != null || !(await anotherCertificateUsable(cert, message, runtime, certificateEnvironment)))
    if (held) plaintext = await certificatePlaintext(message, runtime, certId) === 'plaintext'
    if (held && !plaintext) return { ok: false, blocker: certificateBlocker, fingerprint: null, routeId, receiverEdielId, receiverSubaddress, receiverEmail: null, certificateId: certId, certificateFingerprint: null, checks: [] }
    certificateFingerprint = clean(cert.fingerprint_sha256) ?? clean(cert.certificate_fingerprint)
  }

  const fingerprint = [
    message.company_id ?? 'platform', routeId, message.environment, message.message_family, message.message_code,
    receiverEdielId, receiverSubaddress ?? '-', `smtp:${encodeURIComponent(receiverEmail.toLowerCase())}`, expectedReference ?? clean(runtime.application_reference) ?? '-', certId ?? '-', certificateFingerprint ?? '-',
    ...(agreement ? ['utilts-smime:' + agreement] : []),
  ].join('|')
  return { ok: true, blocker: null, fingerprint, routeId, receiverEdielId, receiverSubaddress, receiverEmail, certificateId: certId, certificateFingerprint, checks: ['route', 'environment', 'receiver', 'subaddress', 'smtp_destination', 'message', 'application_reference', 'transport', 'certificate'], ...(plaintext ? { certificatePlaintext: true as const } : {}) }
}
