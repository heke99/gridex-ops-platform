import { gridOwnerReceiptTlsAllowed, gridOwnerUtiltsRoute, gridOwnerUtiltsTlsAllowed } from '@/lib/ediel/gridOwnerTransport'
import { instantMicros } from '@/lib/time/instantMicros'
import { isPrescribedEdielResponse } from '@/lib/ediel/prescribedResponse'
import { type EdielActorRole, routeActorBinding } from '@/lib/ediel/core/marketRole'
// lib/ediel/config.ts

import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import type {
  EdielActorSettingsRow,
  EdielMessageRow,
  EdielRouteProfileRow,
  EdielEnvironment,
  EdielMessageStandard,
  EdielRouteProfileAckMode,
} from '@/lib/ediel/types'
import {
  getActiveEdielMessageRuleFromRegistry,
  resolveInboundAcceptedMessageRulesFromRegistry,
  resolveInboundAcceptedVersionsRuntimeFromRegistry,
  resolveOutboundMessageVersionRuntimeFromRegistry,
  type ResolvedEdielMessageRuleRow,
  type ResolvedInboundEdielMessageRuleRow,
  type ResolvedVersionWindow,
} from '@/lib/ediel/core/versionRegistry'
import {
  edielAckPlaintextOverTlsAllowed,
  isEdielAckPlaintextTlsFamily,
  resolveRouteTransportSecurityMode,
} from '@/lib/ediel/partyRegistry'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { replyFamilyOfReference, REPLY_ROUTE_FAMILY } from '@/lib/ediel/replyRoutes'

type ResolveMessageVersionInput = {
  family: string
  code: string
  standard?: EdielMessageStandard
  fallback?: string | null
  environment?: EdielEnvironment
  date?: string | null
}

export type {
  ResolvedEdielMessageRuleRow,
  ResolvedInboundEdielMessageRuleRow,
  ResolvedVersionWindow,
}

export type EdielRouteRuntimeRow = {
  company_id?: string | null
  route_profile_id: string
  own_subaddress?: string | null
  actor_setting_id?: string | null
  metadata?: unknown
  communication_route_id: string
  environment: EdielEnvironment
  message_standard: EdielMessageStandard
  ack_mode: EdielRouteProfileAckMode
  payload_format: 'edifact' | 'xml' | 'raw'
  encryption_mode: 'none' | 'smime' | 'pgp' | null
  transport_security_mode?: 'required_encrypted' | 'encrypted' | 'unencrypted' | 'needs_verification' | string | null
  default_message_version: string | null
  default_test_flag: 0 | 1
  default_timezone?: number | null
  receiver_ediel_id: string | null
  receiver_sub_address: string | null
  receiver_subaddress?: string | null
  receiver_message_subaddress?: string | null
  receiver_name: string | null
  mailbox: string | null
  application_reference: string | null
  route_profile_notes: string | null
  is_enabled: boolean
  route_name: string
  communication_route_active: boolean
  route_scope: string
  route_type: string
  grid_owner_id: string | null
  target_system: string
  endpoint: string | null
  target_email: string | null
  supported_payload_version: string | null
  communication_route_notes: string | null

  message_family?: string | null
  business_code?: string | null
  sender_ediel_id?: string | null
  sender_name?: string | null
  sender_sub_address?: string | null
  sender_subaddress?: string | null
  subaddress_required?: boolean | null
  signing_mode?: 'none' | 'smime' | string | null
  tls_required?: boolean | null
  certificate_id?: string | null
  receiver_certificate_id?: string | null
  certificate_required?: boolean | null
  allow_unencrypted_test?: boolean | null
  allow_unencrypted_production?: boolean | null
  allow_unencrypted_production_expires_at?: string | null
  allow_unencrypted_production_granted_by?: string | null
  allow_unencrypted_production_reason?: string | null
  security_policy_status?: string | null
  smtp_host?: string | null
  smtp_port?: number | null
  imap_host?: string | null
  imap_port?: number | null
  party_id?: string | null
  party_address_id?: string | null
}

export type EdielRouteRuntimeIssue = {
  key: string
  severity: 'error' | 'warning'
  label: string
  resolution: string
}

export type EdielRouteRuntimeExplanation = {
  route: EdielRouteRuntimeRow
  effectiveReceiverEdielId: string | null
  issues: EdielRouteRuntimeIssue[]
  isReadyForOutbound: boolean
  summary: string
}

function sanitize(value?: string | null): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function routeRequiresSubaddress(runtime: EdielRouteRuntimeRow): boolean {
  return runtime.subaddress_required === true
}

function effectiveReceiverSubaddress(runtime: EdielRouteRuntimeRow): string | null {
  return (
    sanitize(runtime.receiver_message_subaddress) ??
    sanitize(runtime.receiver_subaddress) ??
    sanitize(runtime.receiver_sub_address)
  )
}

function effectiveSenderSubaddress(runtime: EdielRouteRuntimeRow): string | null {
  return sanitize(runtime.sender_subaddress) ?? sanitize(runtime.sender_sub_address)
}

export type EdielProductionTransportSecurityResult = {
  ok: boolean
  issues: EdielRouteRuntimeIssue[]
  overrideActive: boolean
  overrideExpiresAt: string | null
}

