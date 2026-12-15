import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { getSafeNextPath } from '@/lib/auth/urls'
import { CUSTOMER_PORTAL_LANDING, DEFAULT_STAFF_LANDING, decidePostLoginPath, userHasStaffAccess } from '@/lib/auth/postLoginDestination'
import { getSupabasePublicEnv } from '@/lib/env/supabasePublic'
import { contentSecurityPolicy, createCspNonce, hasRouteContentSecurityPolicy } from '@/lib/security/securityHeaders'

function isProtectedPath(pathname: string) {
  return (
    pathname.startsWith('/admin') ||
    pathname.startsWith('/dashboard') ||
    pathname.startsWith('/portal')
  )
}

function isPlatformAdminPath(pathname: string) {
  return (
    pathname === '/admin/companies' ||
    pathname.startsWith('/admin/companies/') ||
    pathname === '/admin/users' ||
    pathname.startsWith('/admin/users/') ||
    pathname === '/admin/roles' ||
    pathname.startsWith('/admin/roles/') ||
    pathname === '/admin/platform' ||
    pathname.startsWith('/admin/platform/')
  )
}

type RpcRoleRow = string | {
  role_key?: string | null
  key?: string | null
  code?: string | null
  name?: string | null
}

type AuthInfrastructureError = {
  name?: unknown
  code?: unknown
  status?: unknown
}

function normalizeRoleKey(value: string | null | undefined): string | null {
  if (!value) return null
  const normalized = value.trim().toLowerCase().replace(/\s+/g, '_').replace(/-/g, '_')
  if (!normalized) return null
  if (normalized === 'superadmin' || normalized === 'super_admin') return 'super_admin'
  if (normalized === 'platformadmin' || normalized === 'platform_admin') return 'platform_admin'
  return normalized
}

function roleFromRpcValue(row: RpcRoleRow): string | null {
  if (typeof row === 'string') return normalizeRoleKey(row)
  if (!row || typeof row !== 'object') return null
  return normalizeRoleKey(row.role_key ?? row.key ?? row.code ?? row.name ?? null)
}

function safeAuthInfrastructureError(error: unknown) {
  const record = error && typeof error === 'object'
    ? error as AuthInfrastructureError
    : {}
  return {
    name: typeof record.name === 'string' ? record.name.slice(0, 80) : 'AuthInfrastructureError',
    code: typeof record.code === 'string' ? record.code.slice(0, 80) : null,
    status: typeof record.status === 'number' ? record.status : null,
  }
}

function authServiceUnavailable(request: NextRequest, operation: string, error: unknown) {
  console.error('[auth-proxy] provider unavailable', {
    operation,
    ...safeAuthInfrastructureError(error),
  })

  return new NextResponse('Authentication service temporarily unavailable', {
    status: 503,
    headers: {
      'Cache-Control': 'no-store',
      'Retry-After': '15',
    },
  })
}

async function isPlatformAdminSession(supabase: ReturnType<typeof createServerClient>, userId: string) {
  const { data: roleRows, error: rolesError } = await supabase.rpc('gridex_get_user_roles', {
    p_user_id: userId,
  })

  if (rolesError) {
    return { allowed: false, error: rolesError }
  }

  const roles = (Array.isArray(roleRows) ? (roleRows as RpcRoleRow[]) : [])
    .map(roleFromRpcValue)
    .filter((role): role is string => typeof role === 'string' && role.length > 0)

  return {
    allowed: roles.includes('super_admin') || roles.includes('platform_admin'),
    error: null,
  }
}

