import { isUndeployedSchemaError } from '@/lib/customer-operations/optionalCronStep'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

/** The part of a supply before the day the customer withdrew, for which staff have approved payment
 *  (20261224982000). A failed read stops the pricing: the customer must never be charged other fees. */
export async function isWithdrawalCompensationSupply(companyId: string, supplyPeriodId: unknown): Promise<boolean> {
  if (typeof supplyPeriodId !== 'string' || !supplyPeriodId) return false
  const { data, error } = await tenantSelect(companyId, 'customer_withdrawal_settlements', 'id')
    .eq('charge_period_id', supplyPeriodId).eq('status', 'charge').limit(1)
  // Before the migration no such decision can exist.
  if (error && isUndeployedSchemaError(error)) return false
  if (error) throw error
  return (data ?? []).length > 0
}
