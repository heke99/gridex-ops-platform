import type { resolveCanonicalOutboundContext } from '@/lib/ediel/core/kernel'
import type { EdielMessageIntent } from '@/lib/ediel/intent/types'
import type { BilateralClosureBasis } from '@/lib/ediel/production/bilateralProdatClosureOperation'
import type { SupplyRescissionBasis } from '@/lib/ediel/production/supplyRescissionOperation'

// An idempotent retry may return a previously persisted intent. Bind it to
// the qualified operation and today's transport route before reading addresses.
export function matchesZ08Scope(input: {
  actorUserId: string
  basis: BilateralClosureBasis | SupplyRescissionBasis
  intent: EdielMessageIntent
  routeContext: Awaited<ReturnType<typeof resolveCanonicalOutboundContext>>
}) {
  const { actorUserId, basis, intent, routeContext: route } = input
  const payload = intent.payload
  const sameOperation = basis.owner === 'immutable-national-supply-rescission-mandate-v1'
    ? intent.operationId === basis.mandateId && payload?.transactionSubtype === 'H'
      && payload.supplyRescissionMandateId === basis.mandateId
    : intent.operationId === basis.operationId && payload?.transactionSubtype === 'LK'
      && payload.bilateralClosureOperationId === basis.operationId

  return sameOperation && payload.actorRole === 'supplier'
    && actorUserId === basis.actorUserId && intent.companyId === basis.companyId
    && intent.environment === basis.environment && intent.transactionReference === basis.lineItemReference
    && intent.market === 'electricity' && intent.direction === 'outbound'
    && intent.messageFamily === 'PRODAT' && intent.messageCode === 'Z08'
    && intent.businessProcess === 'supplier_switch'
    && intent.customerId === basis.customerId && intent.customerSiteId === basis.siteId
    && intent.meteringPointId === basis.pointId && intent.gridAreaCode === basis.gridArea
    && intent.communicationRouteId === route.route.id && !!route.routeRuntime?.route_profile_id
    && intent.routeProfileId === route.routeRuntime.route_profile_id
    && intent.applicationReference === route.applicationReference
    && intent.senderEdielId === route.senderEdielId && intent.receiverEdielId === route.receiverEdielId
    && (intent.senderSubaddress ?? null) === (route.senderSubAddress ?? null)
    && (intent.receiverSubaddress ?? null) === (route.receiverMessageSubAddress ?? route.receiverSubAddress ?? null)
}