// The auth/session checks below run only for the paths of the original auth
// matcher ('/admin/:path*', '/dashboard/:path*', '/portal/:path*', '/login'),
// in the exact form Next compiles them (optional /_next/data/<id> prefix and
// .json/.rsc/segment-prefetch transport suffixes). Every other page path is
// matched only for the per-request CSP nonce and never reaches Supabase.
const AUTH_PROXY_PATH = /^(?:\/_next\/data\/[^/]+)?\/(?:(?:admin|dashboard|portal)(?:\/[^/#?]+)*|login)(?:\.json|\.rsc|\.segments\/.+\.segment\.rsc)?\/?$/

export function isAuthProxyPath(pathname: string) {
  return AUTH_PROXY_PATH.test(pathname)
}

async function authProxy(request: NextRequest, requestHeaders: Headers) {
  const response = NextResponse.next({
    request: { headers: requestHeaders },
  })
  const { pathname, search } = request.nextUrl
  const { url, anonKey } = getSupabasePublicEnv()

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll()
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value, options }) => {
          request.cookies.set(name, value)
          response.cookies.set(name, value, options)
        })
      },
    },
  })

  let user = null
  try {
    const authResult = await supabase.auth.getUser()
    user = authResult.data.user
  } catch (error) {
    // Public login must remain renderable during an upstream outage. Protected
    // routes fail closed so stale/disabled sessions cannot bypass authorization
    // just because Supabase returned an HTML 5xx/timeout instead of JSON.
    if (isProtectedPath(pathname)) {
      return authServiceUnavailable(request, 'get_user', error)
    }
    console.error('[auth-proxy] provider unavailable', {
      operation: 'get_user_public_route',
      ...safeAuthInfrastructureError(error),
    })
    return response
  }

  if (pathname.startsWith('/admin/admin/')) {
    const redirectUrl = new URL(pathname.replace(/^\/admin\/admin/, '/admin') + search, request.url)
    return NextResponse.redirect(redirectUrl)
  }

  if (pathname === '/admin/control-tower') {
    return NextResponse.redirect(new URL(`/admin/controltower${search}`, request.url))
  }

  if (pathname === '/admin/ediel/controltower') {
    return NextResponse.redirect(new URL(`/admin/ediel/control-tower${search}`, request.url))
  }

  if (!user && isProtectedPath(pathname)) {
    const loginUrl = new URL('/login', request.url)
    loginUrl.searchParams.set('next', `${pathname}${search}`)
    return NextResponse.redirect(loginUrl)
  }

  if (user && isProtectedPath(pathname)) {
    const mustChangePassword = user.user_metadata?.must_change_password === true

    if (mustChangePassword && pathname !== '/login/update-password') {
      const passwordUrl = new URL('/login/update-password', request.url)
      passwordUrl.searchParams.set('reason', 'temporary_password')
      passwordUrl.searchParams.set('next', `${pathname}${search}`)
      return NextResponse.redirect(passwordUrl)
    }

    const { data: sessionAllowed, error: sessionCheckError } = await supabase.rpc(
      'gridex_is_current_session_allowed'
    )

    if (sessionCheckError) {
      return authServiceUnavailable(request, 'session_allowed', sessionCheckError)
    }

    if (sessionAllowed === false) {
      const loginUrl = new URL('/login', request.url)
      loginUrl.searchParams.set('next', `${pathname}${search}`)
      loginUrl.searchParams.set('reason', 'account_disabled')
      try {
        const { data, error } = await supabase.rpc('gridex_current_session_expiry_reason_v1')
          .abortSignal(AbortSignal.timeout(1500))
        if (!error && data === 'session_expired') loginUrl.searchParams.set('reason', data)
      } catch {
        // A denial is already authoritative. Keep the existing message if the reason is unavailable.
      }
      try {
        await supabase.auth.signOut()
      } catch (error) {
        console.error('[auth-proxy] provider unavailable', {
          operation: 'sign_out_disabled_session',
          ...safeAuthInfrastructureError(error),
        })
      }
      return NextResponse.redirect(loginUrl)
    }
  }

  // Persona routing grants no admin access. Keep the existing session and
  // password checks above, and the staff/platform authorization below.
  const redirectWithSession = (path: string) => {
    const redirected = NextResponse.redirect(new URL(path, request.url))
    response.cookies.getAll().forEach(cookie => redirected.cookies.set(cookie))
    return redirected
  }

  if (user && pathname === '/login') {
    const next = getSafeNextPath(request.nextUrl.searchParams.get('next'))
    const destination = next === DEFAULT_STAFF_LANDING
      ? decidePostLoginPath({ next, hasStaffAccess: await userHasStaffAccess(user.id, supabase) })
      : next
    return redirectWithSession(destination)
  }

  if (user && (pathname.startsWith('/admin') || pathname.startsWith('/dashboard'))
    && !await userHasStaffAccess(user.id, supabase)) {
    return redirectWithSession(CUSTOMER_PORTAL_LANDING)
  }

  if (user && isPlatformAdminPath(pathname)) {
    const { allowed, error } = await isPlatformAdminSession(supabase, user.id)
    if (error) {
      return authServiceUnavailable(request, 'platform_admin_roles', error)
    }
    if (!allowed) {
      return NextResponse.redirect(new URL('/admin/company-settings', request.url))
    }
  }

  return response
}

// Per-request nonce CSP for every page response (Next's documented nonce
// pattern): Next reads the nonce from the forwarded request CSP header and puts
// it on its own bootstrap/inline scripts; server components can read x-nonce.
// The response CSP is the only CSP of the page; next.config.ts sends none for
// these paths (lib/security/securityHeaders.ts).
export async function proxy(request: NextRequest) {
  // The host filters origin Link on 304. Supply the same discovery relation
  // at the routing layer for revalidation, without changing the route or ETag.
  if (request.nextUrl.pathname === '/api/v1/openapi/release-manifest.json') {
    const response = NextResponse.next()
    response.headers.set('Link', '</api/v1/openapi/legacy-compatibility.json>; rel="related"; type="application/json"')
    return response
  }

  const nonce = createCspNonce()
  const policy = contentSecurityPolicy({ development: process.env.NODE_ENV === 'development', nonce })
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('Content-Security-Policy', policy)

  const { pathname } = request.nextUrl
  const response = isAuthProxyPath(pathname)
    ? await authProxy(request, requestHeaders)
    : NextResponse.next({ request: { headers: requestHeaders } })

  // A route whose stronger CSP is restated in next.config.ts keeps that one.
  if (!hasRouteContentSecurityPolicy(pathname)) {
    response.headers.set('Content-Security-Policy', policy)
  }
  return response
}

export const config = {
  matcher: [
    // Original auth matcher, unchanged (also runs for router prefetches).
    '/admin/:path*',
    '/dashboard/:path*',
    '/portal/:path*',
    '/login',
    {
      source: '/api/v1/openapi/release-manifest.json',
      has: [{ type: 'header', key: 'if-none-match' }],
    },
    // Every other page for the CSP nonce, except /api (own API policy in
    // next.config.ts), Next's static/image assets, the favicon and Next's own
    // RSC router prefetches. Browser document prefetches (`Purpose: prefetch`)
    // are HTML that may be reused for navigation, so they keep the proxy and
    // receive the nonce CSP like any other document.
    {
      source: '/((?!api(?:/|$)|_next/static|_next/image|favicon\\.ico).*)',
      missing: [{ type: 'header', key: 'next-router-prefetch' }],
    },
  ],
}
