import { withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { NextRequest, NextResponse } from 'next/server'
import {
  apiErrorResponse,
  requireAdminApiAccess,
} from '@/lib/admin/apiGuards'
import { tenantDb } from '@/lib/supabase/tenantDb'
import {
  listGridOwnerDataRequestsByCustomerId,
  listOutboundRequestsByCustomerId,
} from '@/lib/cis/db'
import { listSupplierSwitchRequestsByCustomerId } from '@/lib/operations/db'
import { loadCustomerTenantContext } from '@/lib/tenant/entityGuards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { internalApiError } from '@/lib/http/apiError'
import { normalizeManualMailChain } from '@/components/admin/customers/document-card/helpers'
import type { DocumentAuditPage, ManualMailChain } from '@/components/admin/customers/document-card/types'

export const dynamic = 'force-dynamic'

const DEFAULT_AUDIT_PAGE = 200
const MAX_AUDIT_PAGE = 500
const MANUAL_REQUEST_LIMIT = 200
const MANUAL_OUTBOX_LIMIT = 500
const MANUAL_EVENT_LIMIT = 2000
const MANUAL_REPLY_LIMIT = 1000

type Row = Record<string, unknown>
type QueryResult = { data: unknown; error: unknown }
// tenantDb returns PostgREST builders typed as unknown; this is the subset used here.
type Query = PromiseLike<QueryResult> & {
  eq: (column: string, value: unknown) => Query
  in: (column: string, values: unknown[]) => Query
  or: (filter: string) => Query
  order: (column: string, options?: { ascending?: boolean }) => Query
  limit: (count: number) => Query
}

function scoped(companyId: string, table: string, columns: string): Query {
  return tenantDb(companyId).from(table).select(columns) as Query
}

async function rows(query: PromiseLike<QueryResult>): Promise<Row[]> {
  const { data, error } = await query
  if (error) throw error
  return Array.isArray(data) ? (data as Row[]) : []
}

/** Cursor = "<created_at>|<id>" of the oldest row already shown. */
function parseCursor(value: string | null): { createdAt: string; id: string } | null {
  if (!value) return null
  const [createdAt, id] = value.split('|')
  if (!createdAt || !id || Number.isNaN(Date.parse(createdAt)) || !/^[0-9a-f-]{36}$/i.test(id)) return null
  return { createdAt: new Date(createdAt).toISOString(), id }
}

function parseLimit(value: string | null): number {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, MAX_AUDIT_PAGE) : DEFAULT_AUDIT_PAGE
}

/** Recipients and delivery of manual e-mail are communication data: only for roles that may read it. */
function canReadCommunication(guard: { isPlatformAdmin?: boolean; permissions?: string[] }): boolean {
  return guard.isPlatformAdmin === true || (guard.permissions ?? []).includes('communication.read')
}

async function loadManualMailChain(companyId: string, customerId: string): Promise<ManualMailChain> {
  try {
    const requests = await rows(scoped(companyId, 'grid_owner_information_requests',
      'id,request_type,case_reference,poa_id,customer_contract_id,created_at,target_party:metadata->>target_party')
      .eq('customer_id', customerId).order('created_at', { ascending: false }).limit(MANUAL_REQUEST_LIMIT + 1))
    const requestIds = requests.slice(0, MANUAL_REQUEST_LIMIT).map((row) => String(row.id))
    if (!requestIds.length) return { visible: true, complete: true, attempts: [] }
    const outbox = await rows(scoped(companyId, 'manual_email_outbox',
      'id,request_id,status,delivery_status,to_email,actual_recipient_email,attachments,queued_at,sent_at,delivered_at,bounced_at,complained_at,failed_at,delivery_uncertain_at,last_error_code,provider_message_id,created_at')
      .in('request_id', requestIds).order('created_at', { ascending: false }).limit(MANUAL_OUTBOX_LIMIT + 1))
    const providerIds = outbox.map((row) => row.provider_message_id).filter((value): value is string => typeof value === 'string' && value.length > 0)
    const [events, replies] = await Promise.all([
      providerIds.length
        ? rows(scoped(companyId, 'communication_log_events', 'id,provider_message_id,event_type,occurred_at')
          .in('provider_message_id', providerIds).order('occurred_at', { ascending: true }).limit(MANUAL_EVENT_LIMIT + 1))
        : Promise.resolve([] as Row[]),
      rows(scoped(companyId, 'manual_inbound_messages', 'id,request_id,received_at,resolution_status,processing_state')
        .in('request_id', requestIds).order('received_at', { ascending: true }).limit(MANUAL_REPLY_LIMIT + 1)),
    ])
    const complete = requests.length <= MANUAL_REQUEST_LIMIT && outbox.length <= MANUAL_OUTBOX_LIMIT
      && events.length <= MANUAL_EVENT_LIMIT && replies.length <= MANUAL_REPLY_LIMIT
    return {
      visible: true,
      complete,
      attempts: normalizeManualMailChain({
        requests: requests.slice(0, MANUAL_REQUEST_LIMIT),
        outbox: outbox.slice(0, MANUAL_OUTBOX_LIMIT),
        events: events.slice(0, MANUAL_EVENT_LIMIT),
        replies: replies.slice(0, MANUAL_REPLY_LIMIT),
      }),
    }
  } catch (error) {
    console.error('[customer-document-relations] manual mail chain failed', { code: 'customer_document_manual_mail_failed', reason: error instanceof Error ? error.message : 'unknown' })
    return { visible: true, complete: false, attempts: [], error: 'Manuella utskick kunde inte hämtas.' }
  }
}

