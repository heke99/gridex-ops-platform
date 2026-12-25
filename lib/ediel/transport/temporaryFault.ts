// r4456: TR.12, TR.15. A fault that can pass by itself: the network, the database or the file store did not answer.
// Wrong content, a missing route and every refusal stay permanent.
const databaseCode = /^(?:08[0-9A-Z]{3}|53[0-9A-Z]{3}|57P0[1-5]|57014|58030|40001|40P01|55P03|PGRST00[0-3])$/
const networkCode = /^(?:ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|UND_ERR_[A-Z_]+)$/
const gatewayText = /^(?:TypeError: )?fetch failed\b|^(?:AbortError|TimeoutError)\b|\b(?:502 Bad Gateway|503 Service (?:Temporarily )?Unavailable|504 Gateway Time-?out)\b|^ediel_mime_archive_(?:readback|snapshot)_missing$/i

function httpStatus(value: unknown): number {
  return typeof value === 'number' || (typeof value === 'string' && /^\d{3}$/.test(value)) ? Number(value) : 0
}

export function isTemporaryFault(error: unknown, depth = 0): boolean {
  if (typeof error === 'string') return gatewayText.test(error)
  if (!error || typeof error !== 'object') return false
  const { code, message, name, status, statusCode, cause } = error as Record<string, unknown>
  if (typeof code === 'string' && (databaseCode.test(code) || networkCode.test(code))) return true
  if (name === 'AbortError' || name === 'TimeoutError') return true
  if ([httpStatus(status), httpStatus(statusCode)].some(value => value === 408 || value === 429 || (value >= 500 && value < 600))) return true
  if (typeof message === 'string' && gatewayText.test(message)) return true
  return depth < 4 && cause !== undefined && isTemporaryFault(cause, depth + 1)
}