export function hasActiveUnencryptedProductionOverride(
  runtime: Pick<
    EdielRouteRuntimeRow,
    | 'allow_unencrypted_production'
    | 'allow_unencrypted_production_expires_at'
    | 'allow_unencrypted_production_reason'
  >,
  now: Date = new Date()
): boolean {
  if (runtime.allow_unencrypted_production !== true) return false
  if (!sanitize(runtime.allow_unencrypted_production_reason)) return false

  const expiresAt = sanitize(runtime.allow_unencrypted_production_expires_at)
  if (!expiresAt) return false
  const parsed = new Date(expiresAt)
  if (Number.isNaN(parsed.getTime())) return false
  if (parsed.getTime() <= now.getTime()) return false
  // These legacy administrative fields do not identify a source-qualified T
  // exception, its authorized decision or the required transport evidence.
  // Keep the stored request visible, but never activate plaintext from it.
  return false
}

export function evaluateProductionTransportSecurity(params: {
  runtime: Pick<
    EdielRouteRuntimeRow,
    | 'environment'
    | 'message_standard'
    | 'encryption_mode'
    | 'transport_security_mode'
    | 'certificate_id'
    | 'allow_unencrypted_production'
    | 'allow_unencrypted_production_expires_at'
    | 'allow_unencrypted_production_reason'
  > & Partial<EdielRouteRuntimeRow>
  messageFamily?: string | null
  now?: Date
}): EdielProductionTransportSecurityResult {
  const runtime = params.runtime
  const issues: EdielRouteRuntimeIssue[] = []
  const overrideActive = hasActiveUnencryptedProductionOverride(runtime, params.now)
  const family = sanitize(params.messageFamily ?? (
    runtime.message_family === 'UTILTS' && runtime.business_code === 'ERR' ? 'UTILTS_ERR' : runtime.message_family
  ))?.toUpperCase()
  const transportSecurityMode = resolveRouteTransportSecurityMode({
    transportSecurityMode: runtime.transport_security_mode,
    encryptionMode: runtime.encryption_mode,
  })
  const encryptionMode =
    transportSecurityMode === 'required_encrypted' || transportSecurityMode === 'encrypted'
      ? 'smime'
      : transportSecurityMode === 'unencrypted'
        ? 'none'
        : sanitize(runtime.encryption_mode)?.toLowerCase()

  if (runtime.environment !== 'production') {
    return {
      ok: true,
      issues,
      overrideActive,
      overrideExpiresAt: sanitize(runtime.allow_unencrypted_production_expires_at),
    }
  }

  const receiptRoute = runtime.route_scope === 'ediel_ack' || runtime.message_family === REPLY_ROUTE_FAMILY
  if (receiptRoute || (runtime.grid_owner_id && isEdielAckPlaintextTlsFamily(family))) {
    if ((family && family !== REPLY_ROUTE_FAMILY && !isEdielAckPlaintextTlsFamily(family)) ||
      !gridOwnerReceiptTlsAllowed(runtime)) {
      issues.push({
        key: 'grid_owner_receipt_tls_required',
        severity: 'error',
        label: 'Kvittensvägen kräver TLS utan S/MIME',
        resolution: 'Kontrollera kvittensprofilen och obligatorisk TLS före sändning.',
      })
    }
  } else if (runtime.grid_owner_id && family === 'PRODAT' && runtime.tls_required === false) {
    issues.push({
      key: 'grid_owner_prodat_tls_required',
      severity: 'error',
      label: 'Nätägarens PRODAT-väg kräver TLS',
      resolution: 'Kontrollera att SMTP kräver TLS vid sändning av PRODAT.',
    })
  } else if (gridOwnerUtiltsRoute(runtime, family)) {
    if (!gridOwnerUtiltsTlsAllowed(runtime)) {
      issues.push({
        key: 'grid_owner_utilts_tls_required',
        severity: 'error',
        label: 'Nätägarens UTILTS-väg kräver en godkänd TLS-profil',
        resolution: 'Kontrollera nätägare, adress och obligatorisk TLS. S/MIME kräver avtal med motparten och ett giltigt certifikat.',
      })
    }
  } else if (encryptionMode !== 'smime' && isEdielAckPlaintextTlsFamily(family)) {
    if (!edielAckPlaintextOverTlsAllowed({ messageFamily: family, tlsRequired: runtime.tls_required,
      transportSecurityMode: runtime.transport_security_mode, encryptionMode: runtime.encryption_mode })) {
      issues.push({
        key: 'production_ack_tls_required',
        severity: 'error',
        label: 'Kvittens utan S/MIME kräver en okrypterad TLS-route',
        resolution: 'Kvittenser (CONTRL, APERAK, UTILTS-ERR) skickas okrypterade men alltid över TLS: routeprofilen ska ha tls_required=true och ett avtalat okrypterat transportläge.',
      })
    }
  } else if (encryptionMode !== 'smime' && !overrideActive) {
    issues.push({
      key: family === 'PRODAT' ? 'production_prodat_smime_required' : 'production_smime_required',
      severity: 'error',
      label: family === 'PRODAT' ? 'Produktion PRODAT kräver S/MIME' : 'Produktion Ediel kräver S/MIME',
      resolution: 'Koppla ett giltigt mottagarcertifikat och sätt encryption_mode=smime. Ett klartextundantag kräver styrkt normativ grund och behörigt beslut.',
    })
  }

  if (transportSecurityMode === 'needs_verification') {
    issues.push({
      key: 'transport_security_needs_verification',
      severity: 'error',
      label: 'Transport security är inte verifierad',
      resolution: 'Verifiera route, SMTP, subadress och mottagarcertifikat innan utskick.',
    })
  }

  if (encryptionMode === 'smime' && !sanitize(runtime.certificate_id)) {
    issues.push({
      key: 'certificate_missing',
      severity: 'error',
      label: 'Certifikat saknas',
      resolution: 'Länka ett aktivt S/MIME-certifikat till routeprofilen innan krypterat utskick.',
    })
  }

  return {
    ok: issues.every((issue) => issue.severity !== 'error'),
    issues,
    overrideActive,
    overrideExpiresAt: sanitize(runtime.allow_unencrypted_production_expires_at),
  }
}

