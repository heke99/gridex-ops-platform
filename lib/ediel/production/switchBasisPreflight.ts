// Prövar underlaget för Z03 innan ett utskick skapas. Annars blir ett tomt utskick kvar när underlaget
// saknas, och ärendet ser köat ut fast inget meddelande finns. Meddelandet prövar samma underlag igen.
import { getCustomerExportContext } from '@/lib/cis/db-shared'
import { supabaseService } from '@/lib/supabase/service'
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

/**
 * Avbryter ärendets köade Z03 i den valda miljön, om det inte har börjat skickas, och gör ärendet fritt för ett nytt.
 * Har sändningen börjat, eller finns ärendets Z03 i den andra miljön, stoppas det nya försöket med ett skäl.
 */
export async function releaseUnsentZ03(input: { companyId: string; switchRequestId: string; environment: 'test' | 'production'; actorUserId: string }): Promise<'none' | 'released'> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: { status?: string; reason?: string } | null; error: unknown }>
  const { data, error } = await rpc('ediel_release_unsent_switch_z03_v1', { p_company_id: input.companyId, p_switch_id: input.switchRequestId, p_environment: input.environment, p_actor_user_id: input.actorUserId })
  if (error) throw error
  if (data?.status === 'kept') throw new Error(heldBasisMessage('switch_z03_replacement_held', [`switch_z03_${data.reason}`]))
  if (data?.status !== 'none' && data?.status !== 'released') throw new Error('switch_z03_release_unconfirmed')
  return data.status
}
