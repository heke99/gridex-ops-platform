import 'server-only'

import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { isUuid } from '@/lib/validation/uuid'

// QB23 (avtalsmallar-plan avsnitt 7): the fullmakt PDF archived for a contract,
// shown on the customer card next to the signed contract, also after the
// contract has ended. Read in the card's company for the card's customer only;
// the download goes through /api/admin/powers-of-attorney/[id]/document, which
// checks permission and company again.

export type ContractPowerOfAttorneyDocument = {
  id: string
  reference: string | null
  status: string | null
  signedAt: string | null
}

type PowerOfAttorneyRow = {
  id: string
  company_id: string
  customer_id: string
  customer_contract_id: string | null
  reference: string | null
  status: string | null
  signed_at: string | null
  accepted_at: string | null
  document_path: string | null
}

export async function listContractPowerOfAttorneyDocuments(
  companyId: string,
  customerId: string,
  contractIds: readonly string[],
): Promise<Map<string, ContractPowerOfAttorneyDocument[]>> {
  const ids = Array.from(new Set(contractIds.filter((id) => isUuid(id))))
  const result = new Map<string, ContractPowerOfAttorneyDocument[]>()
  if (!isUuid(companyId) || !isUuid(customerId) || ids.length === 0) return result
  const { data, error } = await tenantSelect(companyId, 'powers_of_attorney', 'id,company_id,customer_id,customer_contract_id,reference,status,signed_at,accepted_at,document_path')
    .eq('customer_id', customerId)
    .in('customer_contract_id', ids)
    .not('document_path', 'is', null)
    .order('created_at', { ascending: false })
    .limit(200)
  if (error) throw error
  for (const row of (data ?? []) as PowerOfAttorneyRow[]) {
    if (row.company_id !== companyId || row.customer_id !== customerId || !row.customer_contract_id || !row.document_path) continue
    const list = result.get(row.customer_contract_id) ?? []
    list.push({ id: row.id, reference: row.reference, status: row.status, signedAt: row.signed_at ?? row.accepted_at })
    result.set(row.customer_contract_id, list)
  }
  return result
}