export async function getActiveEdielActorSettings(
  environment: EdielEnvironment = 'test',
  companyId?: string | null,
  /** Operational role of the process (TEN-02/TEN-05). A tenant may hold one
   * active profile per role; without a role, several active profiles stay ambiguous. */
  actorRole?: EdielActorRole | null,
): Promise<EdielActorSettingsRow | null> {
  const scopedCompanyId = sanitize(companyId)

  if (scopedCompanyId) {
    let scopedQuery = supabaseService
      .from('ediel_actor_settings')
      .select('*', { count: 'exact' })
      .eq('environment', environment)
      .eq('company_id', scopedCompanyId)
      .eq('is_active', true)
    if (actorRole === 'supplier') scopedQuery = scopedQuery.in('actor_role', ['supplier', 'electricity_supplier'])
    else if (actorRole) scopedQuery = scopedQuery.eq('actor_role', actorRole)
    const scoped = await scopedQuery
      .order('id', { ascending: true })
      .limit(1000)

    if (scoped.error) throw scoped.error
    const profiles = (scoped.data ?? []) as EdielActorSettingsRow[]
    // An incomplete snapshot can hide another current profile.
    if (scoped.count !== profiles.length) throw new Error('incomplete_tenant_ediel_actor_settings')
    // Match ediel_active_actor_settings_v and its inclusive DATE boundaries.
    const today = new Date().toISOString().slice(0, 10)
    const scopedRows = profiles.filter(row =>
      row.company_id === scopedCompanyId && row.environment === environment && row.is_active === true &&
      (row.valid_from == null || row.valid_from <= today) &&
      (row.valid_to == null || row.valid_to >= today),
    )
    if (scopedRows.length > 1) throw new Error('ambiguous_active_tenant_ediel_actor_setting')

    // SaaS rule: tenant runtime must never silently borrow a global/other-company actor profile.
    return scopedRows[0] ?? null
  }

  const { data, error } = await supabaseService
    .from('ediel_actor_settings')
    .select('*')
    .eq('environment', environment)
    .is('company_id', null)
    .eq('is_active', true)
    .order('id', { ascending: true })
    .limit(2)

  if (error) {
    const fallback = await supabaseService
      .from('ediel_active_actor_settings_v')
      .select('*')
      .eq('environment', environment)
      .is('company_id', null)
      .order('id', { ascending: true })
      .limit(2)

    if (fallback.error) throw fallback.error
    const rows = (fallback.data ?? []) as EdielActorSettingsRow[]
    if (rows.length > 1) throw new Error('ambiguous_active_global_ediel_actor_setting')
    return rows[0] ?? null
  }

  const rows = (data ?? []) as EdielActorSettingsRow[]
  if (rows.length > 1) throw new Error('ambiguous_active_global_ediel_actor_setting')
  return rows[0] ?? null
}

export async function getActiveEdielMessageRule(params: {
  family: string
  code: string
  standard?: EdielMessageStandard
  direction?: 'inbound' | 'outbound' | 'both'
  date?: string | null
}): Promise<ResolvedEdielMessageRuleRow | null> {
  return getActiveEdielMessageRuleFromRegistry(params)
}

export async function resolveInboundAcceptedMessageRules(params: {
  family: string
  code: string
  standard?: EdielMessageStandard
  date?: string | null
}): Promise<ResolvedInboundEdielMessageRuleRow[]> {
  return resolveInboundAcceptedMessageRulesFromRegistry(params)
}

export async function resolveOutboundMessageVersionRuntime(
  input: ResolveMessageVersionInput
): Promise<ResolvedVersionWindow> {
  return resolveOutboundMessageVersionRuntimeFromRegistry(input)
}

export async function resolveInboundAcceptedVersionsRuntime(params: {
  family: string
  code: string
  standard?: EdielMessageStandard
  date?: string | null
}): Promise<ResolvedVersionWindow> {
  return resolveInboundAcceptedVersionsRuntimeFromRegistry(params)
}

export async function resolveMessageVersion(
  input: ResolveMessageVersionInput
): Promise<string | null> {
  const resolved = await resolveOutboundMessageVersionRuntimeFromRegistry(input)
  return resolved.selectedVersion
}

function routeProfileConfigError(code: 'ediel_route_profile_ambiguous' | 'ediel_route_profile_inactive') {
  return Object.assign(new Error(code), { code })
}

// The runtime view coalesces the two certificate columns and omits the
// bilateral agreement. Recover both from the same company-bound profile.
function withGridOwnerProtection(route: EdielRouteRuntimeRow, saved: Record<string, unknown>, actorSettingId?: string) {
  // The runtime view does not expose the role binding. An explicitly
  // linked profile must belong to this process before using its transport.
  const binding = routeActorBinding(saved)
  if (actorSettingId != null && binding !== null && binding !== actorSettingId) {
    throw routeProfileConfigError('ediel_route_profile_inactive')
  }
  // The runtime view omits own_subaddress. Keep it with the role binding
  // from the very same company-scoped row, including the multi-profile path.
  if (route.environment === 'production' && (!route.message_family || route.message_family === 'PRODAT' ||
      (route.message_family === 'UTILTS' && route.business_code !== 'ERR'))) {
    if (binding === false) throw routeProfileConfigError('ediel_route_profile_inactive')
    route = { ...route, ...(binding ? { actor_setting_id: binding } : {}),
      ...(typeof saved.own_subaddress === 'string' ? { own_subaddress: saved.own_subaddress } : {}) }
  }
  if (!gridOwnerUtiltsRoute(route, route.message_family) || route.business_code === 'ERR') return route
  if ((saved.receiver_certificate_id ?? null) !== (route.receiver_certificate_id ?? null) ||
    (saved.certificate_id ?? null) !== (route.certificate_id ?? null)) {
    throw routeProfileConfigError('ediel_route_profile_inactive')
  }
  return { ...route, metadata: saved.metadata }
}

