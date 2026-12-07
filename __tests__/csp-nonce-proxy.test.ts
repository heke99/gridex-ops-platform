// Per-request nonce CSP from proxy.ts (OWASP ZAP 10055 "CSP: script-src
// unsafe-inline"): calls the real proxy() with a NextRequest and checks the
// policy, the forwarded nonce, the matcher boundaries and that the auth
// redirects of the original matcher paths are unchanged. Styles (ZAP 10055
// "style-src unsafe-inline"): <style> elements need the nonce or a pinned hash
// of Next's built-in error pages, which are recomputed here by rendering those
// components; only style attributes are allowed inline (style-src-attr).
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const io = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn(), createClient: vi.fn() }))
vi.mock('@supabase/ssr', () => ({ createServerClient: io.createClient }))
vi.mock('@/lib/env/supabasePublic', () => ({
  getSupabasePublicEnv: () => ({ url: 'http://127.0.0.1:1', anonKey: 'synthetic-public-test-port' }),
}))

import { config, isAuthProxyPath, proxy } from '@/proxy'
import { NEXT_BUILTIN_INLINE_STYLE_HASHES, contentSecurityPolicy } from '@/lib/security/securityHeaders'
import { GET as logoutPage } from '@/app/logout/route'

vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }))

const require = createRequire(import.meta.url)
const { getMiddlewareMatchers } = require('next/dist/build/analysis/get-page-static-info') as {
  getMiddlewareMatchers: (matchers: unknown, config: Record<string, unknown>) => unknown[]
}
const { getMiddlewareRouteMatcher } = require('next/dist/shared/lib/router/utils/middleware-route-matcher') as {
  getMiddlewareRouteMatcher: (matchers: unknown[]) => (pathname: string, req: { headers: Record<string, string> }, query: Record<string, string>) => boolean
}
const compile = (matchers: unknown) => {
  const match = getMiddlewareRouteMatcher(getMiddlewareMatchers(matchers, {}))
  return (pathname: string, headers: Record<string, string> = {}) => match(pathname, { headers }, {})
}
const proxyMatches = compile(config.matcher)
const legacyAuthMatches = compile(['/admin/:path*', '/dashboard/:path*', '/portal/:path*', '/login'])

const ORIGIN = 'https://gridex-csp-fixture.example.invalid'
const request = (path: string, headers?: Record<string, string>) => new NextRequest(new URL(path, ORIGIN), { headers })

