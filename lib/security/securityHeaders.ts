// Browser security headers for every non-API response: the HTML pages of OPS
// (/admin, /dashboard), the customer portal (/portal), login/auth, the public
// landing/developer pages, Next's own assets and not-found responses. Consumed
// by next.config.ts `headers()`.
//
// Next applies config headers before the route runs, and a route handler's own
// header with the same name is then NOT sent (next/dist/server/send-response).
// A non-API route handler that needs a stronger value of one of these headers
// must therefore get an explicit, merged rule in ROUTE_HEADER_OVERRIDES below
// instead of relying on its handler header.
//
// /api and /api/* get a separate, API-shaped set (apiSecurityHeaders): API
// responses are JSON, OpenAPI documents and file downloads, never HTML pages,
// so the policy is `default-src 'none'`. Config headers also reach /api 404s,
// because Next checks headers() before the filesystem/route lookup. The same
// override rule applies as for pages: API_ROUTE_HEADER_OVERRIDES restates the
// stronger sandboxed CSP of the download handlers.
//
// Content-Security-Policy of pages: a per-request nonce policy set by proxy.ts
// (script-src 'self' 'nonce-…' 'strict-dynamic', no 'unsafe-inline'; Next puts
// the nonce on its own bootstrap scripts). It is the only CSP of a page:
// securityHeaders() below deliberately sends no CSP, so the browser never
// intersects the nonce policy with a second static one. Paths the proxy does
// not match (STATIC_ASSET_SOURCE) get the same policy without a nonce from
// config, and a route with a stronger restated CSP (ROUTE_HEADER_OVERRIDES)
// keeps it: the proxy skips those (hasRouteContentSecurityPolicy). React's
// inline style attributes still need style-src 'unsafe-inline'. Everything else
// is locked to this origin: no third-party script, style, font, image, connect
// or frame source is used by the application. A nonce forces every page into
// dynamic rendering (app/layout.tsx awaits connection()).

type HeaderRule = { source: string; headers: Array<{ key: string; value: string }> }
type SecurityHeaderOptions = { development?: boolean }
type ContentSecurityPolicyOptions = SecurityHeaderOptions & { nonce?: string }

export const FRAME_ANCESTORS_NONE = "frame-ancestors 'none'"

/** Every path except `/api` and `/api/...` (matches `/`, `/apiary`, `/_next/...`). */
export const NON_API_SOURCE = '/:path((?!api(?:/|$)).*)'

/** Next's static assets, image optimizer and favicon: not matched by proxy.ts. */
export const STATIC_ASSET_SOURCE = '/:path((?:_next/static|_next/image|favicon\\.ico).*)'

/** 128-bit random, base64; a fresh value for every proxied request. */
export function createCspNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return btoa(String.fromCharCode(...bytes))
}

