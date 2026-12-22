import { prepareQualifiedBrpSource } from '@/lib/ediel/production/brpFieldSource'
import { readContractRequestedMethodSource } from '@/lib/ediel/production/contractRequestedMethodSource'
import { prodatDate203, prodatMarketMinuteToUtc } from '@/lib/ediel/prodat/render/dates'
import type { EdielEnvironment } from '@/lib/ediel/types'
import { supabaseService } from '@/lib/supabase/service'

export type SwitchSignedSourceBlocker = { code: string; message: string }

const CUSTOMER_MISSING = 'Kundens undertecknade uppgifter (namn, identitet och folkbokförd eller registrerad adress) saknas för startdagen. Ediel-meddelandet kan inte byggas utan dem.'
const METHOD_MISSING = 'Det undertecknade underlaget om mätmetod för avtalet saknas eller gäller inte längre. Ediel-meddelandet kan inte byggas utan det.'
const BRP_MISSING = 'Det undertecknade och granskade underlaget om balansansvarig för avtalet saknas eller gäller inte längre. Lägg in och granska det under Ediel, Signerade BRP-deklarationer. Utfärdarens nyckel registreras av plattformens administratör.'
const NO_SCREEN = 'Det finns ingen skärm för att registrera det ännu. Kontakta plattformens administratör.'

/** Staff text when the customer masterdata reader has refused; null for any other failure. */
export function customerMasterdataMissing(error: unknown): string | null {
  return error instanceof Error && error.message.startsWith('customer_masterdata_source_held:') ? `${CUSTOMER_MISSING} ${NO_SCREEN}` : null
}

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
const rpc: Rpc = (name, args) => (supabaseService.rpc.bind(supabaseService) as unknown as Rpc)(name, args)

/**
 * The three signed sources the Z03 builder requires for a new agreement, read
 * with the same rules as the builder and for the same environment and day.
 * Reads only: nothing is prepared or saved.
 */
export async function missingSwitchSignedSources(input: {
  companyId: string; customerId: string; siteId: string; meteringPointId: string; contractId: string
  requestedStartDate: string | null; actorUserId: string; environment: EdielEnvironment
}): Promise<SwitchSignedSourceBlocker[]> {
  const { companyId, customerId, contractId, actorUserId, environment } = input
  const at = prodatMarketMinuteToUtc(prodatDate203(input.requestedStartDate))
  if (!at) return []
  const [method, brp, customer] = [
    await readContractRequestedMethodSource({ companyId, contractId, actorUserId, environment }),
    // Without a supply period this function only reads.
    await prepareQualifiedBrpSource({ companyId, contractId, actorUserId, environment, customerId, siteId: input.siteId, meteringPointId: input.meteringPointId, at, supplyPeriodId: null }),
    await rpc('gridex_customer_masterdata_state_v1', { p_company_id: companyId, p_customer_id: customerId, p_actor_user_id: actorUserId, p_as_of: at, p_environment: environment }),
  ]
  if (customer.error) throw customer.error
  const blockers: SwitchSignedSourceBlocker[] = []
  if (method.status === 'held') blockers.push({ code: 'requested_method_source_missing', message: `${METHOD_MISSING} ${NO_SCREEN}` })
  if (brp.status === 'held') blockers.push({ code: 'brp_source_missing', message: BRP_MISSING })
  if (customer.data !== 'authorized') blockers.push({ code: 'customer_masterdata_source_missing', message: `${CUSTOMER_MISSING} ${NO_SCREEN}` })
  return blockers
}
