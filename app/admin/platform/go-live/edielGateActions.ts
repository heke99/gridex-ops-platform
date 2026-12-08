'use server'

// Kapabiliteter och identitet skrivs via adminåtgärd med revisionslogg fram
// till steg 12 i Ediel-rättningsplanen. Databasen loggar före- och efterläge
// i ediel_gate_admin_audit; här loggas dessutom adminhändelsen.
import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { logAdminActionAndUsage } from '@/lib/audit/actionLogger'
import { adminSetEdielActorIdentifier, adminSetEdielMessageCapability } from '@/lib/ediel/capabilityGates'

function text(formData: FormData, key: string): string {
  return String(formData.get(key) ?? '').trim()
}

function environment(formData: FormData): 'test' | 'production' {
  const value = text(formData, 'environment') || 'production'
  if (value !== 'test' && value !== 'production') throw new Error('Ogiltig miljö.')
  return value
}

export async function setEdielMessageCapabilityAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess()
  const companyId = text(formData, 'company_id')
  const direction = text(formData, 'direction') || 'outbound'
  if (direction !== 'inbound' && direction !== 'outbound' && direction !== 'both') throw new Error('Ogiltig riktning.')
  const enabled = text(formData, 'enabled') === 'true'
  const result = await adminSetEdielMessageCapability({
    companyId, actorUserId: admin.userId, environment: environment(formData), family: text(formData, 'message_family'),
    code: text(formData, 'message_code'), subtype: text(formData, 'transaction_subtype') || null, direction, enabled,
    reason: text(formData, 'reason'),
  })
  await logAdminActionAndUsage({
    companyId, actorUserId: admin.userId, action: `ediel_capability.${enabled ? 'enable' : 'disable'}`,
    label: `Ediel-kapabilitet ${text(formData, 'message_family')} ${text(formData, 'message_code')}: ${enabled ? 'på' : 'av'}`,
    entityType: 'tenant_message_capabilities', entityId: companyId, source: 'platform_go_live_superadmin',
    metadata: { reason: text(formData, 'reason'), active: result.active },
  })
  revalidatePath(`/admin/platform/go-live/${companyId}`)
}

export async function setEdielActorIdentifierAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess()
  const companyId = text(formData, 'company_id')
  const result = await adminSetEdielActorIdentifier({
    companyId, actorUserId: admin.userId, environment: environment(formData), marketActorId: text(formData, 'market_actor_id'),
    edielId: text(formData, 'ediel_id'), reason: text(formData, 'reason'),
  })
  await logAdminActionAndUsage({
    companyId, actorUserId: admin.userId, action: 'ediel_identity.set', label: `Ediel-id satt till ${result.edielId}`,
    entityType: 'tenant_actor_identifiers', entityId: companyId, source: 'platform_go_live_superadmin',
    metadata: { reason: text(formData, 'reason'), ediel_id: result.edielId },
  })
  revalidatePath(`/admin/platform/go-live/${companyId}`)
}
