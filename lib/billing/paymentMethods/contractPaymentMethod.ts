// What a contract and its summary say about how the customer pays. "Autogiro" is printed only for a
// customer whose consent is registered; otherwise the company's list of payment methods is printed.
// The contract's delivery method alone never proves a consent.
import 'server-only'

import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { PAYMENT_METHOD_LABELS } from './catalog'

const clean = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)

export async function contractPaymentMethodText(input: {
  companyId: string
  customerId: string | null
  /** The contract's frozen delivery method. */
  deliveryMethod: string | null
  /** companies.contract_payment_method: the text of the company's list. */
  companyText: unknown
}): Promise<string | null> {
  if (input.deliveryMethod === 'direct_debit' && input.customerId) {
    // A customer has at most one such row: active, or consented and on its way to the provider.
    const { data, error } = await tenantSelect(input.companyId, 'customer_payment_method_changes', 'id')
      .eq('customer_id', input.customerId).eq('method', 'direct_debit').eq('consent_status', 'confirmed')
      .in('status', ['active', 'requested']).maybeSingle()
    if (error) throw error
    if (data) return PAYMENT_METHOD_LABELS.direct_debit
  }
  return clean(input.companyText)
}
