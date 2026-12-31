import 'server-only'
import { canPresentOperationalAction } from '@/lib/admin/actionPresentation'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { isEvidenceRecord, isEvidenceUuid } from '@/lib/ediel/utilts/durableSourceDiscovery'
import type { CustomerContractRow } from './types'

export async function catalogReceiptCandidates(companyId: string, customerId: string, contracts: CustomerContractRow[]) {
  const candidates = new Map<string, string>()
  for (const c of contracts) {
    if (c.company_id !== companyId || c.customer_id !== customerId || c.status !== 'pending_signature' ||
      c.source_type !== 'catalog' || !c.contract_offer_id || c.locked_at || c.signed_at) continue
    const id = c.price_snapshot?.catalog_receipt_replaces ?? ('contract_price_snapshot_id' in c && c.contract_price_snapshot_id)
    if (isEvidenceUuid(id)) candidates.set(c.id, id)
  }
  const eligible = new Map<string, string>()
  if (!candidates.size || !await canPresentOperationalAction({ allOf: ['contracts.create', 'contracts.write', 'pricing.write'] }, companyId)) {
    return eligible
  }
  const { data, error } = await tenantSelect(companyId, 'contract_price_snapshots', 'id,contract_id')
    .eq('customer_id', customerId).in('id', [...candidates.values()]).eq('source', 'pricing_engine')
    .eq('snapshot_schema_version', 'gridex_contract_pricing_v8_area_bound').is('snapshot_quality', null)
  if (error || !Array.isArray(data)) return eligible
  for (const row of data) {
    if (isEvidenceRecord(row) && isEvidenceUuid(row.contract_id) && isEvidenceUuid(row.id)
      && candidates.get(row.contract_id) === row.id) eligible.set(row.contract_id, row.id)
  }
  return eligible
}
