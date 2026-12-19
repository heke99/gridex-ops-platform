// G2-DYNPRIS-SAMTYCKE i signeringen (steg 13, ägarbeslut 2026-12-10;
// SFS 2026:1281 12 kap. 23-24 §§, ellagen 9 kap. 23 b §). Ett avtal med
// dynamiskt elpris (timpris eller kvartspris) kan bara signeras när kunden
// särskilt samtyckt efter information om riskerna. Samtycket sparas i
// customer_legal_records före signaturen; databasen spärrar att ett sådant
// avtal blir signerat utan samtycke (20261212530000, skärpt i 20261219160000).
//
// AVT-032/AVT-033: samtycket är bevis bara för den risktext kunden faktiskt såg,
// för avtalets aktuella erbjudandeversion och (när försöket är känt) för just det
// signeringsförsöket. Versionen bär risktextens kontrollsumma, så en ändrad text
// ger en ny version även om etiketten inte ändras; ett äldre samtycke räknas
// aldrig som bevis för en ny version, och äldre öppna samtycken för samma avtal
// stängs (ersatta) när ett nytt registreras.
import { createHash } from 'node:crypto'
import { isDynamicPriceContract } from '@/lib/customer-legal/obligations'
import { scopedSelect } from '@/lib/customer-legal/db'
import { closeCustomerLegalRecord, recordCustomerLegalEvent } from '@/lib/customer-legal/records'

export const DYNAMIC_PRICE_RISK_LABEL = 'dynpris-risk-2026-12'

export const DYNAMIC_PRICE_RISK_INFORMATION = [
  'Priset följer elbörsens pris för varje timme eller kvart och kan ändras kraftigt från en timme eller kvart till nästa.',
  'Vid höga börspriser kan kostnaden bli betydligt högre än med ett fast eller månadsrörligt pris.',
  'Du kan sänka kostnaden genom att flytta förbrukning till timmar eller kvartar med lägre pris.',
  'Du kan när som helst byta till ett annat avtal enligt avtalets villkor.',
] as const

/** SHA-256 över risktexten exakt som den visas (rader åtskilda med radbrytning). */
export function dynamicPriceRiskTextSha256(lines: readonly string[]): string {
  return createHash('sha256').update(lines.join('\n'), 'utf8').digest('hex')
}

/** Versionen som visas och skickas med formuläret: etikett + risktextens kontrollsumma. */
export function dynamicPriceRiskVersion(lines: readonly string[], label: string = DYNAMIC_PRICE_RISK_LABEL): string {
  return `${label}+sha256:${dynamicPriceRiskTextSha256(lines)}`
}

export const DYNAMIC_PRICE_RISK_TEXT_SHA256 = dynamicPriceRiskTextSha256(DYNAMIC_PRICE_RISK_INFORMATION)

/**
 * Must equal public.gridex_dynamic_price_risk_version_v1() (20261219160000).
 * A text change without a forward migration makes the database refuse signing
 * (fail closed) and the parity test fail.
 */
export const DYNAMIC_PRICE_RISK_VERSION = dynamicPriceRiskVersion(DYNAMIC_PRICE_RISK_INFORMATION)

export type DynamicPriceConsentChannel = 'online_signing' | 'staff_confirmed_signed_agreement'

export const STAFF_DYNAMIC_PRICE_CONSENT_REQUIRED_MESSAGE = 'Avtal med tim- eller kvartspris: bekräfta att kunden har samtyckt till dynamiskt pris i det signerade avtalet.'

export class DynamicPriceConsentRequiredError extends Error {
  constructor() { super('dynamic_price_consent_required') }
}

type ConsentDetails = Record<string, string>
type ConsentRecord = { id: string; customer_id?: string | null; details?: Record<string, unknown> | null; closed_at?: string | null }

export type DynamicPriceConsentEvidenceState =
  | 'current'
  | 'replaced'
  | 'outdated_risk_text'
  | 'other_offer'
  | 'other_attempt'
  | 'other_channel'
  | 'other_customer'

/**
 * Classifies one stored consent against the evidence a signing needs now. Only
 * 'current' can be evidence; closed records are 'replaced'. An attempt-bound
 * record never counts for another attempt; a record without an attempt id
 * (legacy caller) counts only when version, offer and channel match.
 */
export function classifyDynamicPriceConsentEvidence(
  record: ConsentRecord,
  wanted: { customerId: string; details: ConsentDetails },
): DynamicPriceConsentEvidenceState {
  if (record.closed_at) return 'replaced'
  const details = (record.details ?? {}) as Record<string, unknown>
  if (record.customer_id && record.customer_id !== wanted.customerId) return 'other_customer'
  if (details.riskInformationVersion !== wanted.details.riskInformationVersion) return 'outdated_risk_text'
  if ((details.offerVersion ?? null) !== (wanted.details.offerVersion ?? null)) return 'other_offer'
  if (details.channel !== wanted.details.channel) return 'other_channel'
  if ((details.attemptId ?? null) !== (wanted.details.attemptId ?? null)) return 'other_attempt'
  return 'current'
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && /duplicate key|unique constraint|23505/i.test(error.message)
}

