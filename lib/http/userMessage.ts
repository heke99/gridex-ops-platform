import { ApiInputError } from '@/lib/api/strictRequest'
import { databaseRefusal } from '@/lib/errors/databaseRefusals'
import { errorCode, traceApiError } from '@/lib/http/apiError'

// Text from the database, the Supabase client or a provider must never reach
// staff screens or API responses: it can name tables, columns, ids or internal
// URLs. Our own guards and validators throw plain Swedish sentences, which are
// safe to show. Anything else is logged and replaced by the caller's fallback.

const MACHINE_TEXT = /^[a-z0-9_.-]+(:[a-z0-9_,.-]*)?$/
const DATABASE_TEXT = /relation "|column "|\b(violates|constraint|syntax|duplicate key|permission denied|function|operator|invalid input|null value|PGRST|schema cache|row-level security|JWT|fetch failed|ECONN|timeout)\b/i

/**
 * Our own error classes carry a lower-case machine code next to a Swedish message; the database
 * (SQLSTATE, PGRST...) and the network (ECONNRESET) do not. Supabase Auth and Storage errors also
 * use lower-case codes, but their messages are English and never ours.
 */
function isOwnCodedError(error: unknown): boolean {
  if (error instanceof ApiInputError) return true
  if (!(error instanceof Error) || /^(Auth|Storage|Postgrest|Functions)/.test(error.name)) return false
  return /^[a-z][a-z0-9]*(_[a-z0-9]+)+$/.test(errorCode(error) ?? '')
}

export type UserMessageOptions = {
  /** Shown when the error is not one of our own Swedish messages. */
  fallback: string
  /** Swedish text for our own machine codes, matched on the part before ':'. */
  known?: Record<string, string>
  /** Log context; the original error is logged with a trace id. */
  context: string
}

export function isSafeUserMessage(message: string): boolean {
  const text = message.trim()
  return text.length > 0 && text.length <= 300 && !MACHINE_TEXT.test(text) && !DATABASE_TEXT.test(text)
}

export function userFacingMessage(error: unknown, options: UserMessageOptions): string {
  const message = error instanceof Error ? error.message.trim() : ''
  // supabase-js answers with a plain object, not an Error; only its code is matched, its text is never shown.
  const raw = error && typeof error === 'object' && 'message' in error ? String((error as { message?: unknown }).message ?? '').trim() : ''
  const code = raw.split(':', 1)[0]
  if (options.known && Object.hasOwn(options.known, code)) return options.known[code]
  const refusal = databaseRefusal(error)
  if (refusal) return refusal.message
  // A database or client error carries a code; its message is never ours.
  if ((!errorCode(error) || isOwnCodedError(error)) && isSafeUserMessage(message)) return message
  traceApiError(options.context, error)
  return options.fallback
}
