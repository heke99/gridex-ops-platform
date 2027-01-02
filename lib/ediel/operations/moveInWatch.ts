// r4456: NY.16
import { contractCalendarDate } from '@/lib/customer-contracts/operationalDates'
import type { SupplierSwitchRequestRow } from '@/lib/operations/types'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { addCalendarDays, currentStockholmCalendarDate } from '@/lib/time/stockholm'

type Request = Pick<SupplierSwitchRequestRow, 'id' | 'company_id' | 'customer_id' | 'metering_point_id' |
  'contract_id' | 'customer_contract_id' | 'requested_start_date' | 'inbound_z04_message_id' |
  'confirmed_start_date' | 'status'> & { outbound_z03_message_id?: string | null }

type Contract = {
  status: string
  signed_at: string | null
  ends_at: string | null
  withdrawal_requested_at: string | null
  termination_notice_date: string | null
}

function contractState(contract: Contract | null, today: string, start: string | null) {
  if (!contract) return 'review'
  if (['terminated', 'cancelled', 'expired'].includes(contract.status)) return 'cancel'
  if (contract.ends_at != null) {
    const end = contractCalendarDate(contract.ends_at)
    if (!end) return 'review'
    if (end < today) return 'cancel'
    if (start && end <= start) return 'review'
  }
  if (!start || !['signed', 'active'].includes(contract.status) || !contract.signed_at ||
      contract.withdrawal_requested_at || contract.termination_notice_date) return 'review'
  return 'watch'
}

// Vid varje visning: följ det faktiskt skickade meddelandet och läs avtalets aktuella läge.
export async function readMoveInWatch(request: Request, today = currentStockholmCalendarDate()) {
  const company = request.company_id
  const original = request.outbound_z03_message_id
  if (!company || !original || request.inbound_z04_message_id || request.confirmed_start_date ||
      !['prepared', 'submitted', 'failed', 'manual_followup_required', 'queued'].includes(request.status)) return null

  const result = await tenantSelect(company, 'ediel_messages', 'intent_id,aperak_status,status,ack_outcome')
    .eq('id', original).eq('switch_request_id', request.id).eq('direction', 'outbound')
    .eq('message_family', 'PRODAT').eq('message_code', 'Z03').maybeSingle()
  if (result.error) throw result.error
  const message = result.data as unknown as { intent_id: string | null; aperak_status: string; status: string; ack_outcome: string | null } | null
  if (!message?.intent_id || message.aperak_status !== 'received' || message.ack_outcome === 'negative' ||
      (message.status !== 'acknowledged' && !(message.status === 'sent' && message.ack_outcome === 'positive'))) return null

  const intent = await tenantSelect(company, 'ediel_message_intents', 'payload')
    .eq('id', message.intent_id).eq('supplier_switch_request_id', request.id).eq('ediel_message_id', original).maybeSingle()
  if (intent.error) throw intent.error
  if ((intent.data as { payload?: { transactionSubtype?: string } } | null)?.payload?.transactionSubtype !== 'LK') return null

  const id = request.customer_contract_id ?? request.contract_id
  let contract: Contract | null = null
  if (id && (!request.contract_id || id === request.contract_id)) {
    const current = await tenantSelect(company, 'customer_contracts', 'status,signed_at,ends_at,withdrawal_requested_at,termination_notice_date')
      .eq('id', id).eq('customer_id', request.customer_id).eq('metering_point_id', request.metering_point_id).maybeSingle()
    if (current.error) throw current.error
    contract = current.data as unknown as Contract | null
  }
  const start = contractCalendarDate(request.requested_start_date)
  return {
    status: contractState(contract, today, start),
    from: start && addCalendarDays(start, -15),
    until: start && addCalendarDays(start, 15),
  }
}
