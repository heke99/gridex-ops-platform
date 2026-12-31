'use server'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { requireOperationalCompanyId } from '@/lib/tenant/scope'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'
import { getEdielRouteProfileByCommunicationRouteId } from '@/lib/ediel/db'
import { communicationRouteWriteConditions, saveCommunicationRoute } from '@/lib/cis/db'
import { resolveCanonicalActorContext } from '@/lib/ediel/core/actorRegistry'
import { buildDefaultApplicationReference } from '@/lib/ediel/config'
import { gridOwnerE73Reference, gridOwnerReceiptTlsAllowed, gridOwnerUtiltsProtection } from '@/lib/ediel/gridOwnerTransport'
import { invalidateEdielAgtReadiness } from '@/lib/ediel/testing/retestInvalidation'
import type {
  EdielEncryptionMode,
  EdielPayloadFormat,
  EdielRouteProfileAckMode,
  EdielTransportSecurityMode,
} from '@/lib/ediel/types'
import { normalizeTransportSecurityMode } from '@/lib/ediel/partyRegistry'

function stringValue(formData: FormData, key: string): string | null {
  const value = formData.get(key)
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function intValue(formData: FormData, key: string): number | null {
  const raw = stringValue(formData, key)
  if (!raw) return null
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? parsed : null
}

function boolValue(formData: FormData, key: string): boolean {
  const raw = formData.get(key)
  if (typeof raw !== 'string') return false
  const normalized = raw.trim().toLowerCase()
  return normalized === 'true' || normalized === 'on' || normalized === '1'
}

function normalizeMessageStandard(
  value: string | null
): 'edifact' | 'xml' | 'ai_list' {
  return value === 'xml' || value === 'ai_list' ? value : 'edifact'
}

function normalizeAckMode(value: string | null): EdielRouteProfileAckMode {
  return value === 'none' ||
    value === 'contrl_only' ||
    value === 'contrl_and_aperak'
    ? value
    : 'default'
}

function normalizePayloadFormat(value: string | null): EdielPayloadFormat {
  return value === 'xml' || value === 'raw' ? value : 'edifact'
}

function normalizeEncryptionMode(value: string | null): EdielEncryptionMode | null {
  return value === 'none' || value === 'smime' || value === 'pgp' ? value : null
}

function coalesceString(...values: Array<string | null | undefined>): string | null {
  for (const value of values) {
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim()
    }
  }
  return null
}

function revalidateEdielPaths(customerId?: string | null, routeId?: string | null) {
  revalidatePath('/admin/ediel')
  revalidatePath('/admin/ediel/routes')
  revalidatePath('/admin/ediel/settings')
  revalidatePath('/admin/ediel/control-tower')
  revalidatePath('/admin/outbound')
  revalidatePath('/admin/integrations/routes')

  if (customerId) {
    revalidatePath(`/admin/customers/${customerId}`)
  }

  if (routeId) {
    revalidatePath('/admin/ediel/routes')
  }
}

async function getActorContext() {
  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    throw new Error('Unauthorized')
  }

  const companyId = await requireOperationalCompanyId(user.id)

  await requireCompanyOperationalForWrites(companyId)

  return {
    supabase,
    userId: user.id,
    companyId,
  }
}


async function assertCommunicationRouteBelongsToCompany(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  routeId: string,
  companyId: string
) {
  const { data, error } = await supabase
    .from('communication_routes')
    .select('id,company_id,grid_owner_id,market_party_role,route_group,environment_type,route_type,target_system,route_scope,is_active,target_email,endpoint,counterparty_ediel_id,auth_config,updated_at')
    .eq('company_id', companyId)
    .eq('id', routeId)
    .maybeSingle()

  if (error) throw error
  if (!data || data.company_id !== companyId) {
    throw new Error('Route saknas eller tillhör ett annat bolag.')
  }
  return data
}

// Registrerade kvittenser öppnas och ändras genom den ordinarie prövningen.
// Referensen hämtas från det meddelande som kvitteras.
function protectRegisteredReceipt(
  route: Awaited<ReturnType<typeof assertCommunicationRouteBelongsToCompany>>,
  profile: Awaited<ReturnType<typeof getEdielRouteProfileByCommunicationRouteId>>,
  requested = false
) {
  const production = route?.environment_type === 'production' || route?.target_system === 'production_ediel' || profile?.environment === 'production'
  const receipt = route?.route_scope === 'ediel_ack' || profile?.message_family === 'EDIEL_ACK'
    || profile?.metadata?.materialized_from === 'ediel_reply_routes'
  if (!requested && !(production && receipt)) return
  if (profile && !gridOwnerReceiptTlsAllowed(profile)) throw new Error('Vägen kräver TLS utan S/MIME. Kontrollera kvittensprofilen.')
  throw new Error('Använd den ordinarie prövningen av registrerade kvittensvägar.')
}

async function getActorDefaults(environment: 'test' | 'production', companyId: string | null | undefined, messageFamily: string | null) {
  try {
    return await resolveCanonicalActorContext(environment, companyId, null, messageFamily?.toUpperCase() === 'UTILTS' ? 'UTILTS' : 'PRODAT')
  } catch {
    return null
  }
}

