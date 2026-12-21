import type { EdielRulebookMessageRule } from '@/lib/ediel/rulebook/rulebook'

// Row written to public.ediel_ack_rules when the static rulebook is synced from
// /admin/ediel/system-tests. The table requires inbound_family, syntax_response,
// application_response and deadline_minutes (NOT NULL without default) in both
// main and production, so the writer must always supply them. The legacy rule key
// is FAMILY:CODE, which is what the production rows already carry. The upsert
// target is (message_family, message_code, status) (ediel_ack_rules_unique_idx),
// so a re-sync updates the existing row instead of colliding with it.
export const RULEBOOK_ACK_RULE_CONFLICT_TARGET = 'message_family,message_code,status'
export const RULEBOOK_ACK_DEADLINE_MINUTES = 30

export function rulebookAckApplicationResponse(rule: Pick<EdielRulebookMessageRule, 'requiresAperak' | 'requiresUtiltsErr'>): string {
  if (rule.requiresAperak && rule.requiresUtiltsErr) return 'APERAK_OR_UTILTS_ERR'
  if (rule.requiresAperak) return 'APERAK'
  if (rule.requiresUtiltsErr) return 'UTILTS_ERR'
  return 'none'
}

export function buildRulebookAckRuleRow(
  rule: EdielRulebookMessageRule,
  context: { userId: string | null; now: string },
): Record<string, unknown> {
  return {
    rule_key: `${rule.family}:${rule.code}`,
    message_family: rule.family,
    message_code: rule.code,
    inbound_family: rule.family,
    transaction_subtype: '*',
    status: 'active',
    requires_contrl: rule.requiresContrl,
    requires_aperak: rule.requiresAperak,
    requires_utilts_err: rule.requiresUtiltsErr,
    negative_aperak_on_error: rule.negativeAperakOnError,
    syntax_response: rule.requiresContrl ? 'CONTRL' : 'none',
    application_response: rulebookAckApplicationResponse(rule),
    deadline_minutes: RULEBOOK_ACK_DEADLINE_MINUTES,
    is_active: true,
    metadata: { processGroup: rule.processGroup },
    updated_by: context.userId,
    updated_at: context.now,
  }
}
