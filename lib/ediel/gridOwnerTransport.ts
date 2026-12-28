import { UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES as references } from '@/lib/ediel/rulebook/operationalGuideProjection'
import type { EdielRouteRuntimeRow } from '@/lib/ediel/config'
import type { EdielMessageRow, EdielRouteProfileRow } from '@/lib/ediel/types'

// Svenska kraftnät, Generella tekniska regler 24.A rev 7, §3.1 and A.2.
// Standard grid-owner exchange without a bilateral S/MIME agreement.
// This is not an exception to the PRODAT certificate policy.
type Route = Partial<EdielRouteRuntimeRow>
type Profile = Partial<Pick<EdielRouteProfileRow,
  'environment' | 'message_family' | 'message_standard' | 'payload_format' | 'tls_required' |
  'transport_security_mode' | 'encryption_mode' | 'signing_mode' | 'certificate_required' |
  'receiver_certificate_id' | 'certificate_id' | 'allow_unencrypted_production' | 'is_enabled' |
  'default_test_flag' | 'security_policy_status' | 'receiver_subaddress' | 'receiver_sub_address' |
  'receiver_message_subaddress' | 'sender_subaddress' | 'sender_sub_address' | 'subaddress_required' |
  'own_subaddress' | 'counterparty_subaddress' | 'own_ediel_id' | 'sender_ediel_id' |
  'counterparty_ediel_id' | 'receiver_ediel_id'>>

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

function tlsProfile(profile: Profile): boolean {
  return profile.environment === 'production' && profile.message_family === 'UTILTS'
    && profile.message_standard === 'edifact' && profile.payload_format === 'edifact'
    && profile.tls_required === true && profile.transport_security_mode === 'unencrypted'
    && profile.encryption_mode === 'none' && (profile.signing_mode ?? 'none') === 'none'
    && profile.certificate_required === false && profile.receiver_certificate_id == null
    && profile.certificate_id == null && profile.allow_unencrypted_production !== true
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
  return gridOwnerUtiltsRoute(route, route.message_family) && tlsProfile(route)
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
  route: Route, profile: EdielRouteProfileRow, message: EdielMessageRow, sender: Sender,
): boolean {
  return gridOwnerUtiltsTlsAllowed(route) && tlsProfile(profile)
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
