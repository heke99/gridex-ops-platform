'use server'

// Kapabiliteter och identitet skrivs via adminåtgärd med revisionslogg fram
// till steg 12 i Ediel-rättningsplanen. Databasen loggar före- och efterläge
// i ediel_gate_admin_audit; här loggas dessutom adminhändelsen.
import { revalidatePath } from 'next/cache'
import { redirect, unstable_rethrow } from 'next/navigation'
import { requireAdminActionAccess, requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { logAdminActionAndUsage } from '@/lib/audit/actionLogger'
import { adminSetEdielActorIdentifier, adminSetEdielMessageCapability } from '@/lib/ediel/capabilityGates'
import { requeueEdielOutboundWithNewInterchange } from '@/lib/ediel/outbox/requeueOutbound'
import { isRequeued, requeueRefusal, requeueText, type RequeueCode } from '@/lib/ediel/outbox/requeueReadiness'
import { adminSetEdielSmtpThrottleLimit } from '@/lib/ediel/transport/smtpThrottle'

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

/** Operatörsåtgärden "köa om" med nytt UNB/0020. Bolaget är sessionens; SQL
 * prövar dessutom operatörens medlemskap och sändbehörighet i bolaget. */
export async function requeueEdielOutboundAction(formData: FormData): Promise<'requeued' | 'requeued_same'> {
  const actor = await requireAdminActionAccess({ allOf: ['communication.read', 'communication.send'] })
  const companyId = text(formData, 'company_id')
  if (!actor.companyId || actor.companyId !== companyId) throw new Error('Åtgärden gäller bara det egna bolaget.')
  const outboxId = text(formData, 'outbox_id')
  const reason = text(formData, 'reason')
  const result = await requeueEdielOutboundWithNewInterchange({ companyId, outboxId, actorUserId: actor.userId, reason })
  await logAdminActionAndUsage({
    companyId, actorUserId: actor.userId, action: result.sameMessage ? 'ediel_outbox.requeue_same_message' : 'ediel_outbox.requeue_new_interchange',
    label: result.sameMessage ? `Ediel-sändning köad om som samma fil, UNB/0020 ${result.interchangeReference}` : `Ediel-sändning köad om med nytt UNB/0020 ${result.interchangeReference}`,
    entityType: 'ediel_outbox', entityId: result.outboxId, source: 'ediel_operator',
    metadata: { reason, original_outbox_id: outboxId, new_message_id: result.messageId, requeue_id: result.requeueId },
  })
  revalidatePath(`/admin/platform/go-live/${companyId}`)
  return result.sameMessage ? 'requeued_same' : 'requeued'
}

/** NY.03: formuläret på bolagets sida. Databasens nekande visas som text på sidan i stället för ett kastat fel. */
export async function requeueEdielOutboundFormAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess()
  const companyId = text(formData, 'company_id'), outboxId = text(formData, 'outbox_id')
  let outcome: RequeueCode = 'requeued'
  if (!admin.companyId || admin.companyId !== companyId) outcome = 'ediel_requeue_wrong_company'
  else {
    try {
      outcome = await requeueEdielOutboundAction(formData)
    } catch (error) {
      unstable_rethrow(error)
      outcome = requeueRefusal(error)
      if (outcome === 'ediel_requeue_failed') console.error('[ediel-requeue] not confirmed', { outboxId, error: (error as { message?: string } | null)?.message ?? 'unknown' })
    }
  }
  const query = new URLSearchParams({ status: isRequeued(outcome) ? 'live' : 'blocked', message: requeueText(outcome) })
  redirect(`/admin/platform/go-live/${encodeURIComponent(companyId)}?${query}`)
}

/** SMTP-strypningens gränser per bolag, miljö och (valfritt) motpart. Tomma
 * gränsvärden tar bort raden så att nästa nivå gäller. Databasen håller
 * skyddstaket och loggar före- och efterläge i ediel_gate_admin_audit. */
export async function setEdielSmtpThrottleLimitAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess()
  const companyId = text(formData, 'company_id')
  const counterparty = text(formData, 'counterparty') || null
  const capacity = text(formData, 'capacity'), refill = text(formData, 'refill_per_minute')
  if (Boolean(capacity) !== Boolean(refill)) throw new Error('Ange både antal i följd och antal per minut, eller lämna båda tomma.')
  const limit = capacity ? { capacity: Number(capacity), refillPerMinute: Number(refill) } : null
  const result = await adminSetEdielSmtpThrottleLimit({
    companyId, actorUserId: admin.userId, environment: environment(formData), counterparty, limit, reason: text(formData, 'reason'),
  })
  await logAdminActionAndUsage({
    companyId, actorUserId: admin.userId, action: limit ? 'ediel_smtp_throttle_limit.set' : 'ediel_smtp_throttle_limit.remove',
    label: `SMTP-strypning ${counterparty ?? 'bolagets standard'}: ${result.effective.capacity} i följd, ${result.effective.refillPerMinute} per minut`,
    entityType: 'ediel_smtp_throttle_limits', entityId: companyId, source: 'platform_go_live_superadmin',
    metadata: { reason: text(formData, 'reason'), counterparty, effective: result.effective },
  })
  revalidatePath(`/admin/platform/go-live/${companyId}`)
}
