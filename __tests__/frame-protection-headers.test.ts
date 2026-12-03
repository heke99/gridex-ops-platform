// Clickjacking: next.config.ts headers() must put frame-ancestors 'none',
// X-Frame-Options: DENY and nosniff on every OPS, portal and login/auth page,
// and leave /api routes and file downloads with their own headers. Uses Next's
// own custom-route validation (loadCustomRoutes) and the same path matcher the
// router uses, applying rules in order (last one wins for a key).
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import nextConfig from '@/next.config'

const require = createRequire(import.meta.url)
const { default: loadCustomRoutes } = require('next/dist/lib/load-custom-routes') as {
  default: (config: unknown) => Promise<{ headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }> }>
}
const { getPathMatch } = require('next/dist/shared/lib/router/utils/path-match') as {
  getPathMatch: (path: string, options: Record<string, unknown>) => (pathname: string) => false | Record<string, unknown>
}
const { modifyRouteRegex } = require('next/dist/lib/redirect-status') as { modifyRouteRegex: (regex: string) => string }

async function effectiveHeaders(pathname: string): Promise<Record<string, string>> {
  const { headers } = await loadCustomRoutes(nextConfig)
  const result: Record<string, string> = {}
  for (const rule of headers) {
    const match = getPathMatch(rule.source, { strict: true, removeUnnamedParams: true, regexModifier: modifyRouteRegex })
    if (!match(pathname)) continue
    for (const { key, value } of rule.headers) result[key.toLowerCase()] = value
  }
  return result
}

const HTML_PAGES = [
  '/admin', '/admin/customers', '/admin/billing/invoices/123', '/admin/controltower',
  '/dashboard', '/dashboard/overview',
  '/portal', '/portal/fakturor', '/portal/fakturor/abc',
  '/login', '/login/forgot-password', '/login/update-password',
  '/auth/confirm', '/auth/callback', '/auth/company-invite', '/auth/action',
  '/logout',
]

describe('frame protection headers', () => {
  it.each(HTML_PAGES)('%s gets frame-ancestors none, X-Frame-Options DENY and nosniff', async (pathname) => {
    const headers = await effectiveHeaders(pathname)
    expect(headers['content-security-policy']).toBe("frame-ancestors 'none'")
    expect(headers['x-frame-options']).toBe('DENY')
    expect(headers['x-content-type-options']).toBe('nosniff')
  })

  it.each([
    '/api/v1/website/public-contracts', '/api/admin/customer-documents/x', '/api/v1/openapi/website-integration-v1.json',
    '/', '/developers/customer-portal-api', '/administrator', '/portalen', '/loginx', '/_next/static/chunks/main.js',
  ])('%s is not covered', async (pathname) => {
    const headers = await effectiveHeaders(pathname)
    expect(headers['content-security-policy']).toBeUndefined()
    expect(headers['x-frame-options']).toBeUndefined()
  })

  it('keeps the sandboxed download policy of the admin attachment route and adds frame-ancestors', async () => {
    const headers = await effectiveHeaders('/admin/customer-cases/case-1/attachments/ref-1')
    const directives = headers['content-security-policy'].split(';').map((part) => part.trim())
    expect(directives).toEqual(expect.arrayContaining(["default-src 'none'", 'sandbox', "frame-ancestors 'none'"]))
    expect(headers['x-frame-options']).toBe('DENY')
    expect(headers['x-content-type-options']).toBe('nosniff')
  })

  it('does not replace the policy of other admin downloads (they set no CSP of their own)', async () => {
    const headers = await effectiveHeaders('/admin/billing/invoice-files/file-1')
    expect(headers['content-security-policy']).toBe("frame-ancestors 'none'")
  })
})
