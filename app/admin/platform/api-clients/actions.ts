'use server'

import {
  formatRevokeReason,
  isCredentialRevokeKind,
  stopCredentialLinkedWebhooks,
  type CredentialRevokeKind,
} from '@/lib/integrations/webhookCredentialPolicy'
import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import {
  generateIntegrationApiToken,
  normalizeIntegrationApiScopes,
  parseMultiValueText,
} from '@/lib/integrations/apiClientSecrets'
import { recommendedPermissionGroups, scopesForPermissionGroups } from '@/lib/integrations/apiClientScopes'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import { provisionTenantWebsiteIntegration, TenantWebsiteProvisioningError } from '@/lib/integrations/tenantWebsiteProvisioning'
import { getCompanyById } from '@/lib/tenant/governance'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { reconcileTenantWebsiteCapabilities } from '@/lib/integrations/tenantWebsiteReadiness'
import { isTenantWebsiteIntegrationClient } from '@/lib/integrations/tenantWebsiteClient'
import {
  WEBSITE_APPLICATION_REFERENCE_LOCATION,
  WEBSITE_INTEGRATION_BASE_URL,
  WEBSITE_INTEGRATION_OPENAPI_URL,
  WEBSITE_TENANT_REQUIRED_ENVIRONMENT_VARIABLES,
} from '@/lib/integrations/websiteIntegrationContract'

export type CreateApiClientState = {
  ok: boolean
  message: string
  token?: string
  keyPrefix?: string
  clientId?: string
  launchReady?: boolean
  readinessBlockers?: string[]
  readinessWarnings?: string[]
}

function text(formData: FormData, key: string): string {
  return String(formData.get(key) ?? '').trim()
}

function intValue(formData: FormData, key: string, fallback: number): number {
  const parsed = Number.parseInt(String(formData.get(key) ?? ''), 10)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(parsed, 1), 5000)
}

function nullableDate(formData: FormData, key: string): string | null {
  const value = text(formData, key)
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString()
}

function normalizedWebhookRef(value: string): string | null {
  const cleaned = value.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_').replace(/_+/g, '_')
  return cleaned || null
}

function validWebhookUrl(value: string): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:') return null
    return url.toString()
  } catch {
    return null
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>
    const message = record.message ?? record.error_description ?? record.error
    if (typeof message === 'string') return message
  }
  return 'Åtgärden kunde inte utföras.'
}

async function auditApiClient(input: {
  action: string
  actorUserId: string
  companyId: string | null
  clientId: string
  metadata?: Record<string, unknown>
}) {
  await supabaseService
    .from('audit_logs')
    .insert({
      company_id: input.companyId,
      actor_user_id: input.actorUserId,
      entity_type: 'integration_api_client',
      entity_id: input.clientId,
      action: input.action,
      old_values: null,
      new_values: null,
      metadata: input.metadata ?? {},
    })
    .then(() => null)
}


