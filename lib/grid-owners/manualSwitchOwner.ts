import type { GridOwnerVerification } from './verification'

// Bara en fungerande väg för mätvärden och ingen deklarerad väg för byte.
// En spärrad väg, ett läsfel eller ett bolag i testläge ger aldrig mejl i stället.
export function manualSwitchOwner(owner: GridOwnerVerification | null, gridOwnerId: string | null) {
  return Boolean(gridOwnerId && owner && owner.gridOwnerId === gridOwnerId && !owner.switchHold &&
    owner.registryMeteringOnly === true && owner.verificationStatus === 'needs_route' && owner.canUseForUtilts === true &&
    owner.prodatRouteCount === 0 && owner.canUseForProdat === false &&
    owner.canStartSupplierSwitch === false && owner.verifiedForCustomerFlow === false)
}