// En sparad kanal pekar på källan. Den räcker inte ensam som bevis
// för att mottagaren tillåter en tom underadress.
async function verifiedUtiltsReceiverMetadata(input: {
  config: unknown
  receiver: string
  address: string
  application: string | null
}) {
  const config = input.config as Record<string, unknown> | null
  const routeId = config?.platform_actor_route_id
  if (typeof routeId !== 'string' || !routeId) return null
  const { requireElRegistryRouteSource } = await import('@/lib/actor-registry/registryMarketSource')
  const { getPlatformActorRoute } = await import('@/lib/ediel/routeMaterializer')
  const source = await requireElRegistryRouteSource(routeId)
  const entry = await getPlatformActorRoute(routeId)
  const wire = source.wire
  const meta = entry?.metadata
  const confirmed = meta?.subaddress_status === 'not_required_confirmed'
    || (meta?.subaddress_status == null && meta?.blank_subaddress_requires_review === false)
  if (source.actorId !== config?.platform_market_actor_id || !source.roles.includes('grid_owner') || source.legalEdielId !== input.receiver
    || wire.interchangePartyId !== input.receiver || wire.family !== 'UTILTS' || wire.environment !== 'production'
    || wire.transport.toLowerCase() !== 'smtp' || wire.address !== input.address || wire.subaddress
    || (wire.applicationReference != null && wire.applicationReference !== input.application)
    || !entry?.is_verified || entry.status !== 'active' || !entry.auto_send_allowed || entry.actor_id !== source.actorId
    || entry.party_id !== input.receiver || entry.interchange_party_id !== input.receiver || entry.communication_address !== input.address
    || entry.message_family !== wire.family || entry.environment !== wire.environment || entry.application_reference !== wire.applicationReference
    || entry.communication_type?.toLowerCase() !== 'smtp' || entry.subaddress || !confirmed
    || [meta?.blank_subaddress_requires_review, config?.blank_subaddress_requires_review, meta?.sourceTargetConflict,
      meta?.representation_requires_mandate].some(value => value != null && value !== false && value !== 'false')) {
    throw new Error('Nätägarens UTILTS-adress och tomma underadress måste vara verifierade i EL-registret.')
  }
  return { platform_actor_route_id: routeId, platform_market_actor_id: source.actorId, receiver_subaddress_status: 'not_required_confirmed' }
}

