import { readEarlyStartContracts } from '@/lib/customer-legal/earlyStartRequest'
// G2-ANGERFUNKTION i kundportalen (steg 13; lag 2005:59 2 kap. 10 a §).
// Kunden ångrar avtalet i portalen och får ett kvitto direkt. Fristens sista
// dag följer samma svenska vardagskalender som avtalsvyn. Personalen fattar beslutet i det
// befintliga ångerflödet; här registreras begäran per bolag med revisionslogg.
import { randomUUID } from 'node:crypto'
import { addCalendarDays } from '@/lib/time/stockholm'
import { withdrawalLastDayForDisplay } from '@/lib/time/withdrawalDeadline'
import { scopedSelect } from '@/lib/customer-legal/db'
import { recordCustomerLegalEvent } from '@/lib/customer-legal/records'
import { withdrawalReceipt, type WithdrawalReceipt } from '@/lib/customer-legal/obligations'

const STOCKHOLM_DAY = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit' })
const stockholmDay = (value: Date) => STOCKHOLM_DAY.format(value)

type PortalReceipt = Omit<WithdrawalReceipt, 'withinDeadline'> & { withinDeadline: boolean | null }

function portalReceipt(contractId: string, receivedOn: string, reference: string, lastWithdrawalDay: string | null): PortalReceipt {
  if (lastWithdrawalDay) return withdrawalReceipt({ contractId, receivedOn, reference, lastWithdrawalDay })
  return {
    contractId, receivedOn, reference, withinDeadline: null,
    text: `Vi har tagit emot din begäran ${receivedOn} (kvitto ${reference}). Vi prövar den manuellt.`,
  }
}

export async function submitPortalWithdrawal(input: {
  companyId: string | null
  customerIds: readonly string[]
  contractId: string
  /** The signed-in portal user who asked; stored as the record's actor. */
  actorUserId: string
  now?: Date
}): Promise<PortalReceipt> {
  if (!input.companyId) throw new Error('portal_withdrawal_company_required')
  if (!input.actorUserId) throw new Error('portal_withdrawal_actor_required')
  const { data, error } = await scopedSelect(input.companyId, 'customer_contracts', 'id,customer_id,company_id,status,withdrawal_deadline_at')
    .eq('id', input.contractId).maybeSingle()
  if (error) throw error
  const contract = data as { id: string; customer_id: string; company_id: string; status: string | null; withdrawal_deadline_at: string | null } | null
  if (!contract || !input.customerIds.includes(contract.customer_id)) throw new Error('portal_withdrawal_contract_not_found')
  if (!contract.withdrawal_deadline_at && !['signed', 'active', 'terminated', 'expired', 'cancelled'].includes(contract.status ?? '')) throw new Error('portal_withdrawal_no_withdrawal_right')
  const now = input.now ?? new Date()
  // A second press (or a reload of the form) must not register a second
  // withdrawal: an open request for the contract answers with its receipt.
  const existing = await openWithdrawalReceipt(input.companyId, contract)
  if (existing) return existing
  const lastWithdrawalDay = withdrawalLastDayForDisplay(contract.withdrawal_deadline_at) || null
  const receipt = portalReceipt(contract.id, stockholmDay(now), `ANGER-${randomUUID().slice(0, 8).toUpperCase()}`, lastWithdrawalDay)
  try {
    await recordCustomerLegalEvent({
      companyId: input.companyId, kind: 'withdrawal_request', customerId: contract.customer_id, contractId: contract.id,
      occurredOn: receipt.receivedOn,
      details: { receiptReference: receipt.reference, channel: 'portal', earlyStartRequested: (await readEarlyStartContracts(input.companyId, [contract.id])).has(contract.id), withinDeadline: receipt.withinDeadline },
      actorUserId: input.actorUserId,
    })
  } catch (error) {
    // Two presses at the same moment: the unique index stops the second
    // insert, and the first press's receipt is the answer.
    if (!(error instanceof Error) || !/duplicate key|customer_legal_records_identity_uidx/.test(error.message)) throw error
    const raced = await openWithdrawalReceipt(input.companyId, contract)
    if (raced) return raced
    throw new Error('portal_withdrawal_already_registered')
  }
  return receipt
}

/**
 * The receipt of the contract's open withdrawal request. An open request
 * without a portal receipt (registered by staff) means a withdrawal is
 * already in progress, so the portal must not register another one.
 */
async function openWithdrawalReceipt(
  companyId: string,
  contract: { id: string; customer_id: string; withdrawal_deadline_at: string | null },
): Promise<PortalReceipt | null> {
  const { data, error } = await scopedSelect(companyId, 'customer_legal_records', 'occurred_on,details')
    .eq('kind', 'withdrawal_request').eq('contract_id', contract.id).eq('customer_id', contract.customer_id).is('closed_at', null)
    .limit(1)
  if (error) throw error
  const open = ((data ?? []) as unknown as Array<{ occurred_on: string; details: Record<string, unknown> | null }>)[0]
  if (!open) return null
  if (typeof open.details?.receiptReference !== 'string') {
    throw new Error('portal_withdrawal_already_registered')
  }
  // Kvittot säger alltid det som sparades när begäran kom in, även om avtalets frist ändras senare.
  const receivedOn = String(open.occurred_on).slice(0, 10)
  const within = open.details.withinDeadline
  return portalReceipt(contract.id, receivedOn, open.details.receiptReference,
    within === undefined ? withdrawalLastDayForDisplay(contract.withdrawal_deadline_at) || null
      : typeof within !== 'boolean' ? null : within ? receivedOn : addCalendarDays(receivedOn, -1))
}

const RECEIPT_REFERENCE = /^ANGER-[0-9A-F]{8}$/

/**
 * Looks up a withdrawal receipt the portal shows after the redirect. Only a
 * receipt stored for one of the signed-in customer's own customers counts, so a
 * crafted link can never make the page claim a withdrawal was received.
 */
export async function readPortalWithdrawalReceipt(input: {
  companyId: string | null
  customerIds: readonly string[]
  reference: string
}): Promise<{ reference: string; withinDeadline: boolean | null; receivedAt: string | null } | null> {
  if (!input.companyId || input.customerIds.length === 0 || !RECEIPT_REFERENCE.test(input.reference)) return null
  const { data, error } = await scopedSelect(input.companyId, 'customer_legal_records', 'customer_id,created_at,details')
    .eq('kind', 'withdrawal_request')
    .eq('details->>receiptReference', input.reference)
    .in('customer_id', [...input.customerIds])
    .limit(1)
  if (error) throw error
  const row = ((data ?? []) as unknown as Array<{ customer_id: string; created_at: string; details: Record<string, unknown> | null }>)[0]
  if (!row || !input.customerIds.includes(row.customer_id) || row.details?.receiptReference !== input.reference) return null
  return {
    reference: input.reference,
    withinDeadline: typeof row.details.withinDeadline === 'boolean' ? row.details.withinDeadline : null,
    receivedAt: row.created_at ?? null,
  }
}
