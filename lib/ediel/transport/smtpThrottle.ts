// Steg 4: SMTP stryps per bolag × motpart × miljö med en token-bucket i
// databasen (gridex_take_ediel_smtp_token_v1). Gränserna är konfiguration i
// databasen (ägarbeslut 2026-12-10): plattformens standard, bolagets standard
// per miljö och en åsidosättning per motpart, under ett skyddstak. En strypt
// sändning väntar en kort stund och tas upp igen; den tappas aldrig.
// Kvittenser (CONTRL, APERAK, UTILTS_ERR) stryps aldrig, så 30-minutersfristen
// för kvittenser hålls. Vad som är en kvittens avgörs enbart av
// isPrescribedEdielResponse.
import { isPrescribedEdielResponse } from '@/lib/ediel/prescribedResponse'
import { supabaseService } from '@/lib/supabase/service'

/** Platform default, used when the company has no own row. Mirrors
 * gridex_ediel_smtp_throttle_limit_v1; the database decides. */
export const EDIEL_SMTP_THROTTLE_PLATFORM_DEFAULT = Object.freeze({ capacity: 60, refillPerMinute: 30 })
/** Protective ceiling for any configured limit (CHECK in the database). */
export const EDIEL_SMTP_THROTTLE_CEILING = Object.freeze({ capacity: 600, refillPerMinute: 600 })

export const EDIEL_SMTP_THROTTLED = 'ediel_smtp_throttled'

export type SmtpThrottleMessage = {
  company_id?: string | null
  environment?: string | null
  message_family?: string | null
  message_code?: string | null
  receiver_ediel_id?: string | null
  receiver_email?: string | null
}

export type SmtpThrottleLimitSource = 'platform_default' | 'company_default' | 'counterparty_override'
export type SmtpThrottleDecision =
  | { allowed: true; reason: 'receipt_exempt' | 'token' }
  | { allowed: false; reason: typeof EDIEL_SMTP_THROTTLED; retryAfterSeconds: number }

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
const rpc = () => supabaseService.rpc.bind(supabaseService) as unknown as Rpc
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Counterparty key: the Ediel party when known, else the receiving address. */
export function edielSmtpCounterparty(message: SmtpThrottleMessage): string | null {
  const party = message.receiver_ediel_id?.trim()
  if (party) return `ediel:${party.toLowerCase()}`
  const email = message.receiver_email?.trim().toLowerCase()
  return email ? `email:${email}` : null
}

/**
 * Takes one token. With `outboxId`, a denied take also records a short wait for
 * that outbox row (5–120 s) in the same statement, so the queue holds the row
 * until then instead of retrying at once.
 */
export async function takeEdielSmtpToken(message: SmtpThrottleMessage, options: { outboxId?: string | null; now?: Date } = {}): Promise<SmtpThrottleDecision> {
  // The exemption is decided before any scope check or database call.
  if (isPrescribedEdielResponse(message)) return { allowed: true, reason: 'receipt_exempt' }
  const counterparty = edielSmtpCounterparty(message)
  if (!message.company_id || !counterparty || (message.environment !== 'test' && message.environment !== 'production')) {
    throw new Error('ediel_smtp_throttle_scope_missing')
  }
  const { data, error } = await rpc()('gridex_take_ediel_smtp_token_v1', {
    p_company_id: message.company_id, p_counterparty: counterparty, p_environment: message.environment,
    p_outbox_id: options.outboxId ?? null, p_now: (options.now ?? new Date()).toISOString(),
  })
  if (error) throw new Error('ediel_smtp_throttle_unavailable', { cause: error })
  const result = data as { allowed?: unknown; retryAfterSeconds?: unknown } | null
  if (result?.allowed === true) return { allowed: true, reason: 'token' }
  if (result?.allowed === false && typeof result.retryAfterSeconds === 'number' && result.retryAfterSeconds > 0) {
    return { allowed: false, reason: EDIEL_SMTP_THROTTLED, retryAfterSeconds: result.retryAfterSeconds }
  }
  throw new Error('ediel_smtp_throttle_invalid_response')
}

/**
 * Admin action: set or remove the company default (no counterparty) or one
 * counterparty override. `limit: null` removes the row so the next level
 * applies. The database enforces the ceiling and writes the audit row.
 */
export async function adminSetEdielSmtpThrottleLimit(input: {
  companyId: string; actorUserId: string; environment: 'test' | 'production'
  counterparty?: string | null; limit: { capacity: number; refillPerMinute: number } | null; reason: string
}): Promise<{ companyId: string; environment: string; counterparty: string | null; effective: { capacity: number; refillPerMinute: number; source: SmtpThrottleLimitSource } }> {
  if (!UUID.test(input.companyId) || !UUID.test(input.actorUserId)) throw new Error('ediel_smtp_throttle_limit_invalid')
  if (input.environment !== 'test' && input.environment !== 'production') throw new Error('ediel_smtp_throttle_limit_invalid')
  const reason = String(input.reason ?? '').trim()
  if (reason.length < 3) throw new Error('ediel_smtp_throttle_limit_reason_required')
  const counterparty = input.counterparty?.trim().toLowerCase() || null
  if (counterparty && !/^(ediel|email):.+$/.test(counterparty)) throw new Error('ediel_smtp_throttle_limit_invalid')
  const limit = input.limit
  if (limit && (!Number.isInteger(limit.capacity) || limit.capacity < 1 || limit.capacity > EDIEL_SMTP_THROTTLE_CEILING.capacity
    || !Number.isFinite(limit.refillPerMinute) || limit.refillPerMinute < 1 || limit.refillPerMinute > EDIEL_SMTP_THROTTLE_CEILING.refillPerMinute)) {
    throw new Error('ediel_smtp_throttle_limit_outside_bounds')
  }
  const { data, error } = await rpc()('ediel_admin_set_smtp_throttle_limit_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_environment: input.environment, p_counterparty: counterparty,
    p_capacity: limit?.capacity ?? null, p_refill_per_minute: limit?.refillPerMinute ?? null, p_reason: reason,
  })
  if (error) throw new Error((error as { message?: string }).message ?? 'ediel_smtp_throttle_limit_failed')
  const result = data as Awaited<ReturnType<typeof adminSetEdielSmtpThrottleLimit>> | null
  if (!result?.effective || typeof result.effective.capacity !== 'number') throw new Error('ediel_smtp_throttle_limit_unconfirmed')
  return result
}
