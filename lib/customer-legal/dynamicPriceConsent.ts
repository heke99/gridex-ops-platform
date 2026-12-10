// G2-DYNPRIS-SAMTYCKE i signeringen (steg 13, ägarbeslut 2026-12-10;
// SFS 2026:1281 12 kap. 23-24 §§, ellagen 9 kap. 23 b §). Ett avtal med
// dynamiskt elpris (timpris eller kvartspris) kan bara signeras när kunden
// särskilt samtyckt efter information om riskerna. Samtycket sparas i
// customer_legal_records före signaturen; databasen spärrar att ett sådant
// avtal blir signerat utan samtycke (20261212530000).
import { isDynamicPriceContract } from '@/lib/customer-legal/obligations'
import { scopedSelect } from '@/lib/customer-legal/db'
import { recordCustomerLegalEvent } from '@/lib/customer-legal/records'

export const DYNAMIC_PRICE_RISK_VERSION = 'dynpris-risk-2026-12'

export const DYNAMIC_PRICE_RISK_INFORMATION = [
  'Priset följer elbörsens pris för varje timme eller kvart och kan ändras kraftigt från en timme eller kvart till nästa.',
  'Vid höga börspriser kan kostnaden bli betydligt högre än med ett fast eller månadsrörligt pris.',
  'Du kan sänka kostnaden genom att flytta förbrukning till timmar eller kvartar med lägre pris.',
  'Du kan när som helst byta till ett annat avtal enligt avtalets villkor.',
] as const

export class DynamicPriceConsentRequiredError extends Error {
  constructor() { super('dynamic_price_consent_required') }
}

/** Före signering: kräver samtycke för dynamiskt pris och sparar det (idempotent per avtal och dag). */
export async function ensureDynamicPriceConsentForSigning(input: {
  companyId: string
  customerId: string
  contractId: string
  contractType: string | null
  accepted: boolean
  riskInformationVersion: string | null
  today: string
}): Promise<'not_required' | 'recorded' | 'existing'> {
  if (!isDynamicPriceContract(input.contractType)) return 'not_required'
  if (!input.accepted || input.riskInformationVersion !== DYNAMIC_PRICE_RISK_VERSION) throw new DynamicPriceConsentRequiredError()
  const { data, error } = await scopedSelect(input.companyId, 'customer_legal_records', 'id')
    .eq('kind', 'dynamic_price_consent').eq('contract_id', input.contractId).is('closed_at', null).limit(1)
  if (error) throw error
  if ((data ?? []).length) return 'existing'
  await recordCustomerLegalEvent({
    companyId: input.companyId, kind: 'dynamic_price_consent', customerId: input.customerId, contractId: input.contractId,
    occurredOn: input.today, details: { riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, channel: 'online_signing' }, actorUserId: null,
  })
  return 'recorded'
}
