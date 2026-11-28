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
const archive: { id: string; company_id: string; full_name: string; archived_at: string | null; status: string }[] = Array.from({ length: 501 }, (_, index) => {
  const serial = 501 - index
  return {
    id: customerId(serial), company_id: company.id, full_name: 'Arkivkund ' + serial,
    archived_at: '2026-10-31T12:00:00Z', status: 'archived',
  }
})
let rows = archive

async function renderPage(params: Record<string, string | string[]> = {}) {
  return renderToStaticMarkup(await PlatformArchivedCustomersPage({ searchParams: Promise.resolve(params) }))
}

function followLink(html: string, direction: 'before' | 'after') {
  const href = [...html.matchAll(/href="([^"]+)"/g)]
    .map(match => match[1])
    .find(link => link.startsWith(`${pagePath}?${direction}=`))
  expect(href).toBeDefined()
  return Object.fromEntries(new URL(href!, 'http://127.0.0.1:1').searchParams)
}

function fixtureSortKey(row: (typeof archive)[number]) {
  // Fixtures use the same UTC offset; pad to compare six fractional digits, as PostgreSQL does.
  const timestamp = row.archived_at?.replace(/(\.\d+)?Z$/, (_, fraction) => String(fraction ?? '.').padEnd(7, '0') + 'Z')
  return [timestamp ?? '', row.id]
}

function compareArchiveRows(left: (typeof archive)[number], right: (typeof archive)[number]) {
  const [leftTime, leftId] = fixtureSortKey(left)
  const [rightTime, rightId] = fixtureSortKey(right)
  return leftTime.localeCompare(rightTime) || leftId.localeCompare(rightId)
}

function matchingRows(url: URL) {
  let matches = [...rows]
  const filter = url.searchParams.get('or')
  if (filter) {
    const dated = filter.match(/^\(archived_at\.(lt|gt)\."([^"]+)",and\(archived_at\.eq\."([^"]+)",id\.(lt|gt)\.([a-f\d-]+)\)(,archived_at\.is\.null)?\)$/)
    const beforeNull = filter.match(/^\(archived_at\.not\.is\.null,and\(archived_at\.is\.null,id\.gt\.([a-f\d-]+)\)\)$/)
    if (dated) {
      const [, direction, timestamp, sameTimestamp, idDirection, id, includeNull] = dated
      expect(timestamp).toBe(sameTimestamp)
      expect(direction).toBe(idDirection)
      expect(Boolean(includeNull)).toBe(direction === 'lt')
      const pivot = { ...archive[0], id, archived_at: timestamp }
      matches = matches.filter(row => direction === 'lt'
        ? compareArchiveRows(row, pivot) < 0
        : compareArchiveRows(row, pivot) > 0)
    } else if (beforeNull) {
      matches = matches.filter(row => row.archived_at !== null || row.id > beforeNull[1])
    } else {
      throw new Error('Unexpected archive cursor query')
    }
  }
  const nullFilter = url.searchParams.get('archived_at')
  if (nullFilter) {
    expect(nullFilter).toBe('is.null')
    const idFilter = url.searchParams.get('id')
    expect(idFilter).toMatch(/^lt\.[a-f\d-]+$/)
    matches = matches.filter(row => row.archived_at === null && row.id < idFilter!.slice(3))
  }
  const order = url.searchParams.get('order')
  if (order === 'archived_at.desc.nullslast,id.desc') return matches.sort((a, b) => compareArchiveRows(b, a))
  if (order === 'archived_at.asc.nullsfirst,id.asc') return matches.sort(compareArchiveRows)
  expect(order).toBeNull()
  return matches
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
      return Response.json(matchingRows(url).slice(start, start + limit))
    }
    if (url.pathname === '/rest/v1/companies' && method === 'GET') return Response.json([company])
    throw new Error('Unexpected request beyond the archive-only read')
  })
})

it('shows the full total, a bounded first page and a stable tie breaker', async () => {
  const html = await renderPage()
  expect(html).toContain('>501</div>')
  expect(followLink(html, 'after').after).toBe(`2026-10-31T12:00:00Z|${customerId(402)}`)
  expect(html).toContain('Sida 1 av 6')
  expect(html).toContain('Arkivkund 501')
  expect(html).not.toContain('Arkivkund 401')
  const [count, list] = customerRequests()
  expect(count.init?.method).toBe('HEAD')
  expect(list.url.searchParams.get('order')).toBe('archived_at.desc.nullslast,id.desc')
  expect(list.url.searchParams.get('limit')).toBe('101')
})

