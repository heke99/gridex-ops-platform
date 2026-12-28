import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES as references } from '@/lib/ediel/rulebook/operationalGuideProjection'
import type { EdielRouteRuntimeRow } from '@/lib/ediel/config'
import type { EdielMessageRow, EdielRouteProfileRow } from '@/lib/ediel/types'

// Svenska kraftnät, Generella tekniska regler 24.A rev 7, §3.1 and A.2.
// TLS is mandatory. An explicit agreement adds S/MIME for this E73 pair.
// This is not an exception to the PRODAT certificate policy.
type Route = Partial<EdielRouteRuntimeRow>
type Profile = Partial<Pick<EdielRouteProfileRow,
  'environment' | 'message_family' | 'message_standard' | 'payload_format' | 'tls_required' |
  'transport_security_mode' | 'encryption_mode' | 'signing_mode' | 'certificate_required' |
  'receiver_certificate_id' | 'certificate_id' | 'allow_unencrypted_production' | 'is_enabled' |
  'default_test_flag' | 'security_policy_status' | 'receiver_subaddress' | 'receiver_sub_address' |
  'receiver_message_subaddress' | 'sender_subaddress' | 'sender_sub_address' | 'subaddress_required' |
  'own_subaddress' | 'counterparty_subaddress' | 'own_ediel_id' | 'sender_ediel_id' |
  'counterparty_ediel_id' | 'receiver_ediel_id' | 'company_id'>> & { metadata?: unknown }

type Sender = {
  companyId: string
  legal: string
  transport: string
  legalActorId: string
  transportActorId: string
  transportRelationId: string | null
}

function present(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

// Use the registered references within the narrower E73 business scope.
// As in selectE73ApplicationReference, DGI requests E66 only with T.
// A generic profile leaves the reference to the checked request.
const requestReferences = new Set([...references.E66, ...references.S02]
  .filter(reference => reference.split('-')[1] === 'DDQ' || reference === '23-DGI-E66-T'))

export function gridOwnerE73Reference(value: unknown): boolean {
  return present(value) && requestReferences.has(value)
}

export function gridOwnerUtiltsRoute(route: Route, family: string | null | undefined): boolean {
  return route.environment === 'production' && family === 'UTILTS' && present(route.grid_owner_id)
}

export function gridOwnerReceiptTlsAllowed(profile: Profile): boolean {
  return profile.encryption_mode === 'none' && profile.tls_required === true
    && (profile.transport_security_mode == null || profile.transport_security_mode === 'unencrypted')
    && (profile.signing_mode ?? 'none') === 'none' && profile.certificate_required !== true
    && profile.receiver_certificate_id == null && profile.certificate_id == null
}

const agreementKey = 'bilateral_utilts_smime'
const normalKey = (name: string) => name.replaceAll('_', '').toLowerCase()

// The metering capability and the public registry do not confer an agreement.
// Use only the saved company profile. Malformed declarations must hold the
// route, including when a stale TLS-only setting would otherwise be valid.
export function gridOwnerUtiltsProtection(profile: Partial<Record<keyof Profile, unknown>>, ownerId: unknown) {
  const saved = profile.metadata ?? {}
  if (!present(ownerId) || !present(profile.company_id) || profile.tls_required !== true ||
      typeof saved !== 'object' || Array.isArray(saved) || profile.allow_unencrypted_production === true) return null
  const agreed = Object.hasOwn(saved, agreementKey)
  const certificate = profile.receiver_certificate_id
  const mode = agreed ? 'smime' : 'none'
  const security = agreed ? 'required_encrypted' : 'unencrypted'
  if (profile.encryption_mode !== mode || profile.transport_security_mode !== security ||
      profile.certificate_required !== agreed || (profile.signing_mode ?? 'none') !== 'none') return null

  // Keep the historical metadata spellings from overriding the actual columns.
  const expected = new Map<string, unknown>([
    ['tlsrequired', true], ['bilateralsmimeexception', false], ['allownonprodatsmime', false],
    ['encryptionmode', mode], ['signingmode', 'none'], ['transportsecuritymode', security],
    ['certificaterequired', agreed], ['requirescertificate', agreed],
    ['receivercertificateid', certificate ?? null], ['certificateid', certificate ?? null],
  ])
  for (const [key, value] of Object.entries(saved)) {
    const field = normalKey(key)
    if ((field === 'bilateralutiltssmime' && key !== agreementKey) ||
      (expected.has(field) && expected.get(field) !== value)) return null
  }
  if (!agreed) {
    return certificate == null && profile.certificate_id == null
      ? { mode: 'none', certificateId: null, reference: null, mime: 'ediel-singlepart-base64' } as const : null
  }
  const value = (saved as Record<string, unknown>)[agreementKey]
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 5 ||
    !UUID_PATTERN.test(profile.company_id) || !UUID_PATTERN.test(ownerId) ||
    !present(certificate) || !UUID_PATTERN.test(certificate) || profile.certificate_id !== certificate ||
    profile.signing_mode !== 'none' || profile.allow_unencrypted_production !== false ||
    !present(profile.sender_ediel_id) || !/^\d{5}$/.test(profile.sender_ediel_id) ||
    !present(profile.receiver_ediel_id) || !/^\d{5}$/.test(profile.receiver_ediel_id) ||
    profile.sender_ediel_id === profile.receiver_ediel_id) return null
  const contract = value as Record<string, unknown>
  const reference = contract.agreement_reference
  if (contract.company_id !== profile.company_id || contract.grid_owner_id !== ownerId ||
    contract.sender_ediel_id !== profile.sender_ediel_id || contract.receiver_ediel_id !== profile.receiver_ediel_id ||
    !present(reference) || reference.trim() !== reference || !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$/.test(reference)) return null
  return { mode: 'smime', certificateId: certificate, reference, mime: 'ediel-smime-enveloped' } as const
}

