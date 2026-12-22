// The pre-contract information of one quote: the company's registered details plus the exact price
// and terms the quote was calculated from. Read within the calling client's own company.
import { effectiveAutomaticRenewal } from '@/lib/customer-contracts/contractTerm'
import { buildPreContractInformation, type PreContractInformation } from '@/lib/customer-contracts/preContractInformation'
import { DELIVERY_METHOD_LABELS } from '@/lib/pricing/commercialComponentLabels'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

/** The contract terms of the price option a quote was made for. */
export type QuoteContractTerms = {
  binding_months: number | null
  notice_months: number | null
  notice_days: number | null
  automatic_renewal: boolean | null
  renewal_term_months: number | null
}

function months(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null
}

/** The terms stored in a quote; null for a quote from before they were stored. */
export function quoteContractTerms(quoteSnapshot: unknown): QuoteContractTerms | null {
  const snapshot = quoteSnapshot && typeof quoteSnapshot === 'object' ? quoteSnapshot as Record<string, unknown> : {}
  const terms = snapshot.contract_terms
  if (!terms || typeof terms !== 'object' || Array.isArray(terms)) return null
  const row = terms as Record<string, unknown>
  return {
    binding_months: months(row.binding_months), notice_months: months(row.notice_months), notice_days: months(row.notice_days),
    automatic_renewal: typeof row.automatic_renewal === 'boolean' ? row.automatic_renewal : null,
    renewal_term_months: months(row.renewal_term_months),
  }
}

async function companyPaymentMethod(companyId: string): Promise<string | null> {
  const { data, error } = await tenantDb(companyId).unscoped().from('companies').select('id,contract_payment_method').eq('id', companyId).maybeSingle()
  if (error) throw error
  return (data as { contract_payment_method?: string | null } | null)?.contract_payment_method?.trim() || null
}

/** Null when the company's details could not be read: the customer then signs on the signing link. */
export async function loadPreContractInformation(input: {
  companyId: string
  customerType: 'private' | 'business'
  contractType: string | null
  startsOn: string | null
  priceArea: string | null
  terms: QuoteContractTerms
  pricingSnapshot: Record<string, unknown>
  startFeeSek: number | null
  adminFeeSek: number | null
  breakFeeSek: number | null
  invoiceDeliveryMethod: string | null
}): Promise<PreContractInformation | null> {
  try {
    const { companyEmailContext } = await import('@/lib/website/customerApplicationCommunication')
    const [company, paymentMethod] = await Promise.all([companyEmailContext(input.companyId), companyPaymentMethod(input.companyId)])
    return buildPreContractInformation({
      customerKind: input.customerType,
      company: {
        name: company.legalName === 'din elhandlare' ? null : company.legalName,
        organizationNumber: company.organizationNumber, address: company.postalAddress,
        phone: company.phone, website: company.website, email: company.supportEmail,
      },
      contract: {
        contractType: input.contractType,
        startsOn: input.startsOn,
        endsOn: null,
        bindingMonths: input.terms.binding_months,
        noticeDays: input.terms.notice_days,
        noticeMonths: input.terms.notice_months,
        automaticRenewal: effectiveAutomaticRenewal({ autoRenewEnabled: input.terms.automatic_renewal, bindingMonths: input.terms.binding_months }),
        priceArea: input.priceArea,
        startFeeSek: input.startFeeSek, adminFeeSek: input.adminFeeSek, breakFeeSek: input.breakFeeSek,
      },
      pricingSnapshot: input.pricingSnapshot,
      paymentMethod: input.invoiceDeliveryMethod === 'direct_debit' ? DELIVERY_METHOD_LABELS.direct_debit : paymentMethod,
    })
  } catch (error) {
    console.error('[pre-contract-information] could not be prepared; the customer must sign on the signing link', {
      companyId: input.companyId, error: error instanceof Error ? error.message : 'unknown',
    })
    return null
  }
}

/** The pre-contract information stored in one of the company's own quotes for one offer. */
export async function readQuotePreContractInformation(input: { companyId: string; quoteReference: string; offerReference: string }): Promise<unknown> {
  const { data, error } = await tenantSelect(input.companyId, 'website_contract_quotes', 'quote_reference,offer_reference,quote_snapshot')
    .eq('quote_reference', input.quoteReference).eq('offer_reference', input.offerReference).maybeSingle()
  if (error) throw error
  const quote = data as { quote_snapshot?: { pre_contract_information?: unknown } | null } | null
  return quote?.quote_snapshot?.pre_contract_information ?? null
}
