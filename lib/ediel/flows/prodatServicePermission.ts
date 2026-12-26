import { generateEdielInterchangeReference, generateEdielTransactionReference } from '@/lib/ediel/core/referenceGenerator'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { createOutboundRequest } from '@/lib/cis/db'
import { assertEdielTenantActor } from '@/lib/ediel/services/authorization'
import { coordinateEdielServicePermission,resolveEdielServicePermissionCommand } from '@/lib/ediel/services/commands'
import { readServicePermissionOrigin, type ServicePermissionOriginBasis } from '@/lib/ediel/services/permissionOrigin'
import { resolveCanonicalOutboundContext } from '@/lib/ediel/core/kernel'
import { resolveApplicationReferenceForProcess } from '@/lib/ediel/intent/applicationReferencePolicy'
import { createEdielMessageIntent } from '@/lib/ediel/intent/intentEngine'
import { renderAndQueueServicePermission } from '@/lib/ediel/intent/renderGateway'
import { cancelledPermissionRequestNotice } from '@/lib/ediel/services/cancelledPermissionRequest'
import { Z13_ANSWERED_STATUSES, Z13_UNAPPROVED_STATUSES, z13RepeatEarliestDate } from '@/lib/ediel/services/z13Repeat'
import { reviewMissingNetworkStart } from '@/lib/ediel/operations/missingNetworkStart'
import { sharingStartQuestionOpen } from '@/lib/ediel/operations/sharingStartReviews'
import { reviewEnergySharingRequest, type EnergySharingRequest } from '@/lib/ediel/energySharing/serviceRequest'
import { createEnergySharingEndTask, ENERGY_SHARING_END_REVIEW } from '@/lib/ediel/energySharing/endReview'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

export type PrepareServicePermissionParams = {
  providerCompanyId: string; assignmentId: string; actorUserId: string; expectedVersion: number;
  permissionId?: string; preferredRouteId?: string | null
}

/**
 * V2-Z13-21D, NY.45: tidigare ej godkända Z13 till samma kund och nätföretag spärrar i 21 dagar.
 * VH prövas separat. För V skiljer ett styrkt delningsärende delning från övriga uppdrag.
 * En ny anläggning får begäras direkt. Vid delvis godkännande gäller spärren bara
 * de anläggningar som inte godkändes.
 */
export async function unapprovedZ13RepeatEarliestDate(input: { companyId: string; customerId: string; permissionId: string; assignmentId: string; mode: 'V' | 'VH'; sharing?: boolean; environment: 'test' | 'production'; receiverEdielId: string }, now = new Date()): Promise<string | null> {
  const { data: previous, error } = await supabaseService.from('metering_permissions').select('id,status,outbound_z13_message_id,permission_scope')
    .eq('company_id', input.companyId).eq('customer_id', input.customerId).neq('id', input.permissionId)
    .in('status', [...Z13_UNAPPROVED_STATUSES, ...Z13_ANSWERED_STATUSES]).not('outbound_z13_message_id', 'is', null)
  if (error) throw error
  // Okänd undertyp räknas som samma: hellre en väntan än en begäran för tidigt.
  const same = (previous ?? []).filter(row => !row.permission_scope || row.permission_scope === input.mode)
  if (!same.length) return null
  // The permission has no environment column. The original outbound Z13
  // supplies the environment and the renderer binds its receiver to the legal DSO.
  const { data: sent, error: sentError } = await supabaseService.from('ediel_messages').select('id,message_sent_at,receiver_ediel_id')
    .eq('company_id', input.companyId).eq('customer_id', input.customerId).eq('environment', input.environment)
    .eq('direction', 'outbound').eq('message_family', 'PRODAT').eq('message_code', 'Z13').in('id', same.map(row => row.outbound_z13_message_id as string))
  if (sentError) throw sentError
  const sentAt = new Map((sent ?? []).filter(row => row.receiver_ediel_id === input.receiverEdielId && row.message_sent_at).map(row => [row.id as string, String(row.message_sent_at)]))
  const candidates = same.flatMap(row => {
    const from = z13RepeatEarliestDate([sentAt.get(row.outbound_z13_message_id as string)].filter(value => value !== undefined), now)
    // Är omfattningen okänd spärrar en begäran alla anläggningar, om den inte är godkänd.
    return from ? [{ permissionId: row.id as string, messageId: row.outbound_z13_message_id as string,
      scope: row.permission_scope, from, answered: isAnswered(row.status), unknownBlocks: !isAnswered(row.status) || row.status === 'partially_approved' }] : []
  })
  // S17 förekommer i båda V-flödena. Utgå från det sända originalets uppdrag,
  // aldrig från en annan länk som tillkommit när tillståndet återanvänts.
  let blocking = candidates
  const ids = candidates.filter(prior => prior.scope === 'V').map(prior => prior.messageId)
  if (input.mode === 'V' && typeof input.sharing === 'boolean' && ids.length) {
    const { data, error: proofError } = await supabaseService.rpc('gridex_z13_prior_purposes_v1', {
      p_company_id: input.companyId, p_customer_id: input.customerId, p_environment: input.environment,
      p_receiver_ediel_id: input.receiverEdielId, p_message_ids: [...new Set(ids)],
    })
    // Saknade eller tvetydiga bevis lämnar den tidigare spärren oförändrad.
    if (!proofError && Array.isArray(data)) {
      const byMessage = new Map<string, { permission_id: string; sharing: boolean } | null>()
      for (const proof of data) {
        if (typeof proof?.message_id === 'string') byMessage.set(proof.message_id, byMessage.has(proof.message_id) ? null : proof)
      }
      blocking = candidates.filter(prior => {
        const proof = byMessage.get(prior.messageId)
        if (prior.scope !== 'V' || !proof || proof.permission_id !== prior.permissionId) return true
        return typeof proof.sharing !== 'boolean' || proof.sharing === input.sharing
      })
    }
  }
  if (!blocking.length) return null
  const latest = (dates: string[]) => dates.sort().at(-1) ?? null
  const { wanted, covered } = await requestedSites(input, blocking)
  if (!wanted?.length) return latest(blocking.filter(prior => prior.unknownBlocks).map(prior => prior.from))
  // Begäran får sändas så snart en av anläggningarna är fri.
  const perSite = wanted.map(site => latest(blocking.filter(prior => covered.get(prior.permissionId)?.has(site) ?? prior.unknownBlocks).map(prior => prior.from)))
  return perSite.includes(null) ? null : perSite.sort()[0]
}

