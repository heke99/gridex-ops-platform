import { errorCode, traceApiError } from '@/lib/http/apiError'
import { plainStaffText, TECHNICAL_WORDS } from '@/lib/ui/plainStaffText'

// Text from the database, the Supabase client or a provider must never reach
// staff screens or API responses: it can name tables, columns, ids or internal
// URLs. Our own guards and validators throw plain Swedish sentences, which are
// safe to show. Anything else is logged and replaced by the caller's fallback.

const MACHINE_TEXT = /^[a-z0-9_.-]+(:[a-z0-9_,.-]*)?$/
const DATABASE_TEXT = /relation "|column "|\b(violates|constraint|syntax|duplicate key|permission denied|function|operator|invalid input|null value|PGRST|schema cache|row-level security|JWT|fetch failed|ECONN|timeout)\b/i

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
  const code = message.split(':', 1)[0]
  if (options.known && Object.hasOwn(options.known, code)) return options.known[code]
  // A database or client error carries a code; its message is never ours.
  if (!errorCode(error) && isSafeUserMessage(message)) {
    if (!TECHNICAL_WORDS.test(message)) return message
    // Koden sparas i loggen med spårnummer. Personalen får samma besked med vanliga ord.
    traceApiError(options.context, error)
    return plainStaffText(message, options.fallback)
  }
  traceApiError(options.context, error)
  return options.fallback
}
