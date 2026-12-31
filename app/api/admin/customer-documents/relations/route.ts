import { withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { NextRequest, NextResponse } from 'next/server'
import {
  apiErrorResponse,
  requireAdminApiAccess,
} from '@/lib/admin/apiGuards'
import { supabaseService } from '@/lib/supabase/service'
import {
  listGridOwnerDataRequestsByCustomerId,
  listOutboundRequestsByCustomerId,
} from '@/lib/cis/db'
import { listSupplierSwitchRequestsByCustomerId } from '@/lib/operations/db'
import { loadCustomerTenantContext } from '@/lib/tenant/entityGuards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import type { ManualMailing } from '@/components/admin/customers/document-card/types'
import { internalApiError } from '@/lib/http/apiError'

export const dynamic = 'force-dynamic'
const AUDIT_LIMIT = 200

/** Mejl där fullmakten bifogats. Bilagans innehåll lämnas aldrig ut här. */
async function loadManualPoaMailings(companyId: string, customerId: string): Promise<ManualMailing[]> {
  const requests = await tenantSelect(companyId, 'grid_owner_information_requests', 'id,case_reference').eq('customer_id', customerId).limit(500)
  if (requests.error) throw requests.error
  const references = new Map((requests.data as Array<{ id: string; case_reference: string | null }> ?? []).map((row) => [row.id, row.case_reference]))
  if (references.size === 0) return []
  const mails = await tenantSelect(companyId, 'manual_email_outbox', 'id,request_id,to_email,status,delivery_status,queued_at,sent_at,poa_id:attachments->0->>poa_id')
    .in('request_id', [...references.keys()]).order('queued_at', { ascending: false }).limit(500)
  if (mails.error) throw mails.error
  return (mails.data as unknown as Array<Omit<ManualMailing, 'power_of_attorney_id' | 'case_reference'> & { request_id: string; poa_id: string | null }> ?? [])
    .flatMap(({ request_id, poa_id, ...mail }) => poa_id ? [{ ...mail, power_of_attorney_id: poa_id, case_reference: references.get(request_id) ?? null }] : [])
}

export const GET = withProtectedCustomerMask(async function GET(request: NextRequest) {
  const customerId = request.nextUrl.searchParams.get('customerId')

  if (!customerId) {
    return NextResponse.json({ error: 'customerId saknas' }, { status: 400 })
  }

  const access = await requireAdminApiAccess(['customers.read', 'poa.read'])
  if (access.response) return access.response

  let companyId: string
  try {
    companyId = (await loadCustomerTenantContext(customerId, access.guard)).companyId
  } catch (error) {
    return apiErrorResponse(error, 403)
  }

  const supabase = await createSupabaseServerClient()

  const { data: documentRows, error: documentError } = await supabaseService
    .from('customer_authorization_documents')
    .select('id')
    .eq('customer_id', customerId)

  if (documentError) return internalApiError({ context: 'customer-document-relations', error: documentError, code: 'customer_document_relations_failed', message: 'Dokumentrelationer kunde inte hämtas.' })

  const documentIds = (documentRows ?? [])
    .map((row) => row.id)
    .filter((value): value is string => typeof value === 'string')

  const [gridOwnerDataRequests, outboundRequests, switchRequests] =
    await Promise.all([
      listGridOwnerDataRequestsByCustomerId(customerId),
      listOutboundRequestsByCustomerId(customerId),
      listSupplierSwitchRequestsByCustomerId(supabase, customerId),
    ])

  let documentAuditLogs: unknown[] = []
  let documentAuditLogsHasMore = false

  if (documentIds.length > 0) {
    const { data, error } = await supabaseService
      .from('audit_logs')
      .select('*')
      .eq('entity_type', 'customer_authorization_document')
      .in('entity_id', documentIds)
      .order('created_at', { ascending: false })
      .limit(AUDIT_LIMIT + 1)

    if (error) return internalApiError({ context: 'customer-document-relations-audit', error, code: 'customer_document_relations_failed', message: 'Dokumenthistorik kunde inte hämtas.' })

    documentAuditLogs = (data ?? []).slice(0, AUDIT_LIMIT)
    documentAuditLogsHasMore = (data ?? []).length > AUDIT_LIMIT
  }

  let manualMailings: ManualMailing[]
  try {
    manualMailings = await loadManualPoaMailings(companyId, customerId)
  } catch (error) {
    return internalApiError({ context: 'customer-document-relations-mail', error, code: 'customer_document_relations_failed', message: 'Utskick med fullmakten kunde inte hämtas.' })
  }

  return NextResponse.json({
    gridOwnerDataRequests,
    outboundRequests,
    switchRequests,
    documentAuditLogs,
    documentAuditLogsHasMore,
    manualMailings,
  })
})