// A route may retain historical/inactive profiles. Without an ACK selection the
// unscoped runtime lookup must resolve exactly one active profile (explicit
// true or legacy NULL); it never falls back to an inactive profile and refuses
// ambiguity with a controlled configuration error instead of PGRST116.
async function resolveActiveRouteRuntime(
  communicationRouteId: string,
  scopedCompanyId: string,
  actorSettingId?: string
): Promise<EdielRouteRuntimeRow> {
  const profileQuery = supabaseService
    .from('ediel_route_profiles')
    .select('id,company_id,communication_route_id,is_active,metadata,certificate_id,receiver_certificate_id,actor_setting_id,own_subaddress')
    .eq('communication_route_id', communicationRouteId)
    .eq('company_id', scopedCompanyId)
  const { data: profiles, error: profileError } = await profileQuery
  if (profileError) throw profileError
  const active = ((profiles ?? []) as Array<Record<string, unknown>>).filter((row) =>
    typeof row.id === 'string' && row.communication_route_id === communicationRouteId
    && row.company_id === scopedCompanyId
    && (row.is_active === true || row.is_active === null))
  if (active.length === 0) throw routeProfileConfigError('ediel_route_profile_inactive')
  if (active.length > 1) throw routeProfileConfigError('ediel_route_profile_ambiguous')
  const profile = active[0]

  const runtimeQuery = supabaseService
    .from('ediel_route_runtime_v')
    .select('*')
    .eq('communication_route_id', communicationRouteId)
    .eq('route_profile_id', profile.id as string)
    .eq('company_id', scopedCompanyId)
  const { data, error } = await runtimeQuery.maybeSingle()
  if (error) throw error
  if (!data || data.route_profile_id !== profile.id || data.communication_route_id !== communicationRouteId
    || data.company_id !== scopedCompanyId) {
    throw routeProfileConfigError('ediel_route_profile_inactive')
  }
  return withGridOwnerProtection(data as EdielRouteRuntimeRow, profile, actorSettingId)
}

export type EdielAckRouteProfileSelection = {
  family: 'CONTRL' | 'APERAK' | 'UTILTS_ERR'
  code: string
  environment: EdielEnvironment
  applicationReference: string
}

type AckRouteSelection = EdielAckRouteProfileSelection | {
  family: 'UTILTS'
  code: 'ERR'
  environment: EdielEnvironment
  applicationReference: string
}

// The canonical gateway names the draft UTILTS_ERR. Native persistence
// retains the wire BGM code ERR. Both selectors compete for the same reply.
function ackBusinessCodes(family: string, code: string): string[] {
  return family === 'UTILTS_ERR' && (code === 'ERR' || code === 'UTILTS_ERR') ? ['ERR', 'UTILTS_ERR'] : [code]
}

export function matchesAckBusinessCode(family: string, code: string, profileCode: string | null | undefined) {
  return profileCode === null || (profileCode !== undefined && ackBusinessCodes(family, code).includes(profileCode))
}

// A route profile is distinct from a transport profile. As for outbound
// E73, only a legacy NULL or explicit outbound direction qualifies.
export function currentAckProfile(profile: EdielRouteProfileRow | { direction: string | null; valid_from: string | null; valid_to: string | null }) {
  if (!('direction' in profile) || !('valid_from' in profile) || !('valid_to' in profile)) return false
  const now = BigInt(Date.now()) * BigInt(1000)
  const start = typeof profile.valid_from === 'string' ? instantMicros(profile.valid_from) : null
  const end = typeof profile.valid_to === 'string' ? instantMicros(profile.valid_to) : null
  return (profile.direction === null || profile.direction === 'outbound')
    && (profile.valid_from === null || (start !== null && start <= now))
    && (profile.valid_to === null || (end !== null && end > now))
}

