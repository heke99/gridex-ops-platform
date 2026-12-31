import 'server-only'
import { formatCustomerName } from '@/components/admin/CustomerName'
import { protectedCustomerIds } from '@/lib/customers/protectedIdentity'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

export type FirstSwitchContract = { customerId: string; contractId: string; customer: string; contract: string }
export type FirstSwitchContracts = { rows: FirstSwitchContract[]; more: boolean }
const LIMIT = 200

/** Osignerade avtal som ägaren kan välja för bolagets första anmälan. Databasen prövar valet igen när det sparas. */
export async function readFirstSwitchContracts(companyId: string): Promise<FirstSwitchContracts> {
  const contracts = await tenantSelect(companyId, 'customer_contracts', 'id,customer_id,contract_name,contract_number')
    .in('status', ['draft', 'pending_signature', 'signature_failed']).is('signed_at', null).eq('energy_direction', 'consumption')
    .order('created_at', { ascending: false }).order('id').limit(LIMIT + 1)
  if (contracts.error) throw contracts.error
  const found = (contracts.data ?? []) as unknown as Array<{ id: string; customer_id: string; contract_name: string | null; contract_number: string | null }>
  const listed = found.slice(0, LIMIT)
  if (!listed.length) return { rows: [], more: false }
  const [customers, hidden] = await Promise.all([
    tenantSelect(companyId, 'customers', 'id,full_name,first_name,last_name,company_name,customer_number').in('id', [...new Set(listed.map(row => row.customer_id))]),
    protectedCustomerIds(companyId),
  ])
  if (customers.error) throw customers.error
  const names = new Map(((customers.data ?? []) as unknown as Array<{ id: string } & Parameters<typeof formatCustomerName>[0]>).map(row => [row.id, formatCustomerName(row)]))
  return { more: found.length > LIMIT, rows: listed.flatMap(row => {
    const customer = names.get(row.customer_id)
    if (!customer || hidden.has(row.customer_id)) return []
    return [{ customerId: row.customer_id, contractId: row.id, customer,
      contract: [row.contract_name?.trim() || 'Elavtal', row.contract_number?.trim()].filter(Boolean).join(', ') }]
  }) }
}
