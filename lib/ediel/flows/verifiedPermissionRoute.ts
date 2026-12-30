import { supabaseService } from '@/lib/supabase/service'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { projectCanonicalAckMode } from '@/lib/ediel/ack/routeAckModeProjection'
import { currentEdielCapabilityFingerprint } from '@/lib/ediel/capabilityFingerprint'
import { resolveCanonicalOutboundContext } from '@/lib/ediel/core/kernel'
import type { ServicePermissionOriginBasis, ServicePermissionOriginInput } from '@/lib/ediel/services/permissionOrigin'

type Proof = {
  companyId: string; assignmentId: string; permissionId: string; messageCode: string
  senderSettingId: string; gridOwnerId: string; dsoActorId: string; receiver: string
  routeProfileId: string; communicationRouteId: string; registryRouteId: string
  sourceSha256: string; capabilityFingerprint: string; applicationReference: string; ackMode: string
}

// Den valda vägen får bara bekräfta uppdraget. En annan aktiv väg, även
// hos samma bolag och till samma adress, får aldrig ersätta den.
export async function resolvePermissionRoute(origin: ServicePermissionOriginInput, basis: ServicePermissionOriginBasis,
  applicationReference: string, preferredRouteId?: string | null) {
  const params = { requestType: 'metering_access' as const, companyId: origin.providerCompanyId,
    environment: basis.environment, receiverEdielId: basis.legalReceiverId, applicationReference }
  if (basis.environment === 'test') return resolveCanonicalOutboundContext({ ...params, preferredRouteId })
  if (basis.environment !== 'production' || basis.status !== 'authorized' || basis.companyId !== origin.providerCompanyId ||
      basis.code !== origin.code || basis.assignmentId !== origin.assignmentId || basis.permissionId !== origin.permissionId ||
      basis.assignmentVersion !== origin.expectedVersion) return null
  const { data, error } = await supabaseService.rpc('ediel_verified_permission_route_v1', {
    p_company_id: origin.providerCompanyId, p_assignment_id: origin.assignmentId, p_actor_user_id: origin.actorUserId,
    p_expected_version: origin.expectedVersion, p_code: origin.code, p_permission_id: origin.permissionId,
  })
  if (error) throw error
  const proof = data as Proof | null
  if (!proof || proof.companyId !== basis.companyId || proof.assignmentId !== basis.assignmentId ||
      proof.permissionId !== basis.permissionId || proof.messageCode !== basis.code ||
      proof.dsoActorId !== basis.dsoActorId || proof.receiver !== basis.legalReceiverId ||
      ![proof.gridOwnerId, proof.routeProfileId, proof.communicationRouteId, proof.senderSettingId, proof.registryRouteId]
        .every(id => typeof id === 'string' && UUID_PATTERN.test(id)) ||
      !/^[0-9a-f]{64}$/.test(proof.sourceSha256) || proof.capabilityFingerprint !== currentEdielCapabilityFingerprint() ||
      proof.applicationReference !== applicationReference ||
      proof.ackMode !== projectCanonicalAckMode({ messageFamily: 'PRODAT', messageCode: basis.code }) ||
      (preferredRouteId != null && preferredRouteId !== proof.communicationRouteId)) return null

  const result = await resolveCanonicalOutboundContext({ ...params, preferredRouteId: proof.communicationRouteId })
  if (result.companyId !== basis.companyId || result.environment !== 'production' ||
      result.actor.actor.id !== proof.senderSettingId || result.routeSelectionSource !== 'explicit_route' ||
      result.route.company_id !== basis.companyId || result.route.id !== proof.communicationRouteId ||
      result.route.grid_owner_id !== proof.gridOwnerId || result.route.route_scope !== 'metering_access' ||
      result.routeRuntime?.route_profile_id !== proof.routeProfileId || result.receiverEdielId !== proof.receiver ||
      result.applicationReference !== applicationReference || result.ackMode !== proof.ackMode) return null
  return result
}
