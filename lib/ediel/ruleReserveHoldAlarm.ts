import { supabaseService } from '@/lib/supabase/service'
import type { EdielRulebookIssue } from '@/lib/ediel/rulebook/rulebook'
import { EDIEL_RULE_RESERVE_HOLD } from '@/lib/ediel/prodat/mottagning/registerregler'
import { editionHash } from '@/lib/ediel/rules/registry'

type Rpc = (name: 'gridex_raise_ediel_drift_alarm_v1', args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>

/**
 * Reservplanens larm (steg 7): ett meddelande som en regel i läget logg med `reserv: 'hall'`
 * underkände hålls för manuell granskning, och bolaget får larmet `rule_reserve_hold`.
 * Larmet ersätter aldrig hållningen: misslyckas skrivningen loggas det och meddelandet hålls ändå.
 */
export async function raiseRuleReserveHoldAlarm(input: {
  companyId: string | null | undefined
  environment: string | null | undefined
  messageId?: string | null
  issues: readonly EdielRulebookIssue[]
  now?: Date
}): Promise<boolean> {
  const hold = input.issues.find((issue) => issue.code === EDIEL_RULE_RESERVE_HOLD)
  if (!hold || !input.companyId || (input.environment !== 'test' && input.environment !== 'production')) return false
  const regler = String(hold.fieldPath ?? '').split(',').filter(Boolean)
  const call = supabaseService.rpc.bind(supabaseService) as unknown as Rpc
  const { error } = await call('gridex_raise_ediel_drift_alarm_v1', {
    p_company_id: input.companyId, p_environment: input.environment, p_alarm_kind: 'rule_reserve_hold',
    p_alarm_key: `rules:${regler.join(',')}`.slice(0, 200), p_severity: 'critical',
    p_summary: 'Ediel-meddelande hålls enligt reservplanen: en regel i läget logg underkände meddelandet.',
    p_details: { messageId: input.messageId ?? null, ruleIds: regler, editionHash: editionHash() },
    p_raised_at: (input.now ?? new Date()).toISOString(),
  })
  if (error) {
    console.warn('[ediel-rules] rule_reserve_hold-larmet kunde inte sparas', error)
    return false
  }
  return true
}
