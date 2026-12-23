// Prövar underlaget för Z03 innan ett utskick skapas. Annars blir ett tomt utskick kvar när underlaget
// saknas, och ärendet ser köat ut fast inget meddelande finns. Meddelandet prövar samma underlag igen.
import { getCustomerExportContext } from '@/lib/cis/db-shared'
import { prodatDate203, prodatMarketMinuteToUtc } from '@/lib/ediel/prodat/render/dates'
import { prepareQualifiedBrpSource } from './brpFieldSource'
import { readContractRequestedMethodSource } from './contractRequestedMethodSource'
import { heldBasisMessage } from './registeredBasisText'

export async function assertSwitchBasisAvailable(input: {
  companyId: string; contractId: string; customerId: string; siteId: string; meteringPointId: string
  actorUserId: string; environment: 'test' | 'production'; requestedStartDate: string | null
}): Promise<void> {
  const { companyId, contractId, customerId, siteId, meteringPointId, actorUserId, environment } = input
  const at = prodatMarketMinuteToUtc(prodatDate203(input.requestedStartDate))
  if (!at) throw new Error('prodat_new_agreement_source_start_required')
  // Kastar själv när kundens uppgifter inte är styrkta för startdagen.
  await getCustomerExportContext({ companyId, customerId, siteId, meteringPointId, actorUserId, environment, requireCustomerMasterdata: true, asOf: at })
  const method = await readContractRequestedMethodSource({ companyId, contractId, actorUserId, environment })
  if (method.status === 'held') throw new Error(heldBasisMessage('prodat_new_agreement_requested_method_held', method.missing))
  const brp = await prepareQualifiedBrpSource({ companyId, contractId, actorUserId, environment, customerId, siteId, meteringPointId, at, supplyPeriodId: null })
  if (brp.status === 'held') throw new Error(heldBasisMessage('prodat_new_agreement_brp_held', brp.missing))
}
