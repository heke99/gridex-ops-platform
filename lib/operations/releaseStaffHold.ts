import type { SupabaseClient } from '@supabase/supabase-js'
import type { SupplierSwitchRequestRow, SupplierSwitchRequestStatus } from '@/lib/operations/types'
import { STAFF_HOLD_RELEASED_SOURCE } from '@/lib/operations/switchHoldCodes'
import { findActiveSwitchLifecycleBlock, lifecycleDecisionTypeForCase } from '@/lib/operations/switchLifecycleBlocks'

const FINISHED_CASE_STATUSES = new Set(['resolved', 'closed', 'cancelled'])
const HOLDABLE_STATUSES = new Set(['draft', 'queued', 'submitted', 'accepted', 'manual_followup_required'])

type HeldRow = SupplierSwitchRequestRow & { inbound_z04_message_id?: string | null; outbound_z03_message_id?: string | null }

export type StaffHoldRelease = { canRelease: true } | { canRelease: false; caseId: string | null; message: string }

/** Whether a hold set by a customer case can be released by staff, or what has to be done first. Null when no case holds the switch. */
export async function staffHoldRelease(supabase: SupabaseClient, request: SupplierSwitchRequestRow): Promise<StaffHoldRelease | null> {
  if (!request.lifecycle_blocked || request.lifecycle_block_source !== 'customer_case' || !request.company_id) return null
  const caseId = request.lifecycle_block_id ?? null
  const refuse = (message: string): StaffHoldRelease => ({ canRelease: false, caseId, message })
  if (!HOLDABLE_STATUSES.has(request.status)) return refuse('Bytet avbryts och kan inte återupptas. Starta ett nytt byte om kunden ska byta.')
  if (!caseId) return refuse('Kundärendet som stoppade bytet kunde inte hittas. Avbryt bytet och starta ett nytt.')
  const { data, error } = await supabase.from('customer_cases').select('id,case_type,status')
    .eq('id', caseId).eq('company_id', request.company_id).eq('customer_id', request.customer_id).maybeSingle()
  if (error) throw error
  if (!data) return refuse('Kundärendet som stoppade bytet kunde inte hittas. Avbryt bytet och starta ett nytt.')
  // A withdrawal or an aborted process ends the switch; it is never resumed.
  if (lifecycleDecisionTypeForCase(data.case_type) !== 'rejected') return refuse('Kunden har ångrat sig eller avbrutit. Bytet kan inte återupptas.')
  if (!FINISHED_CASE_STATUSES.has(String(data.status))) return refuse('Avsluta kundärendet som stoppade bytet. Därefter kan bytet återupptas här.')
  const other = await findActiveSwitchLifecycleBlock(supabase, {
    companyId: request.company_id, customerId: request.customer_id, siteId: request.site_id,
    meteringPointId: request.metering_point_id, contractId: request.contract_id ?? null,
  })
  if (other) return refuse(`${other.title}: ${other.reason}`)
  return { canRelease: true }
}

/**
 * Staff release the hold after the case is finished. A sent switch gets back the
 * status it had. An unsent one is handed to the automatic evaluation, which sends
 * it or states what is still missing.
 */
export async function releaseStaffHold(supabase: SupabaseClient, input: {
  request: SupplierSwitchRequestRow
  actorUserId: string
}): Promise<{ sent: boolean }> {
  const release = await staffHoldRelease(supabase, input.request)
  if (!release) throw new Error('Bytet är inte stoppat av ett kundärende. Ladda om sidan.')
  if (!release.canRelease) throw new Error(release.message)
  const row = input.request as HeldRow
  const sent = Boolean(row.submitted_at || row.outbound_z03_message_id)
  const status: SupplierSwitchRequestStatus = sent && row.status === 'manual_followup_required'
    ? row.inbound_z04_message_id ? 'accepted' : 'submitted' : row.status
  const { error } = await supabase.rpc('gridex_transition_supplier_switch_v1', {
    p_company_id: row.company_id,
    p_request_id: row.id,
    p_patch: sent
      ? { status, lifecycle_blocked: false, lifecycle_block_source: null, lifecycle_block_id: null, pause_reason: null, paused_at: null, paused_by: null, failure_reason: null, failed_at: null, updated_by: input.actorUserId }
      : { lifecycle_block_source: STAFF_HOLD_RELEASED_SOURCE, lifecycle_block_id: null, pause_reason: 'Bytet kontrolleras innan det fortsätter.', failure_reason: null, failed_at: null, updated_by: input.actorUserId },
    p_event: {
      event_type: 'lifecycle_hold_released', event_status: status,
      message: 'Stoppet från kundärendet är hävt av handläggare.',
      payload: { customerCaseId: row.lifecycle_block_id ?? null, previousStatus: row.status }, created_by: input.actorUserId,
    },
  })
  if (error) throw error
  return { sent }
}
