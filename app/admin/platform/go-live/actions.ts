'use server'

import { stockholmDateTimeInputToUtc } from '@/lib/time/stockholm'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { retryProductionApprovalAfterSave } from '@/lib/ediel/productionApprovalRetry'
import { supabaseService } from '@/lib/supabase/service'
import { logAdminActionAndUsage } from '@/lib/audit/actionLogger'
import { PLATFORM_EVIDENCE, registerPlatformEvidence, type PlatformEvidenceType } from '@/lib/ediel/certificationEvidence'
import {
  provisionTenantWebsiteIntegration,
  TenantWebsiteProvisioningError,
} from '@/lib/integrations/tenantWebsiteProvisioning'
import { selectTenantWebsitePrimaryClient } from '@/lib/integrations/tenantWebsiteClient'

function text(formData: FormData, key: string): string {
  return String(formData.get(key) ?? '').trim()
}

function evidenceInstant(form: FormData, field: 'tested_at' | 'valid_until', offsetField: 'tested_offset' | 'valid_until_offset') {
  const value = text(form, field)
  const offset = text(form, offsetField)
  if (form.getAll(field).length > 1 || form.getAll(offsetField).length > 1 || (!value && offset)) {
    throw new Error('Kontrollera datum och tidsval.')
  }
  return value ? stockholmDateTimeInputToUtc(value, offset || null) : null
}

function validHttpsUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('Adressen är inte en giltig URL.')
  }
  if (url.protocol !== 'https:') throw new Error('Production-adresser måste använda https://.')
  return url.toString()
}

function parseOrigins(value: string): string[] {
  const raw = value.split(/[\n,;]+/).map((item) => item.trim()).filter(Boolean)
  const origins = raw.map((item) => {
    const url = new URL(validHttpsUrl(item))
    return url.origin
  })
  return Array.from(new Set(origins))
}

function returnPath(companyId: string) {
  return `/admin/platform/go-live/${companyId}`
}

function finish(companyId: string, status: 'prepared' | 'blocked' | 'error', message: string): never {
  const params = new URLSearchParams({ status, message })
  redirect(`${returnPath(companyId)}?${params.toString()}`)
  throw new Error('redirect_failed')
}

/** Registrerar eller återkallar TGT eller RESTORE_REPLAY för hela plattformen. Övriga bevis läser eller mäter systemet självt. */
export async function savePlatformEvidenceAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess()
  const companyId = text(formData, 'company_id')
  const evidenceType = text(formData, 'evidence_type').toUpperCase() as PlatformEvidenceType
  const decision = text(formData, 'evidence_status') === 'revoked' ? 'revoked' : 'approved'
  const externalReference = text(formData, 'external_reference') || null
  const documentReference = text(formData, 'evidence_document_reference') || null
  const reason = text(formData, 'reason') || null

  if (!companyId) throw new Error('Bolag saknas.')
  if (!PLATFORM_EVIDENCE.includes(evidenceType)) throw new Error('Bara TGT och RESTORE_REPLAY registreras för hand.')
  if (text(formData, 'confirmation') !== 'APPROVE EVIDENCE') finish(companyId, 'error', 'Skriv APPROVE EVIDENCE för att bekräfta. Beviset gäller alla bolag.')
  if (decision === 'approved' && (!externalReference || !documentReference)) finish(companyId, 'error', 'Beviset kräver en extern referens och en dokumentreferens.')
  if (decision === 'revoked' && !reason) finish(companyId, 'error', 'Skriv varför beviset återkallas.')

  let testedAt: string | null = null
  let validUntil: string | null = null
  try {
    if (decision === 'approved') {
      testedAt = evidenceInstant(formData, 'tested_at', 'tested_offset')
      validUntil = evidenceInstant(formData, 'valid_until', 'valid_until_offset')
    }
  } catch {
    finish(companyId, 'error', 'Kontrollera datum och svensk tid. Välj sommartid eller vintertid för klockslag som inträffar två gånger.')
  }
  if (decision === 'approved') {
    if (!testedAt) finish(companyId, 'error', 'Testdatum krävs.')
    if (Date.parse(testedAt) > Date.now()) finish(companyId, 'error', 'Testdatumet får inte ligga i framtiden.')
    if (validUntil && Date.parse(validUntil) <= Date.now()) finish(companyId, 'error', 'Beviset har redan gått ut.')
  }

  let evidenceId: string
  try {
    evidenceId = await registerPlatformEvidence({ actorUserId: admin.userId, type: evidenceType, decision, externalReference, documentReference, testedAt, validUntil, reason })
  } catch (error) {
    if (String((error as { message?: unknown } | null)?.message ?? '').includes('platform_evidence_forbidden')) finish(companyId, 'blocked', 'Bara en superadmin får godkänna plattformens bevis. Inget ändrades.')
    throw error
  }

  // Beviset gäller plattformen. Därför står inget bolag i loggen.
  await logAdminActionAndUsage({
    companyId: null,
    actorUserId: admin.userId,
    action: `platform_evidence.${decision}`,
    label: `Plattformsbevis ${evidenceType}: ${decision}`,
    entityType: 'ediel_platform_evidence',
    entityId: evidenceId,
    source: 'platform_go_live_superadmin',
    metadata: { evidence_type: evidenceType, external_reference: externalReference, evidence_document_reference: documentReference, tested_at: testedAt, valid_until: validUntil, reason },
  })

  if (decision === 'approved') retryProductionApprovalAfterSave(null)
  revalidatePath('/admin/platform/go-live', 'layout')
  finish(companyId, 'prepared', decision === 'approved' ? `${evidenceType} är godkänt för hela plattformen.` : `${evidenceType} är återkallat för hela plattformen.`)
}

export async function verifyTenantWebsiteGoLiveAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess()
  const companyId = text(formData, 'company_id')
  if (!companyId) throw new Error('Bolag saknas.')

  const customerPortalUrl = validHttpsUrl(text(formData, 'customer_portal_url'))
  const allowedOrigins = parseOrigins(text(formData, 'allowed_origins'))
  if (allowedOrigins.length === 0) {
    finish(companyId, 'error', 'Minst en tillåten https-origin krävs för hemsidan.')
  }

  const { data: clientRows, error: clientError } = await supabaseService
    .from('integration_api_clients')
    .select('id,name,status,rate_limit_per_minute,primary_text:metadata->>primary,environment_text:metadata->>environment')
    .eq('company_id', companyId)
    .eq('profile_key', 'tenant_website')
    .is('deleted_at', null)
    .in('status', ['active', 'paused'])
    .order('status', { ascending: true })
    .order('created_at', { ascending: false })
  if (clientError) throw clientError
  const currentClient = selectTenantWebsitePrimaryClient(clientRows ?? [])

  if (!currentClient) {
    finish(
      companyId,
      'blocked',
      'Ingen hemside-API-klient finns ännu. Skapa först tenant_website-klienten från API-klientsidan så att den nya nyckeln kan visas exakt en gång, och kör därefter verifieringen här.',
    )
  }

  const provisioned = await provisionTenantWebsiteIntegration({
    companyId,
    actorUserId: admin.userId,
    idempotencyKey: `tenant-website:${companyId}:production`,
    environment: 'production',
    clientName: currentClient.name,
    allowedOrigins,
    rateLimitPerMinute: currentClient.rate_limit_per_minute ?? 120,
    customerPortalUrl,
    webhook: null,
  }).catch((error: unknown) => {
    if (error instanceof TenantWebsiteProvisioningError && error.code === 'TENANT_PUBLIC_LEGAL_SLUG_REQUIRED') {
      finish(companyId, 'blocked', error.message)
    }
    throw error
  })

  await logAdminActionAndUsage({
    companyId,
    actorUserId: admin.userId,
    action: provisioned.launchReady
      ? 'tenant_website.go_live_verified'
      : 'tenant_website.go_live_blocked',
    label: provisioned.launchReady
      ? 'Webb & Mina sidor verifierad'
      : 'Webb & Mina sidor blockerad',
    entityType: 'integration_api_client',
    entityId: provisioned.apiClientId,
    source: 'platform_go_live_superadmin',
    metadata: {
      receipt_id: provisioned.receiptId,
      reused_existing_client: provisioned.reusedExistingClient,
      allowed_origins: allowedOrigins,
      customer_portal_url: customerPortalUrl,
      launch_ready: provisioned.launchReady,
      readiness_blockers: provisioned.readinessBlockers,
      readiness_warnings: provisioned.readinessWarnings,
      contract_schema_version: provisioned.contractSchemaVersion,
    },
  })

  revalidatePath(returnPath(companyId))
  revalidatePath('/admin/platform/api-clients')

  if (!provisioned.launchReady) {
    const blockers = provisioned.readinessBlockers.map((item) => item.message).join(' · ')
    finish(companyId, 'blocked', blockers || 'Webb & Mina sidor är fortfarande blockerade efter verifieringen.')
  }

  finish(
    companyId,
    'prepared',
    'Webb & Mina sidor verifierades med befintlig API-nyckel. Ingen credential roterades.',
  )
}