async function reconcileAndPersistTenantWebsiteClientReadiness(input: {
  clientId: string
  actorUserId: string
}) {
  const { data, error } = await supabaseService
    .from('integration_api_clients')
    .select(
      'id,company_id,name,status,key_prefix,secret_hash,scopes,allowed_ips,allowed_origins,metadata,rate_limit_per_minute,expires_at,profile_key',
    )
    .eq('id', input.clientId)
    .maybeSingle()
  if (error) throw error
  if (!data || data.profile_key !== 'tenant_website') return null

  const client = data as IntegrationApiClient & { profile_key?: string | null }
  const readiness = await reconcileTenantWebsiteCapabilities({
    companyId: client.company_id,
    actorUserId: input.actorUserId,
    client,
  })
  const { error: persistError } = await supabaseService
    .from('integration_api_clients')
    .update({
      launch_ready: readiness.complete_tenant_website_ready,
      launch_blockers: readiness.blockers,
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.clientId)
    .eq('company_id', client.company_id)
  if (persistError) throw persistError
  return readiness
}

// The first smoke check may stop while the company is still onboarding.
// Verify the failed receipt and its client before referring to a saved client.
async function websiteClientAwaitingActivation(companyId: string, error: TenantWebsiteProvisioningError) {
  const company = await getCompanyById(companyId)
  if (company?.id !== companyId || company.status !== 'onboarding') return false
  const receipt = await tenantSelect(companyId, 'tenant_website_installation_receipts', 'api_client_id')
    .eq('environment', 'production').eq('profile_key', 'tenant_website')
    .eq('idempotency_key', `tenant-website:${companyId}:production`)
    .eq('state', 'failed').eq('failure_code', error.code).eq('failure_message', error.message)
    .maybeSingle<{ api_client_id: string | null }>()
  const id = receipt.data?.api_client_id
  if (receipt.error || typeof id !== 'string' || !id) return false
  const client = await tenantSelect(companyId, 'integration_api_clients', 'id')
    .eq('id', id).eq('profile_key', 'tenant_website').eq('status', 'active').eq('launch_ready', false)
    .is('deleted_at', null).is('revoked_at', null).maybeSingle<{ id: string }>()
  return !client.error && client.data?.id === id
}

export async function createIntegrationApiClientAction(
  _previousState: CreateApiClientState,
  formData: FormData
): Promise<CreateApiClientState> {
  try {
    const context = await requirePlatformAdminActionAccess()
    const companyId = text(formData, 'companyId')
    const name = text(formData, 'name') || 'Tenant website integration'
    if (!companyId) return { ok: false, message: 'Välj bolag.' }

    const allowedOrigins = parseMultiValueText(formData.get('allowedOrigins'))
    if (allowedOrigins.length === 0) {
      return {
        ok: false,
        message: 'Ange minst en tillåten HTTPS-origin för tenantens webbplats.',
      }
    }
    const rateLimit = intValue(formData, 'rateLimitPerMinute', 120)
    const customerPortalUrl = text(formData, 'customerPortalUrl')
    if (!customerPortalUrl) {
      return { ok: false, message: 'Ange tenantens fullständiga HTTPS-adress till Mina sidor.' }
    }
    const webhookUrlInput = text(formData, 'webhookUrl')
    const webhookUrl = validWebhookUrl(webhookUrlInput)
    const webhookEventTypes = parseMultiValueText(formData.get('webhookEventTypes'))
    const webhookSigningSecretRef = normalizedWebhookRef(
      text(formData, 'webhookSigningSecretRef'),
    )
    if (webhookUrlInput && !webhookUrl) {
      return { ok: false, message: 'Webhook URL måste börja med https://.' }
    }

    const provisioned = await provisionTenantWebsiteIntegration({
      companyId,
      actorUserId: context.userId,
      idempotencyKey: `tenant-website:${companyId}:production`,
      environment: 'production',
      clientName: name,
      allowedOrigins,
      rateLimitPerMinute: rateLimit,
      customerPortalUrl,
      webhook: webhookUrl
        ? {
            endpointUrl: webhookUrl,
            eventTypes:
              webhookEventTypes.length > 0
                ? webhookEventTypes
                : [
                    'customer.created',
                    'customer.updated',
                    'customer_number.assigned',
                    'customer_application.accepted',
                    'customer_application.status_changed',
                    'contract.application_received',
                    'contract.confirmation_sent',
                    'contract.cooling_off_sent',
                    'supplier_switch.updated',
                    'invoice.created',
                    'invoice.sent',
                    'invoice.disputed',
                    'metering_values.updated',
                  ],
            signingSecretRef: webhookSigningSecretRef,
          }
        : null,
    })

    await auditApiClient({
      action: provisioned.reusedExistingClient
        ? 'api_client.provisioning_resumed'
        : 'api_client.provisioned',
      actorUserId: context.userId,
      companyId,
      clientId: provisioned.apiClientId,
      metadata: {
        receipt_id: provisioned.receiptId,
        tenant_reference: provisioned.tenantReference,
        environment: provisioned.environment,
        contract_schema_version: provisioned.contractSchemaVersion,
        visible_contract_count: provisioned.visibleContractCount,
        allowed_origins: allowedOrigins,
        customer_portal_url: provisioned.portalUrl,
        webhook_subscription_id: provisioned.webhookSubscriptionId,
        launch_ready: provisioned.launchReady,
        readiness_blockers: provisioned.readinessBlockers,
        readiness_warnings: provisioned.readinessWarnings,
      },
    })

    revalidatePath('/admin/platform/api-clients')
    revalidatePath(`/admin/companies/${companyId}`)
    const readinessBlockers = provisioned.readinessBlockers.map((blocker) => blocker.message)
    const readinessWarnings = provisioned.readinessWarnings.map((warning) => warning.message)
    if (!provisioned.credential) {
      return {
        ok: provisioned.launchReady,
        message: provisioned.launchReady
          ? 'Befintlig primär tenant-klient verifierades och återanvändes. Ingen ny token skapades.'
          : 'Befintlig tenant-klient återanvändes men är blockerad tills readiness-brister har åtgärdats.',
        clientId: provisioned.apiClientId,
        launchReady: provisioned.launchReady,
        readinessBlockers,
        readinessWarnings,
      }
    }
    return {
      ok: provisioned.launchReady,
      message: provisioned.launchReady
        ? 'Tenantintegrationen skapades och verifierades. Kopiera token nu; den visas bara en gång.'
        : 'API-klienten skapades och token måste kopieras nu, men integrationen är blockerad tills readiness-brister har åtgärdats.',
      token: provisioned.credential.token,
      keyPrefix: provisioned.credential.keyPrefix,
      clientId: provisioned.apiClientId,
      launchReady: provisioned.launchReady,
      readinessBlockers,
      readinessWarnings,
    }
  } catch (error) {
    if (
      error instanceof TenantWebsiteProvisioningError &&
      error.code === 'TENANT_INTEGRATION_SMOKE_FAILED' &&
      error.message === 'Smoke route /api/v1/integration/context failed: tenant_onboarding.' &&
      await websiteClientAwaitingActivation(text(formData, 'companyId'), error).catch(() => false)
    ) {
      return {
        ok: false,
        message: 'API-klienten är sparad. Webbplatsen är inte live eftersom bolaget ännu inte är aktivt. Kontrollera Diagnostisera hemsidans avtal under Avancerat och välj Spara avancerat. Slutför aktiveringen i Bolag och välj sedan Sätt live / revalidera.',
      }
    }
    return { ok: false, message: errorMessage(error) }
  }
}

export async function setIntegrationApiClientStatusAction(formData: FormData) {
  const context = await requirePlatformAdminActionAccess()
  const clientId = text(formData, 'clientId')
  const status = text(formData, 'status')
  const reason = text(formData, 'reason') || null

  if (!clientId) throw new Error('API-klient saknas.')
  if (!['active', 'paused', 'revoked'].includes(status)) throw new Error('Ogiltig status.')

  const { data: current, error: currentError } = await supabaseService
    .from('integration_api_clients')
    .select('id,company_id,status,profile_key,scopes')
    .eq('id', clientId)
    .maybeSingle()

  if (currentError) throw currentError
  if (!current) throw new Error('API-klienten hittades inte.')

  if (status === 'active' && isTenantWebsiteIntegrationClient(current)) {
    throw new Error(
      'TENANT_WEBSITE_ACTIVATION_REQUIRES_CANONICAL_GO_LIVE: använd det canonicala go-live-flödet (Sätt bolaget live) i stället för generell statusaktivering.',
    )
  }

  const payload: Record<string, unknown> = {
    status,
    updated_at: new Date().toISOString(),
  }

  // F45: every new revocation records its kind. Key rotation keeps linked
  // webhooks; security revocation and tenant offboarding stop them.
  const rawRevokeKind = text(formData, 'revokeKind')
  const revokeKind: CredentialRevokeKind | null = status === 'revoked'
    ? (isCredentialRevokeKind(rawRevokeKind) ? rawRevokeKind : null)
    : null
  if (status === 'revoked' && !revokeKind) {
    throw new Error('Välj återkallelsetyp: key_rotation, security_revocation eller tenant_offboarding.')
  }
  if (status === 'revoked' && revokeKind) {
    payload.revoked_by = context.userId
    payload.revoked_at = new Date().toISOString()
    payload.revoke_reason = formatRevokeReason(revokeKind, reason)
  }

  if (status === 'active') {
    payload.revoked_by = null
    payload.revoked_at = null
    payload.revoke_reason = null
    payload.launch_ready = false
    payload.launch_blockers = [{ code: 'canonical_readiness_revalidation_pending' }]
  } else {
    payload.launch_ready = false
    payload.launch_blockers = [{ code: `api_client_${status}` }]
  }

  const { error } = await supabaseService
    .from('integration_api_clients')
    .update(payload)
    .eq('id', clientId)

  if (error) throw error

  const stoppedWebhooks = revokeKind
    ? await stopCredentialLinkedWebhooks({
        companyId: current.company_id,
        clientId,
        kind: revokeKind,
        actorUserId: context.userId,
      })
    : 0

  const readiness = status === 'active'
    ? await reconcileAndPersistTenantWebsiteClientReadiness({
        clientId,
        actorUserId: context.userId,
      })
    : null

  await auditApiClient({
    action: `api_client.${status}`,
    actorUserId: context.userId,
    companyId: current.company_id,
    clientId,
    metadata: {
      previous_status: current.status,
      reason,
      revoke_kind: revokeKind,
      stopped_webhook_subscriptions: stoppedWebhooks,
      launch_ready: readiness?.complete_tenant_website_ready ?? false,
      readiness_blockers: readiness?.blockers ?? [],
    },
  })

  revalidatePath('/admin/platform/api-clients')
}


export async function updateIntegrationApiClientPermissionsAction(formData: FormData) {
  const context = await requirePlatformAdminActionAccess()
  const clientId = text(formData, 'clientId')
  if (!clientId) throw new Error('API-klient saknas.')

  const permissionGroups = formData.getAll('permissionGroups').map((value) => String(value))
  const groupedScopes = scopesForPermissionGroups(permissionGroups)
  const directScopes = normalizeIntegrationApiScopes(formData.getAll('scopes'))
  const scopes = Array.from(new Set([...groupedScopes, ...directScopes]))
  const allowedOrigins = parseMultiValueText(formData.get('allowedOrigins'))

  if (scopes.length === 0) throw new Error('Välj minst en behörighetsgrupp.')

  const { data: current, error: currentError } = await supabaseService
    .from('integration_api_clients')
    .select('id,company_id,status,profile_key,scopes,permission_groups,allowed_origins,metadata')
    .eq('id', clientId)
    .maybeSingle()

  if (currentError) throw currentError
  if (!current) throw new Error('API-klienten hittades inte.')

  const metadata = current.metadata && typeof current.metadata === 'object' && !Array.isArray(current.metadata)
    ? current.metadata as Record<string, unknown>
    : {}
  const hasCanonicalGoLive =
    metadata.go_live_flow === 'canonical_tenant_website_v2'
    && typeof metadata.provisioning_receipt_id === 'string'
    && metadata.provisioning_receipt_id.trim().length > 0
  const alreadyCanonicalTenantWebsite =
    current.profile_key === 'tenant_website' && hasCanonicalGoLive

  // Promoting an already-active non-canonical client to tenant_website would
  // skip the activation guard (old.status=active) and let reconcile mark
  // launch_ready without a go-live receipt. Force pause so go-live is required.
  const mustPauseForCanonicalGoLive =
    current.status === 'active' && !alreadyCanonicalTenantWebsite

  const { error } = await supabaseService
    .from('integration_api_clients')
    .update({
      scopes,
      permission_groups: permissionGroups,
      profile_key: 'tenant_website',
      ...(mustPauseForCanonicalGoLive ? { status: 'paused' as const } : {}),
      launch_ready: false,
      launch_blockers: [{
        code: mustPauseForCanonicalGoLive
          ? 'TENANT_WEBSITE_PERMISSIONS_REQUIRE_CANONICAL_GO_LIVE'
          : 'canonical_readiness_revalidation_pending',
      }],
      allowed_origins: allowedOrigins,
      metadata: {
        ...metadata,
        permission_groups: permissionGroups,
        allowed_origins: allowedOrigins,
        required_environment_variables: WEBSITE_TENANT_REQUIRED_ENVIRONMENT_VARIABLES,
        api_base_url: WEBSITE_INTEGRATION_BASE_URL,
        openapi_url: WEBSITE_INTEGRATION_OPENAPI_URL,
        application_reference_location: WEBSITE_APPLICATION_REFERENCE_LOCATION,
        tenant_identity_source: 'api_key',
        updated_from: 'superadmin_api_permission_ui',
      },
      updated_at: new Date().toISOString(),
    })
    .eq('id', clientId)

  if (error) throw error

  const readiness = await reconcileAndPersistTenantWebsiteClientReadiness({
    clientId,
    actorUserId: context.userId,
  })

  await auditApiClient({
    action: 'api_client.permissions_updated',
    actorUserId: context.userId,
    companyId: current.company_id,
    clientId,
    metadata: {
      previous_scopes: current.scopes,
      previous_permission_groups: current.permission_groups,
      scopes,
      permissionGroups,
      allowedOrigins,
      launch_ready: readiness?.complete_tenant_website_ready ?? false,
      readiness_blockers: readiness?.blockers ?? [],
    },
  })

  revalidatePath('/admin/platform/api-clients')
  revalidatePath(`/admin/companies/${current.company_id}`)
}

export async function rotateIntegrationApiClientTokenAction(formData: FormData) {
  const context = await requirePlatformAdminActionAccess()
  const clientId = text(formData, 'clientId')
  if (!clientId) throw new Error('API-klient saknas.')

  const { data: current, error: currentError } = await supabaseService
    .from('integration_api_clients')
    .select('id,company_id,name,status,key_prefix,metadata')
    .eq('id', clientId)
    .maybeSingle()

  if (currentError) throw currentError
  if (!current) throw new Error('API-klienten hittades inte.')
  if (current.status !== 'active' && current.status !== 'paused') throw new Error('Endast aktiva eller pausade API-klienter kan roteras.')

  const metadata = current.metadata && typeof current.metadata === 'object' && !Array.isArray(current.metadata)
    ? current.metadata as Record<string, unknown>
    : {}

  const tokenData = generateIntegrationApiToken()
  const { error } = await supabaseService
    .from('integration_api_clients')
    .update({
      key_prefix: tokenData.keyPrefix,
      secret_hash: tokenData.secretHash,
      updated_at: new Date().toISOString(),
      metadata: {
        ...metadata,
        rotated_from_prefix: current.key_prefix,
        token_display: 'shown_once_on_rotate',
      },
    })
    .eq('id', clientId)

  if (error) throw error

  await auditApiClient({
    action: 'api_client.key_rotated',
    actorUserId: context.userId,
    companyId: current.company_id,
    clientId,
    metadata: { previous_key_prefix: current.key_prefix, new_key_prefix: tokenData.keyPrefix },
  })

  revalidatePath('/admin/platform/api-clients')
  revalidatePath(`/admin/companies/${current.company_id}`)
}

export async function deleteIntegrationApiClientAction(formData: FormData) {
  const context = await requirePlatformAdminActionAccess()
  const clientId = text(formData, 'clientId')

  if (!clientId) throw new Error('API-klient saknas.')

  const { data: current, error: currentError } = await supabaseService
    .from('integration_api_clients')
    .select('id,company_id,name,status,key_prefix,scopes,allowed_origins,allowed_ips,rate_limit_per_minute,last_used_at,expires_at,created_at,metadata')
    .eq('id', clientId)
    .maybeSingle()

  if (currentError) throw currentError
  if (!current) throw new Error('API-klienten hittades inte.')
  if (current.status === 'active') {
    throw new Error('Aktiva API-nycklar måste återkallas innan de kan raderas.')
  }

  await auditApiClient({
    action: 'api_client.deleted',
    actorUserId: context.userId,
    companyId: current.company_id,
    clientId,
    metadata: {
      deleted_client: {
        name: current.name,
        status: current.status,
        key_prefix: current.key_prefix,
        scopes: current.scopes,
        allowed_origins: current.allowed_origins,
        allowed_ips: current.allowed_ips,
        rate_limit_per_minute: current.rate_limit_per_minute,
        last_used_at: current.last_used_at,
        expires_at: current.expires_at,
        created_at: current.created_at,
        metadata: current.metadata,
      },
      deletion_mode: 'superadmin_old_api_key_cleanup',
    },
  })

  const { error } = await supabaseService
    .from('integration_api_clients')
    .delete()
    .eq('id', clientId)

  if (error) throw error

  revalidatePath('/admin/platform/api-clients')
}