async function resolveAckRoute(
  communicationRouteId: string,
  scopedCompanyId: string | null,
  selection: AckRouteSelection,
  allowEmptyTechnicalReference = false,
  technicalPair?: { sender: string; receiver: string },
  bound = false,
  savedWithoutReference?: { profileId: string; sender: string; receiver: string },
): Promise<{ profile: EdielRouteProfileRow; runtime: EdielRouteRuntimeRow }> {
  if (!sanitize(scopedCompanyId) || (!['CONTRL', 'APERAK', 'UTILTS_ERR'].includes(selection.family)
    && !(selection.family === 'UTILTS' && selection.code === 'ERR'))
    || !/^[A-Z][A-Z0-9_]{0,47}$/.test(selection.code)
    || !['test', 'production'].includes(selection.environment)
    || (!sanitize(selection.applicationReference) && !(allowEmptyTechnicalReference
      && selection.family === 'CONTRL' && selection.code === 'CONTRL' && selection.applicationReference === ''))) {
    throw new Error('ediel_ack_route_profile_basis_required')
  }
  // The route can legitimately carry several processes and reply families.
  // Select the complete configured candidate universe, retaining compatible
  // NULL family/code rows as competitors; maybeSingle refuses ambiguity.
  // Legacy NULL-active profiles remain eligible alongside explicit true;
  // explicit false is disabled and every compatible row competes.
  const at = new Date().toISOString()
  const current = () => supabaseService
    .from('ediel_route_profiles').select('*')
    .or('direction.is.null,direction.eq.outbound')
    .or(`valid_from.is.null,valid_from.lte.${at}`)
    .or(`valid_to.is.null,valid_to.gt.${at}`)
    .eq('company_id', scopedCompanyId).eq('communication_route_id', communicationRouteId)
    .eq('environment', selection.environment)
    .eq('is_enabled', true).or('is_active.is.null,is_active.eq.true')
  const candidates = current().eq('application_reference', selection.applicationReference)
    .or(`message_family.is.null,message_family.eq.${selection.family}`)
    .or(['business_code.is.null', ...ackBusinessCodes(selection.family, selection.code).map(code => `business_code.eq.${code}`)].join(','))
  // The native CONTRL selector requires both exact transport IDs. A NULL
  // family/code is compatible only within that pair. Never filter by saved ID.
  const scoped = technicalPair
    ? candidates.eq('sender_ediel_id', technicalPair.sender).eq('receiver_ediel_id', technicalPair.receiver)
    : candidates
  const { data: exact, error: profileError } = await scoped.maybeSingle()
  if (profileError) throw profileError
  const profile = exact ?? (savedWithoutReference && selection.applicationReference === '' ? savedRouteWithoutReference(
    await current().eq('sender_ediel_id', savedWithoutReference.sender).eq('receiver_ediel_id', savedWithoutReference.receiver)
      .or('message_family.is.null,message_family.eq.CONTRL').or('business_code.is.null,business_code.eq.CONTRL'), savedWithoutReference.profileId) : null)
  // The saved profile keeps its own reference. The receipt has none, like its original.
  const reference = profile && !exact ? profile.application_reference : selection.applicationReference
  if (!profile && selection.environment === 'production') {
    const reply = await resolveRegistryReplyRoute(await current().is('application_reference', null).eq('message_family', REPLY_ROUTE_FAMILY).maybeSingle(),
      communicationRouteId, scopedCompanyId, selection, bound, technicalPair)
    if (reply) return reply
  }
  if (!profile) throw new Error('ediel_ack_route_profile_required')
  if (!currentAckProfile(profile) || typeof profile.id !== 'string' || !profile.id || profile.company_id !== scopedCompanyId
    || profile.communication_route_id !== communicationRouteId || profile.environment !== selection.environment
    || profile.application_reference !== reference || profile.is_enabled !== true
    || !(profile.is_active === null || profile.is_active === true)
    || !(profile.message_family === null || profile.message_family === selection.family)
    || !matchesAckBusinessCode(selection.family, selection.code, profile.business_code)) {
    throw new Error('ediel_ack_route_profile_scope_mismatch')
  }

  const { data, error } = await supabaseService
    .from('ediel_route_runtime_v').select('*')
    .eq('communication_route_id', communicationRouteId).eq('company_id', scopedCompanyId)
    .eq('route_profile_id', profile.id).eq('environment', selection.environment)
    .maybeSingle()
  if (error) throw error
  if (!data || !currentAckProfile(profile) || data.route_profile_id !== profile.id || data.company_id !== scopedCompanyId
    || data.communication_route_id !== communicationRouteId || data.environment !== selection.environment
    || data.application_reference !== reference || data.is_enabled !== true
    || !(data.message_family === null || data.message_family === selection.family)
    || !matchesAckBusinessCode(selection.family, selection.code, data.business_code)) {
    throw new Error('ediel_ack_route_profile_scope_mismatch')
  }
  return { profile: profile as EdielRouteProfileRow, runtime: data as EdielRouteRuntimeRow }
}

/** The saved file is one CONTRL between the row's own technical parties, and its UNB 0026 is missing or empty. */
function contrlWithoutReference(message: EdielMessageRow): boolean {
  if (!message.raw_payload) return false
  const { segments, una } = tokenizeEdifact(message.raw_payload)
  const only = (tag: string) => { const found = segments.filter(segment => segment.tag === tag); return found.length === 1 ? found[0] : undefined }
  const unb = only('UNB'), unh = only('UNH')
  return !!unb && !!unh && !!only('UCI') && segmentComposite(unh, 2, una)[0] === 'CONTRL' && !segmentComposite(unb, 7, una).some(Boolean)
    && segmentComposite(unb, 2, una)[0] === message.sender_ediel_id && segmentComposite(unb, 3, una)[0] === message.receiver_ediel_id
}

/** Everything that decides where and how a reply is sent. Same fields as in select_configured_reply_route_v2 (20270120647001). */
const REPLY_DELIVERY_FIELDS = [
  'transport_profile_id', 'transport_type', 'transport_mode', 'transport_environment', 'smtp_profile_id', 'smtp_provider',
  'smtp_host', 'smtp_port', 'smtp_from', 'smtp_to', 'receiver_email', 'mailbox_id',
  'encryption_mode', 'signing_mode', 'transport_security_mode', 'tls_required', 'certificate_id', 'receiver_certificate_id',
  'certificate_required', 'certificate_environment', 'security_policy_status', 'allow_unencrypted_test', 'allow_unencrypted_production', 'allow_unencrypted_production_expires_at',
  'max_payload_bytes', 'split_strategy',
] as const

/** A saved CONTRL whose original has no UNB 0026. The database chose the profile from the original's parties and family.
 * Every profile that could have carried it must still give the same transport; otherwise the receipt is held. */
