// Browser security headers (staging ZAP baseline, run 47767779069):
// next.config.ts headers() must put a full CSP (with frame-ancestors 'none'),
// X-Frame-Options: DENY, nosniff, Referrer-Policy, Permissions-Policy and
// cross-origin isolation headers on every non-API response, keep the stronger
// headers of specific route handlers, and leave /api routes with their own
// headers. Uses Next's own custom-route validation (loadCustomRoutes) and the
// same path matcher the router uses, applying rules in order (last one wins).
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import nextConfig from '@/next.config'
import { securityHeaderRules } from '@/lib/security/securityHeaders'

const require = createRequire(import.meta.url)
const { default: loadCustomRoutes } = require('next/dist/lib/load-custom-routes') as {
  default: (config: unknown) => Promise<{ headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }> }>
}
const { getPathMatch } = require('next/dist/shared/lib/router/utils/path-match') as {
  getPathMatch: (path: string, options: Record<string, unknown>) => (pathname: string) => false | Record<string, unknown>
}
const { modifyRouteRegex } = require('next/dist/lib/redirect-status') as { modifyRouteRegex: (regex: string) => string }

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

    const csp = cspDirectives(headers['content-security-policy'])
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
    expect(csp.get('script-src')).toEqual(["'self'", "'unsafe-inline'"])
  })

  it('allows eval only for the development server policy', async () => {
    const devConfig = { ...nextConfig, headers: async () => securityHeaderRules({ development: true }) }
    const dev = cspDirectives((await effectiveHeaders('/login', devConfig))['content-security-policy'])
    expect(dev.get('script-src')).toEqual(["'self'", "'unsafe-inline'", "'unsafe-eval'"])
    expect(dev.get('frame-ancestors')).toEqual(["'none'"])
  })

  it.each([
    '/api', '/api/v1/website/public-contracts', '/api/admin/customer-documents/x',
    '/api/v1/openapi/website-integration-v1.json', '/api/admin/mail-review/1/attachments/2',
  ])('%s keeps the headers of its own route handler', async (pathname) => {
    const headers = await effectiveHeaders(pathname)
    expect(headers).toEqual({})
  })

  it('keeps the sandboxed download policy of the admin attachment route and adds frame-ancestors', async () => {
    const headers = await effectiveHeaders('/admin/customer-cases/case-1/attachments/ref-1')
    const directives = headers['content-security-policy'].split(';').map((part) => part.trim())
    expect(directives).toEqual(["default-src 'none'", 'sandbox', "frame-ancestors 'none'"])
    expect(headers['x-frame-options']).toBe('DENY')
    expect(headers['x-content-type-options']).toBe('nosniff')
  })

  it('keeps no-referrer on the portal invoice PDF route', async () => {
    const headers = await effectiveHeaders('/portal/fakturor/inv-1/pdf')
    expect(headers['referrer-policy']).toBe('no-referrer')
    expect(cspDirectives(headers['content-security-policy']).get('frame-ancestors')).toEqual(["'none'"])
  })
})
