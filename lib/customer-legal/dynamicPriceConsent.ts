// G2-DYNPRIS-SAMTYCKE i signeringen (steg 13, ägarbeslut 2026-12-10;
// SFS 2026:1281 12 kap. 23-24 §§, ellagen 9 kap. 23 b §). Ett avtal med
// dynamiskt elpris (timpris eller kvartspris) kan bara signeras när kunden
// särskilt samtyckt efter information om riskerna. Samtycket sparas i
// customer_legal_records före signaturen; databasen spärrar att ett sådant
// avtal blir signerat utan samtycke (20261212530000).
import { dynamicPriceContractType, isDynamicPriceContract } from '@/lib/customer-legal/obligations'
import { scopedSelect } from '@/lib/customer-legal/db'
import { recordCustomerLegalEvent } from '@/lib/customer-legal/records'

export const DYNAMIC_PRICE_RISK_VERSION = 'dynpris-risk-2026-12'

export const DYNAMIC_PRICE_RISK_INFORMATION = [
  'Priset följer elbörsens pris för varje timme eller kvart och kan ändras kraftigt från en timme eller kvart till nästa.',
  'Vid höga börspriser kan kostnaden bli betydligt högre än med ett fast eller månadsrörligt pris.',
  'Du kan sänka kostnaden genom att flytta förbrukning till timmar eller kvartar med lägre pris.',
  'Du kan när som helst byta till ett annat avtal enligt avtalets villkor.',
] as const

export type DynamicPriceConsentChannel = 'online_signing' | 'staff_confirmed_signed_agreement' | 'website_application'

/** Webbansökans eget samtycke. Bara den aktuella riskinformationen godtas. */
export function websiteDynamicPriceConsent(consents: Record<string, unknown> | null | undefined): boolean {
  const consent = consents?.dynamic_price_consent as { accepted?: unknown; risk_information_version?: unknown } | null | undefined
  return consent?.accepted === true && consent.risk_information_version === DYNAMIC_PRICE_RISK_VERSION
}

export const STAFF_DYNAMIC_PRICE_CONSENT_REQUIRED_MESSAGE = 'Avtal där hela eller en del av priset följer tim eller kvart: bekräfta att kunden har samtyckt till dynamiskt pris i det signerade avtalet.'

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
  /** Who recorded the consent (audit actor); null for the customer's own online signing. */
  actorUserId?: string | null
  channel?: DynamicPriceConsentChannel
  /** Den begäran och det prisunderlag som kunden såg. Samtycket gäller bara dem. */
  basis?: { signatureRequestId: string; pricingSnapshotSha256: string }
}): Promise<'not_required' | 'recorded' | 'existing'> {
  if (!isDynamicPriceContract(input.contractType)) return 'not_required'
  if (!input.accepted || input.riskInformationVersion !== DYNAMIC_PRICE_RISK_VERSION) throw new DynamicPriceConsentRequiredError()
  const alreadySaved = async () => {
    const { data, error } = await scopedSelect(input.companyId, 'customer_legal_records', 'id,details')
      .eq('kind', 'dynamic_price_consent').eq('contract_id', input.contractId).is('closed_at', null).limit(100)
    if (error) throw error
    // Ett äldre samtycke är inget bevis för en ny risktext, en ny begäran eller ett nytt pris.
    return (data as Array<{ details?: Record<string, unknown> | null }> | null ?? []).some(({ details }) =>
      details?.riskInformationVersion === DYNAMIC_PRICE_RISK_VERSION && (!input.basis ||
        (details.signatureRequestId === input.basis.signatureRequestId && details.pricingSnapshotSha256 === input.basis.pricingSnapshotSha256)))
  }
  if (await alreadySaved()) return 'existing'
  try {
    await recordCustomerLegalEvent({
      companyId: input.companyId, kind: 'dynamic_price_consent', customerId: input.customerId, contractId: input.contractId,
      occurredOn: input.today, details: { riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, channel: input.channel ?? 'online_signing', ...input.basis }, actorUserId: input.actorUserId ?? null,
    })
  } catch (error) {
    // Två klick samtidigt: det andra finner samma samtycke. Andra fel förs vidare.
    if (await alreadySaved()) return 'existing'
    throw error
  }
  return 'recorded'
}

/**
 * Avtalstypen som samtycket prövas mot, läst ur avtalets sparade priser i samma ordning som databasen:
 * avtalets prisbild, det låsta priset och avtalets kommersiella underlag.
 */
export async function consentContractType(input: { companyId: string; customerId: string; contractId: string }): Promise<string | null> {
  const { data, error } = await scopedSelect(input.companyId, 'customer_contracts', 'id,customer_id,contract_type,price_snapshot,contract_price_snapshot_id,commercial_snapshot')
    .eq('id', input.contractId).eq('customer_id', input.customerId).maybeSingle()
  if (error) throw error
  const contract = data as { id?: string; customer_id?: string; contract_type?: string | null; price_snapshot?: unknown; contract_price_snapshot_id?: string | null; commercial_snapshot?: unknown } | null
  if (!contract || contract.id !== input.contractId || contract.customer_id !== input.customerId) throw new Error('dynamic_price_consent_contract_not_in_company')
  let locked: unknown = null
  if (contract.contract_type === 'mixed' && contract.contract_price_snapshot_id) {
    const saved = await scopedSelect(input.companyId, 'contract_price_snapshots', 'id,snapshot_json').eq('id', contract.contract_price_snapshot_id).maybeSingle()
    if (saved.error) throw saved.error
    locked = (saved.data as { snapshot_json?: unknown } | null)?.snapshot_json
  }
  return dynamicPriceContractType(contract.contract_type, contract.price_snapshot, locked, contract.commercial_snapshot)
}

/**
 * Import av ett redan signerat avtal (ägarbeslut): personalen bekräftar att det
 * signerade avtalet innehåller kundens samtycke till dynamiskt pris. Avtalstypen
 * läses i bolaget; samtycket sparas med personalen som aktör före importen, så
 * att triggern (20261212530000) godkänner signeringen. Utan bekräftelse kastas
 * dynamic_price_consent_required och inget sparas.
 */
export async function confirmStaffDynamicPriceConsentForImport(input: {
  companyId: string
  customerId: string
  contractId: string
  confirmed: boolean
  actorUserId: string
  today: string
}): Promise<'not_required' | 'recorded' | 'existing'> {
  if (!input.actorUserId) throw new Error('dynamic_price_consent_actor_required')
  const contractType = await consentContractType(input)
  return ensureDynamicPriceConsentForSigning({
    companyId: input.companyId, customerId: input.customerId, contractId: input.contractId,
    contractType,
    accepted: input.confirmed === true, riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, today: input.today,
    actorUserId: input.actorUserId, channel: 'staff_confirmed_signed_agreement',
  })
}
