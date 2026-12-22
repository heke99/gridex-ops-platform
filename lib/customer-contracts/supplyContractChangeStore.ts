import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { updateMeterValueBillingReadiness } from '@/lib/billing/meterValueBillingMatcher'
import { resolveSupplyStartWithdrawalFloor } from '@/lib/customer-operations/supplyStartWithdrawalHold'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import type { WithdrawnSupplyContractDecision } from './supplyContractChange'

// N7: databasen (20261224980000) avgör om och när avtalet får bytas och gör bytet i en transaktion.
// Här finns bara anropen, den schemalagda körningen och omprövningen av ofakturerade mätvärden.

export type SupplyContractChangeResult = {
  status: 'applied' | 'planned' | 'refused' | 'requested' | 'needs_review' | 'cancelled'
  changeId: string | null
  effectiveOn: string | null
  earliestOn: string | null
  code: string | null
  message: string | null
  /** Days between the old contract's end and the change that no contract covers. */
  uncoveredFrom: string | null
  uncoveredTo: string | null
}

const COLUMNS = 'id,company_id,customer_id,supply_period_id,closed_period_id,old_contract_id,new_contract_id,effective_on,status,result_code,result_message'
const optional = (value: unknown) => (typeof value === 'string' && value ? value : null)

function result(data: unknown): SupplyContractChangeResult {
  const row = (data ?? {}) as Record<string, unknown>
  if (typeof row.status !== 'string') throw new Error('supply_contract_change_result_invalid')
  return {
    status: row.status as SupplyContractChangeResult['status'],
    changeId: optional(row.changeId), effectiveOn: optional(row.effectiveOn), earliestOn: optional(row.earliestOn),
    code: optional(row.code), message: optional(row.message), uncoveredFrom: optional(row.uncoveredFrom), uncoveredTo: optional(row.uncoveredTo),
  }
}

export async function planSupplyContractChange(input: {
  companyId: string
  customerId: string
  contractId: string
  effectiveOn?: string | null
  origin: 'staff' | 'contract_signed'
  actorUserId: string | null
}): Promise<SupplyContractChangeResult> {
  // The last day of the withdrawal period moves past weekends and public holidays.
  const floor = await resolveSupplyStartWithdrawalFloor({ companyId: input.companyId, customerId: input.customerId, contractId: input.contractId })
  if (floor.unavailable) {
    return { status: 'refused', changeId: null, effectiveOn: null, earliestOn: null, code: 'withdrawal_check_unavailable', uncoveredFrom: null, uncoveredTo: null,
      message: 'Kundens ångerfrist kunde inte kontrolleras. Avtalet har inte bytts. Försök igen om en stund.' }
  }
  const { data, error } = await supabaseService.rpc('gridex_plan_supply_contract_change_v1', {
    p_company_id: input.companyId, p_new_contract_id: input.contractId, p_effective_on: input.effectiveOn ?? null,
    p_not_before: floor.earliestStartDay ?? null, p_origin: input.origin, p_actor_user_id: input.actorUserId,
  })
  if (error) throw error
  return result(data)
}

export async function cancelSupplyContractChange(input: { companyId: string; changeId: string; reason: string; actorUserId: string }): Promise<SupplyContractChangeResult> {
  const { data, error } = await supabaseService.rpc('gridex_cancel_supply_contract_change_v1', {
    p_company_id: input.companyId, p_change_id: input.changeId, p_reason: input.reason, p_actor_user_id: input.actorUserId,
  })
  if (error) throw error
  return result(data)
}

/** Staff's choice after the customer withdrew from a contract that already applies to the supply (20261224981000). */
export async function decideWithdrawnSupplyContract(input: {
  companyId: string
  changeId: string
  decision: WithdrawnSupplyContractDecision
  reason: string
  actorUserId: string
}): Promise<{ status: 'decided' | 'refused'; message: string }> {
  const { data, error } = await supabaseService.rpc('gridex_decide_withdrawn_supply_contract_v1', {
    p_company_id: input.companyId, p_change_id: input.changeId, p_decision: input.decision, p_reason: input.reason, p_actor_user_id: input.actorUserId,
  })
  if (error) throw error
  const row = (data ?? {}) as Record<string, unknown>
  if ((row.status !== 'decided' && row.status !== 'refused') || typeof row.message !== 'string') throw new Error('supply_contract_withdrawal_result_invalid')
  return { status: row.status, message: row.message }
}