export const GET = withProtectedCustomerMask(async function GET(request: NextRequest) {
  const customerId = request.nextUrl.searchParams.get('customerId')

  if (!customerId) {
    return NextResponse.json({ error: 'customerId saknas' }, { status: 400 })
  }

  // F012: outbound, switch and grid owner requests and the audit log are customer data.
  // poa.read alone does not open them.
  const access = await requireAdminApiAccess({ allOf: ['customers.read'] })
  if (access.response) return access.response

  let companyId: string
  try {
    companyId = (await loadCustomerTenantContext(customerId, access.guard)).companyId
  } catch (error) {
    return apiErrorResponse(error, 403)
  }

  const auditLimit = parseLimit(request.nextUrl.searchParams.get('auditLimit'))
  const cursorParam = request.nextUrl.searchParams.get('auditCursor')
  const cursor = parseCursor(cursorParam)
  if (cursorParam && !cursor) return NextResponse.json({ error: 'Ogiltig sidmarkör.' }, { status: 400 })
  // view=chain: only the paged history and the manual mail chain (the card already has the rest).
  const chainOnly = request.nextUrl.searchParams.get('view') === 'chain'

  let documentIds: string[]
  try {
    documentIds = (await rows(scoped(companyId, 'customer_authorization_documents', 'id').eq('customer_id', customerId)))
      .map((row) => row.id)
      .filter((value): value is string => typeof value === 'string')
  } catch (documentError) {
    return internalApiError({ context: 'customer-document-relations', error: documentError, code: 'customer_document_relations_failed', message: 'Dokumentrelationer kunde inte hämtas.' })
  }

  let gridOwnerDataRequests: unknown[] = []
  let outboundRequests: unknown[] = []
  let switchRequests: unknown[] = []
  if (!chainOnly) {
    const supabase = await createSupabaseServerClient()
    ;[gridOwnerDataRequests, outboundRequests, switchRequests] = await Promise.all([
      listGridOwnerDataRequestsByCustomerId(customerId, { companyId }),
      listOutboundRequestsByCustomerId(customerId, { companyId }),
      listSupplierSwitchRequestsByCustomerId(supabase, customerId),
    ])
    switchRequests = switchRequests.filter((row) => (row as Row).company_id === undefined || (row as Row).company_id === companyId)
  }

  let documentAuditLogs: Row[] = []
  let documentAuditPage: DocumentAuditPage = { limit: auditLimit, returned: 0, hasMore: false, nextCursor: null }

  if (documentIds.length > 0) {
    try {
      let query = scoped(companyId, 'audit_logs', '*')
        .eq('entity_type', 'customer_authorization_document')
        .in('entity_id', documentIds)
      if (cursor) query = query.or(`created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`)
      const page = await rows(query.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(auditLimit + 1))
      documentAuditLogs = page.slice(0, auditLimit)
      const oldest = documentAuditLogs.at(-1)
      const hasMore = page.length > auditLimit
      documentAuditPage = {
        limit: auditLimit,
        returned: documentAuditLogs.length,
        hasMore,
        nextCursor: hasMore && oldest ? `${String(oldest.created_at)}|${String(oldest.id)}` : null,
      }
    } catch (error) {
      return internalApiError({ context: 'customer-document-relations-audit', error, code: 'customer_document_relations_failed', message: 'Dokumenthistorik kunde inte hämtas.' })
    }
  }

  const manualMail: ManualMailChain = canReadCommunication(access.guard)
    ? await loadManualMailChain(companyId, customerId)
    : { visible: false, reason: 'missing_permission' }

  return NextResponse.json({
    gridOwnerDataRequests,
    outboundRequests,
    switchRequests,
    documentAuditLogs,
    documentAuditPage,
    manualMail,
  })
})
