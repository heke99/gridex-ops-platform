// Browser security headers (staging ZAP baseline, run 47767779069):
// every non-API response gets X-Frame-Options: DENY, nosniff, Referrer-Policy,
// Permissions-Policy and cross-origin isolation headers from next.config.ts
// and exactly one full CSP (frame-ancestors 'none'): pages get a per-request
// nonce policy from proxy.ts without 'unsafe-inline' in script-src (ZAP 10055),
// paths outside the proxy matcher get the same policy without a nonce from
// config. Stronger headers of specific route handlers are kept, and /api
// (including /api 404s, ZAP 10021/10038/10063/90004) gets an API-shaped set
// without breaking CORS. Uses Next's own custom-route validation
// (loadCustomRoutes), the same path matcher the router uses (rules in order,
// last one wins) and Next's own proxy matcher compilation.
import { createRequire } from 'node:module'
import { describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: null }, error: null }) } }),
}))
vi.mock('@/lib/env/supabasePublic', () => ({
  getSupabasePublicEnv: () => ({ url: 'http://127.0.0.1:1', anonKey: 'synthetic-public-test-port' }),
}))

import nextConfig from '@/next.config'
import { config as proxyConfig, proxy } from '@/proxy'
import { PERMISSIONS_POLICY, securityHeaderRules } from '@/lib/security/securityHeaders'

const require = createRequire(import.meta.url)
const { default: loadCustomRoutes } = require('next/dist/lib/load-custom-routes') as {
  default: (config: unknown) => Promise<{ headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }> }>
}
const { getPathMatch } = require('next/dist/shared/lib/router/utils/path-match') as {
  getPathMatch: (path: string, options: Record<string, unknown>) => (pathname: string) => false | Record<string, unknown>
}
const { modifyRouteRegex } = require('next/dist/lib/redirect-status') as { modifyRouteRegex: (regex: string) => string }
const { getMiddlewareMatchers } = require('next/dist/build/analysis/get-page-static-info') as {
  getMiddlewareMatchers: (matchers: unknown, config: Record<string, unknown>) => unknown[]
}
const { getMiddlewareRouteMatcher } = require('next/dist/shared/lib/router/utils/middleware-route-matcher') as {
  getMiddlewareRouteMatcher: (matchers: unknown[]) => (pathname: string, req: { headers: Record<string, string> }, query: Record<string, string>) => boolean
}
const proxyMatches = getMiddlewareRouteMatcher(getMiddlewareMatchers(proxyConfig.matcher, {}))
const isProxied = (pathname: string, headers: Record<string, string> = {}) => proxyMatches(pathname, { headers }, {})

/** The CSP a browser receives: the proxy's for proxied paths, else config's. */
async function deliveredCsp(pathname: string, config: unknown = nextConfig): Promise<string | undefined> {
  const configCsp = (await effectiveHeaders(pathname, config))['content-security-policy']
  if (!isProxied(pathname)) return configCsp
  const proxyCsp = (await proxy(new NextRequest(new URL(pathname, 'https://gridex-csp-fixture.example.invalid'))))
    .headers.get('content-security-policy') ?? undefined
  // Exactly one CSP: two would be intersected and block the nonce scripts.
  expect([configCsp, proxyCsp].filter(Boolean)).toHaveLength(1)
  return proxyCsp ?? configCsp
}

async function effectiveHeaders(pathname: string, config: unknown = nextConfig): Promise<Record<string, string>> {
  const { headers } = await loadCustomRoutes(config)
  const result: Record<string, string> = {}
  for (const rule of headers) {
    const match = getPathMatch(rule.source, { strict: true, removeUnnamedParams: true, regexModifier: modifyRouteRegex })
    if (!match(pathname)) continue
    for (const { key, value } of rule.headers) result[key.toLowerCase()] = value
  }
  return result
}

function cspDirectives(policy: string | undefined): Map<string, string[]> {
  const directives = new Map<string, string[]>()
  for (const part of String(policy ?? '').split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/)
    if (name) directives.set(name, sources)
  }
  return directives
}

