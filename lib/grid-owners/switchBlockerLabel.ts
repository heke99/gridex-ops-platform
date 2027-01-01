import type { GridOwnerVerification } from './verification'
import { gridOwnerInCompanyScope } from './verifiedSupplierSwitch'

export const UNVERIFIED_GRID_OWNER = 'verifierad nätägare'

/**
 * Orsaken när en nätägare inte kan användas för bytet. En verifierad nätägare
 * ska inte pekas ut när det är bolagets driftläge som stoppar.
 */
export async function gridOwnerSwitchBlockerLabel(
  verification: Pick<GridOwnerVerification, 'verificationStatus' | 'switchHold'> | null,
  companyId: string,
  gridOwnerId: string | null,
): Promise<string> {
  if (!gridOwnerId || !verification?.switchHold || verification.verificationStatus !== 'verified') return UNVERIFIED_GRID_OWNER
  if (!await gridOwnerInCompanyScope(companyId, gridOwnerId).catch(() => false)) return UNVERIFIED_GRID_OWNER
  return verification.switchHold === 'company_test'
    ? 'produktionsläge (bolaget är i testläge, nätägaren är verifierad)'
    : 'aktiv Ediel-produktion för bolaget (nätägaren är verifierad)'
}
