// Storage scope: the platform-admin grid-owner agreement link signs only objects
// in the grid-owner agreements bucket. The path comes from the query string, so
// it must not steer the service-role signer to another bucket (customer
// documents, Ediel raw mail, invoices) or to a traversal/encoded object name.
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  signed: [] as Array<{ bucket: string; path: string }>,
  access: vi.fn(),
  signError: null as null | { message: string },
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: io.access }))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('https://synthetic.example.test', 'synthetic-unit-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: transport },
    }),
  }
})

async function transport(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : String(input))
  const sign = /^\/storage\/v1\/object\/sign\/([^/]+)\/(.+)$/.exec(url.pathname)
  if (sign && (init?.method ?? 'GET') === 'POST') {
    if (io.signError) return Response.json({ statusCode: '404', error: 'not_found', message: io.signError.message }, { status: 400 })
    io.signed.push({ bucket: sign[1], path: decodeURIComponent(sign[2]) })
    return Response.json({ signedURL: `/object/sign/${sign[1]}/${sign[2]}?token=synthetic` })
  }
  throw new Error(`Unexpected synthetic request: ${url.pathname}`)
}

import { GET } from '@/app/admin/agreements/grid-owners/documents/route'

const company = '30000000-0000-4000-8000-00000000000a'
const owner = '30000000-0000-4000-8000-0000000000b1'
const ownPath = `${company}/${owner}/1764633600000-avtal.pdf`

function request(path: string | null) {
  const url = new URL('https://ops.example.test/admin/agreements/grid-owners/documents')
  if (path !== null) url.searchParams.set('path', path)
  return new NextRequest(url)
}

beforeEach(() => {
  io.signed = []
  io.signError = null
  io.access.mockReset().mockResolvedValue({ userId: 'platform-admin' })
  delete process.env.GRID_OWNER_AGREEMENTS_BUCKET
})
afterEach(() => { delete process.env.GRID_OWNER_AGREEMENTS_BUCKET })

describe('grid-owner agreement document link', () => {
  it.each([
    ['stored bucket:path value', `grid-owner-agreements:${ownPath}`],
    ['legacy bare path', ownPath],
    ['platform-level upload', `grid-owner-agreements:platform/unknown-grid-owner/1-avtal.pdf`],
  ])('signs an object in the grid-owner agreements bucket (%s)', async (_kind, path) => {
    const response = await GET(request(path))
    expect(response.status).toBe(307)
    expect(io.signed).toHaveLength(1)
    expect(io.signed[0].bucket).toBe('grid-owner-agreements')
    expect(response.headers.get('location')).toContain('/object/sign/grid-owner-agreements/')
  })

  it('honours the configured bucket name', async () => {
    process.env.GRID_OWNER_AGREEMENTS_BUCKET = 'go-agreements-prod'
    const response = await GET(request(`go-agreements-prod:${ownPath}`))
    expect(response.status).toBe(307)
    expect(io.signed).toEqual([{ bucket: 'go-agreements-prod', path: ownPath }])
  })

  it.each([
    ['another bucket', `customer-documents:companies/${company}/customers/x/poa.pdf`],
    ['Ediel raw mail bucket', `ediel-raw-mail:${company}/mail.eml`],
    ['default bucket when another is configured', 'grid-owner-agreements:' + ownPath, 'go-agreements-prod'],
    ['dot-dot segment', `grid-owner-agreements:${company}/../other/avtal.pdf`],
    ['encoded dot segment', `grid-owner-agreements:${company}/%2e%2e/other/avtal.pdf`],
    ['leading slash', `grid-owner-agreements:/${ownPath}`],
    ['control character', `grid-owner-agreements:${company}/\tavtal.pdf`],
    ['empty object name', 'grid-owner-agreements:'],
  ])('refuses %s without signing', async (_kind, path, configured?: string) => {
    if (configured) process.env.GRID_OWNER_AGREEMENTS_BUCKET = configured
    const response = await GET(request(path))
    expect(response.status).toBe(404)
    expect(io.signed).toEqual([])
  })

  it('requires a path', async () => {
    const response = await GET(request(null))
    expect(response.status).toBe(400)
    expect(io.signed).toEqual([])
  })

  it('does not echo the Storage error text', async () => {
    io.signError = { message: 'Object not found: internal bucket detail' }
    const response = await GET(request(`grid-owner-agreements:${ownPath}`))
    expect(response.status).toBe(404)
    expect(JSON.stringify(await response.json())).not.toContain('internal bucket detail')
  })

  it('stops before signing when the platform-admin guard refuses', async () => {
    io.access.mockRejectedValue(new Error('NEXT_REDIRECT'))
    await expect(GET(request(`grid-owner-agreements:${ownPath}`))).rejects.toThrow('NEXT_REDIRECT')
    expect(io.signed).toEqual([])
  })
})
