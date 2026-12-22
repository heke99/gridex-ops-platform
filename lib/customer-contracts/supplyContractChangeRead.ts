import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { isUndeployedSchemaError } from '@/lib/customer-operations/optionalCronStep'
import type { SupplyContractChange, SupplyContractChangeStatus, WithdrawnSupplyContractDecision } from './supplyContractChange'

const optional = (value: unknown) => (typeof value === 'string' && value ? value : null)

/** The customer's latest change per new contract. Empty until the migration is deployed. */
export async function listSupplyContractChanges(companyId: string | null | undefined, customerId: string): Promise<Map<string, SupplyContractChange>> {
  const changes = new Map<string, SupplyContractChange>()
  if (!companyId) return changes
  const [{ data, error }, withdrawn] = await Promise.all([
    tenantSelect(companyId, 'customer_supply_contract_changes', 'id,old_contract_id,new_contract_id,effective_on,status,result_code,result_message')
      .eq('customer_id', customerId).neq('origin', 'withdrawal').order('created_at', { ascending: false }).limit(100),
    tenantSelect(companyId, 'customer_supply_contract_change_withdrawals', 'change_id,decision').eq('customer_id', customerId).limit(100),
  ])
  if (error) {
    if (isUndeployedSchemaError(error)) return changes
    throw error
  }
  if (withdrawn.error && !isUndeployedSchemaError(withdrawn.error)) throw withdrawn.error
  const withdrawals = new Map(((withdrawn.data ?? []) as unknown as Array<Record<string, unknown>>).map((row) => [String(row.change_id), row]))
  for (const row of (data ?? []) as unknown as Array<Record<string, unknown>>) {
    const newContractId = String(row.new_contract_id)
    if (changes.has(newContractId)) continue
    changes.set(newContractId, {
      id: String(row.id), newContractId, oldContractId: String(row.old_contract_id), effectiveOn: optional(row.effective_on),
      status: row.status as SupplyContractChangeStatus, code: optional(row.result_code), message: optional(row.result_message),
      withdrawal: withdrawals.has(String(row.id)) ? { decision: optional(withdrawals.get(String(row.id))!.decision) as WithdrawnSupplyContractDecision | null } : null,
    })
  }
  return changes
}
