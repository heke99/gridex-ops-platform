// Pure helpers shared by k6 profiles; no k6 module imports so they can be
// unit-tested in Node (see __tests__/k6-response-body.test.ts).

/**
 * True when an HTTP response carried no body bytes.
 *
 * k6 exposes an absent body (for example on 304 Not Modified) as null or
 * undefined rather than '', so `body.length` would throw a TypeError instead of
 * evaluating the check. A non-empty string or ArrayBuffer is never empty.
 *
 * @param {unknown} body k6 `Response.body` (string, ArrayBuffer, null or undefined)
 * @returns {boolean}
 */
export function isEmptyResponseBody(body) {
  if (body === null || body === undefined) return true
  if (typeof body === 'string') return body.length === 0
  if (body instanceof ArrayBuffer) return body.byteLength === 0
  return false
}