async function upsertEdielRouteProfileLocal(input: {
  actorUserId: string
  companyId: string
  communicationRouteId: string
  isEnabled: boolean
  managedDisableRef?: string | null
  messageFamily?: string | null
  businessCode?: string | null
  senderEdielId: string | null
  senderName: string | null
  senderSubAddress: string | null
  receiverEdielId: string | null
  receiverName: string | null
  receiverSubAddress: string | null
  receiverMessageSubAddress: string | null
  subaddressRequired: boolean
  applicationReference: string | null
  defaultMessageVersion: string | null
  defaultTestFlag: 0 | 1
  defaultTimezone: number | null
  environment: 'test' | 'production'
  environmentType: 'tgt_test' | 'agt_test' | 'bilateral_test' | 'production'
  messageStandard: 'edifact' | 'xml' | 'ai_list'
  ackMode: EdielRouteProfileAckMode
  smtpHost: string | null
  smtpPort: number | null
  imapHost: string | null
  imapPort: number | null
  mailbox: string | null
  utiltsAgreement?: boolean
  utiltsAgreementReference?: string | null
  encryptionMode: EdielEncryptionMode | null
  signingMode: string | null
  certificateId: string | null
  receiverCertificateId?: string | null
  transportSecurityMode?: EdielTransportSecurityMode | string | null
  certificateRequired?: boolean
  allowUnencryptedProduction: boolean
  allowUnencryptedProductionExpiresAt: string | null
  allowUnencryptedProductionReason: string | null
  payloadFormat: EdielPayloadFormat
  notes: string | null
}) {
  const supabase = await createSupabaseServerClient()
  const existing = await getEdielRouteProfileByCommunicationRouteId(input.communicationRouteId, { companyId: input.companyId })
  const requestedMessageFamily = coalesceString(input.messageFamily, existing?.message_family ?? null)
  // UTILTS har en egen avsändarsubadress. Den för PRODAT får inte fyllas i på en rutt för UTILTS.
  const actorDefaults = await getActorDefaults(input.environment, input.companyId, requestedMessageFamily)

  if (input.allowUnencryptedProduction) {
    if (!input.allowUnencryptedProductionExpiresAt || !input.allowUnencryptedProductionReason) {
      throw new Error('Okrypterad produktion kräver både utgångstid och orsak.')
    }
    const expiresAt = new Date(input.allowUnencryptedProductionExpiresAt)
    if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
      throw new Error('Override för okrypterad produktion måste ha en framtida utgångstid.')
    }
  }

  const businessCode = coalesceString(input.businessCode, existing?.business_code ?? null)
  const family = requestedMessageFamily?.toUpperCase()
  const code = coalesceString(businessCode, existing?.message_code)?.toUpperCase()
  const business = input.environment === 'production' && family === 'UTILTS' && code !== 'ERR'
  const existingBusiness = existing?.environment === 'production' && existing.message_family === 'UTILTS'
    && coalesceString(existing.business_code, existing.message_code)?.toUpperCase() !== 'ERR'
  const production = input.environment === 'production' || input.environmentType === 'production' || existing?.environment === 'production'
  const route = await assertCommunicationRouteBelongsToCompany(supabase, input.communicationRouteId, input.companyId)
  const ownerChannel = !!route && (route.grid_owner_id != null || route.market_party_role === 'grid_owner' || route.route_group === 'grid_owner')
  const gridOwner = ownerChannel && (business || existingBusiness)
  const receiptFamily = family === 'EDIEL_ACK' || family === 'CONTRL' || family === 'APERAK' || family === 'UTILTS_ERR'
    || (family === 'UTILTS' && code === 'ERR')
  const receipt = production && (route?.route_scope === 'ediel_ack' || family === 'EDIEL_ACK' || existing?.message_family === 'EDIEL_ACK'
    || (ownerChannel && receiptFamily))
  const agreed = input.utiltsAgreement === true
  const reference = input.utiltsAgreementReference
  if (agreed !== !!reference || (agreed && (!gridOwner || receipt || !business
    || input.encryptionMode !== 'smime' || input.transportSecurityMode !== 'required_encrypted'
    || !input.certificateRequired || !input.receiverCertificateId
    || (input.certificateId && input.certificateId !== input.receiverCertificateId)
    || input.signingMode !== 'none' || input.allowUnencryptedProduction))) {
    throw new Error('Bekräfta nätägarens S/MIME-avtal med avtalsreferens och rätt mottagarcertifikat.')
  }
  const encryptedUtilts = business && (!gridOwner || agreed)
  const current = existing as (typeof existing & { route_version: number; is_production_ready?: boolean; actor_setting_id?: string; receiver_email?: string; production_mode: string; is_test_route?: boolean; transport_profile_id?: string }) | null
  if (current?.metadata?.quarantineReason && current.environment === 'production' && current.message_family === 'UTILTS') throw new Error('Öppna spärrade vägar genom den ordinarie kontrollen.')
  const knownSecurityState = current?.security_policy_status === 'not_checked' || current?.security_policy_status === 'approved'
    || (!gridOwner && receipt && current?.security_policy_status === 'test_unencrypted_allowed')
  const previous = current?.metadata ?? {}
  if (agreed && (!current || current.is_enabled !== true || !input.isEnabled || current.is_production_ready !== false
    || 'preparedForApproval' in previous || !previous.platform_actor_route_id
    || !(current.actor_setting_id || previous.sender_settings_id))) {
    throw new Error('Förbered först nätägarens stängda UTILTS-profil med avsändare och verifierad registerkoppling.')
  }
  const hasAgreement = Object.keys(previous).some(k => k.replaceAll('_', '').toLowerCase() === 'bilateralutiltssmime')
  if (hasAgreement && (!agreed || !current || gridOwnerUtiltsProtection(current, route.grid_owner_id)?.reference !== reference)) {
    throw new Error('Ett befintligt S/MIME-avtal får inte tas bort eller byta motpart här.')
  }
  if (agreed && current && (!knownSecurityState || current.transport_profile_id || current.tls_required !== true
    || current.allow_unencrypted_production || (!hasAgreement && (current.certificate_required !== false
      || current.certificate_id || current.receiver_certificate_id || current.encryption_mode !== 'none'
      || (current.signing_mode ?? 'none') !== 'none' || (current.transport_security_mode ?? 'unencrypted') !== 'unencrypted')))) {
    throw new Error('Pröva den befintliga profilen innan S/MIME-avtalet registreras.')
  }
  if (!agreed && (gridOwner || receipt) && (input.allowUnencryptedProduction || input.certificateRequired || input.receiverCertificateId || input.certificateId
    || [input.encryptionMode, input.signingMode, existing?.encryption_mode, existing?.signing_mode].some(value => value != null && value !== 'none')
    || [input.transportSecurityMode, existing?.transport_security_mode].some(value => value != null && normalizeTransportSecurityMode(value) !== 'unencrypted')
    || (current && (current.tls_required !== true || current.certificate_required !== false || current.certificate_id || current.receiver_certificate_id
      || current.transport_profile_id || current.allow_unencrypted_production || !knownSecurityState)))) {
    throw new Error('Vägen kräver TLS utan S/MIME. Kontrollera befintligt avtal och säkerhetsinställningar.')
  }
  protectRegisteredReceipt(route, existing, production && family === 'EDIEL_ACK')
  if (receipt && family && !receiptFamily) throw new Error('En kvittensväg kan bara användas för kvittenser.')
  const legalSender = coalesceString(actorDefaults?.legalActorEdielId)
  // Detta förbereder en profil. Godkännandet prövar nätägaren och adressen mot EL-registret.
  if (gridOwner && route) {
    if (!legalSender || !/^\d{5}$/.test(legalSender) || [input.senderEdielId, existing?.sender_ediel_id, existing?.own_ediel_id]
      .some(id => id != null && id !== legalSender)) {
      throw new Error('Nätägarens UTILTS-profil kräver bolagets eget Ediel-id.')
    }
    if (!business || !route.grid_owner_id || route.market_party_role !== 'grid_owner' || route.route_group !== 'grid_owner'
      || route.environment_type !== 'production' || route.route_type !== 'ediel_partner' || route.target_system !== 'production_ediel'
      || route.route_scope !== 'meter_values' || !route.is_active || !route.target_email || route.endpoint !== route.target_email
      || !route.counterparty_ediel_id || route.counterparty_ediel_id !== coalesceString(input.receiverEdielId, existing?.receiver_ediel_id)
      || (existing && [existing.receiver_ediel_id, existing.counterparty_ediel_id].some(value => value != null && value !== route.counterparty_ediel_id))
      || [current?.receiver_email, current?.smtp_to].some(value => value != null && value !== route.target_email)) {
      throw new Error('Nätägarens UTILTS-väg måste stämma med mottagaren och adressen.')
    }
    if (input.environmentType !== 'production' || input.defaultTestFlag !== 0 || input.messageStandard !== 'edifact' || input.payloadFormat !== 'edifact'
      || [businessCode, current?.message_code].some(code => code != null && code !== 'E73')
      || input.subaddressRequired || coalesceString(input.senderSubAddress, input.receiverSubAddress, input.receiverMessageSubAddress,
        existing?.sender_sub_address, existing?.sender_subaddress, existing?.own_subaddress, existing?.receiver_sub_address,
        existing?.receiver_subaddress, existing?.counterparty_subaddress, existing?.receiver_message_subaddress)
      || (current && (current.company_id !== input.companyId || current.communication_route_id !== route.id || !Number.isInteger(current.route_version)
        || current.environment !== 'production' || current.is_test_route || current.message_family !== 'UTILTS'
        || current.transport_type !== 'smtp' || current.default_test_flag !== 0 || current.message_standard !== 'edifact' || current.payload_format !== 'edifact'
        || current.is_active !== true || (input.isEnabled && !current.is_enabled) || current.production_mode !== 'disabled' || current.subaddress_required))) {
      throw new Error('Pröva nätägarens UTILTS-väg på nytt innan den ändras.')
    }
  }
  const application = coalesceString(input.applicationReference, existing?.application_reference)
  if (gridOwner && application && !gridOwnerE73Reference(application)) throw new Error('Fel applikationsreferens för UTILTS.')
  const senderSubAddress = gridOwner ? null : coalesceString(
    input.senderSubAddress,
    existing?.sender_sub_address ?? null,
    actorDefaults?.senderSubAddress
  )
  if (encryptedUtilts && input.allowUnencryptedProduction) throw new Error('UTILTS i produktion krypteras alltid på den här vägen. Undantaget för okrypterad produktion går inte att använda.')
  const requestedSecurityMode = normalizeTransportSecurityMode(
    input.transportSecurityMode ??
    (input.environment === 'production' && (requestedMessageFamily ?? '').toUpperCase() === 'PRODAT'
      ? 'required_encrypted'
      : input.encryptionMode === 'smime'
        ? 'required_encrypted'
        : 'unencrypted')
  )
  const transportSecurityMode = encryptedUtilts && requestedSecurityMode === 'unencrypted' ? 'required_encrypted' : requestedSecurityMode

  const receiverMetadata = gridOwner && route?.counterparty_ediel_id && route.target_email && !current ? await verifiedUtiltsReceiverMetadata({
    config: route.auth_config, receiver: route.counterparty_ediel_id, address: route.target_email, application,
  }) : null
  const payload = {
    ...(receiverMetadata && { metadata: receiverMetadata }),
    ...(agreed && { metadata: {
      ...previous, ...receiverMetadata,
      bilateral_utilts_smime: {
        company_id: input.companyId, grid_owner_id: route.grid_owner_id,
        sender_ediel_id: legalSender, receiver_ediel_id: route.counterparty_ediel_id,
        agreement_reference: reference,
      },
    } }),
    company_id: input.companyId,
    communication_route_id: input.communicationRouteId,
    is_enabled: input.isEnabled,
    message_family: gridOwner ? 'UTILTS' : requestedMessageFamily,
    business_code: businessCode,
    sender_ediel_id: gridOwner ? legalSender : coalesceString(
      input.senderEdielId,
      existing?.sender_ediel_id ?? null,
      actorDefaults?.senderEdielId
    ),
    sender_name: coalesceString(
      input.senderName,
      existing?.sender_name ?? null,
      actorDefaults?.senderName
    ),
    sender_sub_address: senderSubAddress,
    receiver_ediel_id: coalesceString(input.receiverEdielId, existing?.receiver_ediel_id ?? null),
    receiver_name: coalesceString(input.receiverName, existing?.receiver_name ?? null),
    receiver_sub_address: coalesceString(
      input.receiverSubAddress,
      existing?.receiver_sub_address ?? null
    ),
    receiver_subaddress: coalesceString(
      input.receiverSubAddress,
      existing?.receiver_subaddress ?? null,
      existing?.receiver_sub_address ?? null
    ),
    receiver_message_subaddress: coalesceString(
      input.receiverMessageSubAddress,
      existing?.receiver_message_subaddress ?? null,
      input.receiverSubAddress,
      existing?.receiver_subaddress ?? null,
      existing?.receiver_sub_address ?? null
    ),
    subaddress_required: input.subaddressRequired,
    application_reference: gridOwner ? application : coalesceString(
      input.applicationReference,
      existing?.application_reference ?? null,
      actorDefaults?.defaultApplicationReference,
      buildDefaultApplicationReference({
        actorSubAddress: senderSubAddress,
        process: 'EDIEL',
      })
    ),
    default_message_version: coalesceString(
      input.defaultMessageVersion,
      existing?.default_message_version ?? null
    ),
    default_test_flag: input.defaultTestFlag ?? existing?.default_test_flag ?? actorDefaults?.testFlag ?? 1,
    default_timezone: input.defaultTimezone ?? existing?.default_timezone ?? actorDefaults?.timezone ?? 1,
    environment: input.environment,
    environment_type: input.environmentType,
    message_standard: input.messageStandard,
    ack_mode: input.ackMode,
    smtp_host: coalesceString(input.smtpHost, existing?.smtp_host ?? null),
    smtp_port: input.smtpPort ?? existing?.smtp_port ?? null,
    imap_host: coalesceString(input.imapHost, existing?.imap_host ?? null),
    imap_port: input.imapPort ?? existing?.imap_port ?? null,
    mailbox: coalesceString(input.mailbox, existing?.mailbox ?? null, actorDefaults?.mailbox),
    encryption_mode: encryptedUtilts ? 'smime' : gridOwner || receipt ? 'none' : input.encryptionMode ?? existing?.encryption_mode ?? null,
    transport_security_mode: transportSecurityMode,
    signing_mode: input.signingMode ?? existing?.signing_mode ?? 'none',
    certificate_id: input.receiverCertificateId ?? input.certificateId ?? existing?.receiver_certificate_id ?? existing?.certificate_id ?? null,
    receiver_certificate_id: input.receiverCertificateId ?? input.certificateId ?? existing?.receiver_certificate_id ?? existing?.certificate_id ?? null,
    certificate_required: encryptedUtilts || (
      input.certificateRequired ??
      (
        transportSecurityMode === 'required_encrypted' ||
        transportSecurityMode === 'encrypted' ||
        existing?.certificate_required === true
      )),
    allow_unencrypted_production: input.allowUnencryptedProduction,
    allow_unencrypted_production_expires_at: input.allowUnencryptedProduction
      ? input.allowUnencryptedProductionExpiresAt
      : null,
    allow_unencrypted_production_reason: input.allowUnencryptedProduction
      ? input.allowUnencryptedProductionReason
      : null,
    allow_unencrypted_production_granted_by: input.allowUnencryptedProduction
      ? input.actorUserId
      : null,
    ...((gridOwner || receipt) && { tls_required: true }),
    ...(gridOwner && route && {
      own_ediel_id: legalSender,
      transport_type: 'smtp',
      receiver_email: route.target_email,
      smtp_to: route.target_email,
      production_mode: 'disabled',
      is_production_ready: false,
    }),
    security_policy_status: gridOwner ? 'not_checked' : input.allowUnencryptedProduction
      ? 'emergency_override'
      : transportSecurityMode === 'needs_verification'
        ? 'needs_verification'
        : transportSecurityMode === 'unencrypted'
          ? 'test_unencrypted_allowed'
          : 'receiver_certificate_required',
    payload_format: input.payloadFormat,
    notes: coalesceString(input.notes, existing?.notes ?? null),
    updated_by: input.actorUserId,
    updated_at: new Date().toISOString(),
  }

  if (agreed && gridOwnerUtiltsProtection(payload, route.grid_owner_id)?.mode !== 'smime') {
    throw new Error('Ogiltigt S/MIME-avtal för nätägaren. Kontrollera parter, referens och certifikat.')
  }

  const managed = ownerChannel && current?.environment === 'production' && current.message_family === 'PRODAT' &&
    current.is_enabled && !!previous.platform_actor_route_id
  if (input.managedDisableRef || (!input.isEnabled && managed)) {
    if (!managed || !current || current.company_id !== input.companyId || current.communication_route_id !== input.communicationRouteId ||
        current.is_active !== true || !current.route_version || !Number.isSafeInteger(current.route_version) || current.route_version < 1 ||
        input.managedDisableRef !== [input.companyId, input.communicationRouteId, current.id, current.route_version].join(':')) {
      throw new Error('Profilen har ändrats. Ladda om sidan innan du fortsätter.')
    }
    if (!input.isEnabled) {
      if (input.environment !== current.environment || family !== current.message_family || input.allowUnencryptedProduction) {
        throw new Error('Stäng av profilen utan att ändra miljö, meddelandetyp eller krypteringskrav.')
      }
      // Avstängning får inte skriva tillbaka vydata som egna certifikat eller ändra kvittenskrav.
      const { data, error } = await supabase.from('ediel_route_profiles')
        .update({ is_enabled: false, updated_by: input.actorUserId, updated_at: payload.updated_at })
        .eq('company_id', input.companyId).eq('communication_route_id', input.communicationRouteId)
        .eq('id', current.id).eq('route_version', current.route_version).eq('is_enabled', true).eq('is_active', true)
        .eq('environment', 'production').eq('message_family', 'PRODAT').select('id').single()
      if (error) throw error
      if (data?.id !== current.id) throw new Error('Avstängningen kunde inte bekräftas. Kontrollera profilen igen.')
      return
    }
  }

  if (existing?.id) {
    const update = supabase.from('ediel_route_profiles').update(payload)
      .eq('id', existing.id).eq('company_id', input.companyId).eq('communication_route_id', input.communicationRouteId)
    if (gridOwner && current) {
      const { error } = await update.eq('route_version', current.route_version).select('id').single()
      if (error) throw error
    } else {
      const { error } = await update
      if (error) throw error
    }
    if (input.allowUnencryptedProduction) {
      await supabase.from('ediel_go_live_events').insert({
        company_id: input.companyId,
        event_type: 'production_smime_override_granted',
        reason: input.allowUnencryptedProductionReason,
        actor_user_id: input.actorUserId,
        metadata: {
          routeProfileId: existing.id,
          communicationRouteId: input.communicationRouteId,
          expiresAt: input.allowUnencryptedProductionExpiresAt,
        },
      })
    }
    return
  }

  const { data: inserted, error } = await supabase.from('ediel_route_profiles').insert({
    ...payload,
    created_by: input.actorUserId,
  }).select('id').single()

  if (error) throw error
  if (input.allowUnencryptedProduction) {
    await supabase.from('ediel_go_live_events').insert({
      company_id: input.companyId,
      event_type: 'production_smime_override_granted',
      reason: input.allowUnencryptedProductionReason,
      actor_user_id: input.actorUserId,
      metadata: {
        routeProfileId: inserted?.id ?? null,
        communicationRouteId: input.communicationRouteId,
        expiresAt: input.allowUnencryptedProductionExpiresAt,
      },
    })
  }
}

