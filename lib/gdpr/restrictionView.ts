// Read model for GDPR art. 18 restrictions (docs/gdpr/erasure-flow.md). All
// reads are company-filtered through tenantSelect.
import 'server-only'

import { getRoleProfilePermissions } from '@/lib/admin/accessModel'
import { CUSTOMER_RESTRICTION_PERMISSION, type RestrictionOperation } from '@/lib/gdpr/restriction'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { listCompanyUsersForGovernance } from '@/lib/tenant/governance'

export type RestrictionSummary = {
  id: string
  reference: string
  customer_id: string
  customer_number: string | null
  status: 'active' | 'lift_decided' | 'lifted'
  categories: string[]
  operations: RestrictionOperation[]
  effective_from: string
  reassessment_due: string
  created_at: string
}

export type RestrictionDetail = RestrictionSummary & {
  gridex_role: 'controller' | 'processor'
  request_channel: string
  instruction: { reference: string; receivedAt: string; instructedAction: string } | null
  reason_code: string
  reason: string
  reassessment_responsible: string
  reassessment_task_id: string | null
  applied_by: string
  applied_at: string
  lift_rationale: string | null
  lift_ground: string | null
  lift_decided_by: string | null
  lifted_by: string | null
  lift_decided_at: string | null
  subject_notified_at: string | null
  subject_notification_channel: string | null
  subject_notification_reference: string | null
  lifted_at: string | null
}

export type RestrictionException = {
  id: string
  operation: RestrictionOperation
  ground: string
  documentation: string
  evidence_reference: string
  recorded_at: string
  revoked_at: string | null
  revoke_reason: string | null
}

export type RestrictionAuditRow = { action: string; created_at: string; actor_user_id: string | null }
export type RestrictionHandler = { userId: string; label: string }

const SUMMARY_COLUMNS = 'id,reference,customer_id,status,categories,operations,effective_from,reassessment_due,created_at'
const DETAIL_COLUMNS = `${SUMMARY_COLUMNS},gridex_role,request_channel,instruction,reason_code,reason,reassessment_responsible,`
  + 'reassessment_task_id,applied_by,applied_at,lift_rationale,lift_ground,lift_decided_at,lift_decided_by,subject_notified_at,subject_notification_channel,'
  + 'subject_notification_reference,lifted_at,lifted_by'

async function customerNumbers(companyId: string, ids: string[]): Promise<Map<string, string | null>> {
  if (ids.length === 0) return new Map()
  const { data, error } = await tenantSelect(companyId, 'customers', 'id,customer_number').in('id', ids)
  if (error) throw error
  return new Map(((data ?? []) as unknown as Array<{ id: string; customer_number: string | null }>).map((row) => [row.id, row.customer_number]))
}

export async function listRestrictions(companyId: string, limit = 50): Promise<RestrictionSummary[]> {
  const { data, error } = await tenantSelect(companyId, 'customer_processing_restrictions', SUMMARY_COLUMNS)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit)
  if (error) throw error
  const rows = (data ?? []) as unknown as Array<Omit<RestrictionSummary, 'customer_number'>>
  const numbers = await customerNumbers(companyId, [...new Set(rows.map((row) => row.customer_id))])
  return rows.map((row) => ({ ...row, customer_number: numbers.get(row.customer_id) ?? null }))
}

export async function readRestriction(companyId: string, restrictionId: string): Promise<{
  restriction: RestrictionDetail
  exceptions: RestrictionException[]
  audit: RestrictionAuditRow[]
} | null> {
  const { data, error } = await tenantSelect(companyId, 'customer_processing_restrictions', DETAIL_COLUMNS)
    .eq('id', restrictionId).maybeSingle()
  if (error) throw error
  if (!data) return null
  const row = data as unknown as Omit<RestrictionDetail, 'customer_number'>
  const [numbers, exceptions, audit] = await Promise.all([
    customerNumbers(companyId, [row.customer_id]),
    tenantSelect(companyId, 'customer_processing_restriction_exceptions',
      'id,operation,ground,documentation,evidence_reference,recorded_at,revoked_at,revoke_reason')
      .eq('restriction_id', restrictionId).order('recorded_at', { ascending: true }).limit(200),
    tenantSelect(companyId, 'audit_logs', 'action,created_at,actor_user_id')
      .eq('entity_type', 'customer_processing_restriction').eq('entity_id', restrictionId)
      .order('created_at', { ascending: true }).limit(200),
  ])
  if (exceptions.error) throw exceptions.error
  if (audit.error) throw audit.error
  return {
    restriction: { ...row, customer_number: numbers.get(row.customer_id) ?? null },
    exceptions: (exceptions.data ?? []) as unknown as RestrictionException[],
    audit: (audit.data ?? []) as unknown as RestrictionAuditRow[],
  }
}

/** Active members whose role profile carries the GDPR permission; the database re-checks the choice. */
export async function listRestrictionHandlers(companyId: string): Promise<RestrictionHandler[]> {
  try {
    const users = await listCompanyUsersForGovernance(companyId)
    return users
      .filter((user) => user.status === 'active' && user.roleKey
        && getRoleProfilePermissions(user.roleKey).includes(CUSTOMER_RESTRICTION_PERMISSION))
      .map((user) => ({ userId: user.userId, label: user.fullName ?? user.email ?? user.userId }))
  } catch {
    return []
  }
}
