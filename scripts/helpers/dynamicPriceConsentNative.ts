// G2-DYNPRIS-SAMTYCKE (SFS 2026:1281 12 kap. 23-24 §§): an hourly/quarter-hour
// contract cannot become signed without a stored consent given after the risk
// information (trigger 20261212530000). Native fixtures that sign such a
// contract record the synthetic customer's consent through the real signing
// helper, exactly as the online signing flow does before its signature.
import { DYNAMIC_PRICE_RISK_VERSION, ensureDynamicPriceConsentForSigning } from '@/lib/customer-legal/dynamicPriceConsent'

export async function recordNativeDynamicPriceConsent(input: { companyId: string; customerId: string; contractId: string; contractType: string }) {
  const result = await ensureDynamicPriceConsentForSigning({
    ...input, accepted: true, riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION,
    today: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(new Date()),
  })
  if (result === 'not_required') throw Error('native_dynamic_price_consent_not_applicable')
  return result
}
