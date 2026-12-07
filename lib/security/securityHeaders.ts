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
// /api/* is intentionally not covered: API JSON, OpenAPI documents (CORS for
// tenant websites) and file downloads keep the headers their handlers set.
//
// Content-Security-Policy: Next's App Router renders inline bootstrap scripts
// (self.__next_f.push) and React renders inline style attributes, so without a
// per-request nonce (which would force every page, including the static public
// pages, into dynamic rendering) script-src and style-src need 'unsafe-inline'.
// Everything else is locked to this origin: no third-party script, style, font,
// image, connect or frame source is used by the application.

type HeaderRule = { source: string; headers: Array<{ key: string; value: string }> }
type SecurityHeaderOptions = { development?: boolean }

export const FRAME_ANCESTORS_NONE = "frame-ancestors 'none'"

/** Every path except `/api` and `/api/...` (matches `/`, `/apiary`, `/_next/...`). */
export const NON_API_SOURCE = '/:path((?!api(?:/|$)).*)'

export function contentSecurityPolicy({ development = false }: SecurityHeaderOptions = {}): string {
  return [
    "default-src 'self'",
    // 'unsafe-eval' only under `next dev`: React uses eval for server error stacks there.
    `script-src 'self' 'unsafe-inline'${development ? " 'unsafe-eval'" : ''}`,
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

export function securityHeaders({ development = false }: SecurityHeaderOptions = {}) {
  return [
    { key: 'Content-Security-Policy', value: contentSecurityPolicy({ development }) },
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

export function securityHeaderRules({ development = false }: SecurityHeaderOptions = {}): HeaderRule[] {
  return [
    { source: NON_API_SOURCE, headers: securityHeaders({ development }) },
    ...ROUTE_HEADER_OVERRIDES.map(({ source, headers }) => ({
      source,
      headers: headers.map((header) => ({ ...header })),
    })),
  ]
}
