import { userFacingMessage } from '@/lib/http/userMessage'

/**
 * A Swedish message for an error from the legal text functions. The database answers with our own
 * machine code as the message, on an object that is not always an Error.
 */
export function legalTextErrorMessage(
  error: unknown,
  options: { fallback: string; context: string; known: Record<string, string> },
): string {
  const message = error && typeof error === 'object' && 'message' in error ? String((error as { message?: unknown }).message ?? '') : ''
  const code = message.trim().split(':', 1)[0]
  if (Object.hasOwn(options.known, code)) return options.known[code]
  return userFacingMessage(error, options)
}
