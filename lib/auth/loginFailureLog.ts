import 'server-only'
import { traceApiError } from '@/lib/http/apiError'

const word = (value: unknown) => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(value) ? value : null

/**
 * Sparar varför inloggningen inte gick att nå. Feltexten loggas aldrig, eftersom den kan innehålla
 * e-post, lösenord eller adresser. Bara namn, kod, status och om felet kom från nätet.
 */
export function logLoginUnavailable(error: unknown): void {
  const source = (error && typeof error === 'object' ? error : {}) as { name?: unknown; code?: unknown; status?: unknown; message?: unknown; cause?: { code?: unknown } | null }
  const status = typeof source.status === 'number' ? source.status : null
  const networkCode = word(source.cause?.code)
  const network = status === 0 || source.name === 'AbortError' || source.name === 'TimeoutError' || /^(?:E[A-Z]{4,}|UND_ERR_)/.test(networkCode ?? word(source.code) ?? '')
    || (typeof source.message === 'string' && /^(?:fetch failed|failed to fetch|network ?error)$/i.test(source.message.trim()))
  traceApiError('login_unavailable', { code: word(source.code), message: 'Inloggningstjänsten svarade inte som väntat' },
    { errorName: word(source.name), status, networkCode, networkFailure: network })
}