function savedRouteWithoutReference(found: { data: Record<string, unknown>[] | null; error: unknown }, profileId: string) {
  if (found.error) throw found.error
  const rows = found.data ?? [], saved = rows.find(row => row.id === profileId)
  if (!saved) return null
  const family = (row: Record<string, unknown>) => replyFamilyOfReference(row.application_reference as string | null)
  const transport = (row: Record<string, unknown>) => JSON.stringify(REPLY_DELIVERY_FIELDS.map(field => row[field] ?? null))
  if (rows.some(row => (!sanitize(row.application_reference as string | null) || !sanitize(saved.application_reference as string | null) || family(row) === family(saved))
    && transport(row) !== transport(saved))) throw new Error('ediel_ack_route_profile_scope_mismatch')
  return saved as unknown as EdielRouteProfileRow & { business_code: string | null }
}

/** A receipt route made from the registry has no reference of its own: the receipt repeats the original's. `bound` is a
 * receipt already saved on this route. The database then compared the family with the original itself. */
async function resolveRegistryReplyRoute(
  found: { data: EdielRouteProfileRow | null; error: unknown }, communicationRouteId: string, companyId: string | null, selection: AckRouteSelection, bound: boolean, pair?: { sender: string; receiver: string },
): Promise<{ profile: EdielRouteProfileRow; runtime: EdielRouteRuntimeRow } | null> {
  if (!companyId) return null
  const profile = found.data as (EdielRouteProfileRow & { metadata?: unknown; business_code?: string | null }) | null
  if (found.error) throw found.error
  if (!profile) return null
  const family = (profile.metadata as Record<string, unknown> | null)?.replyFamily
  const { data: runtime, error: runtimeError } = await tenantDb(companyId).unscoped().from('ediel_route_runtime_v').select('*').eq('communication_route_id', communicationRouteId)
    .eq('company_id', companyId).eq('route_profile_id', profile.id).eq('environment', 'production').maybeSingle()
  if (runtimeError) throw runtimeError
  if (!runtime || !currentAckProfile(profile) || profile.is_active === false || runtime.is_enabled !== true || runtime.message_family !== REPLY_ROUTE_FAMILY || runtime.application_reference !== null
    || profile.business_code !== null || runtime.business_code !== null || (family !== 'PRODAT' && family !== 'UTILTS')
    || (!bound && replyFamilyOfReference(selection.applicationReference) !== family)
    || (pair && (profile.sender_ediel_id !== pair.sender || profile.receiver_ediel_id !== pair.receiver))) throw new Error('ediel_ack_route_profile_scope_mismatch')
  return { profile, runtime: { ...runtime, message_family: null } as EdielRouteRuntimeRow }
}

function sameTechnicalSubaddress(expected: string | null | undefined, ...aliases: (string | null | undefined)[]) {
  const values = aliases.map(sanitize).filter(value => value !== null)
  return values.length === 0 ? !sanitize(expected) : values.every(value => value === sanitize(expected))
}

// SIM-17. Only an unconfigured subaddress can come from the original.
// Re-read both stored messages and the complete route choice at each handoff.
async function mirrorsProdatSubaddress(message: EdielMessageRow, profile: EdielRouteProfileRow, runtime: EdielRouteRuntimeRow) {
  const address = message.receiver_sub_address
  if (!address || !message.related_message_id || !message.source_operation_id || !message.raw_payload
    || !['CONTRL', 'APERAK'].includes(message.message_family) || profile.counterparty_subaddress
    || [profile, runtime].some(row => row.subaddress_required || row.receiver_message_subaddress
      || row.receiver_subaddress || row.receiver_sub_address)) return false
  const { segments, una } = tokenizeEdifact(message.raw_payload)
  const headers = segments.filter(segment => segment.tag === 'UNB')
  if (headers.length !== 1 || segmentComposite(headers[0], 3, una)[2] !== address) return false
  const { data, error } = await supabaseService.rpc('ediel_ack_mirrors_prodat_subaddress_v1', {
    p_company_id: message.company_id, p_environment: message.environment, p_message_id: message.id,
    p_source_id: message.related_message_id, p_profile_id: profile.id, p_address: address,
    p_operation: message.source_operation_id, p_family: message.message_family,
  })
  if (error) throw error
  return data === true
}

export function isBoundEdielAck(message: EdielMessageRow): boolean {
  return isPrescribedEdielResponse(message)
    && (message.route_profile_id != null || message.source_operation_id?.startsWith('ediel_ack:') === true)
}

// sourceParties stores the address the original was delivered to as sender_email.
// mailbox can be a logical label. A second real address must corroborate it.
export async function originalEdielAckSmtpFrom(message: EdielMessageRow): Promise<string> {
  // Pure document readers also import config. Load the validator only for ACK routing.
  const { z } = await import('zod')
  const smtpAddress = z.email()
  const mailbox = sanitize(message.mailbox)?.toLowerCase()
  const original = sanitize(message.sender_email)?.toLowerCase() ?? mailbox
  if (!original || !smtpAddress.safeParse(original).success
    || (smtpAddress.safeParse(mailbox).success && mailbox !== original)) {
    throw new Error('ediel_original_mailbox_smtp_custody_required')
  }
  return original
}

