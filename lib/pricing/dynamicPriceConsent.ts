// AVT-094 (Ops part): a separate consent to a dynamic price (quarter-hour or
// hourly spot price) also for a purchase on the website. The signing-link
// flow already records it (lib/customer-legal/dynamicPriceConsent.ts); a
// website purchase signs the contract directly in
// gridex_finalize_website_contract_signature, so without its own consent the
// database trigger gridex_require_dynamic_price_consent_v1 (20261219160000)
// refused the signature with a generic 500.
//
// The website sends dynamic_price_consent = { accepted: true,
// risk_information_version } after showing the risk text of that version. A
// bare `true` is not a consent: it does not say which text the customer saw
// (AVT-032). The consent is stored before the signature as a
// dynamic_price_consent legal record with channel website_checkout, bound to the
// contract's offer version and to the application (attemptId), so the trigger
// accepts the signature and the evidence names the purchase it belongs to.
import { isDynamicPriceContract } from '@/lib/customer-legal/obligations'
import {
  DYNAMIC_PRICE_RISK_INFORMATION,
  DYNAMIC_PRICE_RISK_TEXT_SHA256,
  DYNAMIC_PRICE_RISK_VERSION,
  classifyDynamicPriceConsentEvidence,
} from '@/lib/customer-legal/dynamicPriceConsent'
import { closeCustomerLegalRecord, recordCustomerLegalEvent } from '@/lib/customer-legal/records'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

export const WEBSITE_DYNAMIC_PRICE_CONSENT_FIELD = 'dynamic_price_consent'
export const WEBSITE_DYNAMIC_PRICE_CONSENT_CHANNEL = 'website_checkout'

/** What the website shows before asking for the consent. Same text and version as the signing link. */
export function websiteDynamicPriceRiskInformation() {
  return {
    risk_information_version: DYNAMIC_PRICE_RISK_VERSION,
    risk_text_sha256: DYNAMIC_PRICE_RISK_TEXT_SHA256,
    risk_information: [...DYNAMIC_PRICE_RISK_INFORMATION],
  }
}

export type WebsiteDynamicPriceConsentCheck =
  | { required: false }
  | { required: true; ok: true; riskInformationVersion: string }
  | { required: true; ok: false; code: 'dynamic_price_consent_required' | 'dynamic_price_consent_outdated' }

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

/**
 * Checks the separate consent against the offer before anything is stored.
 * Not required for an offer without a dynamic price; then any consent sent is
 * ignored. Required: an object with accepted true and the current risk
 * version (and, when sent, the current text checksum).
 */
export function checkWebsiteDynamicPriceConsent(input: {
  contractType: string | null | undefined
  /** The request's dynamic_price_consent, as sent. */
  consent: unknown
}): WebsiteDynamicPriceConsentCheck {
  if (!isDynamicPriceContract(input.contractType)) return { required: false }
  const consent = record(input.consent)
  if (!consent || consent.accepted !== true) return { required: true, ok: false, code: 'dynamic_price_consent_required' }
  const version = typeof consent.risk_information_version === 'string' ? consent.risk_information_version.trim() : ''
  const checksum = consent.risk_text_sha256
  if (version !== DYNAMIC_PRICE_RISK_VERSION || (checksum !== undefined && checksum !== DYNAMIC_PRICE_RISK_TEXT_SHA256)) {
    return { required: true, ok: false, code: version ? 'dynamic_price_consent_outdated' : 'dynamic_price_consent_required' }
  }
  return { required: true, ok: true, riskInformationVersion: version }
}

type ConsentRow = { id: string; customer_id?: string | null; details?: Record<string, unknown> | null; closed_at?: string | null }

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && /duplicate key|unique constraint|23505/i.test(error.message)
}

async function openConsents(companyId: string, contractId: string): Promise<ConsentRow[]> {
  const { data, error } = await tenantSelect(companyId, 'customer_legal_records', 'id,customer_id,details,closed_at')
    .eq('kind', 'dynamic_price_consent').eq('contract_id', contractId).is('closed_at', null)
  if (error) throw error
  return (data ?? []) as unknown as ConsentRow[]
}

/**
 * Stores the website consent before the contract is signed. The contract is
 * read in the company and must belong to the customer. Idempotent per
 * application: a retry finds the same open consent. Earlier open consents for
 * the contract (another text, offer, channel or attempt) are closed as replaced.
 */
export async function recordWebsiteDynamicPriceConsent(input: {
  companyId: string
  customerId: string
  contractId: string
  applicationId: string
  consent: unknown
  today: string
}): Promise<'not_required' | 'recorded' | 'existing'> {
  const { data, error } = await tenantSelect(input.companyId, 'customer_contracts', 'id,customer_id,contract_type,contract_publication_version_id')
    .eq('id', input.contractId).eq('customer_id', input.customerId).maybeSingle()
  if (error) throw error
  const contract = data as { id?: string; customer_id?: string; contract_type?: string | null; contract_publication_version_id?: string | null } | null
  if (!contract || contract.id !== input.contractId || contract.customer_id !== input.customerId) {
    throw new Error('dynamic_price_consent_contract_not_in_company')
  }
  const check = checkWebsiteDynamicPriceConsent({ contractType: contract.contract_type, consent: input.consent })
  if (!check.required) return 'not_required'
  if (!check.ok) throw new Error(check.code)
  const offerVersion = typeof contract.contract_publication_version_id === 'string' && contract.contract_publication_version_id
    ? contract.contract_publication_version_id : null
  const details: Record<string, string> = {
    riskInformationVersion: check.riskInformationVersion,
    channel: WEBSITE_DYNAMIC_PRICE_CONSENT_CHANNEL,
    ...(offerVersion ? { offerVersion } : {}),
    attemptId: input.applicationId,
  }
  const wanted = { customerId: input.customerId, details }
  const current = (rows: ConsentRow[]) => rows.find((row) => classifyDynamicPriceConsentEvidence(row, wanted) === 'current') ?? null

  let rows = await openConsents(input.companyId, input.contractId)
  let found = current(rows)
  let outcome: 'recorded' | 'existing' = 'existing'
  if (!found) {
    try {
      await recordCustomerLegalEvent({
        companyId: input.companyId, kind: 'dynamic_price_consent', customerId: input.customerId, contractId: input.contractId,
        occurredOn: input.today, details, actorUserId: null,
      })
      outcome = 'recorded'
    } catch (cause) {
      if (!isUniqueViolation(cause)) throw cause
    }
    rows = await openConsents(input.companyId, input.contractId)
    found = current(rows)
    if (!found) throw new Error('dynamic_price_consent_record_missing')
  }
  for (const row of rows) {
    if (row.id !== found.id) await closeCustomerLegalRecord({ companyId: input.companyId, recordId: row.id, actorUserId: null })
  }
  return outcome
}