export function contentSecurityPolicy({ development = false, nonce }: ContentSecurityPolicyOptions = {}): string {
  if (nonce !== undefined && !/^[A-Za-z0-9+/]+={0,2}$/.test(nonce)) throw new Error('invalid_csp_nonce')
  return [
    "default-src 'self'",
    // 'unsafe-eval' only under `next dev`: React uses eval for server error stacks there.
    `script-src 'self'${nonce ? ` 'nonce-${nonce}' 'strict-dynamic'` : ''}${development ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "media-src 'self'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "frame-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    FRAME_ANCESTORS_NONE,
  ].join('; ')
}

export const PERMISSIONS_POLICY = [
  'accelerometer=()',
  'camera=()',
  'geolocation=()',
  'gyroscope=()',
  'magnetometer=()',
  'microphone=()',
  'payment=()',
  'usb=()',
].join(', ')

// No Content-Security-Policy here: pages get theirs from proxy.ts (see top).
export function securityHeaders() {
  return [
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    // strict-origin-when-cross-origin keeps the same-origin Referer that
    // app/admin/navigation-mode/actions.ts uses for its /admin return path.
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Permissions-Policy', value: PERMISSIONS_POLICY },
    { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
    { key: 'Cross-Origin-Embedder-Policy', value: 'require-corp' },
    { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
  ]
}

/** `/api` and every path below it (also unmatched ones, i.e. API 404s). */
export const API_SOURCE = '/api/:path*'

/** Content-Security-Policy for API responses: nothing may load, nothing may frame. */
export const API_CONTENT_SECURITY_POLICY = `default-src 'none'; ${FRAME_ANCESTORS_NONE}`

/** CSP of the sandboxed /api download handlers, merged with frame-ancestors. */
const SANDBOXED_DOWNLOAD_CSP = `default-src 'none'; sandbox; ${FRAME_ANCESTORS_NONE}`

export function apiSecurityHeaders() {
  return [
    { key: 'Content-Security-Policy', value: API_CONTENT_SECURITY_POLICY },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'no-referrer' },
    { key: 'Permissions-Policy', value: PERMISSIONS_POLICY },
    // cross-origin, not same-site: the OpenAPI documents are published for
    // browser use by tenant websites on other sites (lib/integrations/
    // openApiResponse.ts sends Access-Control-Allow-Origin: *). Authenticated
    // API data is protected by auth and CORS, not by CORP.
    { key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' },
  ]
}

/**
 * /api download handlers whose own sandboxed CSP is stronger than the API
 * default. Config headers replace a handler header of the same name, so each
 * sandbox policy is restated here (merged with frame-ancestors).
 */
export const API_ROUTE_HEADER_OVERRIDES = [
  // app/api/admin/mail-review/[id]/attachments/[part]/route.ts
  '/api/admin/mail-review/:id/attachments/:part',
  // app/api/internal/contracts/[contractId]/price-addenda/[documentId]/review/route.ts
  '/api/internal/contracts/:contractId/price-addenda/:documentId/review',
  // app/api/v1/staff/cases/[reference]/attachments/[attachmentReference]/file/route.ts (lib/staff-api/caseHandlers.ts)
  '/api/v1/staff/cases/:reference/attachments/:attachmentReference/file',
  // app/api/v1/customer/support/cases/[reference]/attachments/[attachmentReference]/route.ts (lib/customer-service/supportApiHandlers.ts)
  '/api/v1/customer/support/cases/:reference/attachments/:attachmentReference',
].map((source) => ({ source, headers: [{ key: 'Content-Security-Policy', value: SANDBOXED_DOWNLOAD_CSP }] }))

/**
 * Non-API route handlers whose own header is stronger than the global value.
 * Later rules override earlier ones for the same header key, so each stronger
 * handler value is restated here (merged with frame-ancestors for CSP).
 */
export const ROUTE_HEADER_OVERRIDES = [
  {
    // app/admin/customer-cases/[caseId]/attachments/[reference]/route.ts
    source: '/admin/customer-cases/:caseId/attachments/:reference',
    headers: [{ key: 'Content-Security-Policy', value: `default-src 'none'; sandbox; ${FRAME_ANCESTORS_NONE}` }],
  },
  {
    // app/portal/fakturor/[id]/pdf/route.ts
    source: '/portal/fakturor/:id/pdf',
    headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
  },
] as const

/**
 * True for the non-API routes whose stronger CSP is restated in
 * ROUTE_HEADER_OVERRIDES; proxy.ts then leaves the CSP to next.config.ts so
 * the response carries exactly one policy.
 */
export function hasRouteContentSecurityPolicy(pathname: string): boolean {
  return /^\/admin\/customer-cases\/[^/]+\/attachments\/[^/]+\/?$/.test(pathname)
}

export function securityHeaderRules({ development = false }: SecurityHeaderOptions = {}): HeaderRule[] {
  return [
    { source: NON_API_SOURCE, headers: securityHeaders() },
    { source: STATIC_ASSET_SOURCE, headers: [{ key: 'Content-Security-Policy', value: contentSecurityPolicy({ development }) }] },
    ...ROUTE_HEADER_OVERRIDES.map(({ source, headers }) => ({
      source,
      headers: headers.map((header) => ({ ...header })),
    })),
    { source: API_SOURCE, headers: apiSecurityHeaders() },
    ...API_ROUTE_HEADER_OVERRIDES.map(({ source, headers }) => ({
      source,
      headers: headers.map((header) => ({ ...header })),
    })),
  ]
}
