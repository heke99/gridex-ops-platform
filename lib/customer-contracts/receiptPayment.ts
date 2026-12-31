import 'server-only'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import type { OnlineSignatureReceipt } from './onlineSigning'

function stop(): never {
  throw new Error('order_terms_unavailable')
}

/** Called for both display and submission after the contract retention check.
 * A missing payment object is never evidence that a private sale is exempt.
 * The SQL writer independently re-checks the order on every new acceptance. */
export async function requireReceiptPayment(receipt: OnlineSignatureReceipt, source: Record<string, unknown>): Promise<void> {
  if (receipt.signed_at) return
  if (source.used_at !== null || source.signed_at !== null || receipt.already_signed ||
      receipt.status !== 'pending_signature' || source.order_terms === undefined) stop()
  const payment = receipt.order_terms?.payment_obligation
  if (payment) {
    if (payment.version !== 'payment_obligation_v1' ||
        payment.text !== 'Jag godkänner att beställningen av el innebär att jag blir betalningsskyldig enligt avtalet.' ||
        payment.button !== 'Beställ el med betalningsskyldighet') stop()
    return
  }

  // Only reviews without payment terms need a second source. Do not infer
  // customer type or direction from the price, the link or the channel.
  const { company_id: company, customer_id: customer, contract_id: contract,
    contract_publication_version_id: publication } = receipt
  const sale = await tenantSelect(company, 'customer_contracts',
    'id,company_id,customer_id,contract_publication_version_id,energy_direction,status,signed_at')
    .eq('company_id', company).eq('customer_id', customer).eq('id', contract)
    .eq('contract_publication_version_id', publication).maybeSingle()
  const row: unknown = sale.data
  if (sale.error || !row || typeof row !== 'object' ||
      !('id' in row) || row.id !== contract || !('company_id' in row) || row.company_id !== company ||
      !('customer_id' in row) || row.customer_id !== customer ||
      !('contract_publication_version_id' in row) || row.contract_publication_version_id !== publication ||
      !('signed_at' in row) || row.signed_at !== null || !('status' in row) || row.status !== 'pending_signature' ||
      !('energy_direction' in row)) stop()
  if (row.energy_direction === 'production' && !receipt.switchStart) return
  if (row.energy_direction !== 'consumption') stop()

  const customerRead = await tenantSelect(company, 'customers', 'id,company_id,customer_type')
    .eq('company_id', company).eq('id', customer)
    .is('archived_at', null).is('anonymized_at', null).is('merged_into_customer_id', null).maybeSingle()
  const person: unknown = customerRead.data
  if (customerRead.error || !person || typeof person !== 'object' ||
      !('id' in person) || person.id !== customer || !('company_id' in person) || person.company_id !== company ||
      !('customer_type' in person) || (person.customer_type !== 'business' && person.customer_type !== 'association')) stop()
}
