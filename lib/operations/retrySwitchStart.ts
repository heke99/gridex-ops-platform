// r4456: NY.12, Z03L-SANDFONSTER
import type { SupabaseClient } from '@supabase/supabase-js'
import type { SupplierSwitchRequestRow } from './types'
import { calculateEarliestSwitchStartDate } from './switchStartDate'
import { strictIsoDate } from '@/lib/time/stockholm'

export function expiredNormalStart(request: SupplierSwitchRequestRow & {outbound_z03_message_id?:string|null}) {
  if (request.request_type !== 'switch' || (request.prodat_variant ?? 'L') !== 'L'
    || !request.company_id || !request.requested_start_date || !(request.contract_id ?? request.customer_contract_id)
    || request.completed_at || request.confirmed_start_date || request.outbound_z03_message_id || request.submitted_at
    || !['queued','draft','manual_followup_required'].includes(request.status)) return null
  const first = calculateEarliestSwitchStartDate({requestType:'switch'}).earliestValidStartDate
  return request.requested_start_date < first ? first : null
}

// The RPC locks and rechecks both rows and the actual start mode. It never
// clears holds, dispatches or creates a new request.
export async function reviseExpiredSwitchStart(db: SupabaseClient, request: SupplierSwitchRequestRow,
  confirmation?: {actorUserId:string; date:string; previous:string}) {
  const first = expiredNormalStart(request)
  if (!first || (confirmation && confirmation.previous !== request.requested_start_date)) return false
  const date = confirmation ? strictIsoDate(confirmation.date,'Nytt startdatum') : first
  if (date < first) return false
  const {data,error} = await db.rpc('gridex_retry_switch_start_v1',{
    p_company:request.company_id,p_customer:request.customer_id,p_site:request.site_id,p_point:request.metering_point_id,
    p_contract:request.contract_id ?? request.customer_contract_id,p_request:request.id,p_previous:request.requested_start_date,
    p_new:date,p_first:first,p_confirmed_by:confirmation?.actorUserId ?? null,
  })
  if(error) throw error
  return data === true
}