// A queued response keeps its original technical UNB parties. Re-evaluate the
// complete profile set before comparing the saved ID. Filtering by ID up front
// would hide a newly active competitor. Never substitute a legal NAD identity.
export async function resolveQueuedEdielAckRoute(message: EdielMessageRow) {
  const family = message.message_family
  const code = message.message_code
  const environment = message.environment
  // Only an already committed technical reply may mirror an explicit empty
  // UNB 0026. Native technical source validation still runs before delivery.
  const sourcePrefix = `ediel_ack:${message.related_message_id}:CONTRL:`
  const sourceBound = !!sanitize(message.related_message_id) && !!message.source_operation_id?.startsWith(sourcePrefix)
    && message.source_operation_id.length > sourcePrefix.length
  // The database stores a CONTRL without 0026 only when the original lacks it too, on a route it compared with the
  // original. The saved file must show the same. Any other reply needs a profile with exactly its own reference.
  const routeBound = sourceBound && family === 'CONTRL' && code === 'CONTRL' && !message.application_reference
    && contrlWithoutReference(message)
  const applicationReference = message.application_reference ?? (routeBound ? '' : null)
  if (message.direction !== 'outbound' || !message.company_id || !message.communication_route_id
    || !message.route_profile_id || typeof applicationReference !== 'string' || !sanitize(message.sender_ediel_id)
    || !sanitize(message.receiver_ediel_id) || !sanitize(message.receiver_email) || message.message_standard !== 'edifact'
    || !(family === 'CONTRL' || family === 'APERAK' || family === 'UTILTS_ERR' || (family === 'UTILTS' && code === 'ERR'))) {
    throw new Error('ediel_ack_route_profile_basis_required')
  }
  const selection: AckRouteSelection = family === 'UTILTS'
    ? { family, code: 'ERR', environment, applicationReference }
    : { family, code, environment, applicationReference }
  // Atomic ACK persistence copies the reply UNB into these columns. Legal
  // parties and optional parsed projections are not transport identifiers.
  const technicalPair = sourceBound && family === 'CONTRL' && code === 'CONTRL'
    && message.source_operation_id === sourcePrefix + 'message' && message.sender_ediel_id && message.receiver_ediel_id
    ? {sender: message.sender_ediel_id, receiver: message.receiver_ediel_id} : undefined
  const { profile, runtime } = await resolveAckRoute(message.communication_route_id, message.company_id, selection, sourceBound, technicalPair, true,
    routeBound && message.sender_ediel_id && message.receiver_ediel_id
      ? { profileId: message.route_profile_id, sender: message.sender_ediel_id, receiver: message.receiver_ediel_id } : undefined)
  const originalFrom = await originalEdielAckSmtpFrom(message)
  if (sanitize(profile.smtp_from) && sanitize(profile.smtp_from)?.toLowerCase() !== originalFrom) {
    throw new Error('ediel_original_mailbox_smtp_custody_required')
  }
  const mirrored = await mirrorsProdatSubaddress(message, profile, runtime)
  if (profile.id !== message.route_profile_id || runtime.communication_route_active !== true
    || (profile.smtp_to != null && sanitize(profile.smtp_to)?.toLowerCase() !== sanitize(message.receiver_email)?.toLowerCase())
    || (profile.receiver_certificate_id ?? profile.certificate_id) !== (runtime.receiver_certificate_id ?? runtime.certificate_id)
    || profile.tls_required !== runtime.tls_required
    || profile.transport_security_mode !== runtime.transport_security_mode
    || profile.encryption_mode !== runtime.encryption_mode
    || sanitize(runtime.target_email)?.toLowerCase() !== sanitize(message.receiver_email)?.toLowerCase()
    || [profile, runtime].some(row =>
      row.message_standard !== 'edifact' || row.payload_format !== 'edifact'
      || row.sender_ediel_id !== message.sender_ediel_id || row.receiver_ediel_id !== message.receiver_ediel_id
      || sanitize(row.mailbox) !== sanitize(message.mailbox)
      || !sameTechnicalSubaddress(message.sender_sub_address, row.sender_subaddress, row.sender_sub_address)
      || (!mirrored && !sameTechnicalSubaddress(message.receiver_sub_address, row.receiver_message_subaddress,
        row.receiver_subaddress, row.receiver_sub_address))
      || (row.subaddress_required === true && !sanitize(message.receiver_sub_address)))) {
    throw new Error('ediel_ack_route_profile_scope_mismatch')
  }
  if (mirrored) {
    const address = { receiver_message_subaddress: message.receiver_sub_address }
    return { profile: { ...profile, ...address }, runtime: { ...runtime, ...address } }
  }
  return { profile, runtime }
}

export async function getEdielRouteRuntimeByCommunicationRouteId(
  communicationRouteId: string,
  options?: { companyId?: string | null; ackProfile?: EdielAckRouteProfileSelection; actorSettingId?: string }
): Promise<EdielRouteRuntimeRow | null> {
  const scopedCompanyId = sanitize(options?.companyId)
  const selection = options?.ackProfile
  if (selection !== undefined) {
    // The alternate UTILTS/ERR representation applies only to persisted rows.
    if (!selection || !['CONTRL', 'APERAK', 'UTILTS_ERR'].includes(selection.family)) {
      throw new Error('ediel_ack_route_profile_basis_required')
    }
    return (await resolveAckRoute(communicationRouteId, scopedCompanyId, selection)).runtime
  }
  let query = supabaseService
    .from('ediel_route_runtime_v')
    .select('*')
    .eq('communication_route_id', communicationRouteId)

  if (scopedCompanyId) {
    query = query.eq('company_id', scopedCompanyId)
  }
  const { data, error } = await query.maybeSingle()

  // Active-profile resolution requires a company scope so the extra profile
  // reads never run cross-tenant; unscoped callers keep the legacy behaviour.
  if (error && scopedCompanyId && error.code === 'PGRST116') {
    return resolveActiveRouteRuntime(communicationRouteId, scopedCompanyId, options?.actorSettingId)
  }
  if (error) throw error
  if (scopedCompanyId && data) {
    // Never route through an inactive profile, even when it is the only row.
    const activeQuery = supabaseService
      .from('ediel_route_profiles')
      .select('id,company_id,communication_route_id,is_active,metadata,certificate_id,receiver_certificate_id,actor_setting_id,own_subaddress')
      .eq('id', data.route_profile_id)
      .eq('communication_route_id', communicationRouteId)
      .eq('company_id', scopedCompanyId)
    const { data: owner, error: ownerError } = await activeQuery.maybeSingle()
    if (ownerError) throw ownerError
    if (!owner || owner.id !== data.route_profile_id || owner.communication_route_id !== communicationRouteId
      || owner.company_id !== data.company_id || !(owner.is_active === true || owner.is_active === null)) {
      throw routeProfileConfigError('ediel_route_profile_inactive')
    }
    return withGridOwnerProtection(data as EdielRouteRuntimeRow, owner, options?.actorSettingId)
  }
  return (data as EdielRouteRuntimeRow | null) ?? null
}

