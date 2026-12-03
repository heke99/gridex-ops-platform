// Clickjacking and MIME-sniffing protection for the HTML surfaces of OPS
// (/admin, /dashboard), the customer portal (/portal) and login/auth
// (/login, /auth, /logout). Consumed by next.config.ts `headers()`.
//
// Next applies config headers before the route runs, and a route handler's own
// header with the same name is then NOT sent (next/dist/server/send-response).
// A route handler under these prefixes that needs its own Content-Security-Policy
// must therefore get an explicit, merged rule in FRAME_PROTECTED_ROUTE_POLICIES
// below instead of relying on its handler header.
//
// /api/* is intentionally not covered: API JSON and file downloads keep the
// headers their handlers set.

type HeaderRule = { source: string; headers: Array<{ key: string; value: string }> }

export const FRAME_ANCESTORS_NONE = "frame-ancestors 'none'"

export const FRAME_PROTECTION_HEADERS = [
  { key: 'Content-Security-Policy', value: FRAME_ANCESTORS_NONE },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
] as const

/** `/x/:path*` also matches `/x` itself (zero segments). */
export const FRAME_PROTECTED_SOURCES = [
  '/admin/:path*',
  '/dashboard/:path*',
  '/portal/:path*',
  '/login/:path*',
  '/auth/:path*',
  '/logout/:path*',
] as const

/**
 * Route handlers under a protected prefix that serve untrusted bytes with their
 * own CSP. Their policy is merged with frame-ancestors here so the stronger
 * handler policy (sandbox, default-src 'none') is never replaced.
 */
export const FRAME_PROTECTED_ROUTE_POLICIES = [
  {
    // app/admin/customer-cases/[caseId]/attachments/[reference]/route.ts
    source: '/admin/customer-cases/:caseId/attachments/:reference',
    contentSecurityPolicy: `default-src 'none'; sandbox; ${FRAME_ANCESTORS_NONE}`,
  },
] as const

export function frameProtectionHeaderRules(): HeaderRule[] {
  return [
    ...FRAME_PROTECTED_SOURCES.map((source) => ({
      source,
      headers: FRAME_PROTECTION_HEADERS.map((header) => ({ ...header })),
    })),
    // Later rules override earlier ones for the same header key.
    ...FRAME_PROTECTED_ROUTE_POLICIES.map(({ source, contentSecurityPolicy }) => ({
      source,
      headers: [{ key: 'Content-Security-Policy', value: contentSecurityPolicy }],
    })),
  ]
}