function directive(response: Response, name: string): string[] | undefined {
  const policy = response.headers.get('content-security-policy') ?? ''
  const found = policy.split(';').map((part) => part.trim()).find((part) => part.split(/\s+/)[0] === name)
  return found ? found.split(/\s+/).slice(1) : undefined
}
const scriptSrc = (response: Response) => directive(response, 'script-src') ?? []
const sha256 = (text: string) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`
const inlineStyles = (html: string) => [...html.matchAll(/<style([^>]*)>([\s\S]*?)<\/style>/g)].map((match) => ({ attributes: match[1], css: match[2] }))
const nonceOf = (response: Response) => /'nonce-([^']+)'/.exec(response.headers.get('content-security-policy') ?? '')?.[1]
const forwarded = (response: Response, name: string) => response.headers.get(`x-middleware-request-${name}`)

beforeEach(() => {
  vi.clearAllMocks()
  io.getUser.mockResolvedValue({ data: { user: null }, error: null })
  io.createClient.mockImplementation(() => ({ auth: { getUser: io.getUser }, rpc: io.rpc }))
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => vi.restoreAllMocks())

const PAGE_PATHS = ['/', '/login', '/developers', '/developers/staff-api', '/no-such-page', '/portal', '/admin/customers']

describe('nonce content security policy', () => {
  it.each(PAGE_PATHS)('%s gets a nonce script-src without unsafe-inline', async (path) => {
    const response = await proxy(request(path))
    const sources = scriptSrc(response)
    expect(sources).toEqual(["'self'", `'nonce-${nonceOf(response)}'`, "'strict-dynamic'"])
    expect(sources).not.toContain("'unsafe-inline'")
    expect(sources).not.toContain("'unsafe-eval'")
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
  })

  it.each(PAGE_PATHS)('%s allows <style> elements only with the nonce or a pinned hash', async (path) => {
    const response = await proxy(request(path))
    const nonce = nonceOf(response)
    expect(directive(response, 'style-src')).toEqual(["'self'", `'nonce-${nonce}'`, ...NEXT_BUILTIN_INLINE_STYLE_HASHES])
    expect(directive(response, 'style-src-elem')).toBeUndefined()
    // React's style="…" attributes; CSP3 style-src-attr never covers elements.
    expect(directive(response, 'style-src-attr')).toEqual(["'unsafe-inline'"])
    // Anonymous /portal and /admin are login redirects without a page render.
    if (response.headers.get('location') === null) {
      expect(forwarded(response, 'content-security-policy')).toContain(`style-src 'self' 'nonce-${nonce}'`)
    }
  })

  it("pins the hashes of the inline <style> of Next's built-in 404 and error pages", () => {
    const { HTTPAccessErrorFallback } = require('next/dist/client/components/http-access-fallback/error-fallback') as {
      HTTPAccessErrorFallback: (props: { status: number; message: string }) => unknown
    }
    const GlobalError = (require('next/dist/client/components/builtin/global-error') as { default: (props: { error: Error }) => unknown }).default
    const rendered = [
      renderToStaticMarkup(createElement(HTTPAccessErrorFallback as never, { status: 404, message: 'This page could not be found.' })),
      renderToStaticMarkup(createElement(GlobalError as never, { error: new Error('synthetic') })),
    ].flatMap(inlineStyles)
    expect(rendered.length).toBeGreaterThanOrEqual(2)
    // Rendered without a nonce, so only the hash can allow them.
    for (const { attributes } of rendered) expect(attributes).not.toContain('nonce')
    expect([...new Set(rendered.map(({ css }) => sha256(css)))].sort()).toEqual([...NEXT_BUILTIN_INLINE_STYLE_HASHES].sort())
  })

  it('renders the logout confirmation <style> with the request nonce only', async () => {
    const proxied = await proxy(request('/logout'))
    const nonce = nonceOf(proxied)!
    const page = await logoutPage(new Request(`${ORIGIN}/logout`, { headers: { 'x-nonce': forwarded(proxied, 'x-nonce')! } }))
    const [style] = inlineStyles(await page.text())
    expect(style.attributes).toBe(` nonce="${nonce}"`)
    expect(directive(proxied, 'style-src')).toContain(`'nonce-${nonce}'`)
    for (const headers of [{}, { 'x-nonce': `"><script>alert(1)</script>` }] as Record<string, string>[]) {
      const [unnonced] = inlineStyles(await (await logoutPage(new Request(`${ORIGIN}/logout`, { headers }))).text())
      expect(unnonced.attributes).toBe('')
    }
  })

  it('uses a fresh, unpredictable nonce for every request', async () => {
    const nonces = new Set<string | undefined>()
    for (let index = 0; index < 20; index += 1) nonces.add(nonceOf(await proxy(request('/developers'))))
    expect(nonces.size).toBe(20)
    for (const nonce of nonces) expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/)
  })

  it.each(['/', '/developers', '/login', '/sign/contract/token'])(
    'forwards x-nonce and the same CSP on the request to the page render for %s', async (path) => {
      const response = await proxy(request(path))
      const nonce = nonceOf(response)
      expect(forwarded(response, 'x-nonce')).toBe(nonce)
      expect(forwarded(response, 'content-security-policy')).toBe(response.headers.get('content-security-policy'))
      expect(response.headers.get('x-middleware-override-headers')?.split(',')).toEqual(
        expect.arrayContaining(['x-nonce', 'content-security-policy']),
      )
    },
  )

  it('forwards the nonce through the auth checks of a signed-in portal request', async () => {
    io.getUser.mockResolvedValue({ data: { user: { id: '11111111-1111-4111-8111-111111111111', user_metadata: {} } }, error: null })
    io.rpc.mockResolvedValue({ data: true, error: null })
    const response = await proxy(request('/portal/fakturor'))
    expect(response.headers.get('location')).toBeNull()
    expect(io.rpc).toHaveBeenCalledWith('gridex_is_current_session_allowed')
    expect(forwarded(response, 'x-nonce')).toBe(nonceOf(response))
    expect(forwarded(response, 'content-security-policy')).toBe(response.headers.get('content-security-policy'))
  })

  it('keeps unsafe-eval to the development server', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    try {
      const response = await proxy(request('/'))
      expect(scriptSrc(response)).toEqual(
        ["'self'", expect.stringMatching(/^'nonce-/), "'strict-dynamic'", "'unsafe-eval'"],
      )
      // next dev injects HMR/overlay <style> elements without a nonce.
      expect(directive(response, 'style-src')).toEqual(["'self'", "'unsafe-inline'"])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('refuses a nonce that could inject CSP syntax', () => {
    expect(() => contentSecurityPolicy({ nonce: "x' 'unsafe-inline" })).toThrow('invalid_csp_nonce')
  })

  it('leaves the restated sandbox CSP of the admin attachment download to next.config.ts', async () => {
    const response = await proxy(request('/admin/customer-cases/case-1/attachments/ref-1'))
    expect(response.headers.get('content-security-policy')).toBeNull()
  })
})

describe('proxy matcher', () => {
  it.each(['/', '/login', '/developers/partner-api', '/legal/x/terms/v1', '/robots.txt', '/apiary', '/no-such-page', '/admin', '/portal/fakturor/1/pdf'])(
    'runs for page path %s', (path) => {
      expect(proxyMatches(path)).toBe(true)
    },
  )

  it.each(['/api', '/api/v1/website/public-contracts', '/api/unknown', '/_next/static/chunks/main.js', '/_next/image', '/favicon.ico'])(
    'skips %s', (path) => {
      expect(proxyMatches(path)).toBe(false)
    },
  )

  it('skips router prefetches of public pages but keeps them for the original auth paths', () => {
    const headers = { 'next-router-prefetch': '1' }
    expect(proxyMatches('/developers', headers)).toBe(false)
    expect(proxyMatches('/', headers)).toBe(false)
    for (const path of ['/admin/users', '/dashboard', '/portal/fakturor', '/login']) {
      expect(proxyMatches(path, headers)).toBe(true)
    }
  })

  it.each(['/', '/sign/contract/tok', '/login/forgot-password', '/legal/a/terms/v1', '/developers'])(
    'gives a browser document prefetch of %s exactly one nonce CSP', async (path) => {
      expect(proxyMatches(path, { purpose: 'prefetch' })).toBe(true)
      const response = await proxy(request(path, { purpose: 'prefetch' }))
      const csp = response.headers.get('content-security-policy') ?? ''
      const scriptSrc = csp.split(';').map((d) => d.trim()).filter((d) => d.startsWith('script-src '))
      expect(scriptSrc).toHaveLength(1)
      expect(scriptSrc[0]).toMatch(/^script-src 'self' 'nonce-[A-Za-z0-9+/=_-]+' 'strict-dynamic'/)
      expect(scriptSrc[0]).not.toContain("'unsafe-inline'")
    },
  )

  it.each([
    '/admin', '/admin/', '/admin/users', '/admin/users/1/edit', '/administrator', '/adminx/y',
    '/dashboard', '/dashboard/overview', '/dashboards', '/portal', '/portal/fakturor/1/pdf', '/portals',
    '/login', '/login/', '/login/update-password', '/login/forgot-password', '/loginx',
    '/admin/users.rsc', '/login.rsc', '/login.json', '/admin/x.segments/a/b.segment.rsc',
    '/_next/data/build-1/admin/users.json', '/_next/data/build-1/login.json',
    '/', '/developers', '/auth/callback', '/logout', '/sign/contract/t', '/ADMIN/users',
  ])('routes %s into the auth checks exactly when the original matcher did', (path) => {
    expect(isAuthProxyPath(path)).toBe(legacyAuthMatches(path))
  })
})

describe('auth behaviour of the original matcher paths is unchanged', () => {
  it.each(['/admin', '/admin/users?view=synthetic', '/dashboard', '/portal/fakturor'])(
    'redirects anonymous %s to login with next and a nonce CSP', async (path) => {
      const response = await proxy(request(path))
      const target = new URL(response.headers.get('location')!)
      expect(target.pathname).toBe('/login')
      expect(target.searchParams.get('next')).toBe(path)
      expect(scriptSrc(response)).toContain("'strict-dynamic'")
    },
  )

  it('keeps anonymous login renderable and the legacy admin redirects', async () => {
    expect((await proxy(request('/login'))).headers.get('location')).toBeNull()
    expect((await proxy(request('/admin/control-tower?x=1'))).headers.get('location')).toBe(`${ORIGIN}/admin/controltower?x=1`)
    expect((await proxy(request('/admin/admin/users'))).headers.get('location')).toBe(`${ORIGIN}/admin/users`)
  })

  it('fails protected paths closed on provider outage and still sends the CSP', async () => {
    io.getUser.mockRejectedValue(new Error('synthetic_provider_error'))
    const protectedResponse = await proxy(request('/dashboard'))
    expect(protectedResponse.status).toBe(503)
    expect(protectedResponse.headers.get('retry-after')).toBe('15')
    expect(scriptSrc(protectedResponse)).toContain("'strict-dynamic'")
    const login = await proxy(request('/login'))
    expect(login.status).toBe(200)
    expect(forwarded(login, 'x-nonce')).toBe(nonceOf(login))
  })

  it.each(['/', '/developers', '/administrator', '/auth/callback', '/sign/contract/token'])(
    'does not run auth for public path %s', async (path) => {
      const response = await proxy(request(path))
      expect(io.createClient).not.toHaveBeenCalled()
      expect(io.getUser).not.toHaveBeenCalled()
      expect(response.headers.get('location')).toBeNull()
      expect(response.status).toBe(200)
    },
  )
})