export async function saveEdielRouteProfileAction(formData: FormData) {
  await requirePlatformAdminActionAccess()

  const communicationRouteId = stringValue(formData, 'communicationRouteId')
  if (!communicationRouteId) {
    throw new Error('Missing communication route id')
  }

  const { supabase, userId, companyId } = await getActorContext()
  await assertCommunicationRouteBelongsToCompany(supabase, communicationRouteId, companyId)
  const environment =
    (stringValue(formData, 'environment') as 'test' | 'production' | null) ?? 'test'
  const environmentType =
    (stringValue(formData, 'environmentType') as 'tgt_test' | 'agt_test' | 'bilateral_test' | 'production' | null) ??
    (environment === 'production' ? 'production' : 'agt_test')

  await upsertEdielRouteProfileLocal({
    actorUserId: userId,
    companyId,
    communicationRouteId,
    isEnabled: boolValue(formData, 'isEnabled'),
    managedDisableRef: stringValue(formData, 'managedDisableRef'),
    messageFamily: stringValue(formData, 'messageFamily'),
    businessCode: stringValue(formData, 'businessCode'),
    senderEdielId: stringValue(formData, 'senderEdielId'),
    senderName: stringValue(formData, 'senderName'),
    senderSubAddress: stringValue(formData, 'senderSubAddress'),
    receiverEdielId: stringValue(formData, 'receiverEdielId'),
    receiverName: stringValue(formData, 'receiverName'),
    receiverSubAddress: stringValue(formData, 'receiverSubAddress'),
    receiverMessageSubAddress: stringValue(formData, 'receiverMessageSubAddress'),
    subaddressRequired: boolValue(formData, 'subaddressRequired'),
    applicationReference: stringValue(formData, 'applicationReference'),
    defaultMessageVersion: stringValue(formData, 'defaultMessageVersion'),
    defaultTestFlag: intValue(formData, 'defaultTestFlag') === 0 ? 0 : 1,
    defaultTimezone: intValue(formData, 'defaultTimezone'),
    environment,
    environmentType,
    messageStandard: normalizeMessageStandard(stringValue(formData, 'messageStandard')),
    ackMode: normalizeAckMode(stringValue(formData, 'ackMode')),
    smtpHost: stringValue(formData, 'smtpHost'),
    smtpPort: intValue(formData, 'smtpPort'),
    imapHost: stringValue(formData, 'imapHost'),
    imapPort: intValue(formData, 'imapPort'),
    mailbox: stringValue(formData, 'mailbox'),
    utiltsAgreement: boolValue(formData, 'utiltsAgreement'),
    utiltsAgreementReference: stringValue(formData, 'utiltsAgreementReference'),
    encryptionMode: normalizeEncryptionMode(stringValue(formData, 'encryptionMode')),
    signingMode: stringValue(formData, 'signingMode') === 'smime' ? 'smime' : 'none',
    certificateId: stringValue(formData, 'certificateId'),
    receiverCertificateId: stringValue(formData, 'receiverCertificateId'),
    transportSecurityMode: stringValue(formData, 'transportSecurityMode'),
    certificateRequired: boolValue(formData, 'certificateRequired'),
    allowUnencryptedProduction: boolValue(formData, 'allowUnencryptedProduction'),
    allowUnencryptedProductionExpiresAt: stringValue(formData, 'allowUnencryptedProductionExpiresAt'),
    allowUnencryptedProductionReason: stringValue(formData, 'allowUnencryptedProductionReason'),
    payloadFormat: normalizePayloadFormat(stringValue(formData, 'payloadFormat')),
    notes: stringValue(formData, 'notes'),
  })

  await invalidateEdielAgtReadiness({
    companyId,
    sourceType: 'route_change',
    sourceId: communicationRouteId,
    reason: 'Ruttprofilen ändrades. Under test sätts bara om bolagets egen subadress ändrades.',
    actorUserId: userId,
  })

  revalidateEdielPaths(
    stringValue(formData, 'customerId'),
    communicationRouteId
  )
}

