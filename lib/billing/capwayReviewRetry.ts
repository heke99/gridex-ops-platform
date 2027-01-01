import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'

type Row = Record<string, unknown>
export type CapwayRetry = { taskId: string; updatedAt: string; invoiceId: string }
const codes = ['capway_vat_review', 'capway_codes_review']
const active = ['open', 'in_progress', 'blocked', 'action_required']

export function capwayRetryCandidate(item: Row, invoice: Row, companyId: string) {
  return item.company_id === companyId && invoice.company_id === companyId &&
    item.provider === 'capway_aptic' && typeof item.updated_at === 'string' &&
    item.customer_id === invoice.customer_id && Boolean(item.customer_id) &&
    invoice.invoice_export_item_id === item.id && invoice.status === 'draft' &&
    !invoice.invoice_number && !invoice.issued_at && !invoice.paid_at &&
    !item.provider_invoice_guid && !item.provider_invoice_number && !item.provider_invoice_id && !item.provider_request_id &&
    !item.provider_delivery_uncertain && !item.provider_confirmed_at && !item.sent_at && !item.export_file_id &&
    !item.last_attempt_at && item.attempt_count === 0 &&
    (item.status === 'pending' || (item.status === 'needs_review' && codes.includes(String(item.error_code))))
}

export async function readCapwayReview(companyId: string, item: Row, invoice: Row) {
  if (!capwayRetryCandidate(item, invoice, companyId)) return null
  const { data, error } = await tenantSelect(companyId, 'customer_operation_tasks', 'id,task_type')
    .eq('customer_id', String(item.customer_id)).eq('metadata->>invoiceId', String(invoice.id))
    .eq('metadata->>invoiceExportItemId', String(item.id)).is('resolved_at', null).in('status', active)
    .in('task_type', item.status === 'needs_review' ? [String(item.error_code)] : codes)
    .order('created_at', { ascending: false }).limit(1).maybeSingle<{ id: string; task_type: string }>()
  if (error) throw error
  return data
}

/** Körs bara efter en ny kontroll av moms och koder under det ordinarie fakturalåset. */
export async function resumeCapwayReview(input: {
  companyId: string; itemId: string; actorUserId: string
}, retry: CapwayRetry, lease: string) {
  const { data, error } = await supabaseService.rpc('gridex_resume_capway_review_v1' as never, {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_item_id: input.itemId,
    p_invoice_id: retry.invoiceId, p_task_id: retry.taskId, p_expected_at: retry.updatedAt, p_lease: lease,
  } as never)
  if (error || typeof data !== 'string' || !data) throw new Error('Läs om fakturan och kontrollera att den kan skickas.')
  return data
}

export async function closeCapwayReviews(companyId: string, itemId: string, invoiceId: string, actorUserId: string) {
  const now = new Date().toISOString()
  const { error } = await tenantUpdate(companyId, 'customer_operation_tasks', {
    status: 'done', resolved_at: now, updated_at: now, updated_by: actorUserId,
  }).eq('metadata->>invoiceId', invoiceId).eq('metadata->>invoiceExportItemId', itemId)
    .in('task_type', codes).in('status', active).is('resolved_at', null)
  if (error) throw error
}
