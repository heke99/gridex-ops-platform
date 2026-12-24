import { isRejectedZ01Request } from '@/lib/onboarding/rejectedZ01'
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'

// One open Z01 per company, site and metering point. A request without a metering point
// covers the whole site, so it is the same Z01 as one that names the point. Two different
// known metering points at the site do not block each other.
type Row = Record<string, unknown>

const OPEN_STATUSES = ['z01_prepared', 'sent', 'waiting_response', 'sent_to_grid_owner', 'waiting_for_z02', 'waiting_for_aperak',
  'waiting_for_contrl', 'z02_received', 'ready_for_switch']
const ACTIVE_STATUSES = [...OPEN_STATUSES, 'draft', 'blocked', 'route_missing', 'missing_authorization', 'manual_review_required', 'ready_to_send']
const IN_PROGRESS_MS = 5 * 60_000

/** The request already has its own prepared or sent Z01. */
export function hasOpenZ01(row: Row): boolean {
  return OPEN_STATUSES.includes(String(row.status)) || (ACTIVE_STATUSES.includes(String(row.status)) && Boolean(row.ediel_message_id || row.sent_at))
}

const same = (a: unknown, b: unknown) => !a || !b || a === b

export type ActiveZ01Input = {
  companyId: string
  customerId: string
  siteId: string
  meteringPointId?: string | null
  operationId?: string | null
  gridOwnerId?: string | null
  /** The job has no authorization of its own: never take over a draft bound to another scope. */
  exactPoint?: boolean
}

/** Another active request the caller must reuse or stop at. Only an unprepared one depends on the grid owner. */
export function isSameZ01(row: Row, input: ActiveZ01Input): boolean {
  return row.company_id === input.companyId && row.customer_id === input.customerId
    && row.site_id === input.siteId && row.request_type === 'z01_customer_masterdata'
    && ACTIVE_STATUSES.includes(String(row.status)) && !isRejectedZ01Request(row)
    && same(row.metering_point_id, input.meteringPointId)
    && (hasOpenZ01(row) || (same(row.grid_owner_id, input.gridOwnerId)
      && (!input.exactPoint || (row.metering_point_id ?? null) === (input.meteringPointId ?? null))))
}

/**
 * The active Z01 request for the site, and the key for creating the next one. Both come from the
 * same read: two jobs that see the same requests get the same key, and the database's unique
 * index on (company_id, automation_key) then gives them one request.
 */
export async function readActiveZ01Request(input: ActiveZ01Input): Promise<{ request: Row | null; createKey: string }> {
  const [requests, refusals] = await Promise.all([
    tenantSelect(input.companyId, 'customer_info_requests', '*')
      .eq('customer_id', input.customerId).eq('site_id', input.siteId).eq('request_type', 'z01_customer_masterdata')
      .order('created_at', { ascending: false }).order('id', { ascending: false }),
    tenantSelect(input.companyId, 'customer_info_request_events', 'customer_info_request_id')
      .eq('customer_id', input.customerId).eq('event_type', 'z01_negative_aperak'),
  ])
  if (requests.error) throw requests.error
  if (refusals.error) throw refusals.error
  const rows = (requests.data ?? []) as unknown as Row[]
  const refused = new Set(((refusals.data ?? []) as unknown as Row[]).map((row) => row.customer_info_request_id))
  // An open Z01 comes first. Then the own operation, and then the same metering point.
  const rank = (row: Row) => (hasOpenZ01(row) ? 0 : 4)
    + (input.operationId && row.operation_id === input.operationId ? 0 : 2)
    + ((row.metering_point_id ?? null) === (input.meteringPointId ?? null) ? 0 : 1)
  const matching = rows.filter((row) => !refused.has(row.id) && isSameZ01(row, input)).sort((a, b) => rank(a) - rank(b))
  return { request: matching[0] ?? null, createKey: `z01-site:${input.siteId}:after:${rows[0]?.id ?? 'none'}` }
}

/** Another operation's draft that is new enough to be under preparation. Returns when to look again. */
export function z01InProgressUntil(row: Row, operationId: string): string | null {
  if (!row.operation_id || row.operation_id === operationId || row.status !== 'draft') return null
  const until = Date.parse(String(row.created_at)) + IN_PROGRESS_MS
  return until > Date.now() ? new Date(until).toISOString() : null
}

/** Gives a reused request that never got a Z01 the metering point and grid owner the job knows. */
export async function completeUnpreparedZ01Request(companyId: string, row: Row, known: { meteringPointId?: string | null; gridOwnerId?: string | null }): Promise<void> {
  if (hasOpenZ01(row)) return
  const patch: Row = {}
  if (!row.metering_point_id && known.meteringPointId) patch.metering_point_id = known.meteringPointId
  if (!row.grid_owner_id && known.gridOwnerId) patch.grid_owner_id = known.gridOwnerId
  if (Object.keys(patch).length === 0) return
  const updated = await tenantUpdate(companyId, 'customer_info_requests', patch)
    .eq('id', String(row.id)).eq('status', String(row.status)).is('ediel_message_id', null).is('sent_at', null)
  if (updated.error) throw updated.error
  if (!row.grid_owner_data_request_id) return
  const linked = await tenantUpdate(companyId, 'grid_owner_data_requests', patch)
    .eq('id', String(row.grid_owner_data_request_id)).eq('status', 'pending')
    .is('response_payload->>edielMessageId', null).is('response_payload->>intentId', null)
  if (linked.error) throw linked.error
}