export async function saveEdielCommunicationRouteAction(formData: FormData) {
  await requirePlatformAdminActionAccess()

  const { supabase, userId, companyId } = await getActorContext()

  const id = stringValue(formData, 'id')
  const routeName = stringValue(formData, 'route_name')
  const routeScope = stringValue(formData, 'route_scope') as
    | 'supplier_switch'
    | 'customer_masterdata'
    | 'meter_values'
    | 'billing_underlay'
    | null
  const routeType = stringValue(formData, 'route_type') as
    | 'partner_api'
    | 'ediel_partner'
    | 'file_export'
    | 'email_manual'
    | null
  const targetSystem = stringValue(formData, 'target_system')

  if (!routeName || !routeScope || !routeType || !targetSystem) {
    throw new Error('Missing communication route fields')
  }

  if (id) {
    const channel = await assertCommunicationRouteBelongsToCompany(supabase, id, companyId)
    protectRegisteredReceipt(channel, await getEdielRouteProfileByCommunicationRouteId(id, { companyId }))
  }

  const saved = await saveCommunicationRoute({
    actorUserId: userId,
    companyId,
    id: id ?? undefined,
    routeName,
    isActive: boolValue(formData, 'is_active'),
    routeScope,
    routeType,
    gridOwnerId: stringValue(formData, 'grid_owner_id'),
    targetSystem,
    endpoint: stringValue(formData, 'endpoint'),
    targetEmail: stringValue(formData, 'target_email'),
    supportedPayloadVersion: stringValue(formData, 'supported_payload_version'),
    notes: stringValue(formData, 'route_notes'),
  })

  await invalidateEdielAgtReadiness({
    companyId,
    sourceType: 'route_change',
    sourceId: saved.id,
    reason: 'Kommunikationsrutten ändrades. Den ändrar inte bolagets egna uppgifter i Edielportalen.',
    actorUserId: userId,
  })

  revalidateEdielPaths(stringValue(formData, 'customerId'), saved.id)
}

