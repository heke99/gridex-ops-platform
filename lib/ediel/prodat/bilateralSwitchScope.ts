import { bilateralProdatSwitchPreparationQualified, type BilateralSwitchPreparationScope,
  type QualifiedBilateralProdatSwitchPreparation } from '../production/bilateralProdatSwitchPreparation'
import type { ContractRequestedMethodBasis } from '../production/contractRequestedMethodSource'
import { prodatMessageTypeToken } from './registry'
import { storedPointDirection } from './productDirection'

type Selection = BilateralSwitchPreparationScope & {
  pointId: string
  customerId: string
  siteId: string
  contractId: string
  requestedStartDate: string
}

// The private issuer returns legal parties, the internal metering point UUID
// and its external object ID. UNB transport identities cannot prove this scope.
export function bilateralSwitchMatches(
  receipt: QualifiedBilateralProdatSwitchPreparation | null,
  selection: Selection,
  basis: ContractRequestedMethodBasis | null | undefined,
  wireVersion: string,
): boolean {
  if (!receipt || !basis || !bilateralProdatSwitchPreparationQualified(receipt, {
    ...selection, senderEdielId: basis.legalSenderId, receiverEdielId: basis.legalReceiverId,
  })) return false
  return basis.companyId === selection.companyId && basis.environment === selection.environment
    && basis.contractId === selection.contractId && basis.customerId === selection.customerId
    && basis.siteId === selection.siteId && basis.meteringPointId === selection.pointId
    && receipt.objectId === basis.pointId && receipt.gridAreaCode === basis.gridArea
    && receipt.contractHash === basis.protectedContractHash
    && prodatMessageTypeToken(receipt.sourceVersion.split(':')[0]) === prodatMessageTypeToken(wireVersion)
}

// getMeteringPointById selects the entire row. The H issuer requires the
// Ediel identifier even when the legacy point identifiers are populated.
export function switchPointIdentifier(
  point: { ediel_reference?: string | null; meter_point_id?: string | null; product_direction?: unknown; measurement_type?: unknown },
  bilateral: boolean,
): string {
  const actual = 'ediel_metering_point_id' in point ? point.ediel_metering_point_id : null
  if (typeof actual === 'string' && actual.trim()) return actual.trim()
  if (bilateral) return ''
  // NY.61: the point's own id first. The older reference column of a fed-in point can hold the consumption
  // facility's id, so it only names a point that is not production and has no id of its own.
  const own = point.meter_point_id?.trim()
  return own || (storedPointDirection(point) === 'production' ? '' : point.ediel_reference?.trim() ?? '')
}