it('reaches the 501st row and stops offering pages after the end', async () => {
  const html = await renderPage({ page: '6' })
  expect(html).toContain(`href="/admin/customers/${customerId(1)}"`)
  expect(followLink(html, 'before').before).toBe(`2026-10-31T12:00:00Z|${customerId(1)}`)
  expect(html).toContain('Sida 6 av 6')
  expect(html).not.toContain('Nästa sida')
  expect(customerRequests()[1].url.searchParams.get('offset')).toBe('500')
})

it('clamps an obsolete page request to the latest available last page', async () => {
  const html = await renderPage({ page: '999999999' })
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
  await expect(renderPage({ page: '6' })).rejects.toThrow('platform_access_denied')
  expect(backend.fetch).not.toHaveBeenCalled()
})


it.each(['new archive', 'restored archive'])('keeps the second page continuous after a %s', async (change) => {
  rows = archive.slice(-201)
  const first = await renderPage()
  expect(first).toContain(`href="/admin/customers/${customerId(102)}"`)
  const cursor = followLink(first, 'after')
  rows = change === 'new archive'
    ? [{ ...archive[0], id: customerId(202), archived_at: '2026-11-01T00:00:00Z' }, ...rows]
    : rows.slice(1)
  const second = await renderPage(cursor)
  expect(second).toContain(`href="/admin/customers/${customerId(101)}"`)
  expect(second).not.toContain(`href="/admin/customers/${customerId(102)}"`)
  expect(second).not.toContain('Sida 2 av')
  const back = await renderPage(followLink(second, 'before'))
  expect(back).toContain(`href="/admin/customers/${customerId(102)}"`)
  expect(back).not.toContain(`href="/admin/customers/${customerId(101)}"`)
})

it('uses strict timestamp precision and includes legacy undated rows in both directions', async () => {
  rows = archive.slice(-201).map(row => ({
    ...row,
    archived_at: row.id >= customerId(102)
      ? '2026-10-31T12:00:00.000002Z'
      : row.id === customerId(101) ? '2026-10-31T12:00:00.000001Z' : null,
  }))
  const first = await renderPage()
  expect(followLink(first, 'after').after).toBe(`2026-10-31T12:00:00.000002Z|${customerId(102)}`)
  const second = await renderPage(followLink(first, 'after'))
  expect(second).toContain(`href="/admin/customers/${customerId(101)}"`)
  expect(second).toContain(`href="/admin/customers/${customerId(2)}"`)
  expect(followLink(second, 'after').after).toBe(`null|${customerId(2)}`)
  const last = await renderPage(followLink(second, 'after'))
  expect(last).toContain(`href="/admin/customers/${customerId(1)}"`)
  expect(last).not.toContain('Nästa sida')
  const back = await renderPage(followLink(last, 'before'))
  expect(back).toContain(`href="/admin/customers/${customerId(101)}"`)
  expect(back).toContain(`href="/admin/customers/${customerId(2)}"`)
  expect(back).not.toContain(`href="/admin/customers/${customerId(102)}"`)
  expect(back).not.toContain(`href="/admin/customers/${customerId(1)}"`)
})

it('falls back to the first page on invalid, repeated or conflicting cursor parameters', async () => {
  const valid = `2026-10-31T12:00:00Z|${customerId(201)}`
  const invalidParams: Record<string, string | string[]>[] = [
    { after: 'null|invalid-id' },
    { after: `2026-02-31T12:00:00Z|${customerId(201)}` },
    { after: [valid, valid] },
    { after: valid, before: valid },
  ]
  for (const params of invalidParams) {
    const before = customerRequests().length
    const html = await renderPage(params)
    expect(html).toContain(`href="/admin/customers/${customerId(501)}"`)
    const [, list] = customerRequests().slice(before)
    expect(list.url.searchParams.get('or')).toBeNull()
    expect(list.url.searchParams.get('offset')).toBe('0')
  }
})

it('links back to the beginning when a formerly valid trailing page becomes empty', async () => {
  rows = archive.slice(-101)
  const first = await renderPage()
  rows = rows.slice(0, -1)
  const empty = await renderPage(followLink(first, 'after'))
  expect(empty).toContain('Inga arkivposter på den här sidan.')
  expect(empty).toContain(`href="${pagePath}"`)
  expect(empty).not.toContain('Sida 2 av')
})


it('hides the previous link if all newer archive rows disappeared', async () => {
  rows = archive.slice(-101)
  const first = await renderPage()
  const lastRow = rows[100]
  rows = [lastRow]
  const last = await renderPage(followLink(first, 'after'))
  expect(last).toContain(`href="/admin/customers/${lastRow.id}"`)
  expect(last).not.toContain('Föregående sida')
  expect(last).not.toContain('Nästa sida')
})
