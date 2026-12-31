// Prövar underlaget för Z03 innan ett utskick skapas. Annars blir ett tomt utskick kvar när underlaget
// saknas, och ärendet ser köat ut fast inget meddelande finns. Meddelandet prövar samma underlag igen.
import { getCustomerExportContext } from '@/lib/cis/db-shared'
import { traceApiError } from '@/lib/http/apiError'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { prodatDate203, prodatMarketMinuteToUtc } from '@/lib/ediel/prodat/render/dates'
import { prepareQualifiedBrpSource } from './brpFieldSource'
import { readContractRequestedMethodSource } from './contractRequestedMethodSource'
import { heldBasisMessage } from './registeredBasisText'

export async function assertSwitchBasisAvailable(input: {
  companyId: string; contractId: string; customerId: string; siteId: string; meteringPointId: string
  actorUserId: string; environment: 'test' | 'production'; requestedStartDate: string | null
}, options: { bilateral?: boolean; checkOnly?: boolean } = {}): Promise<void> {
  const { companyId, contractId, customerId, siteId, meteringPointId, actorUserId, environment } = input
  const at = prodatMarketMinuteToUtc(prodatDate203(input.requestedStartDate))
  if (!at) throw new Error('prodat_new_agreement_source_start_required')
  if (environment === 'production') {
    const { firstZ03Allowed } = await import('./firstZ03Consent')
    if (!await firstZ03Allowed(companyId, { contractId })) throw Error(heldBasisMessage('customer_masterdata_source_held', ['first_z03_owner_consent_required']))
  }
  if (!options.bilateral) {
    const { ensureSignedContractSources } = await import('./signedContractCheck')
    await ensureSignedContractSources({ ...input, at, checkOnly: options.checkOnly === true })
  }
  if (options.checkOnly) return
  // Kastar själv när kundens uppgifter inte är styrkta för startdagen.
  await getCustomerExportContext({ companyId, customerId, siteId, meteringPointId, actorUserId, environment, requireCustomerMasterdata: true, asOf: at })
  const method = await readContractRequestedMethodSource({ companyId, contractId, actorUserId, environment })
  if (method.status === 'held') throw new Error(heldBasisMessage('prodat_new_agreement_requested_method_held', method.missing))
  const brp = await prepareQualifiedBrpSource({ companyId, contractId, actorUserId, environment, customerId, siteId, meteringPointId, at, supplyPeriodId: null })
  if (brp.status === 'held') throw new Error(heldBasisMessage('prodat_new_agreement_brp_held', brp.missing))
}

type Replacement = { companyId: string; switchRequestId: string; environment: 'test' | 'production'; actorUserId: string }
export type Z03Replacement = { replacesMessageId: string | null }
type ReplacementResult = Record<string, unknown> | null

async function replaceUnsentZ03(input: Replacement, draft: Record<string, unknown>): Promise<ReplacementResult> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: ReplacementResult; error: unknown }>
  const { data, error } = await rpc('ediel_replace_unsent_switch_z03_v1', { p_company_id: input.companyId, p_switch_id: input.switchRequestId, p_environment: input.environment, p_actor_user_id: input.actorUserId, ...draft })
  if (error) throw error
  if (data?.status === 'kept') throw new Error(heldBasisMessage('switch_z03_replacement_held', [`switch_z03_${data.reason}`]))
  return data
}

/**
 * Prövar om ärendets köade Z03 i den valda miljön går att ersätta. Ingenting ändras.
 * Null betyder att ärendet inte har något Z03 att ersätta. Har sändningen börjat, eller finns ärendets Z03 i den andra miljön, stoppas det nya försöket med ett skäl.
 */
export async function checkUnsentZ03(input: Replacement): Promise<Z03Replacement | null> {
  const data = await replaceUnsentZ03(input, {})
  if (data?.status === 'none') return null
  const current = data?.replacesMessageId
  if (data?.status !== 'released' || (current !== null && typeof current !== 'string')) throw new Error('switch_z03_release_unconfirmed')
  return { replacesMessageId: current }
}

/** Byter det köade Z03:t mot det sparade utkastet i ett steg, och sparar det nya utskicket. Går det inte ligger det gamla kvar köat. Svaret är köns eget. */
export async function swapUnsentZ03(input: Replacement & Z03Replacement & { messageId: string; payloadHash: string; outboundRequest: object }): Promise<Record<string, unknown>> {
  const data = await replaceUnsentZ03(input, { p_message_id: input.messageId, p_expected_payload_hash: input.payloadHash, p_replaces_message_id: input.replacesMessageId, p_outbound_request: input.outboundRequest })
  if (data?.status !== 'queued' || data.messageId !== input.messageId) throw new Error('switch_z03_replacement_unconfirmed')
  return data
}

/** Tar undan ett utkast som inte ersatte det köade. Det gamla Z03:t rörs inte, och utskicket har aldrig sparats. Utkastet är inte länkat till något utskick och hittas på sin avsikt. */
export async function discardZ03Draft(input: Replacement & { intentId: string }): Promise<void> {
  const change = { status: 'cancelled', failure_reason: 'Det nya försöket stoppades innan det ersatte det köade Z03:t.', updated_by: input.actorUserId }
  const { error } = await (tenantDb(input.companyId).from('ediel_messages').update(change) as ReturnType<ReturnType<typeof supabaseService.from>['update']>).eq('intent_id', input.intentId).eq('status', 'draft')
  if (error) traceApiError('switch_z03_draft_discard', error)
}
