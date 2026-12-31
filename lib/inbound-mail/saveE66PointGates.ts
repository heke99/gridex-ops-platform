import type { MeterValueBillingGateCommand } from '@/lib/billing/meterValueBillingMatcher'
import { samePeriodRuns, type GateDecision } from '@/lib/inbound-mail/e66GateBatch'
import { supabaseService } from '@/lib/supabase/service'

type Refusal = { code: string; message: string }
type Answer = { saved?: unknown; refused?: Refusal }

/**
 * Saves the decisions of several values in as few transactions as possible and
 * gives every value its own answer. When a group as a whole could not be saved,
 * nothing of it is stored, and its values are saved one by one instead.
 */
export async function saveE66PointGates(companyId: string, decisions: GateDecision<MeterValueBillingGateCommand>[]): Promise<void> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as {
    (name: 'gridex_set_metering_billing_gates_v1', args: { p_company_id: string; p_values: unknown[] }): PromiseLike<{ data: unknown; error: Refusal | null }>
    (name: 'gridex_set_metering_billing_gate', args: MeterValueBillingGateCommand): PromiseLike<{ data: unknown; error: Refusal | null }>
  }
  for (const group of samePeriodRuns(decisions)) {
    if (group.length > 1) {
      const { data, error } = await rpc('gridex_set_metering_billing_gates_v1', {
        p_company_id: companyId,
        p_values: group.map(({ command }) => ({ meteringId: command.p_metering_value_id, normalizedId: command.p_normalized_value_id, gate: command.p_gate })),
      })
      if (!error) {
        if (!Array.isArray(data) || data.length !== group.length) throw new Error('e66_point_delivery_gate_receipt_invalid')
        for (const [at, answer] of (data as Answer[]).entries()) {
          if (answer?.refused) group[at].refused(answer.refused)
          else if (answer?.saved) group[at].done(answer.saved)
          else throw new Error('e66_point_delivery_gate_receipt_invalid')
        }
        continue
      }
    }
    for (const { command, done, refused } of group) {
      const { data, error } = await rpc('gridex_set_metering_billing_gate', command)
      if (error) refused(error)
      else done(data)
    }
  }
}
