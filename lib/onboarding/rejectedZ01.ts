import { tenantSelect } from '@/lib/supabase/tenantQuery'

// A Z01 the grid company refused with a negative APERAK is corrected and sent again only
// by a person. The refused request is never reused: the corrected one is a new request.
// A Z02 that was applied before the refusal stands: the wait is already fulfilled, the request
// keeps its answer and no refusal is recorded. A Z02 that arrives after the refusal is held.
export const REJECTED_Z01_REASON = 'Nätföretaget avvisade Z01 med negativt APERAK.'
export const REJECTED_Z01_NEXT_ACTION = 'Kontakta kunden, rätta uppgifterna och sänd en ny Z01.'

type RejectableRequest = { request_type?: string | null; status?: string | null; blocker_code?: string | null; verified_payload?: unknown }

/** Also true for a refused request that a person or a customer case has closed since. */
export function isRejectedZ01Request(request: RejectableRequest | null | undefined): boolean {
  if (request?.request_type && request.request_type !== 'z01_customer_masterdata') return false
  if (request?.status === 'negative_aperak' || request?.blocker_code === 'negative_aperak') return true
  const payload = request?.verified_payload as { manual_closure?: { previous_status?: unknown } | null } | null | undefined
  return payload?.manual_closure?.previous_status === 'negative_aperak'
}

type RequestRow = RejectableRequest & {
  id: string; metering_point_id?: string | null; sent_at?: string | null; ediel_message_id?: string | null
}
const ANSWERED = ['received', 'partially_received', 'z02_received', 'ready_for_switch', 'completed']
const STOPPED = ['cancelled', 'failed', 'rejected']

/** A request replaces the refused one when it was sent or answered, or when its own Z01 is
 * prepared and open. A draft or an aborted request does not: nobody has got a new Z01. */
function replacesRefusal(row: RequestRow): boolean {
  return Boolean(row.sent_at) || ANSWERED.includes(row.status ?? '')
    || (Boolean(row.ediel_message_id) && !STOPPED.includes(row.status ?? ''))
}

/** The company's Z01 for the site that the grid company refused, until a new Z01 has replaced it. */
export async function findLatestRejectedZ01Request(input: {
  companyId: string
  customerId: string
  siteId: string
  meteringPointId?: string | null
}): Promise<{ id: string; open: boolean } | null> {
  const [requests, refusals] = await Promise.all([
    tenantSelect(input.companyId, 'customer_info_requests', 'id,status,blocker_code,metering_point_id,ediel_message_id,sent_at,verified_payload,created_at')
      .eq('customer_id', input.customerId).eq('site_id', input.siteId)
      .eq('request_type', 'z01_customer_masterdata')
      .order('created_at', { ascending: false }),
    // The database records the refusal here, and no later status change removes it.
    tenantSelect(input.companyId, 'customer_info_request_events', 'customer_info_request_id')
      .eq('customer_id', input.customerId).eq('event_type', 'z01_negative_aperak'),
  ])
  if (requests.error) throw requests.error
  if (refusals.error) throw refusals.error
  const refused = new Set(((refusals.data ?? []) as Array<{ customer_info_request_id: string }>).map((row) => row.customer_info_request_id))
  for (const row of (requests.data ?? []) as RequestRow[]) {
    if (input.meteringPointId && row.metering_point_id && row.metering_point_id !== input.meteringPointId) continue
    if (refused.has(row.id) || isRejectedZ01Request(row)) return { id: row.id, open: row.status === 'negative_aperak' }
    if (replacesRefusal(row)) return null
  }
  return null
}
