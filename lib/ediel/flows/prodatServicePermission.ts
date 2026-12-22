import { generateEdielInterchangeReference, generateEdielTransactionReference } from '@/lib/ediel/core/referenceGenerator'
import { supabaseService } from '@/lib/supabase/service'
import { createOutboundRequest } from '@/lib/cis/db'
import { assertEdielTenantActor } from '@/lib/ediel/services/authorization'
import { coordinateEdielServicePermission,resolveEdielServicePermissionCommand } from '@/lib/ediel/services/commands'
import { readServicePermissionOrigin } from '@/lib/ediel/services/permissionOrigin'
import { resolveCanonicalOutboundContext } from '@/lib/ediel/core/kernel'
import { resolveApplicationReferenceForProcess } from '@/lib/ediel/intent/applicationReferencePolicy'
import { createEdielMessageIntent } from '@/lib/ediel/intent/intentEngine'
import { renderAndQueueServicePermission } from '@/lib/ediel/intent/renderGateway'
import { Z13_UNAPPROVED_STATUSES, z13RepeatEarliestDate } from '@/lib/ediel/services/z13Repeat'
import { sharingStartQuestionOpen } from '@/lib/ediel/operations/sharingStartReviews'

export type PrepareServicePermissionParams = {
  providerCompanyId: string; assignmentId: string; actorUserId: string; expectedVersion: number;
  permissionId?: string; preferredRouteId?: string | null
}

/** V2-Z13-21D: tidigare ej godkända Z13 till samma kund och nätföretag spärrar i 21 dagar. */
export async function unapprovedZ13RepeatEarliestDate(input: { companyId: string; customerId: string; permissionId: string; environment: 'test' | 'production'; receiverEdielId: string }, now = new Date()): Promise<string | null> {
  const { data: previous, error } = await supabaseService.from('metering_permissions').select('id,outbound_z13_message_id')
    .eq('company_id', input.companyId).eq('customer_id', input.customerId).neq('id', input.permissionId)
    .in('status', [...Z13_UNAPPROVED_STATUSES]).not('outbound_z13_message_id', 'is', null)
  if (error) throw error
  const ids = (previous ?? []).map(row => row.outbound_z13_message_id as string)
  if (!ids.length) return null
  // The permission has no environment column. The original outbound Z13
  // supplies the environment and the renderer binds its receiver to the legal DSO.
  const { data: sent, error: sentError } = await supabaseService.from('ediel_messages').select('id,message_sent_at,receiver_ediel_id')
    .eq('company_id', input.companyId).eq('customer_id', input.customerId).eq('environment', input.environment)
    .eq('direction', 'outbound').eq('message_family', 'PRODAT').eq('message_code', 'Z13').in('id', ids)
  if (sentError) throw sentError
  const times = (sent ?? []).filter(row => row.receiver_ediel_id === input.receiverEdielId && row.message_sent_at).map(row => String(row.message_sent_at))
  return z13RepeatEarliestDate(times, now)
}