const NON_API_PATHS = [
  '/', '/developers', '/developers/customer-portal-api', '/developers/staff-api',
  '/robots.txt', '/sitemap.xml', '/personnummer,', '/apiary', '/administrator',
  '/_next/static/chunks/main-app.js', '/_next/static/css/app.css',
  '/admin', '/admin/customers', '/admin/billing/invoices/123', '/admin/controltower',
  '/admin/billing/invoice-files/file-1',
  '/dashboard', '/dashboard/overview',
  '/portal', '/portal/fakturor', '/portal/fakturor/abc',
  '/login', '/login/forgot-password', '/login/update-password',
  '/auth/confirm', '/auth/callback', '/auth/company-invite', '/auth/action',
  '/logout',
]

describe('security headers', () => {
  it('does not send X-Powered-By', () => {
    expect(nextConfig.poweredByHeader).toBe(false)
  })

  it.each(NON_API_PATHS)('%s gets the full browser security header set', async (pathname) => {
    const headers = await effectiveHeaders(pathname)
    expect(headers['x-frame-options']).toBe('DENY')
    expect(headers['x-content-type-options']).toBe('nosniff')
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin')
    expect(headers['permissions-policy']).toContain('camera=()')
    expect(headers['permissions-policy']).toContain('microphone=()')
    expect(headers['permissions-policy']).toContain('geolocation=()')
    expect(headers['cross-origin-opener-policy']).toBe('same-origin')
    expect(headers['cross-origin-embedder-policy']).toBe('require-corp')
    expect(headers['cross-origin-resource-policy']).toBe('same-origin')

    const csp = cspDirectives(await deliveredCsp(pathname))
    expect(csp.get('default-src')).toEqual(["'self'"])
    expect(csp.get('frame-ancestors')).toEqual(["'none'"])
    expect(csp.get('object-src')).toEqual(["'none'"])
    // Directives without a default-src fallback (ZAP 10055) must be explicit.
    expect(csp.get('base-uri')).toEqual(["'self'"])
    expect(csp.get('form-action')).toEqual(["'self'"])
    // No third-party origin, wildcard or eval in a production policy.
    for (const [, sources] of csp) {
      for (const source of sources) {
        expect(source).not.toMatch(/^\*|^https?:|^wss?:|'unsafe-eval'/)
      }
    }
    expect(csp.get('connect-src')).toEqual(["'self'"])
    const scriptSrc = csp.get('script-src') ?? []
    expect(scriptSrc).not.toContain("'unsafe-inline'")
    if (isProxied(pathname)) {
      expect(scriptSrc).toEqual(["'self'", expect.stringMatching(/^'nonce-[A-Za-z0-9+/]{22}=='$/), "'strict-dynamic'"])
    } else {
      expect(scriptSrc).toEqual(["'self'"])
    }
  })

  it.each(['/', '/developers', '/login', '/admin', '/no-such-page', '/robots.txt'])(
    'sends no config CSP for page path %s, which the proxy covers', async (pathname) => {
      expect(isProxied(pathname)).toBe(true)
      expect((await effectiveHeaders(pathname))['content-security-policy']).toBeUndefined()
    },
  )

  it.each(['/_next/static/chunks/main-app.js', '/_next/image', '/favicon.ico'])(
    'gives unproxied asset path %s the static policy from config', async (pathname) => {
      expect(isProxied(pathname)).toBe(false)
      const csp = cspDirectives((await effectiveHeaders(pathname))['content-security-policy'])
      expect(csp.get('script-src')).toEqual(["'self'"])
      expect(csp.get('frame-ancestors')).toEqual(["'none'"])
    },
  )

  it('allows eval only for the development server policy', async () => {
    const devConfig = { ...nextConfig, headers: async () => securityHeaderRules({ development: true }) }
    const dev = cspDirectives((await effectiveHeaders('/_next/static/chunks/main-app.js', devConfig))['content-security-policy'])
    expect(dev.get('script-src')).toEqual(["'self'", "'unsafe-eval'"])
    expect(dev.get('frame-ancestors')).toEqual(["'none'"])
    vi.stubEnv('NODE_ENV', 'development')
    try {
      const page = cspDirectives(await deliveredCsp('/login', devConfig))
      expect(page.get('script-src')).toEqual(["'self'", expect.stringMatching(/^'nonce-/), "'strict-dynamic'", "'unsafe-eval'"])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  const API_PATHS = [
    '/api', '/api/', '/api/v1/website/public-contracts', '/api/admin/customer-documents/x',
    '/api/partner/v1/openapi.json', '/api/v1/openapi/website-integration-v1.json',
    '/api/v1/openapi/release-manifest.json',
    // Unmatched /api paths (ZAP 10038/10063 on the API 404 response).
    '/api/does-not-exist', '/api/v1/no/such/route.json',
  ]

  it.each(API_PATHS)('%s gets the API security header set', async (pathname) => {
    const headers = await effectiveHeaders(pathname)
    expect(headers['x-content-type-options']).toBe('nosniff')
    expect(headers['x-frame-options']).toBe('DENY')
    expect(headers['referrer-policy']).toBe('no-referrer')
    expect(headers['permissions-policy']).toBe(PERMISSIONS_POLICY)
    // OpenAPI documents are fetched cross-origin by tenant websites (CORS *).
    expect(headers['cross-origin-resource-policy']).toBe('cross-origin')
    const csp = cspDirectives(headers['content-security-policy'])
    expect([...csp.keys()]).toEqual(['default-src', 'frame-ancestors'])
    expect(csp.get('default-src')).toEqual(["'none'"])
    expect(csp.get('frame-ancestors')).toEqual(["'none'"])
    // Page-only isolation headers would break cross-origin API consumers.
    expect(headers['cross-origin-embedder-policy']).toBeUndefined()
    expect(headers['cross-origin-opener-policy']).toBeUndefined()
  })

  it('applies the API set to /api 404s in the production and development config', async () => {
    const devConfig = { ...nextConfig, headers: async () => securityHeaderRules({ development: true }) }
    for (const config of [nextConfig, devConfig]) {
      const headers = await effectiveHeaders('/api/unknown/endpoint', config)
      expect(headers['content-security-policy']).toBe("default-src 'none'; frame-ancestors 'none'")
      expect(headers['permissions-policy']).toBe(PERMISSIONS_POLICY)
    }
  })

  it.each([
    '/api/admin/mail-review/1/attachments/2',
    '/api/internal/contracts/c-1/price-addenda/d-1/review',
    '/api/v1/staff/cases/CASE-1/attachments/ATT-1/file',
    '/api/v1/customer/support/cases/CASE-1/attachments/ATT-1',
  ])('%s keeps the sandboxed CSP of its download handler', async (pathname) => {
    const headers = await effectiveHeaders(pathname)
    const csp = cspDirectives(headers['content-security-policy'])
    expect(csp.get('default-src')).toEqual(["'none'"])
    expect(csp.has('sandbox')).toBe(true)
    expect(csp.get('frame-ancestors')).toEqual(["'none'"])
    expect(headers['x-content-type-options']).toBe('nosniff')
    expect(headers['x-frame-options']).toBe('DENY')
  })

  it('does not sandbox ordinary API responses next to the download routes', async () => {
    for (const pathname of ['/api/v1/staff/cases/CASE-1/attachments', '/api/v1/customer/support/cases/CASE-1']) {
      expect(cspDirectives((await effectiveHeaders(pathname))['content-security-policy']).has('sandbox')).toBe(false)
    }
  })

  it('keeps the sandboxed download policy of the admin attachment route and adds frame-ancestors', async () => {
    const pathname = '/admin/customer-cases/case-1/attachments/ref-1'
    const headers = await effectiveHeaders(pathname)
    expect(await deliveredCsp(pathname)).toBe(headers['content-security-policy'])
    const directives = headers['content-security-policy'].split(';').map((part) => part.trim())
    expect(directives).toEqual(["default-src 'none'", 'sandbox', "frame-ancestors 'none'"])
    expect(headers['x-frame-options']).toBe('DENY')
    expect(headers['x-content-type-options']).toBe('nosniff')
  })

  it('keeps no-referrer on the portal invoice PDF route', async () => {
    const headers = await effectiveHeaders('/portal/fakturor/inv-1/pdf')
    expect(headers['referrer-policy']).toBe('no-referrer')
    expect(cspDirectives(await deliveredCsp('/portal/fakturor/inv-1/pdf')).get('frame-ancestors')).toEqual(["'none'"])
  })
})
