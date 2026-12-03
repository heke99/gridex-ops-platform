import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getSafeNextPath } from '@/lib/auth/urls'

// WHATWG URL parsing (servers and browsers) silently drops ASCII tab, LF and CR
// inside a URL, so "/\t/evil" resolves to the protocol-relative "//evil".
// The returned next path must never resolve to another origin.

const APP = 'https://ops.example'
let previous: string | undefined

beforeEach(() => {
  previous = process.env.NEXT_PUBLIC_APP_URL
  process.env.NEXT_PUBLIC_APP_URL = APP
})

afterEach(() => {
  if (previous === undefined) delete process.env.NEXT_PUBLIC_APP_URL
  else process.env.NEXT_PUBLIC_APP_URL = previous
})

function resolvesSameOrigin(next: string): boolean {
  return new URL(next, APP).origin === APP
}

describe('getSafeNextPath control-character open redirect', () => {
  const attacks = [
    '/\t/evil.example',
    '/\n/evil.example',
    '/\r/evil.example',
    '/%09/evil.example',
    '/%0A/evil.example',
    '/%0D/evil.example',
    '%2F%09%2Fevil.example',
    '/\t\\evil.example',
    `${APP}/%09/evil.example`,
    '/\u0000/evil.example',
  ]

  for (const attack of attacks) {
    it(`falls back for ${JSON.stringify(attack)}`, () => {
      const result = getSafeNextPath(attack, '/dashboard')
      expect(result).toBe('/dashboard')
      expect(resolvesSameOrigin(result)).toBe(true)
    })
  }

  it('keeps ordinary internal paths with query and hash', () => {
    expect(getSafeNextPath('/dashboard/customers?q=a%20b#top')).toBe('/dashboard/customers?q=a b#top')
    expect(getSafeNextPath('/portal/invoices')).toBe('/portal/invoices')
    expect(getSafeNextPath(`${APP}/admin/users?x=1`)).toBe('/admin/users?x=1')
  })

  it('still rejects other-origin absolute URLs', () => {
    expect(getSafeNextPath('https://evil.example/admin')).toBe('/dashboard')
  })
})