export async function createEdielBootstrapRouteAction(formData: FormData) {
  await requirePlatformAdminActionAccess()

  const { userId, companyId } = await getActorContext()
  const environment =
    (stringValue(formData, 'environment') as 'test' | 'production' | null) ?? 'test'
  const environmentType =
    (stringValue(formData, 'environmentType') as 'tgt_test' | 'agt_test' | 'bilateral_test' | 'production' | null) ??
    (environment === 'production' ? 'production' : 'agt_test')

  const routeName =
    stringValue(formData, 'route_name') ??
    `EDIEL ${stringValue(formData, 'route_scope') ?? 'meter_values'} ${environment}`

  const routeScope = (stringValue(formData, 'route_scope') as
    | 'supplier_switch'
    | 'customer_masterdata'
    | 'meter_values'
    | 'billing_underlay'
    | null) ?? 'meter_values'

  const gridOwnerId = stringValue(formData, 'grid_owner_id')
  const family = stringValue(formData, 'messageFamily')?.toUpperCase()
  const production = environment === 'production' || environmentType === 'production' || stringValue(formData, 'target_system') === 'production_ediel'
  if (production && (family === 'EDIEL_ACK' || stringValue(formData, 'route_scope') === 'ediel_ack' || (gridOwnerId && (
    (!family && routeScope === 'meter_values') || ['UTILTS', 'UTILTS_ERR', 'CONTRL', 'APERAK'].includes(family ?? '')
  )))) {
    throw new Error('Använd det ordinarie upplägget från aktörsregistret för nätägarens UTILTS- och kvittensvägar.')
  }

  const saved = await saveCommunicationRoute({
    actorUserId: userId,
    companyId,
    routeName,
    isActive: true,
    routeScope,
    routeType: 'ediel_partner',
    gridOwnerId,
    targetSystem: stringValue(formData, 'target_system') ?? 'ediel',
    endpoint: stringValue(formData, 'endpoint'),
    targetEmail: stringValue(formData, 'target_email'),
    supportedPayloadVersion: stringValue(formData, 'supported_payload_version'),
    notes: stringValue(formData, 'route_notes') ?? 'Bootstrap route created from /admin/ediel/routes',
  })

  await upsertEdielRouteProfileLocal({
    actorUserId: userId,
    companyId,
    communicationRouteId: saved.id,
    isEnabled: true,
    messageFamily: stringValue(formData, 'messageFamily'),
    businessCode: stringValue(formData, 'businessCode'),
    senderEdielId: stringValue(formData, 'senderEdielId'),
    senderName: stringValue(formData, 'senderName'),
    senderSubAddress: stringValue(formData, 'senderSubAddress'),
    receiverEdielId: stringValue(formData, 'receiverEdielId'),
    receiverName: stringValue(formData, 'receiverName'),
    receiverSubAddress: stringValue(formData, 'receiverSubAddress'),
    receiverMessageSubAddress: stringValue(formData, 'receiverMessageSubAddress'),
    subaddressRequired: boolValue(formData, 'subaddressRequired'),
    applicationReference: stringValue(formData, 'applicationReference'),
    defaultMessageVersion: stringValue(formData, 'defaultMessageVersion'),
    defaultTestFlag: intValue(formData, 'defaultTestFlag') === 0 ? 0 : 1,
    defaultTimezone: intValue(formData, 'defaultTimezone'),
    environment,
    environmentType,
    messageStandard: normalizeMessageStandard(stringValue(formData, 'messageStandard')),
    ackMode: normalizeAckMode(stringValue(formData, 'ackMode')),
    smtpHost: stringValue(formData, 'smtpHost'),
    smtpPort: intValue(formData, 'smtpPort'),
    imapHost: stringValue(formData, 'imapHost'),
    imapPort: intValue(formData, 'imapPort'),
    mailbox: stringValue(formData, 'mailbox'),
    encryptionMode: normalizeEncryptionMode(stringValue(formData, 'encryptionMode')),
    signingMode: stringValue(formData, 'signingMode') === 'smime' ? 'smime' : 'none',
    certificateId: stringValue(formData, 'certificateId'),
    receiverCertificateId: stringValue(formData, 'receiverCertificateId'),
    transportSecurityMode: stringValue(formData, 'transportSecurityMode'),
    certificateRequired: boolValue(formData, 'certificateRequired'),
    allowUnencryptedProduction: boolValue(formData, 'allowUnencryptedProduction'),
    allowUnencryptedProductionExpiresAt: stringValue(formData, 'allowUnencryptedProductionExpiresAt'),
    allowUnencryptedProductionReason: stringValue(formData, 'allowUnencryptedProductionReason'),
    payloadFormat: normalizePayloadFormat(stringValue(formData, 'payloadFormat')),
    notes: stringValue(formData, 'profile_notes'),
  })

  await invalidateEdielAgtReadiness({
    companyId,
    sourceType: 'route_change',
    sourceId: saved.id,
    reason: 'En ny Ediel-rutt skapades. Den ändrar inte bolagets egna uppgifter i Edielportalen.',
    actorUserId: userId,
  })

  revalidateEdielPaths(null, saved.id)
}

