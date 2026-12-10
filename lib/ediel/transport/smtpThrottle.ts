// Steg 4: SMTP stryps per bolag × motpart × miljö med en token-bucket i
// databasen (gridex_take_ediel_smtp_token_v1). Kvittenser (CONTRL, APERAK,
// UTILTS_ERR) stryps aldrig, så 30-minutersfristen för kvittenser hålls.
import { supabaseService } from '@/lib/supabase/service'

export const EDIEL_SMTP_THROTTLE = Object.freeze({
  /** Burst per counterparty. */
  capacity: 30,
  /** Sustained sends per minute per counterparty. */
  refillPerMinute: 10,
})

export const EDIEL_SMTP_THROTTLED = 'ediel_smtp_throttled'

export type SmtpThrottleMessage = {
  company_id?: string | null
  environment?: string | null
  message_family?: string | null
  message_code?: string | null
  receiver_ediel_id?: string | null
  receiver_email?: string | null
}

export type SmtpThrottleDecision = { allowed: true; reason: 'receipt_exempt' | 'token' } | { allowed: false; reason: typeof EDIEL_SMTP_THROTTLED }

/**
 * Prescribed responses are never throttled: CONTRL, APERAK, UTILTS_ERR and a
 * UTILTS stored with message_code ERR. Mirrors isPrescribedEdielResponse on
 * claude/ediel-s4-grindar (lib/ediel/prescribedResponse.ts); kept local so the
 * two branches never write the same file.
 */
export function isThrottleExemptEdielResponse(message: Pick<SmtpThrottleMessage, 'message_family' | 'message_code'>): boolean {
  const family = message.message_family?.trim().toUpperCase() ?? ''
  return ['CONTRL', 'APERAK', 'UTILTS_ERR'].includes(family) ||
    (family === 'UTILTS' && message.message_code?.trim().toUpperCase() === 'ERR')
}

/** Counterparty key: the Ediel party when known, else the receiving address. */
export function edielSmtpCounterparty(message: SmtpThrottleMessage): string | null {
  const party = message.receiver_ediel_id?.trim()
  if (party) return `ediel:${party.toLowerCase()}`
  const email = message.receiver_email?.trim().toLowerCase()
  return email ? `email:${email}` : null
}

export async function takeEdielSmtpToken(message: SmtpThrottleMessage, now: Date = new Date()): Promise<SmtpThrottleDecision> {
  // The exemption is decided before any scope check or database call.
  if (isThrottleExemptEdielResponse(message)) return { allowed: true, reason: 'receipt_exempt' }
  const counterparty = edielSmtpCounterparty(message)
  if (!message.company_id || !counterparty || (message.environment !== 'test' && message.environment !== 'production')) {
    throw new Error('ediel_smtp_throttle_scope_missing')
  }
  const call = supabaseService.rpc.bind(supabaseService) as unknown as (name: 'gridex_take_ediel_smtp_token_v1', args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
  const { data, error } = await call('gridex_take_ediel_smtp_token_v1', {
    p_company_id: message.company_id, p_counterparty: counterparty, p_environment: message.environment,
    p_capacity: EDIEL_SMTP_THROTTLE.capacity, p_refill_per_minute: EDIEL_SMTP_THROTTLE.refillPerMinute, p_now: now.toISOString(),
  })
  if (error) throw new Error('ediel_smtp_throttle_unavailable', { cause: error })
  if (data === true) return { allowed: true, reason: 'token' }
  if (data === false) return { allowed: false, reason: EDIEL_SMTP_THROTTLED }
  throw new Error('ediel_smtp_throttle_invalid_response')
}