async function prepare(input: PrepareServicePermissionParams, code: 'Z13' | 'Z18') {
  await assertEdielTenantActor({ companyId: input.providerCompanyId, actorUserId: input.actorUserId, permission: 'metering.write' })
  let permissionId = input.permissionId
  if (!permissionId && code === 'Z13') {
    const coordinated = await coordinateEdielServicePermission({ ...input, command: 'request_access' })
    if (coordinated.status === 'held' || !coordinated.permissionId) return { status: 'held' as const, missing: coordinated.missing ?? ['permission_coordination_held'] }
    permissionId = coordinated.permissionId
  }
  if (!permissionId) return { status: 'held' as const, missing: ['source_bound_permission_required'] }
  let draftResume: {intentId?:string;outboundRequestId?:string}|undefined
  if(code==='Z13'){
    const resolution=await resolveEdielServicePermissionCommand({...input,permissionId})
    if(resolution.status==='held'||resolution.status==='reuse_permission')return resolution
    draftResume=resolution
  }
  const origin = { ...input, permissionId, code }
  const basis = await readServicePermissionOrigin(origin)
  if (basis.status === 'held') return basis
  if (code === 'Z13') {
    const repeatFrom = await unapprovedZ13RepeatEarliestDate({ companyId: basis.companyId, customerId: basis.customerId,
      permissionId: basis.permissionId, environment: basis.environment, receiverEdielId: basis.legalReceiverId })
    if (repeatFrom) return { status: 'held' as const, missing: ['z13_repeat_within_21_days'], earliestRepeatDate: repeatFrom }
    // Sak.S07: samma kund och samma startdatum har en oavgjord fråga. Begäran väntar på beslutet.
    for (const start of new Set(basis.objects.map(object => object.reportStart).filter(value => value !== undefined))) {
      const startDate = new Date(new Date(start).getTime() + 3_600_000).toISOString().slice(0, 10)
      if (await sharingStartQuestionOpen({ companyId: basis.companyId, customerId: basis.customerId, startDate })) {
        return { status: 'held' as const, missing: ['sharing_start_question_open'] }
      }
    }
  }
  const applicationReference = resolveApplicationReferenceForProcess('metering_permission')
  const route = await resolveCanonicalOutboundContext({ requestType: 'metering_access', companyId: input.providerCompanyId,
    environment: basis.environment, receiverEdielId: basis.legalReceiverId,
    preferredRouteId: input.preferredRouteId, applicationReference })
  if (route.actor.tenantIdentity?.legalActorId !== basis.providerActorId || route.actor.legalActorEdielId !== basis.legalSenderId || !route.actor.marketRoles.includes('energy_service_company')) throw new Error('ediel_permission_canonical_legal_esco_required')
  const routeProfileId = route.routeRuntime?.route_profile_id
  if (!routeProfileId) throw new Error('ediel_permission_canonical_route_profile_required')
  // Protocol references are independent random wire values persisted by the
  // existing idempotent intent engine; no internal beneficiary/tenant ID leaks.
  const reference = generateEdielInterchangeReference()
  const intent = await createEdielMessageIntent({ companyId: basis.companyId, environment: basis.environment,
    market: 'electricity', messageFamily: 'PRODAT', messageCode: code, businessProcess: 'metering_permission',
    senderEdielId: route.senderEdielId, senderSubaddress: route.senderSubAddress,
    receiverEdielId: route.receiverEdielId, receiverSubaddress: route.receiverMessageSubAddress ?? route.receiverSubAddress,
    applicationReference, routeProfileId, communicationRouteId: route.route.id,
    customerId: basis.customerId, operationId: basis.permissionId,
    interchangeReference: reference, messageReference: '1', transactionReference: basis.li ?? generateEdielTransactionReference(code),
    idempotencyKey: `service-permission:${basis.permissionId}:${code}${code === 'Z18' ? `:${basis.evidenceId}:${basis.permissionStateVersion}` : ''}`,
    payload: { sourcePermissionBasis: basis, actorRole: 'esco', externalReference: reference, authorizationReference: basis.agreementReference ?? null }, actorUserId: input.actorUserId,
    routeProfile: { actorRole: 'esco', applicationReference: route.applicationReference } })
  if(draftResume?.intentId&&intent.id!==draftResume.intentId)throw new Error('ediel_permission_resume_intent_mismatch')
  // Use an actual tenant-owned outbound request so canonical duplicate lookup
  // cannot fall through to an unrelated message of the same family/code.
  const { data: requests, error } = await supabaseService.from('outbound_requests').select('id,company_id')
    .eq('company_id', basis.companyId).eq('source_type', 'manual').eq('source_id', intent.id)
    .eq('request_type', 'metering_access').contains('payload',{servicePermissionCommandKey:intent.id}).order('created_at', { ascending: false }).limit(1)
  if (error) throw error
  const existing = requests?.[0]
  const outboundRequestId = existing?.id ?? (await createOutboundRequest({ actorUserId: input.actorUserId,
    customerId: basis.customerId, requestType: 'metering_access', sourceType: 'manual', sourceId: intent.id,
    communicationRouteId: route.route.id, operationId: basis.permissionId, environment: basis.environment, failOnMissingEnvironment: true,
    payload: { serviceAssignmentId: basis.assignmentId, permissionId: basis.permissionId, servicePermissionCommandKey:intent.id, messageCode: code, sourceEvidenceId: basis.evidenceId } })).id
  if(draftResume?.outboundRequestId&&outboundRequestId!==draftResume.outboundRequestId)throw new Error('ediel_permission_resume_request_mismatch')
  return renderAndQueueServicePermission({ intentId: intent.id, origin, basis, routeContext: route, outboundRequestId })
}

export function prepareAndQueueServicePermissionZ13(input: PrepareServicePermissionParams) { return prepare(input, 'Z13') }
/** Ending an internal assignment and originating market termination are separate
 * commands. The latter requires its own assessed source reason/time and no
 * currently shared assignment. This API never manufactures those decisions. */
export function prepareAndQueueServicePermissionZ18(input: PrepareServicePermissionParams & { permissionId: string }) { return prepare(input, 'Z18') }
