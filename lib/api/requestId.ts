import { randomUUID } from 'node:crypto'

/**
 * One rule for client-supplied x-request-id values on every external API surface (Staff
 * established it): at most 128 characters from a conservative set, so the value is safe to echo
 * in a body, a response header and a request log.
 */
export const CLIENT_REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/

/** The validated client x-request-id, or null when absent or not acceptable. */
export function validClientRequestId(headers: Pick<Headers, 'get'>): string | null {
  const value = headers.get('x-request-id')?.trim()
  return value && CLIENT_REQUEST_ID_PATTERN.test(value) ? value : null
}

/** The validated client x-request-id, otherwise a new server-issued UUID. */
export function clientOrServerRequestId(headers: Pick<Headers, 'get'>): string {
  return validClientRequestId(headers) ?? randomUUID()
}