export async function quickFixEdielTargetEmailAction(formData: FormData) {
  await requirePlatformAdminActionAccess()

  const routeId = stringValue(formData, 'routeId')
  const targetEmail = stringValue(formData, 'targetEmail')
  const customerId = stringValue(formData, 'customerId')

  if (!routeId) {
    throw new Error('routeId saknas')
  }

  const { supabase, userId, companyId } = await getActorContext()
  const channel = await assertCommunicationRouteBelongsToCompany(supabase, routeId, companyId)
  protectRegisteredReceipt(channel, await getEdielRouteProfileByCommunicationRouteId(routeId, { companyId }))

  const { error } = await supabase
    .from('communication_routes')
    .update({
      target_email: targetEmail,
      updated_by: userId,
    })
    .eq('company_id', companyId)
    .eq('id', routeId)

  if (error) throw error

  revalidateEdielPaths(customerId, routeId)
}

export async function quickFixEdielRouteActivationAction(formData: FormData) {
  await requirePlatformAdminActionAccess()

  const routeId = stringValue(formData, 'routeId')
  const customerId = stringValue(formData, 'customerId')
  const activateRoute = boolValue(formData, 'activateRoute')
  const enableEdiel = boolValue(formData, 'enableEdiel')

  if (!routeId) {
    throw new Error('routeId saknas')
  }

  const { supabase, userId, companyId } = await getActorContext()
  const channel = await assertCommunicationRouteBelongsToCompany(supabase, routeId, companyId)
  const existingProfile = await getEdielRouteProfileByCommunicationRouteId(routeId, { companyId })
  protectRegisteredReceipt(channel, existingProfile)
  if (existingProfile?.metadata?.quarantineReason) {
    throw new Error('Öppna spärrade vägar genom den ordinarie kontrollen.')
  }

  if (activateRoute) {
    const conditions = communicationRouteWriteConditions(channel, { is_active: true })
    let query = supabase
      .from('communication_routes')
      .update({
        is_active: true,
        updated_by: userId,
      })
      .eq('company_id', companyId)
      .eq('id', routeId)
    for (const [key, value] of conditions) {
      query = value == null ? query.is(key, null) : query.eq(key, value)
    }
    const { data, error } = await query.select('id').maybeSingle()
    if (error) throw error
    if (!data) throw new Error('Vägen har ändrats. Läs in den på nytt.')
  }

  await upsertEdielRouteProfileLocal({
    actorUserId: userId,
    companyId,
    communicationRouteId: routeId,
    isEnabled: enableEdiel || existingProfile?.is_enabled || false,
    senderEdielId: existingProfile?.sender_ediel_id ?? null,
    senderName: existingProfile?.sender_name ?? null,
    senderSubAddress: existingProfile?.sender_sub_address ?? null,
    receiverEdielId: existingProfile?.receiver_ediel_id ?? null,
    receiverName: existingProfile?.receiver_name ?? null,
    receiverSubAddress: existingProfile?.receiver_sub_address ?? null,
    receiverMessageSubAddress: existingProfile?.receiver_message_subaddress ?? null,
    subaddressRequired: existingProfile?.subaddress_required === true,
    applicationReference: existingProfile?.application_reference ?? null,
    defaultMessageVersion: existingProfile?.default_message_version ?? null,
    defaultTestFlag: existingProfile?.default_test_flag ?? 1,
    defaultTimezone: existingProfile?.default_timezone ?? 1,
    environment: existingProfile?.environment ?? 'test',
    environmentType: ((existingProfile as Record<string, unknown> | null)?.environment_type as 'tgt_test' | 'agt_test' | 'bilateral_test' | 'production' | undefined) ?? (existingProfile?.environment === 'production' ? 'production' : 'agt_test'),
    messageStandard: existingProfile?.message_standard ?? 'edifact',
    ackMode: existingProfile?.ack_mode ?? 'default',
    smtpHost: existingProfile?.smtp_host ?? null,
    smtpPort: existingProfile?.smtp_port ?? null,
    imapHost: existingProfile?.imap_host ?? null,
    imapPort: existingProfile?.imap_port ?? null,
    mailbox: existingProfile?.mailbox ?? null,
    encryptionMode: existingProfile?.encryption_mode ?? null,
    signingMode: existingProfile?.signing_mode ?? 'none',
    certificateId: existingProfile?.certificate_id ?? null,
    allowUnencryptedProduction: existingProfile?.allow_unencrypted_production === true,
    allowUnencryptedProductionExpiresAt: existingProfile?.allow_unencrypted_production_expires_at ?? null,
    allowUnencryptedProductionReason: existingProfile?.allow_unencrypted_production_reason ?? null,
    payloadFormat: existingProfile?.payload_format ?? 'edifact',
    notes: existingProfile?.notes ?? null,
  })

  revalidateEdielPaths(customerId, routeId)
}

