'use server'

import { stockholmDateTimeInputToUtc } from '@/lib/time/stockholm'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { logAdminActionAndUsage } from '@/lib/audit/actionLogger'
import {
  REQUIRED_PRODUCTION_EVIDENCE,
  recordEdielCertificationEvidence,
  type EdielCertificationEvidenceType,
} from '@/lib/ediel/certificationEvidence'
import { recordLimitedPilotEvidence } from '@/lib/ediel/capabilityGates'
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

export async function saveCertificationEvidenceAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess()
  const companyId = text(formData, 'company_id')
  const evidenceType = text(formData, 'evidence_type').toUpperCase() as EdielCertificationEvidenceType
  const status = text(formData, 'evidence_status') || 'passed'
  const externalReference = text(formData, 'external_reference')
  const evidenceDocumentReference = text(formData, 'evidence_document_reference')
  const pilot = evidenceType === 'LIMITED_PILOT'
  const reason = text(formData, 'reason')

  if (!companyId) throw new Error('Bolag saknas.')
  if (!REQUIRED_PRODUCTION_EVIDENCE.includes(evidenceType)) throw new Error('Ogiltig evidenstyp.')
  if (!['pending', 'passed', 'failed', 'revoked'].includes(status)) throw new Error('Ogiltig evidensstatus.')

  if (status === 'passed') {
    if (text(formData, 'confirmation') !== 'APPROVE EVIDENCE') {
      finish(companyId, 'error', 'Skriv APPROVE EVIDENCE för att attestera ett externt production-bevis.')
    }
    if (!externalReference || !evidenceDocumentReference) {
      finish(companyId, 'error', 'Godkänd evidens kräver extern referens och dokument- eller bevisreferens.')
    }
  } else if (!reason) {
    finish(companyId, 'error', 'Orsak krävs när evidensen inte markeras godkänd.')
  }

  let testedAt: string | null
  let validUntil: string | null
  try {
    testedAt = pilot ? null : evidenceInstant(formData, 'tested_at', 'tested_offset')
    validUntil = evidenceInstant(formData, 'valid_until', 'valid_until_offset')
  } catch {
    finish(companyId, 'error', 'Kontrollera datum och svensk tid. Välj sommartid eller vintertid för klockslag som inträffar två gånger.')
  }
  if (!pilot && status === 'passed' && !testedAt) finish(companyId, 'error', 'Testdatum krävs för godkänd evidens.')

  if (pilot) {
    // Pilotbeviset har en skrivare och bevisas av ett verkligt sänt
    // produktionsmeddelande i bolaget (rättningsplanen steg 4).
    if (status !== 'passed') finish(companyId, 'error', 'Pilotbeviset kan bara registreras som godkänt via pilotskrivaren.')
    const messageId = text(formData, 'pilot_message_id')
    if (!messageId) finish(companyId, 'error', 'Pilotbeviset kräver id för ett sänt produktionsmeddelande.')
    const evidenceId = await recordLimitedPilotEvidence({
      companyId, messageId, actorUserId: admin.userId, externalReference, evidenceDocumentReference,
      validUntil,
    })
    await logAdminActionAndUsage({
      companyId,
      actorUserId: admin.userId,
      action: 'certification_evidence.passed',
      label: 'Production-evidens LIMITED_PILOT: passed',
      entityType: 'ediel_certification_evidence',
      entityId: String(evidenceId),
      source: 'platform_go_live_superadmin',
      metadata: { evidence_type: evidenceType, pilot_message_id: messageId, external_reference: externalReference, valid_until: validUntil },
    })
    revalidatePath(returnPath(companyId))
    finish(companyId, 'prepared', 'LIMITED_PILOT sparades via pilotskrivaren.')
  }

  const row = await recordEdielCertificationEvidence({
    companyId,
    evidenceType,
    status: status as 'pending' | 'passed' | 'failed' | 'revoked',
    externalReference: externalReference || null,
    evidenceDocumentReference: evidenceDocumentReference || null,
    testedAt,
    validUntil,
    approvedBy: status === 'passed' ? admin.userId : null,
    metadata: {
      source: 'platform_go_live_superadmin',
      reason: reason || null,
      actor_email: admin.email ?? null,
    },
  })

  const entityId = String((row as { id?: unknown }).id ?? '').trim()
  if (!entityId) throw new Error('certification_evidence_id_missing')

  await logAdminActionAndUsage({
    companyId,
    actorUserId: admin.userId,
    action: `certification_evidence.${status}`,
    label: `Production-evidens ${evidenceType}: ${status}`,
    entityType: 'ediel_certification_evidence',
    entityId,
    source: 'platform_go_live_superadmin',
    metadata: {
      evidence_type: evidenceType,
      external_reference: externalReference || null,
      evidence_document_reference: evidenceDocumentReference || null,
      tested_at: testedAt,
      valid_until: validUntil,
    },
  })

  revalidatePath(returnPath(companyId))
  finish(companyId, 'prepared', `${evidenceType} sparades som ${status}. Readiness räknas om på sidan.`)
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