const isAnswered = (status: unknown) => (Z13_ANSWERED_STATUSES as readonly unknown[]).includes(status)

/** Uppdragets egna anläggningar och de som varje tidigare begäran omfattade utan att de godkändes. */
async function requestedSites(input: { companyId: string; assignmentId: string }, prior: { permissionId: string; answered: boolean }[]): Promise<{ wanted: string[] | null; covered: Map<string, Set<string>> }> {
  const covered = new Map<string, Set<string>>(), permissionIds = prior.map(row => row.permissionId)
  const { data: linkRows, error } = await tenantSelect(input.companyId, 'ediel_assignment_permission_links', 'permission_id,assignment_id').in('permission_id', permissionIds)
  if (error) throw error
  const links = (linkRows ?? []) as { permission_id: string; assignment_id: string }[]
  if (!links.length) return { wanted: null, covered }
  const { data: assignments, error: assignmentError } = await tenantSelect(input.companyId, 'ediel_service_assignments', 'id,object_ids').in('id', [...new Set([input.assignmentId, ...links.map(link => link.assignment_id)])])
  if (assignmentError) throw assignmentError
  const sites = new Map(((assignments ?? []) as { id: string; object_ids: string[] | null }[]).map(row => [row.id, row.object_ids]))
  for (const link of links) {
    const own = sites.get(link.assignment_id)
    if (own) covered.set(link.permission_id, new Set([...(covered.get(link.permission_id) ?? []), ...own]))
  }
  const answered = prior.filter(row => row.answered).map(row => row.permissionId)
  if (answered.length) {
    const { data: siteRows, error: approvedError } = await tenantSelect(input.companyId, 'metering_permission_sites', 'metering_permission_id,facility_id,status').in('metering_permission_id', answered)
    if (approvedError) throw approvedError
    const approved = (siteRows ?? []) as { metering_permission_id: string; facility_id: string | null; status: string }[]
    // En anläggning som senare har upphört var godkänd.
    for (const site of approved) if (site.facility_id && !['pending', 'rejected'].includes(site.status)) covered.get(site.metering_permission_id)?.delete(site.facility_id)
    // Utan en enda sparad anläggning går det inte att säga vad som godkändes.
    for (const id of answered) if (!approved.some(site => site.metering_permission_id === id)) covered.delete(id)
  }
  return { wanted: sites.get(input.assignmentId) ?? null, covered }
}

/** NY.43: datumet ingår i nyckeln, så en ny dag ger ett nytt Z18V. Nycklar från tiden före regeln
 * saknar datum och gäller fortfarande för det Z18V som de skapade. */
async function terminationKey(basis: ServicePermissionOriginBasis): Promise<string> {
  const end = basis.objects[0]?.permissionEnd
  if (!end) throw new Error('ediel_permission_origin_result_invalid')
  const cycle = `service-permission:${basis.permissionId}:Z18:${basis.evidenceId}:${basis.permissionStateVersion}`
  const { data: undated, error } = await tenantSelect(basis.companyId, 'ediel_message_intents', 'payload').eq('environment', basis.environment).eq('idempotency_key', cycle).maybeSingle()
  if (error) throw error
  const source = (undated as { payload: { sourcePermissionBasis?: Partial<ServicePermissionOriginBasis> } | null } | null)?.payload?.sourcePermissionBasis
  return source?.objects?.[0]?.permissionEnd === end ? cycle : `${cycle}:${stockholmDateForInstant(new Date(end))}`
}

