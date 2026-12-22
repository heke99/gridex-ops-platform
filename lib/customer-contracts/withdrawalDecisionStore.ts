import { isUndeployedSchemaError } from '@/lib/customer-operations/optionalCronStep'
import { scopedSelect } from '@/lib/customer-legal/db'
import { portalCustomerName } from '@/lib/customer-legal/portalWithdrawal'
import { queueWithdrawalDecisionEmail } from '@/lib/customer-legal/withdrawalDecisionEmail'
import { readWithdrawalContract, readWithdrawalCustomer } from '@/lib/customer-legal/withdrawalRequests'
import type { WithdrawalEmailOutcome } from '@/lib/customer-legal/withdrawalEmail'
import { supabaseService } from '@/lib/supabase/service'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import type { ContractWithdrawal, WithdrawalDecision } from './withdrawalDecision'

const CLOSED: readonly string[] = ['resolved', 'cancelled', 'closed']
type Row = Record<string, unknown>
const text = (value: unknown) => typeof value === 'string' && value ? value : null

function decisionOf(metadata: Row): ContractWithdrawal['decision'] {
  const row = metadata.withdrawalDecision as Row | null | undefined
  const id = text(row?.id), decidedAt = text(row?.decidedAt)
  if (!row || !id || !decidedAt || (row.decision !== 'valid' && row.decision !== 'invalid')) return null
  return { id, decision: row.decision, reason: text(row.reason) ?? '', decidedOn: stockholmDateForInstant(decidedAt) }
}

/** The withdrawal that applies per contract: the one that waits for a decision, otherwise the latest decided. */
export async function listContractWithdrawals(companyId: string | null | undefined, customerId: string): Promise<Map<string, ContractWithdrawal>> {
  const views = new Map<string, ContractWithdrawal>()
  if (!companyId) return views
  const { data, error } = await scopedSelect(companyId, 'customer_cases', 'id,customer_contract_id,status,withdrawal_requested_at,created_at,metadata')
    .eq('customer_id', customerId).eq('case_type', 'withdrawal').order('created_at', { ascending: false })
  if (error) throw error
  for (const row of (data ?? []) as unknown as Row[]) {
    const contractId = text(row.customer_contract_id), metadata = (row.metadata ?? {}) as Row
    const open = !CLOSED.includes(String(row.status)), decision = decisionOf(metadata)
    if (!contractId || (!open && !decision) || (views.has(contractId) && (views.get(contractId)!.open || !open))) continue
    views.set(contractId, {
      caseId: String(row.id), receivedOn: stockholmDateForInstant(String(row.withdrawal_requested_at ?? row.created_at)), open, decision, refunds: [], paymentChecks: [],
      withinDeadline: typeof metadata.informationReviewRequired === 'boolean' ? !metadata.informationReviewRequired : null,
    })
  }
  if (views.size === 0) return views
  const refunds = await scopedSelect(companyId, 'customer_refunds', 'contract_id,amount_inc_vat,due_on,status')
    .eq('customer_id', customerId).eq('source_type', 'withdrawal').order('created_at', { ascending: true })
  if (refunds.error && !isUndeployedSchemaError(refunds.error)) throw refunds.error
  for (const row of (refunds.data ?? []) as unknown as Row[]) {
    views.get(String(row.contract_id))?.refunds.push({ amountIncVat: String(row.amount_inc_vat), dueOn: text(row.due_on), status: row.status as 'open' | 'paid' | 'cancelled' })
  }
  const checks = await scopedSelect(companyId, 'customer_operation_tasks', 'title,metadata')
    .eq('customer_id', customerId).eq('task_type', 'invoice_payment_check').in('status', ['open', 'in_progress', 'blocked']).order('created_at', { ascending: true })
  if (checks.error) throw checks.error
  for (const row of (checks.data ?? []) as unknown as Row[]) {
    const metadata = (row.metadata ?? {}) as Row
    views.get(String(metadata.contractId))?.paymentChecks.push({ title: String(row.title), dueOn: text(metadata.last_day) })
  }
  return views
}

/** Tells the customer about the latest decision, once per decision. null: there is no decision. */
export async function sendWithdrawalDecision(input: { companyId: string; customerId: string; contractId: string; actorUserId: string; includeReason: boolean }): Promise<WithdrawalEmailOutcome | null> {
  try {
    const [withdrawals, contract, customer] = await Promise.all([listContractWithdrawals(input.companyId, input.customerId),
      readWithdrawalContract(input.companyId, input.contractId), readWithdrawalCustomer(input.companyId, input.customerId)])
    const withdrawal = withdrawals.get(input.contractId)
    if (!withdrawal?.decision || withdrawal.open || !contract || contract.customer_id !== input.customerId) return null
    return await queueWithdrawalDecisionEmail({
      companyId: input.companyId, contract, customerName: customer ? portalCustomerName(customer) : null, to: customer?.email ?? null, actorUserId: input.actorUserId,
      withdrawal: { ...withdrawal, decision: withdrawal.decision }, includeReason: input.includeReason,
    })
  } catch (error) {
    console.error('[withdrawal] decision e-mail failed', { contractId: input.contractId, error: (error as { message?: string } | null)?.message ?? String(error) })
    return 'failed'
  }
}

export async function decideContractWithdrawal(input: {
  companyId: string
  customerId: string
  contractId: string
  decision: WithdrawalDecision
  reason: string
  actorUserId: string
}): Promise<{ status: 'decided' | 'refused'; message: string }> {
  const { data, error } = await supabaseService.rpc('gridex_decide_customer_withdrawal_v1', {
    p_company_id: input.companyId, p_customer_id: input.customerId, p_contract_id: input.contractId,
    p_decision: input.decision, p_reason: input.reason, p_actor_user_id: input.actorUserId,
  })
  if (error) throw error
  const row = (data ?? {}) as Row
  if ((row.status !== 'decided' && row.status !== 'refused') || typeof row.message !== 'string') throw new Error('customer_withdrawal_result_invalid')
  return { status: row.status, message: row.message }
}
