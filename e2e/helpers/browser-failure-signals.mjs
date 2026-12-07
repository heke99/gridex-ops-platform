// Classifies Playwright `requestfailed` events of an authenticated traversal.
//
// The only failed request that is not a failure: a Next App Router RSC
// prefetch (request headers `next-router-prefetch: 1` and `rsc: 1`, or the
// `_rsc` cache-busting query parameter) to the application's own origin that
// Chromium aborted (`net::ERR_ABORTED`) because a later navigation superseded
// it. Every other failed request, including an aborted document or an aborted
// non-prefetch RSC navigation, stays a failure.

export const ABORTED_ERROR_TEXT = 'net::ERR_ABORTED'

export function isAbortedRscPrefetch(request, appOrigin) {
  if (request.failure()?.errorText !== ABORTED_ERROR_TEXT) return false
  let url
  try {
    url = new URL(request.url())
  } catch {
    return false
  }
  if (url.origin !== new URL(appOrigin).origin) return false
  const headers = request.headers()
  if (headers['next-router-prefetch'] !== '1') return false
  return headers.rsc === '1' || url.searchParams.has('_rsc')
}

/** Evidence of an ignored prefetch: path and error only, no query values. */
export function ignoredRequestEvidence(request) {
  const url = new URL(request.url())
  return {
    method: request.method(),
    path: url.pathname,
    rsc_param: url.searchParams.has('_rsc'),
    error_text: request.failure()?.errorText ?? null,
    resource_type: request.resourceType(),
  }
}

/** The same-origin `/login` server-action POST (request header `next-action`). */
export function isLoginActionRequest(request, appOrigin) {
  if (request.method() !== 'POST' || !request.headers()['next-action']) return false
  let url
  try {
    url = new URL(request.url())
  } catch {
    return false
  }
  return url.origin === new URL(appOrigin).origin && url.pathname === '/login'
}

/** The response to that request. */
export function isLoginActionResponse(response, appOrigin) {
  return isLoginActionRequest(response.request(), appOrigin)
}