/** D27: databasen håller uppsägningen av en energidelning från före april 2027. Bolaget får ett ärende, en gång. */
async function reviewSharingEnd(input: PrepareServicePermissionParams, permissionId: string) {
  const { data, error } = await tenantSelect(input.providerCompanyId, 'ediel_service_assignments', 'customer_id').eq('id', input.assignmentId).maybeSingle()
  if (error) throw error
  const customerId = (data as { customer_id?: string } | null)?.customer_id
  if (!customerId) throw new Error('ediel_service_assignment_not_found')
  await createEnergySharingEndTask({ companyId: input.providerCompanyId, customerId, actorUserId: input.actorUserId, permissionId })
}

async function prepare(input: PrepareServicePermissionParams, code: 'Z13' | 'Z18') {
  await assertEdielTenantActor({ companyId: input.providerCompanyId, actorUserId: input.actorUserId, permission: 'metering.write' })
  let permissionId = input.permissionId
  if (!permissionId && code === 'Z13') {
    const coordinated = await coordinateEdielServicePermission({ ...input, command: 'request_access' })
    if (coordinated.status === 'held' || !coordinated.permissionId) return { status: 'held' as const, missing: coordinated.missing ?? ['permission_coordination_held'], ...(coordinated.sendDay ? { sendDay: coordinated.sendDay } : {}) }
    permissionId = coordinated.permissionId
  }
  if (!permissionId) return { status: 'held' as const, missing: ['source_bound_permission_required'] }
  let draftResume: {intentId?:string;outboundRequestId?:string;energySharing?:unknown}|undefined
  if(code==='Z13'){
    const resolution=await resolveEdielServicePermissionCommand({...input,permissionId})
    if(resolution.status==='held'||resolution.status==='reuse_permission')return resolution
    draftResume=resolution
  }
  const origin = { ...input, permissionId, code }
  const basis = await readServicePermissionOrigin(origin)
  if (basis.status === 'held') {
    if (code === 'Z18' && basis.missing.includes(ENERGY_SHARING_END_REVIEW)) await reviewSharingEnd(input, permissionId)
    return basis
  }
  // Energidelning (D26, SV.10, NY.04): bara ett uppdrag som är kopplat till ett ärende prövas här.
  let sharing: EnergySharingRequest | null = null
  if (code === 'Z13' && draftResume?.energySharing) {
    const reviewed = await reviewEnergySharingRequest(draftResume.energySharing, basis)
    if (reviewed.status === 'held') return reviewed
    sharing = reviewed.request
  }
  if (code === 'Z13') {
    if (basis.mode === 'V' && !sharing && basis.requestTiming?.networkStart === null) await reviewMissingNetworkStart(basis)
    const repeatFrom = await unapprovedZ13RepeatEarliestDate({ companyId: basis.companyId, customerId: basis.customerId,
      permissionId: basis.permissionId, assignmentId: basis.assignmentId, mode: basis.mode, sharing: sharing !== null, environment: basis.environment, receiverEdielId: basis.legalReceiverId })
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
  const idempotencyKey = code === 'Z18' ? await terminationKey(basis) : `service-permission:${basis.permissionId}:${code}`
  const intent = await createEdielMessageIntent({ companyId: basis.companyId, environment: basis.environment,
    market: 'electricity', messageFamily: 'PRODAT', messageCode: code, businessProcess: 'metering_permission',
    senderEdielId: route.senderEdielId, senderSubaddress: route.senderSubAddress,
    receiverEdielId: route.receiverEdielId, receiverSubaddress: route.receiverMessageSubAddress ?? route.receiverSubAddress,
    applicationReference, routeProfileId, communicationRouteId: route.route.id,
    customerId: basis.customerId, operationId: basis.permissionId,
    interchangeReference: reference, messageReference: '1', transactionReference: basis.li ?? generateEdielTransactionReference(code),
    idempotencyKey,
    payload: { sourcePermissionBasis: basis, actorRole: 'esco', externalReference: reference, authorizationReference: basis.agreementReference ?? null,
      // S17 visar inte ändamålet. Avsikten bär därför ärendet.
      ...(sharing ? { energySharingCaseId: sharing.caseId } : {}) }, actorUserId: input.actorUserId,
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
  const result = await renderAndQueueServicePermission({ intentId: intent.id, origin, basis, routeContext: route, outboundRequestId,
    ...(sharing ? { installationDirection: sharing.installationDirection } : {}) })
  if (result.status !== 'existing' || result.message.status !== 'cancelled') return result
  const notice = await cancelledPermissionRequestNotice({ companyId: basis.companyId, actorUserId: input.actorUserId, messageId: result.message.id, code })
  return notice ? { ...result, notice } : result
}

export function prepareAndQueueServicePermissionZ13(input: PrepareServicePermissionParams) { return prepare(input, 'Z13') }
/** Ending an internal assignment and originating market termination are separate
 * commands. The latter requires its own assessed source reason/time and no
 * currently shared assignment. This API never manufactures those decisions. */
export function prepareAndQueueServicePermissionZ18(input: PrepareServicePermissionParams & { permissionId: string }) { return prepare(input, 'Z18') }