/** The ordinary billing check again, for values whose supply period has changed. */
export async function recheckMeterValues(companyId: string, ids: string[], onChecked?: () => void): Promise<void> {
  for (let from = 0; from < ids.length; from += 100) {
    const values = await tenantSelect(companyId, 'metering_values',
      'id,company_id,metering_point_id,period_start,period_end,source_ediel_message_id,canonical_dedupe_key,source_transaction_reference,source_system')
      .in('id', ids.slice(from, from + 100))
    if (values.error) throw values.error
    for (const meterValue of values.data ?? []) {
      await updateMeterValueBillingReadiness({ meterValue: meterValue as unknown as Parameters<typeof updateMeterValueBillingReadiness>[0]['meterValue'] })
      onChecked?.()
    }
  }
}

export type SupplyContractChangeSweep = { planned: number; applied: number; waiting: number; review: number; regated: number; failed: number }

/** Scheduled run: plans changes for newly signed contracts, applies those whose day has come and
 *  re-checks unbilled meter values of changed supplies. One failing row never stops the others. */
export async function processSupplyContractChanges(input: { limit: number; now?: Date }): Promise<SupplyContractChangeSweep> {
  const sweep: SupplyContractChangeSweep = { planned: 0, applied: 0, waiting: 0, review: 0, regated: 0, failed: 0 }
  const now = input.now ?? new Date()
  const count = (outcome: SupplyContractChangeResult) => {
    if (outcome.status === 'applied') sweep.applied += 1
    else if (outcome.status === 'planned') sweep.planned += 1
    else if (outcome.code === 'supply_not_started' || outcome.code === 'withdrawal_check_unavailable') sweep.waiting += 1
    else sweep.review += 1
  }
  const isolated = async (changeId: string, work: () => Promise<void>) => {
    try { await work() } catch (error) {
      sweep.failed += 1
      console.error('[supply-contract-change] row failed', { changeId, error: error instanceof Error ? error.message : (error as { message?: string } | null)?.message ?? String(error) })
    }
  }
  const read = async (status: 'requested' | 'planned') => {
    let query = supabaseService.from('customer_supply_contract_changes').select(COLUMNS).eq('status', status)
    if (status === 'planned') query = query.lte('effective_on', stockholmDateForInstant(now.toISOString()))
    // Longest unchecked first, so a waiting row never blocks the others.
    const { data, error } = await query.order('checked_at', { ascending: true, nullsFirst: true }).limit(input.limit)
    if (error) throw error
    return (data ?? []) as Array<Record<string, unknown>>
  }

  for (const row of await read('requested')) {
    await isolated(String(row.id), async () => count(await planSupplyContractChange({
      companyId: String(row.company_id), customerId: String(row.customer_id), contractId: String(row.new_contract_id), origin: 'contract_signed', actorUserId: null,
    })))
  }
  for (const row of await read('planned')) {
    await isolated(String(row.id), async () => {
      const { data, error } = await supabaseService.rpc('gridex_apply_supply_contract_change_v1', { p_company_id: row.company_id, p_change_id: row.id, p_actor_user_id: null })
      if (error) throw error
      count(result(data))
    })
  }

  // Changed supplies, and those whose withdrawal has been decided, with values still waiting for a new check.
  const waiting = await supabaseService.rpc('gridex_list_supply_contract_rechecks_v1', { p_limit: 200 })
  if (waiting.error) throw waiting.error
  let budget = input.limit * 5
  for (const row of (waiting.data ?? []) as Array<Record<string, unknown>>) {
    if (budget <= 0) break
    await isolated(String(row.change_id), async () => {
      const companyId = String(row.company_id)
      // The change clears the stored check of every unbilled value; an empty check has not been repeated yet.
      const { data, error } = await tenantSelect(companyId, 'normalized_metering_values', 'source_metering_value_id')
        .in('supply_period_id', [row.closed_period_id, row.supply_period_id].filter(Boolean))
        .eq('revision_status', 'current').eq('billing_gate_status', 'pending_match').eq('billing_gate_snapshot', '{}').order('period_start').limit(budget)
      if (error) throw error
      const ids = ((data ?? []) as unknown as Array<Record<string, unknown>>).map((value) => value.source_metering_value_id).filter(Boolean) as string[]
      if (!ids.length) return
      budget -= ids.length
      await recheckMeterValues(companyId, ids, () => { sweep.regated += 1 })
    })
  }
  return sweep
}
