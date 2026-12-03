import { LOGIN_EMAIL_CONFIRMED_MESSAGE } from '@/lib/auth/loginError'

export function getBaseAppUrl(purpose: 'app' | 'signing' = 'app'): string {
  if (purpose === 'signing') return getPublicSigningBaseUrl()
  const value =
    process.env.NEXT_PUBLIC_APP_URL ??
    process.env.NEXT_PUBLIC_SITE_URL ??
    process.env.NEXT_PUBLIC_BASE_URL ??
    process.env.SITE_URL ??
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null)

  if (!value) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Missing required production app URL environment variable.')
    }
    return 'http://localhost:3000'
  }

  return value.replace(/\/$/, '')
}

/** Dedicated customer-facing origin; never change staff authentication URLs. */
export function getPublicSigningBaseUrl(): string {
  const configured = process.env.PUBLIC_SIGNING_BASE_URL?.trim()
  if (!configured) return getBaseAppUrl()
  try {
    const url = new URL(configured)
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('invalid origin')
    }
    return url.origin
  } catch {
    throw new Error('public_signing_origin_invalid')
  }
}

const NEXT_PATH_PROBE_ORIGIN = 'https://next-path.invalid'

function isSafeRelativeNextPath(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed.startsWith('/')) return false
  if (trimmed.startsWith('//')) return false
  // Block backslash and control characters. WHATWG URL parsing drops tab/LF/CR,
  // so "/\t/evil" would otherwise resolve to the protocol-relative "//evil".
  if (trimmed.includes('\\') || /[\u0000-\u001f\u007f]/.test(trimmed)) return false
  // The path is decoded again by later hops (callback -> action), so an encoded
  // control character is just as unsafe as a literal one.
  if (/%(?:[01][0-9a-f]|7f|5c)/i.test(trimmed)) return false
  try {
    return new URL(trimmed, NEXT_PATH_PROBE_ORIGIN).origin === NEXT_PATH_PROBE_ORIGIN
  } catch {
    return false
  }
}

export function getSafeNextPath(value: string | null | undefined, fallback = '/dashboard'): string {
  const raw = String(value ?? '').trim()
  if (!raw) return fallback

  try {
    const decoded = decodeURIComponent(raw)
    if (isSafeRelativeNextPath(decoded)) return decoded
  } catch {
    if (isSafeRelativeNextPath(raw)) return raw
  }

  // Auth email / callback flows may pass absolute same-origin next URLs.
  try {
    const url = new URL(raw)
    const appUrl = new URL(getBaseAppUrl())
    if (url.origin === appUrl.origin) {
      const candidate = `${url.pathname}${url.search}${url.hash}` || fallback
      if (isSafeRelativeNextPath(candidate)) return candidate
      try {
        const decodedCandidate = decodeURIComponent(candidate)
        return isSafeRelativeNextPath(decodedCandidate) ? decodedCandidate : fallback
      } catch {
        return fallback
      }
    }
  } catch {
    return fallback
  }

  return fallback
}

export function buildAuthCallbackUrl(nextPath: string): string {
  const url = new URL('/auth/callback', getBaseAppUrl())
  url.searchParams.set('next', nextPath)
  return url.toString()
}

export function buildAuthConfirmUrl(
  nextPath = `/login?message=${LOGIN_EMAIL_CONFIRMED_MESSAGE}`,
): string {
  const url = new URL('/auth/confirm', getBaseAppUrl())
  url.searchParams.set('next', nextPath)
  return url.toString()
}
