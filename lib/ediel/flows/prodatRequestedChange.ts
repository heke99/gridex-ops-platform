import {resolveCanonicalOutboundContext} from '@/lib/ediel/core/kernel'
import {readRequestedChangeSource,originateRequestedChange} from '@/lib/ediel/production/requestedChangeSource'
import {renderAndQueueRequestedChange} from '@/lib/ediel/intent/lifeEventGateway'
import { selectTenantUsableGridOwners } from '@/lib/grid-owners/platformGridOwnerResolver'

async function receiverGridOwner(companyId: string, environment: string, legalReceiverId: string) {
  const owners = await selectTenantUsableGridOwners<{ id: string; name: string | null; ediel_id: string | null }>({
    companyId, select: 'id,name,ediel_id', match: { environment, ediel_id: legalReceiverId, is_active: true },
  })
  if (owners.length > 1) throw Error('requested_change_grid_owner_ambiguous')
  if (!owners[0]) return null
  const { id, name, ediel_id } = owners[0]
  return { id, name, ediel_id }
}
/** The selector is an approved immutable source event, never a switch, a typed
 * date/status, a preview or a customer UUID supplied as authorization. */
export async function prepareAndQueueProdatRequestedChange(input:{companyId:string;eventId:string;actorUserId:string;preferredRouteId?:string|null}){
 const b=await readRequestedChangeSource(input);if(b.status==='held')return b
 const gridOwner=input.preferredRouteId?null:await receiverGridOwner(b.companyId,b.environment,b.legalReceiverId)
 const r=await resolveCanonicalOutboundContext({companyId:b.companyId,environment:b.environment,requestType:'customer_masterdata',gridOwner,receiverEdielId:b.legalReceiverId,preferredRouteId:input.preferredRouteId,applicationReference:'23-DDQ-PRODAT'})
 if(r.actor.tenantIdentity?.legalActorId!==b.legalActorId||r.actor.legalActorEdielId!==b.legalSenderId||!r.actor.marketRoles.includes('electricity_supplier'))throw Error('requested_change_canonical_supplier_required')
 const origin=await originateRequestedChange({...input,route:{routeProfileId:r.routeRuntime?.route_profile_id,communicationRouteId:r.route.id,senderEdielId:r.senderEdielId,receiverEdielId:r.receiverEdielId,senderSubaddress:r.senderSubAddress,receiverSubaddress:r.receiverMessageSubAddress??r.receiverSubAddress,applicationReference:'23-DDQ-PRODAT'}})
 if(origin.status==='held')return origin
 return renderAndQueueRequestedChange({...input,intentId:origin.intentId,outboundRequestId:origin.outboundRequestId,routeContext:r})
}
