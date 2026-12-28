import { afterEach, beforeAll, expect, it, vi } from 'vitest'

const origin = 'https://ops.invalid'
const report = '/admin/billing/production/manadsrapport'
const payouts = '/admin/billing/production/utbetalningar'
const monthLink = report + '?manad=2026-11'

// Run the actual crawler against an in-memory page. No browser, login or network.
type Crawl = (fixtures: unknown, info: unknown) => Promise<void>
const register = vi.hoisted(() => Object.assign(vi.fn<(name: string, run: Crawl) => void>(), {
  setTimeout: vi.fn(), skip: vi.fn(),
}))
vi.mock('@playwright/test', () => ({ test: register, expect }))

beforeAll(async () => {
  vi.stubEnv('GRIDEX_E2E_BROWSER_BASE_URL', origin)
  vi.stubEnv('GRIDEX_E2E_BROWSER_EMAIL', 'fake@example.invalid')
  vi.stubEnv('GRIDEX_E2E_BROWSER_PASSWORD', 'synthetic')
  vi.stubEnv('GRIDEX_E2E_CRAWLER_MAX_PAGES', '10')
  try { await import('../e2e/browser/zero-admin-crawler.spec.mjs') } finally { vi.unstubAllEnvs() }
})
afterEach(() => vi.restoreAllMocks())

function crawl(links: string[], status = 200, headers = {}, pages = ['/admin/a?manad=x&tab=1', '/admin/b', '/admin/c']) {
  let current = origin
  const goto = vi.fn(async (url: string) => {
    current = new URL(url, origin).href
    return { status: () => current === origin + report ? 400 : 200 }
  })
  const head = vi.fn(async (url: string) => {
    if (!status) throw new Error('synthetic private detail')
    const month = new URL(url).searchParams.get('manad')
    const filename = month ? `produktion-${month}.csv` : 'utbetalningar-produktion.csv'
    return {
      status: () => status, url: () => url, dispose: vi.fn(),
      headers: () => ({
        'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${filename}"`,
        'cache-control': 'private, no-store', ...headers,
      }),
    }
  })
  const page = {
    goto, url: () => current, request: { head }, on: vi.fn(), waitForURL: vi.fn(), waitForTimeout: vi.fn(),
    getByLabel: () => ({ fill: vi.fn() }), getByRole: () => ({ click: vi.fn() }), title: async () => 'OK',
    locator: (selector: string) => ({
      innerText: async () => '', evaluateAll: async () => selector === 'a[href]' ? [...pages, ...links] : [],
    }),
  }
  const attach = vi.fn()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  const run = register.mock.calls[0][1]({ page }, { attach })
  return { run, head, goto, evidence: () => JSON.parse(attach.mock.calls[0][1].body.toString()) }
}

it('checks only linked same-origin CSVs once per month, without navigating to them', async () => {
  const { run, head, goto, evidence } = crawl([
    monthLink + '&ignored=1#fragment', monthLink, report + '?manad=2200-12', report + '?manad=2000-01',
    payouts, 'https://other.invalid' + monthLink, '/admin/export',
  ])
  await run
  expect(head.mock.calls.map(([url]) => url)).toEqual([
    monthLink, report + '?manad=2200-12', report + '?manad=2000-01', payouts,
  ].map(path => origin + path))
  expect(head).toHaveBeenCalledWith(origin + monthLink, expect.objectContaining({ maxRedirects: 0 }))
  expect(goto.mock.calls.map(([url]) => url)).toEqual([
    '/login', origin + '/dashboard', origin + '/admin/a?tab=1', origin + '/admin/b', origin + '/admin/c',
  ])
  expect(evidence().pages_visited).toBe(4)
  expect(evidence().downloads).toHaveLength(4)
})

it.each(['', '?manad=', '?manad=2026-11&manad=2026-11', '?manad=1999-12', '?manad=2201-01', '?manad=2026-13', '?manad=2026-1'])(
  'fails an invalid report link locally (%s)', async query => {
    const { run, head, evidence } = crawl([report + query])
    await expect(run).rejects.toThrow(/broken routes/)
    expect(head).not.toHaveBeenCalled()
    expect(evidence().failures).toContainEqual(expect.objectContaining({ kind: 'invalid_report_month' }))
  },
)

it.each([
  [302, {}], [403, {}], [400, {}], [409, {}], [500, {}], [204, {}],
  [200, { 'content-type': 'text/html' }], [200, { 'content-type': 'text/csvx' }],
  [200, { 'content-disposition': 'inline; filename="produktion-2026-11.csv"' }],
  [200, { 'content-disposition': 'attachment; filename="produktion-2026-12.csv"' }],
  [200, { 'cache-control': 'private, x-no-store' }],
] as const)('rejects invalid CSV responses (%i, %o)', async (status, headers) => {
  const { run, head } = crawl([monthLink], status, headers)
  await expect(run).rejects.toThrow(/broken routes/)
  expect(head).toHaveBeenCalledExactlyOnceWith(origin + monthLink, expect.objectContaining({ maxRedirects: 0 }))
})

it('rejects a failed payout link and checks no unlinked report', async () => {
  const { run, head } = crawl([payouts], 200, { 'content-disposition': 'attachment; filename="other.csv"' })
  await expect(run).rejects.toThrow(/broken routes/)
  expect(head).toHaveBeenCalledExactlyOnceWith(origin + payouts, expect.objectContaining({ maxRedirects: 0 }))
})

it('does not count downloads towards the minimum page coverage', async () => {
  await expect(crawl([payouts, monthLink], 200, {}, ['/admin/a', '/admin/b']).run).rejects.toThrow(/cover more/)
})

it('fails closed without recording the request error text', async () => {
  const { run, evidence } = crawl([payouts], 0)
  await expect(run).rejects.toThrow(/broken routes/)
  expect(evidence().failures).toEqual([{ url: origin + payouts, kind: 'download_request_failed' }])
  expect(JSON.stringify(evidence())).not.toContain('synthetic private detail')
  expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toContain('synthetic private detail')
})
