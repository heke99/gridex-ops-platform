// Read model for the GDPR erasure pages (docs/gdpr/erasure-flow.md). All reads
// are company-filtered through tenantSelect; storage paths are never returned.
import 'server-only'

import { tenantSelect } from '@/lib/supabase/tenantQuery'
import type { ErasureCaseStatus, ErasurePlan, ErasureScope } from '@/lib/gdpr/erasure'

export type ErasureCaseSummary = {
  id: string
  case_reference: string
  customer_id: string
  customer_number: string | null
  status: ErasureCaseStatus
  gridex_role: 'controller' | 'processor'
  received_at: string
  created_at: string
}

export type ErasureCaseDetail = ErasureCaseSummary & {
  request_channel: string
  request_reference: string | null
  inventory: ErasurePlan
  assessed_at: string
  instruction: { reference: string; receivedAt: string; instructedAction: 'erase' | 'reject' } | null
  decision_outcome: 'execute' | 'reject' | null
  decision_rationale: string | null
  decision_plan: ErasurePlan | null
  decided_at: string | null
  proposal_scope: ErasureScope | null
  proposal_plan_hash: string | null
  proposal_rationale: string | null
  proposed_at: string | null
  proposed_by: string | null
  approved_plan_hash: string | null
  approval_rationale: string | null
  approved_at: string | null
  approved_by: string | null
  executed_at: string | null
  executed_by: string | null
  closed_at: string | null
  cancel_reason: string | null
}

export type ErasureStorageRow = { id: string; category: string; status: string; attempts: number; last_error: string | null }
export type ErasureAuditRow = { action: string; created_at: string; actor_user_id: string | null }

const SUMMARY_COLUMNS = 'id,case_reference,customer_id,status,gridex_role,received_at,created_at'
const DETAIL_COLUMNS = `${SUMMARY_COLUMNS},request_channel,request_reference,inventory,assessed_at,instruction,decision_outcome,`
  + 'decision_rationale,decision_plan,decided_at,executed_at,executed_by,closed_at,cancel_reason,'
  + 'proposal_scope,proposal_plan_hash,proposal_rationale,proposed_at,proposed_by,'
  + 'approved_plan_hash,approval_rationale,approved_at,approved_by'

async function customerNumbers(companyId: string, ids: string[]): Promise<Map<string, string | null>> {
  if (ids.length === 0) return new Map()
  const { data, error } = await tenantSelect(companyId, 'customers', 'id,customer_number').in('id', ids)
  if (error) throw error
  return new Map(((data ?? []) as unknown as Array<{ id: string; customer_number: string | null }>).map((row) => [row.id, row.customer_number]))
}

export async function listErasureCases(companyId: string, limit = 50): Promise<ErasureCaseSummary[]> {
  const { data, error } = await tenantSelect(companyId, 'customer_erasure_cases', SUMMARY_COLUMNS)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit)
  if (error) throw error
  const rows = (data ?? []) as unknown as Array<Omit<ErasureCaseSummary, 'customer_number'>>
  const numbers = await customerNumbers(companyId, [...new Set(rows.map((row) => row.customer_id))])
  return rows.map((row) => ({ ...row, customer_number: numbers.get(row.customer_id) ?? null }))
}

export async function readErasureCase(companyId: string, caseId: string): Promise<{
  erasureCase: ErasureCaseDetail
  storage: ErasureStorageRow[]
  audit: ErasureAuditRow[]
} | null> {
  const { data, error } = await tenantSelect(companyId, 'customer_erasure_cases', DETAIL_COLUMNS).eq('id', caseId).maybeSingle()
  if (error) throw error
  if (!data) return null
  const row = data as unknown as Omit<ErasureCaseDetail, 'customer_number'>
  const [numbers, storage, audit] = await Promise.all([
    customerNumbers(companyId, [row.customer_id]),
    tenantSelect(companyId, 'customer_erasure_storage_objects', 'id,category,status,attempts,last_error')
      .eq('case_id', caseId).order('created_at', { ascending: true }).limit(500),
    tenantSelect(companyId, 'audit_logs', 'action,created_at,actor_user_id')
      .eq('entity_type', 'customer_erasure_case').eq('entity_id', caseId).order('created_at', { ascending: true }).limit(200),
  ])
  if (storage.error) throw storage.error
  if (audit.error) throw audit.error
  return {
    erasureCase: { ...row, customer_number: numbers.get(row.customer_id) ?? null },
    storage: (storage.data ?? []) as unknown as ErasureStorageRow[],
    audit: (audit.data ?? []) as unknown as ErasureAuditRow[],
  }
}