function tlsProfile(profile: Profile, ownerId: unknown): boolean {
  return profile.environment === 'production' && profile.message_family === 'UTILTS'
    && profile.message_standard === 'edifact' && profile.payload_format === 'edifact'
    && !!gridOwnerUtiltsProtection(profile, ownerId)
    && profile.is_enabled === true && profile.default_test_flag === 0
    && profile.security_policy_status === 'approved'
    && !present(profile.receiver_subaddress) && !present(profile.receiver_sub_address)
    && !present(profile.receiver_message_subaddress) && !present(profile.sender_subaddress)
    && !present(profile.sender_sub_address) && profile.subaddress_required !== true
    && !present(profile.own_subaddress) && !present(profile.counterparty_subaddress)
    && (profile.own_ediel_id == null || profile.own_ediel_id === profile.sender_ediel_id)
    && (profile.counterparty_ediel_id == null || profile.counterparty_ediel_id === profile.receiver_ediel_id)
}

/** The runtime view joins the saved profile and communication route. A
 * missing route, conflicting mode or certificate reference cannot select TLS
 * by default. Approval, source and business rights are also checked in SQL. */
export function gridOwnerUtiltsTlsAllowed(route: Route): boolean {
  return gridOwnerUtiltsRoute(route, route.message_family) && tlsProfile(route, route.grid_owner_id)
    && present(route.company_id) && present(route.route_profile_id) && present(route.communication_route_id)
    && route.communication_route_active === true && route.route_type === 'ediel_partner'
    && route.route_scope === 'meter_values' && route.target_system === 'production_ediel'
    && (route.business_code == null || route.business_code === 'E73')
    && (route.application_reference === null || gridOwnerE73Reference(route.application_reference))
    && present(route.target_email) && present(route.receiver_ediel_id) && present(route.sender_ediel_id)
    && route.sender_ediel_id !== route.receiver_ediel_id
    && (route.endpoint == null || route.endpoint === route.target_email)
}

// The registered sender is the legal party. The interchange can instead
// name its authorised agent. Resolve that mandate from the tenant registry.
function senderMatches(route: Route, message: EdielMessageRow, sender: Sender): boolean {
  if (sender.companyId !== route.company_id || sender.legal !== route.sender_ediel_id ||
    sender.transport !== message.sender_ediel_id || !present(sender.transport) ||
    !present(sender.legalActorId) || !present(sender.transportActorId)) return false
  if (sender.transportRelationId === null) {
    return sender.legal === sender.transport && sender.legalActorId === sender.transportActorId
  }
  return present(sender.transportRelationId) && sender.legal !== sender.transport &&
    sender.legalActorId !== sender.transportActorId
}

/** Compare the message with both reads. Never infer the recipient or company
 * from the sender's shared mailbox. */
export function gridOwnerUtiltsMatches(
  route: Route, profile: EdielRouteProfileRow & { valid_from?: string | null; valid_to?: string | null },
  message: EdielMessageRow, sender: Sender,
): boolean {
  const actual = gridOwnerUtiltsProtection(profile, route.grid_owner_id)
  const current = gridOwnerUtiltsProtection(route, route.grid_owner_id)
  return !!actual && !!current && current.mode === actual.mode && actual.certificateId === current.certificateId
    && actual.reference === current.reference && gridOwnerUtiltsTlsAllowed(route) && tlsProfile(profile, route.grid_owner_id)
    && (profile.valid_from == null || Date.parse(profile.valid_from) <= Date.now())
    && (profile.valid_to == null || Date.parse(profile.valid_to) > Date.now())
    && profile.is_active === true && profile.transport_type === 'smtp'
    && 'production_mode' in profile && profile.production_mode === 'live'
    && 'is_production_ready' in profile && profile.is_production_ready === true
    && 'receiver_email' in profile && profile.receiver_email === route.target_email
    && profile.company_id === route.company_id && profile.id === route.route_profile_id
    && profile.communication_route_id === route.communication_route_id
    && profile.sender_ediel_id === route.sender_ediel_id && profile.receiver_ediel_id === route.receiver_ediel_id
    && profile.smtp_to === route.target_email && profile.application_reference === route.application_reference
    && message.direction === 'outbound' && message.environment === 'production' && message.test_flag === 0
    && message.message_family === 'UTILTS' && message.message_standard === 'edifact'
    && message.message_code === 'E73'
    && message.company_id === route.company_id && message.grid_owner_id === route.grid_owner_id
    && message.communication_route_id === route.communication_route_id
    && message.route_profile_id === route.route_profile_id
    && route.endpoint === route.target_email && sender.transport !== route.receiver_ediel_id
    && senderMatches(route, message, sender) && message.receiver_ediel_id === route.receiver_ediel_id
    && (message.unb_sender_id == null || message.unb_sender_id === message.sender_ediel_id)
    && (message.unb_receiver_id == null || message.unb_receiver_id === message.receiver_ediel_id)
    && !present(message.unb_sender_subaddress) && !present(message.unb_receiver_subaddress)
    && !present(message.sender_sub_address) && !present(message.receiver_sub_address) && message.receiver_email === route.target_email
    && gridOwnerE73Reference(message.application_reference)
    && (route.application_reference === null || message.application_reference === route.application_reference)
    && [profile.message_code, profile.business_code, route.business_code]
      .every(code => code == null || code === message.message_code)
}