export function resolveEffectiveReceiverEdielId(params: {
  runtime?: Pick<EdielRouteRuntimeRow, 'receiver_ediel_id'> | null
  gridOwnerEdielId?: string | null
}): string | null {
  return sanitize(params.runtime?.receiver_ediel_id) ?? sanitize(params.gridOwnerEdielId) ?? null
}

export function buildEdielRouteRuntimeIssues(params: {
  runtime: EdielRouteRuntimeRow
  gridOwnerEdielId?: string | null
}): EdielRouteRuntimeIssue[] {
  const issues: EdielRouteRuntimeIssue[] = []
  const effectiveReceiverEdielId = resolveEffectiveReceiverEdielId(params)

  if (!params.runtime.communication_route_active) {
    issues.push({
      key: 'route_inactive',
      severity: 'error',
      label: 'Communication route är inaktiv',
      resolution: 'Aktivera routen innan den används i runtime.',
    })
  }

  if (!params.runtime.is_enabled) {
    issues.push({
      key: 'profile_disabled',
      severity: 'error',
      label: 'Ediel-profilen är avstängd',
      resolution: 'Aktivera Ediel-profilen på routen.',
    })
  }

  if (!sanitize(params.runtime.target_email)) {
    issues.push({
      key: 'target_email_missing',
      severity: 'warning',
      label: 'target_email saknas',
      resolution: 'Fyll i target_email för tydlig SMTP-mottagare och spårbar sändning.',
    })
  }

  if (!sanitize(params.runtime.sender_ediel_id)) {
    issues.push({
      key: 'sender_ediel_id_missing',
      severity: 'error',
      label: 'sender_ediel_id saknas',
      resolution: 'Fyll i sender_ediel_id på routeprofilen.',
    })
  }

  if (!effectiveReceiverEdielId) {
    issues.push({
      key: 'receiver_ediel_id_missing',
      severity: 'error',
      label: 'receiver_ediel_id saknas',
      resolution: 'Fyll i receiver_ediel_id på routeprofilen eller grid_owners.ediel_id.',
    })
  }

  if (!sanitize(params.runtime.mailbox)) {
    issues.push({
      key: 'mailbox_missing',
      severity: 'error',
      label: 'mailbox saknas',
      resolution: 'Fyll i mailbox på routeprofilen så rätt Ediel-brevlåda används.',
    })
  }

  if (routeRequiresSubaddress(params.runtime)) {
    const senderSubaddress = effectiveSenderSubaddress(params.runtime)
    const receiverSubaddress = effectiveReceiverSubaddress(params.runtime)
    if (!senderSubaddress && !receiverSubaddress) {
      issues.push({
        key: 'subaddress_required_missing',
        severity: 'error',
        label: 'Route saknar registrerad subadress',
        resolution: 'Kontrollera route-inställningar innan meddelandet skickas. Den här routen är markerad som subadresskrävande.',
      })
    }
  }

  issues.push(...evaluateProductionTransportSecurity({ runtime: params.runtime }).issues)

  return issues
}

export function explainEdielRouteRuntime(params: {
  runtime: EdielRouteRuntimeRow
  gridOwnerEdielId?: string | null
}): EdielRouteRuntimeExplanation {
  const effectiveReceiverEdielId = resolveEffectiveReceiverEdielId(params)
  const issues = buildEdielRouteRuntimeIssues(params)
  const isReadyForOutbound = issues.every((issue) => issue.severity !== 'error')

  const summary = isReadyForOutbound
    ? `Route ${params.runtime.route_name} används i runtime eftersom communication route är aktiv, Ediel-profilen är aktiverad och kritiska fält finns på plats.`
    : `Route ${params.runtime.route_name} är inte redo i runtime eftersom minst ett blockerande route- eller profilfält saknas.`

  return {
    route: params.runtime,
    effectiveReceiverEdielId,
    issues,
    isReadyForOutbound,
    summary,
  }
}

/**
 * Legacy-only default helper.
 *
 * Canonical EDIFACT families require message-level context and must resolve
 * Application Reference through the canonical rulebooks. A route/subaddress is
 * not sufficient evidence and may never manufacture a protocol value.
 */
export function buildDefaultApplicationReference(params: {
  actorSubAddress?: string | null
  process: string
}) {
  const process = sanitize(params.process)?.toUpperCase() ?? 'EDIEL'
  if (['PRODAT', 'UTILTS', 'UTILTS_ERR', 'APERAK', 'CONTRL'].includes(process)) {
    throw new Error(`canonical_application_reference_message_context_required:${process}`)
  }

  const rawSub = sanitize(params.actorSubAddress)?.toUpperCase() ?? 'DDQ'
  const sub = rawSub.includes('DGI') ? 'DGI' : rawSub.includes('DDQ') ? 'DDQ' : rawSub.slice(0, 3) || 'DDQ'
  return `23-${sub}-${process.replace(/[^A-Z0-9]/g, '').slice(0, 6)}`.slice(0, 14)
}
