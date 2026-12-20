// Plan §11 decision 3 (2026-12-20): the customer's contracts a card-uploaded fullmakt can be
// bound to. A contract-bound supplier switch counts only a fullmakt bound to its contract
// and facility; the upload action verifies the chosen contract again (company, customer,
// facility). Ended contracts are left out.

const ENDED_CONTRACT_STATUSES = new Set(['cancelled', 'terminated', 'withdrawn', 'ended', 'expired', 'superseded', 'replaced', 'rejected'])

type ContractLike = {
  id: string
  status?: string | null
  site_id?: string | null
  customer_site_id?: string | null
  contract_name?: string | null
}

export type UploadContractOptionRow = { id: string; siteId: string | null; label: string }

export function uploadContractOptions(contracts: readonly ContractLike[]): UploadContractOptionRow[] {
  return contracts
    .filter((contract) => !ENDED_CONTRACT_STATUSES.has(String(contract.status ?? '').trim().toLowerCase()))
    .map((contract) => ({
      id: contract.id,
      siteId: contract.customer_site_id ?? contract.site_id ?? null,
      label: [contract.contract_name?.trim() || 'Avtal', contract.status ? `(${contract.status})` : null].filter(Boolean).join(' '),
    }))
}