async function readContractInCompany(companyId: string, contractId: string, customerId: string) {
  // '*' so that schemas without the publication column still resolve (offer binding is then omitted).
  const { data, error } = await scopedSelect(companyId, 'customer_contracts', '*')
    .eq('id', contractId).eq('customer_id', customerId).maybeSingle()
  if (error) throw error
  const contract = data as { id?: string; customer_id?: string; contract_type?: string | null; contract_publication_version_id?: string | null } | null
  if (!contract || contract.id !== contractId || contract.customer_id !== customerId) throw new Error('dynamic_price_consent_contract_not_in_company')
  return contract
}

async function openConsents(companyId: string, contractId: string): Promise<ConsentRecord[]> {
  const { data, error } = await scopedSelect(companyId, 'customer_legal_records', 'id,customer_id,details,closed_at')
    .eq('kind', 'dynamic_price_consent').eq('contract_id', contractId).is('closed_at', null)
  if (error) throw error
  return ((data ?? []) as unknown as ConsentRecord[])
}

/**
 * Före signering: kräver samtycke för dynamiskt pris och sparar det.
 * Idempotent per avtal, kund, risktextversion, erbjudandeversion, kanal och
 * (när känt) signeringsförsök. Ett samtycke för en annan version eller ett annat
 * försök returneras aldrig som 'existing'; det stängs som ersatt.
 */
export async function ensureDynamicPriceConsentForSigning(input: {
  companyId: string
  customerId: string
  contractId: string
  contractType: string | null
  accepted: boolean
  riskInformationVersion: string | null
  /** Optional checksum of the risk text the customer saw; must equal the current text when given. */
  riskTextSha256?: string | null
  /** The signature request (attempt) the consent was given in; binds the evidence to that attempt. */
  signatureRequestId?: string | null
  today: string
  /** Who recorded the consent (audit actor); null for the customer's own online signing. */
  actorUserId?: string | null
  channel?: DynamicPriceConsentChannel
}): Promise<'not_required' | 'recorded' | 'existing'> {
  if (!isDynamicPriceContract(input.contractType)) return 'not_required'
  if (!input.accepted || input.riskInformationVersion !== DYNAMIC_PRICE_RISK_VERSION
    || (input.riskTextSha256 != null && input.riskTextSha256 !== DYNAMIC_PRICE_RISK_TEXT_SHA256)) {
    throw new DynamicPriceConsentRequiredError()
  }
  const contract = await readContractInCompany(input.companyId, input.contractId, input.customerId)
  const channel = input.channel ?? 'online_signing'
  const offerVersion = typeof contract.contract_publication_version_id === 'string' && contract.contract_publication_version_id
    ? contract.contract_publication_version_id : null
  const attemptId = input.signatureRequestId?.trim() || null
  const details: ConsentDetails = {
    riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION,
    channel,
    ...(offerVersion ? { offerVersion } : {}),
    ...(attemptId ? { attemptId } : {}),
  }
  const wanted = { customerId: input.customerId, details }

  let records = await openConsents(input.companyId, input.contractId)
  let current = records.find((record) => classifyDynamicPriceConsentEvidence(record, wanted) === 'current') ?? null
  let outcome: 'recorded' | 'existing' = 'existing'
  if (!current) {
    try {
      await recordCustomerLegalEvent({
        companyId: input.companyId, kind: 'dynamic_price_consent', customerId: input.customerId, contractId: input.contractId,
        occurredOn: input.today, details, actorUserId: input.actorUserId ?? null,
      })
      outcome = 'recorded'
    } catch (error) {
      // A concurrent submit of the same attempt stored it first.
      if (!isUniqueViolation(error)) throw error
    }
    records = await openConsents(input.companyId, input.contractId)
    current = records.find((record) => classifyDynamicPriceConsentEvidence(record, wanted) === 'current') ?? null
    if (!current) throw new Error('dynamic_price_consent_record_missing')
  }
  // Earlier open consents for this contract (other text, offer, attempt or channel) are replaced.
  for (const record of records) {
    if (record.id === current.id) continue
    await closeCustomerLegalRecord({ companyId: input.companyId, recordId: record.id, actorUserId: input.actorUserId ?? null })
  }
  return outcome
}

/**
 * Import av ett redan signerat avtal (ägarbeslut): personalen bekräftar att det
 * signerade avtalet innehåller kundens samtycke till dynamiskt pris. Avtalstypen
 * läses i bolaget; samtycket sparas med personalen som aktör före importen, så
 * att triggern godkänner signeringen. Utan bekräftelse kastas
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
  const { data, error } = await scopedSelect(input.companyId, 'customer_contracts', 'id,customer_id,contract_type')
    .eq('id', input.contractId).eq('customer_id', input.customerId).maybeSingle()
  if (error) throw error
  const contract = data as { id?: string; customer_id?: string; contract_type?: string | null } | null
  if (!contract || contract.id !== input.contractId || contract.customer_id !== input.customerId) throw new Error('dynamic_price_consent_contract_not_in_company')
  return ensureDynamicPriceConsentForSigning({
    companyId: input.companyId, customerId: input.customerId, contractId: input.contractId, contractType: contract.contract_type ?? null,
    accepted: input.confirmed === true, riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, today: input.today,
    actorUserId: input.actorUserId, channel: 'staff_confirmed_signed_agreement',
  })
}
