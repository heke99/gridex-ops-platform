// G2-ANGERFUNKTION i kundportalen (steg 13; lag 2005:59 2 kap. 10 a §).
// Kunden ångrar avtalet i portalen och får ett kvitto direkt. Fristens sista
// dag är avtalets withdrawal_deadline_at (satt vid signering); fristberäkningen
// i kundärendemotorn (LIFE-01) rörs inte. Personalen fattar beslutet i det
// befintliga ångerflödet; här registreras begäran per bolag med revisionslogg.
import { randomUUID } from 'node:crypto'
import { scopedSelect } from '@/lib/customer-legal/db'
import { recordCustomerLegalEvent } from '@/lib/customer-legal/records'
import { withdrawalReceipt, type WithdrawalReceipt } from '@/lib/customer-legal/obligations'

const STOCKHOLM_DAY = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit' })
const stockholmDay = (value: Date) => STOCKHOLM_DAY.format(value)

export async function submitPortalWithdrawal(input: {
  companyId: string | null
  customerIds: readonly string[]
  contractId: string
  now?: Date
}): Promise<WithdrawalReceipt> {
  if (!input.companyId) throw new Error('portal_withdrawal_company_required')
  const { data, error } = await scopedSelect(input.companyId, 'customer_contracts', 'id,customer_id,company_id,status,withdrawal_deadline_at,actual_start_at')
    .eq('id', input.contractId).maybeSingle()
  if (error) throw error
  const contract = data as { id: string; customer_id: string; company_id: string; status: string | null; withdrawal_deadline_at: string | null; actual_start_at: string | null } | null
  if (!contract || !input.customerIds.includes(contract.customer_id)) throw new Error('portal_withdrawal_contract_not_found')
  if (!contract.withdrawal_deadline_at) throw new Error('portal_withdrawal_no_withdrawal_right')
  const now = input.now ?? new Date()
  const receipt = withdrawalReceipt({
    contractId: contract.id, receivedOn: stockholmDay(now), lastWithdrawalDay: stockholmDay(new Date(contract.withdrawal_deadline_at)),
    reference: `ANGER-${randomUUID().slice(0, 8).toUpperCase()}`,
  })
  await recordCustomerLegalEvent({
    companyId: input.companyId, kind: 'withdrawal_request', customerId: contract.customer_id, contractId: contract.id,
    occurredOn: receipt.receivedOn,
    details: { receiptReference: receipt.reference, channel: 'portal', earlyStartRequested: Boolean(contract.actual_start_at), withinDeadline: receipt.withinDeadline },
    actorUserId: null,
  })
  return receipt
}
