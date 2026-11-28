import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import PlatformArchivedCustomersPage from '@/app/admin/platform/customers/archived/page'

const backend = vi.hoisted(() => ({
  fetch: vi.fn<typeof fetch>(),
  guard: vi.fn(),
}))

vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: backend.guard }))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('http://127.0.0.1:1', 'synthetic-test-key', {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: backend.fetch },
    }),
  }
})

const pagePath = '/admin/platform/customers/archived'
const customerId = (value: number) => '314a04d1-0000-4000-8000-' + String(value).padStart(12, '0')
const company = { id: customerId(900), name: 'Syntetiskt arkivbolag' }
const archive = Array.from({ length: 501 }, (_, index) => {
  const serial = 501 - index
  return {
    id: customerId(serial), company_id: company.id, full_name: 'Arkivkund ' + serial,
    archived_at: '2026-10-31T12:00:00Z', status: 'archived',
  }
})
let rows = archive

async function renderPage(page?: string | string[]) {
  return renderToStaticMarkup(await PlatformArchivedCustomersPage({ searchParams: Promise.resolve({ page }) }))
}

function customerRequests() {
  return backend.fetch.mock.calls
    .map(([target, init]) => ({ url: new URL(String(target)), init }))
    .filter(({ url }) => url.pathname === '/rest/v1/customers')
}

beforeEach(() => {
  rows = archive
  backend.guard.mockReset().mockResolvedValue({ email: 'archivist@example.invalid' })
  backend.fetch.mockReset().mockImplementation(async (target, init) => {
    const url = new URL(String(target))
    const method = init?.method
    expect(url.origin).toBe('http://127.0.0.1:1')
    if (url.pathname === '/rest/v1/customers') {
      expect(url.searchParams.get('status')).toBe('eq.archived')
      if (method === 'HEAD') {
        expect(new Headers(init?.headers).get('prefer')).toBe('count=exact')
        return new Response(null, { headers: { 'content-range': '*/' + rows.length } })
      }
      expect(method).toBe('GET')
      const start = Number(url.searchParams.get('offset') ?? '0')
      const limit = Number(url.searchParams.get('limit') ?? rows.length)
      return Response.json(rows.slice(start, start + limit))
    }
    if (url.pathname === '/rest/v1/companies' && method === 'GET') return Response.json([company])
    throw new Error('Unexpected request beyond the archive-only read')
  })
})

it('shows the full total, a bounded first page and a stable tie breaker', async () => {
  const html = await renderPage()
  expect(html).toContain('>501</div>')
  expect(html).toContain(`href="${pagePath}?page=2"`)
  expect(html).toContain('Sida 1 av 6')
  expect(html).toContain('Arkivkund 501')
  expect(html).not.toContain('Arkivkund 401')
  const [count, list] = customerRequests()
  expect(count.init?.method).toBe('HEAD')
  expect(list.url.searchParams.get('order')).toBe('archived_at.desc.nullslast,id.desc')
  expect(list.url.searchParams.get('limit')).toBe('100')
})

it('reaches the 501st row and stops offering pages after the end', async () => {
  const html = await renderPage('6')
  expect(html).toContain(`href="/admin/customers/${customerId(1)}"`)
  expect(html).toContain(`href="${pagePath}?page=5"`)
  expect(html).toContain('Sida 6 av 6')
  expect(html).not.toContain('Nästa sida')
  expect(customerRequests()[1].url.searchParams.get('offset')).toBe('500')
})

it('clamps an obsolete page request to the latest available last page', async () => {
  const html = await renderPage('999999999')
  expect(html).toContain('Sida 6 av 6')
  expect(customerRequests()[1].url.searchParams.get('offset')).toBe('500')
})

it('reports empty archives without querying an invalid results page', async () => {
  rows = []
  const html = await renderPage()
  expect(html).toContain('Inga arkiverade kunder hittades.')
  expect(html).not.toContain('Nästa sida')
  expect(customerRequests().map(request => request.init?.method)).toEqual(['HEAD'])
})

it('checks platform authorization before either archive query', async () => {
  backend.guard.mockRejectedValueOnce(new Error('platform_access_denied'))
  await expect(renderPage('6')).rejects.toThrow('platform_access_denied')
  expect(backend.fetch).not.toHaveBeenCalled()
})
