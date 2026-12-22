import 'server-only'
import { isUndeployedSchemaError } from '@/lib/customer-operations/optionalCronStep'
import { previewEnergyOnlyCharge } from '@/lib/pricing/energyOnlyPreview'
import { supabaseService } from '@/lib/supabase/service'
import type { WithdrawalCompensationAmount, WithdrawalSettlement, WithdrawalSettlementAssessment, WithdrawalSettlementDecision } from './withdrawalSettlement'

export type WithdrawalSettlementView = { settlement: WithdrawalSettlement; amount: WithdrawalCompensationAmount }

/** The customer's settlements per contract. Empty until the migration is deployed. */
export async function listWithdrawalSettlements(companyId: string | null | undefined, customerId: string): Promise<Map<string, WithdrawalSettlementView>> {
  const views = new Map<string, WithdrawalSettlementView>()
  if (!companyId) return views
  const { data, error } = await supabaseService.rpc('gridex_read_withdrawal_settlements_v1', { p_company_id: companyId, p_customer_id: customerId })
  if (error) {
    if (isUndeployedSchemaError(error)) return views
    throw error
  }
  for (const settlement of (data ?? []) as unknown as WithdrawalSettlement[]) {
    const { assessment } = settlement
    const amount = settlement.status === 'open' && assessment?.entitled ? await amountOf(companyId, settlement.contractId, assessment) : null
    views.set(settlement.contractId, { settlement, amount })
  }
  return views
}

/** An amount that cannot be calculated is shown as not known; the invoice draft always calculates it from the agreed price. */
async function amountOf(companyId: string, contractId: string, assessment: WithdrawalSettlementAssessment): Promise<WithdrawalCompensationAmount> {
  try {
    return await previewEnergyOnlyCharge({ companyId, contractId, months: assessment.months })
  } catch (error) {
    console.warn('[withdrawal-settlement] amount not calculated', { contractId, error: error instanceof Error ? error.message : String(error) })
    return null
  }
}

export async function decideWithdrawalSettlement(input: {
  companyId: string
  customerId: string
  contractId: string
  decision: WithdrawalSettlementDecision
  reason: string
  actorUserId: string
}): Promise<{ status: 'decided' | 'refused'; message: string }> {
  const { data, error } = await supabaseService.rpc('gridex_decide_withdrawal_settlement_v1', {
    p_company_id: input.companyId, p_customer_id: input.customerId, p_contract_id: input.contractId,
    p_decision: input.decision, p_reason: input.reason, p_actor_user_id: input.actorUserId,
  })
  if (error) throw error
  const row = (data ?? {}) as Record<string, unknown>
  if ((row.status !== 'decided' && row.status !== 'refused') || typeof row.message !== 'string') throw new Error('withdrawal_settlement_result_invalid')
  return { status: row.status, message: row.message }
}
