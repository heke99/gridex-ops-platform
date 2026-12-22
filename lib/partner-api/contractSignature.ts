// Signing of contracts registered through the partner API: a partner may only register a signed
// contract when it states that the customer saw the pre-contract information of the quote. Otherwise
// the contract is created unsigned and the customer signs on the ordinary signing link.
import { ApiSalesChannelError, apiSalesCustomerKind, parseApiSalesChannel, type ApiSalesStatement } from '@/lib/customer-contracts/apiSalesChannel'
import { ApiInputError } from '@/lib/api/strictRequest'
import type { SalesChannelCustomerKind } from '@/lib/customer-contracts/salesChannel'
import { checkPreContractInformationShown, type PreContractInformationCheck } from '@/lib/customer-contracts/preContractInformation'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { sendContractSignatureLink } from '@/lib/website/contractSignatureLink'
import { readQuotePreContractInformation } from '@/lib/website/preContractInformationData'

type Row = Record<string, unknown>

/** Fields of agreement.pre_contract_information. */
export type PartnerPreContractStatement = { quote_reference?: unknown; shown?: unknown; sha256?: unknown; button_text?: unknown; shown_at?: unknown }

/** Checked against the partner company's own quote for the same offer; another company's quote reads as none. */
export async function checkPartnerPreContractInformation(input: {
  companyId: string
  offerReference: string
  statement: unknown
  acceptedAt: string
}): Promise<PreContractInformationCheck> {
  const statement = input.statement && typeof input.statement === 'object' && !Array.isArray(input.statement)
    ? input.statement as PartnerPreContractStatement : {}
  const quoteReference = typeof statement.quote_reference === 'string' ? statement.quote_reference.trim() : ''
  const information = quoteReference
    ? await readQuotePreContractInformation({ companyId: input.companyId, quoteReference, offerReference: input.offerReference })
    : null
  return checkPreContractInformationShown({ information, statement, acceptedAt: input.acceptedAt })
}

export type PartnerSale = { sale: ApiSalesStatement | null; customerKind: SalesChannelCustomerKind; invalid?: ApiInputError }

/**
 * How the partner sold the contract. Required when the contract is accepted or the customer gets a
 * signing link; otherwise staff state it when they send the contract. The refusal is returned, not
 * thrown: passed as invalidRequest, it stops new requests but not the replay of a completed one.
 */
export function partnerSale(value: unknown, input: { required: boolean; customerType: string; organizationNumber: string | null }): PartnerSale {
  const customerKind = apiSalesCustomerKind({ customer_type: input.customerType, org_number: input.organizationNumber })
  if (!input.required && (value === undefined || value === null)) return { sale: null, customerKind }
  try {
    return { sale: parseApiSalesChannel(value, customerKind), customerKind }
  } catch (error) {
    if (!(error instanceof ApiSalesChannelError)) throw error
    return { sale: null, customerKind, invalid: new ApiInputError(error.message, error.code, 422, error.field) }
  }
}

export type PartnerSigningLink = { status: 'sent' | 'held' | 'not_sent'; expires_at: string | null }

/**
 * Sends the signing link of a contract this client just created. The contract is already stored,
 * so a failure never undoes it: the answer says not_sent and staff send the link from the customer card.
 */
export async function sendPartnerSigningLink(input: { companyId: string; apiClientId: string; contractReference: unknown; sale: ApiSalesStatement }): Promise<PartnerSigningLink> {
  const notSent: PartnerSigningLink = { status: 'not_sent', expires_at: null }
  try {
    if (typeof input.contractReference !== 'string') return notSent
    const { data: contract, error } = await tenantSelect(input.companyId, 'customer_contracts', 'id,customer_id')
      .eq('customer_contract_reference', input.contractReference).maybeSingle()
    if (error) throw error
    const { id, customer_id: customerId } = (contract ?? {}) as Row
    if (typeof id !== 'string' || typeof customerId !== 'string') return notSent
    // The stored address: the partner may have linked a customer that already existed.
    const { data: customer, error: customerError } = await tenantSelect(input.companyId, 'customers', 'id,email').eq('id', customerId).maybeSingle()
    if (customerError) throw customerError
    const email = (customer as Row | null)?.email
    if (typeof email !== 'string' || !email.trim()) return notSent
    const link = await sendContractSignatureLink({
      companyId: input.companyId, customerId, contractId: id, apiClientId: input.apiClientId, recipientEmail: email, channel: 'partner_api',
      sale: input.sale,
    })
    return link.status === 'blocked' ? notSent : { status: link.status, expires_at: link.expires_at }
  } catch (error) {
    console.error('[partner-api] signing link not sent; staff can send it from the customer card', {
      companyId: input.companyId, contractReference: input.contractReference, error: error instanceof Error ? error.message : 'unknown',
    })
    return notSent
  }
}
