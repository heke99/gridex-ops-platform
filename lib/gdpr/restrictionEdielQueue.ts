// GDPR art. 18 and mandatory Ediel messages (20261203020090): read model for
// the prioritized queue of held messages awaiting a per-message art. 18.2
// assessment. All reads are company-filtered through tenantSelect.
import 'server-only'

import { tenantSelect } from '@/lib/supabase/tenantQuery'

export type RestrictionEdielCase = {
  id: string
  customer_id: string
  customer_number: string | null
  ediel_outbox_id: string
  process_kind: 'supplier_switch' | 'move_in' | 'move_out' | 'switch_cancellation' | 'other'
  message_type: string
  recipient_actor: string | null
  notification_deadline: string | null
  deadline_source: string
  assessment_basis: 'customer_request' | 'mandatory_message_hold'
  disclosed_segments: string[]
  queued_at: string
  /** 020095: a mandatory contact field is covered by the restriction; the case awaits the authorized handler. */
  routed_reason: 'mandatory_contact_restricted' | null
  /** In-force restrictions covering Ediel for the customer (consent is recorded per restriction). */
  restriction_ids: string[]
}

export const EDIEL_CASE_PROCESS_LABELS: Record<RestrictionEdielCase['process_kind'], string> = {
  supplier_switch: 'Leverantörsbyte',
  move_in: 'Inflytt / kund- och leverantörsbyte',
  move_out: 'Flytt',
  switch_cancellation: 'Återtag av byte',
  other: 'Övrigt obligatoriskt meddelande',
}

const COLUMNS = 'id,customer_id,ediel_outbox_id,process_kind,message_type,recipient_actor,notification_deadline,deadline_source,'
  + 'assessment_basis,disclosed_segments,queued_at,routed_reason'

/** Pending cases, earliest notification deadline first; an unknown deadline sorts first. */
export async function listRestrictionEdielCases(companyId: string, limit = 100): Promise<RestrictionEdielCase[]> {
  const { data, error } = await tenantSelect(companyId, 'customer_restriction_ediel_cases', COLUMNS)
    .eq('status', 'pending')
    .order('notification_deadline', { ascending: true, nullsFirst: true })
    .order('queued_at', { ascending: true })
    .limit(limit)
  if (error) throw error
  const rows = (data ?? []) as unknown as Array<Omit<RestrictionEdielCase, 'customer_number' | 'restriction_ids'>>
  const ids = [...new Set(rows.map((row) => row.customer_id))]
  const numbers = new Map<string, string | null>()
  if (ids.length > 0) {
    const customers = await tenantSelect(companyId, 'customers', 'id,customer_number').in('id', ids)
    if (customers.error) throw customers.error
    for (const row of (customers.data ?? []) as unknown as Array<{ id: string; customer_number: string | null }>) {
      numbers.set(row.id, row.customer_number)
    }
  }
  const restrictions = new Map<string, string[]>()
  if (ids.length > 0) {
    const active = await tenantSelect(companyId, 'customer_processing_restrictions', 'id,customer_id,status,operations').in('customer_id', ids)
    if (active.error) throw active.error
    for (const row of (active.data ?? []) as unknown as Array<{ id: string; customer_id: string; status: string; operations: string[] | null }>) {
      if (!['active', 'lift_decided'].includes(row.status) || !(row.operations ?? []).includes('ediel_outbound')) continue
      restrictions.set(row.customer_id, [...(restrictions.get(row.customer_id) ?? []), row.id])
    }
  }
  return rows.map((row) => ({ ...row, customer_number: numbers.get(row.customer_id) ?? null,
    restriction_ids: restrictions.get(row.customer_id) ?? [] }))
}

/** Days left until the last day for the notification (Stockholm calendar day given as `today`). */
export function daysUntilDeadline(deadline: string | null, today: string): number | null {
  if (!deadline) return null
  return Math.round((Date.parse(`${deadline}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
}