export async function quickFixEdielProfileBasicsAction(formData: FormData) {
  await requirePlatformAdminActionAccess()

  const routeId = stringValue(formData, 'routeId')
  const customerId = stringValue(formData, 'customerId')
  const senderEdielId = stringValue(formData, 'senderEdielId')
  const receiverEdielId = stringValue(formData, 'receiverEdielId')
  const mailbox = stringValue(formData, 'mailbox')
  const enableEdiel = boolValue(formData, 'enableEdiel')

  if (!routeId) {
    throw new Error('routeId saknas')
  }

  const { supabase, userId, companyId } = await getActorContext()
  await assertCommunicationRouteBelongsToCompany(supabase, routeId, companyId)
  const existingProfile = await getEdielRouteProfileByCommunicationRouteId(routeId, { companyId })

  await upsertEdielRouteProfileLocal({
    actorUserId: userId,
    companyId,
    communicationRouteId: routeId,
    isEnabled: enableEdiel || existingProfile?.is_enabled || false,
    senderEdielId: senderEdielId ?? existingProfile?.sender_ediel_id ?? null,
    senderName: existingProfile?.sender_name ?? null,
    senderSubAddress: existingProfile?.sender_sub_address ?? null,
    receiverEdielId: receiverEdielId ?? existingProfile?.receiver_ediel_id ?? null,
    receiverName: existingProfile?.receiver_name ?? null,
    receiverSubAddress: existingProfile?.receiver_sub_address ?? null,
    receiverMessageSubAddress: existingProfile?.receiver_message_subaddress ?? null,
    subaddressRequired: existingProfile?.subaddress_required === true,
    applicationReference: existingProfile?.application_reference ?? null,
    defaultMessageVersion: existingProfile?.default_message_version ?? null,
    defaultTestFlag: existingProfile?.default_test_flag ?? 1,
    defaultTimezone: existingProfile?.default_timezone ?? 1,
    environment: existingProfile?.environment ?? 'test',
    environmentType: ((existingProfile as Record<string, unknown> | null)?.environment_type as 'tgt_test' | 'agt_test' | 'bilateral_test' | 'production' | undefined) ?? (existingProfile?.environment === 'production' ? 'production' : 'agt_test'),
    messageStandard: existingProfile?.message_standard ?? 'edifact',
    ackMode: existingProfile?.ack_mode ?? 'default',
    smtpHost: existingProfile?.smtp_host ?? null,
    smtpPort: existingProfile?.smtp_port ?? null,
    imapHost: existingProfile?.imap_host ?? null,
    imapPort: existingProfile?.imap_port ?? null,
    mailbox: mailbox ?? existingProfile?.mailbox ?? null,
    encryptionMode: existingProfile?.encryption_mode ?? null,
    signingMode: existingProfile?.signing_mode ?? 'none',
    certificateId: existingProfile?.certificate_id ?? null,
    allowUnencryptedProduction: existingProfile?.allow_unencrypted_production === true,
    allowUnencryptedProductionExpiresAt: existingProfile?.allow_unencrypted_production_expires_at ?? null,
    allowUnencryptedProductionReason: existingProfile?.allow_unencrypted_production_reason ?? null,
    payloadFormat: existingProfile?.payload_format ?? 'edifact',
    notes: existingProfile?.notes ?? null,
  })

  revalidateEdielPaths(customerId, routeId)
}

export async function quickFixGridOwnerEdielIdAction(formData: FormData) {
  await requirePlatformAdminActionAccess()

  const gridOwnerId = stringValue(formData, 'gridOwnerId')
  const customerId = stringValue(formData, 'customerId')
  const edielId =
    stringValue(formData, 'gridOwnerEdielId') ??
    stringValue(formData, 'edielId') ??
    stringValue(formData, 'receiverEdielId')

  if (!gridOwnerId) {
    throw new Error('gridOwnerId saknas')
  }

  if (!edielId) {
    throw new Error('Ediel-id saknas')
  }

  const { supabase, userId } = await getActorContext()

  const { error } = await supabase
    .from('grid_owners')
    .update({
      ediel_id: edielId,
      updated_by: userId,
    })
    .eq('id', gridOwnerId)

  if (error) throw error

  revalidateEdielPaths(customerId)
}
