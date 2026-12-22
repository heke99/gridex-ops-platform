import { createOutboundDispatchEvent, findOpenOutboundBySource } from '@/lib/cis/db'
import type { OutboundRequestRow } from '@/lib/cis/types'
import { tenantUpdate } from '@/lib/supabase/tenantQuery'

const REASON = 'Avslutad: gällde testmiljön. Bytet skickas nu skarpt till nätägaren.'

/**
 * A switch has room for one open dispatch. One made in the test environment
 * is no dispatch to the grid owner: it is closed before the real one is made,
 * and never counted as if the switch had been sent. A real dispatch, or one
 * whose environment is not recorded, is never touched here.
 */
export async function closeLeftoverTestOutbound(input: {
  companyId: string
  switchRequestId: string
  actorUserId: string
  environment: 'production' | 'test'
  /** The open dispatch, when the caller has already read it. */
  open?: OutboundRequestRow | null
}): Promise<OutboundRequestRow | null> {
  if (input.environment !== 'production') return null
  const open = input.open !== undefined ? input.open : await findOpenOutboundBySource({ sourceType: 'supplier_switch_request', sourceId: input.switchRequestId, requestType: 'supplier_switch' })
  if (!open || open.company_id !== input.companyId) return null
  const payload = open.payload as Record<string, unknown> | null
  if (payload?.environment !== 'test') return null

  const { data, error } = await tenantUpdate(input.companyId, 'outbound_requests', {
    status: 'cancelled', failure_reason: REASON, updated_by: input.actorUserId, updated_at: new Date().toISOString(),
  }).eq('id', open.id).eq('status', open.status).select('id')
  if (error) throw error
  if ((data ?? []).length === 0) return null
  await createOutboundDispatchEvent({
    actorUserId: input.actorUserId, outboundRequestId: open.id, eventType: 'cancelled', eventStatus: 'cancelled', message: REASON,
    payload: { previousStatus: open.status, environment: 'test', switchRequestId: input.switchRequestId },
  })
  return open
}
