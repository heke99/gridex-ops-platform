// The contract's statutory summary for the notices: the same one as at signing and on Mina sidor
// (N11). A failed read never sends a notice without it: the facts then carry
// 'agreement_summary_unavailable' and staff get a task.
import 'server-only'
import type { AgreementSummary } from '@/lib/customer-contracts/agreementSummary'
import { loadAgreementSummary } from '@/lib/customer-contracts/agreementSummaryData'

export type NoticeAgreementScope = { company_id: string; contract_id: string; customer_id: string }

export async function loadNoticeAgreement(row: NoticeAgreementScope): Promise<AgreementSummary | null> {
  try {
    const loaded = await loadAgreementSummary({ companyId: row.company_id, contractId: row.contract_id, customerIds: [row.customer_id] })
    return loaded?.summary ?? null
  } catch (error) {
    console.error('[contract-renewal-notices] agreement summary unavailable', {
      companyId: row.company_id, contractId: row.contract_id, error: error instanceof Error ? error.message : 'unknown',
    })
    return null
  }
}
