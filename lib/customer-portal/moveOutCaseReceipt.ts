import 'server-only'

import { readResult } from '@/lib/read-models/readResult'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { strictIsoDate } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

const MOVE_OUT_STATUS_LABELS = new Map([
  ['submitted', 'Inskickad'],
  ['in_review', 'Under granskning'],
  ['accepted', 'Accepterad'],
  ['rejected', 'Avvisad'],
  ['cancelled', 'Avbruten'],
])

type MoveOutCaseScope = {
  companyId: string
  customerId: string
  caseId: string
  siteId: string
  completionId: unknown
}

export async function readLinkedMoveOutCaseReceipt({ companyId, customerId, caseId, siteId, completionId }: MoveOutCaseScope) {
  if (typeof completionId !== 'string' || !isUuid(completionId)) return null

  const result = await readResult(async () => {
    const { data, error } = await tenantSelect(companyId, 'customer_portal_completions',
      'id,company_id,customer_id,site_id,linked_case_id,completion_type,completion_reference,status,requested_move_out_date:submitted_payload->>requested_move_out_date')
      .eq('customer_id', customerId)
      .eq('site_id', siteId)
      .eq('id', completionId)
      .eq('linked_case_id', caseId)
      .eq('completion_type', 'move_out')
      .maybeSingle<Record<string, unknown>>()
    if (error) throw error
    if (!data || data.id !== completionId || data.company_id !== companyId || data.customer_id !== customerId
      || data.site_id !== siteId || data.linked_case_id !== caseId || data.completion_type !== 'move_out') return null

    const status = typeof data.status === 'string' ? MOVE_OUT_STATUS_LABELS.get(data.status) : undefined
    if (!status || typeof data.completion_reference !== 'string' || !data.completion_reference.trim()) return null

    return {
      id: completionId,
      siteId,
      reference: data.completion_reference,
      requestedDate: data.requested_move_out_date == null ? null : strictIsoDate(data.requested_move_out_date),
      status,
    }
  }, { definitionVersion: 'portal-move-out-case-receipt-v1', errorCode: 'PORTAL_MOVE_OUT_CASE_RECEIPT_UNAVAILABLE' })
  return result.kind === 'ready' ? result.data : null
}
