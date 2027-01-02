import type { GridOwnerVerification } from './verification'
import { readGridOwnerChannels } from '@/lib/ediel/gridOwnerChannels'
import { gridOwnerInCompanyScope } from './verifiedSupplierSwitch'

/** EIFS 2025:1 1 kap. 4 §: anmälningar till nätföretag ska ske elektroniskt i Ediel. Därför skickas aldrig ett mejl i stället. */
export const NO_ELECTRONIC_SWITCH = 'Inget är skickat till nätägaren. Nätägaren tar enligt registret inte emot anmälningar elektroniskt, och en anmälan om leverantörsbyte eller inflyttning får enligt Energimarknadsinspektionens föreskrift inte skickas som vanligt mejl. Kontakta nätägaren och be om en elektronisk väg för anmälan.'

/** Registerfilen saknar elektronisk väg för nätägarens anmälningar. Ett läsfel räknas inte som besked. */
export async function switchClosedByRegistry(companyId: string, edielId: string | null | undefined): Promise<boolean> {
  if (!edielId) return false
  const channels = await readGridOwnerChannels(companyId).catch(() => null)
  return channels?.find(owner => owner.edielId === edielId)?.agreements === 'mail'
}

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
