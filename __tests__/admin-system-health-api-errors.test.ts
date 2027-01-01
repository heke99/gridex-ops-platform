// API-187: bounded API error counts in system health
import type { getOpsHealth } from '@/lib/ops/health'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type HealthSnapshot = Awaited<ReturnType<typeof getOpsHealth>>
type ApiRequestRow = { company: string; status: number | null; time: string }
const windowStart = '2026-11-18T12:00:00.000Z'
const windowEnd = '2026-11-19T12:00:00.000Z'
const company = 'synthetic-company'

const io = vi.hoisted(() => ({
  health: vi.fn<() => Promise<HealthSnapshot>>(),
  platform: true,
  apiRequests: [] as ApiRequestRow[],
  apiReads: [] as URLSearchParams[],
  failedRange: null as string | null,
  missingCountRange: null as string | null,
}))

vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({
  isPlatformAdminContext: () => io.platform,
  requirePlatformAdminAccess: async () => { if (!io.platform) throw new Error('Forbidden') },
  requireAdminPageAccess: async () => ({ email: 'operator@example.invalid' }),
}))
vi.mock('@/lib/tenant/adminScope', () => ({
  resolveAdminTenantReadScope: async () => ({ companyId: io.platform ? null : 'synthetic-company', companyName: 'Testbolag' }),
}))
vi.mock('@/lib/ops/reconciliation', () => ({
  runProductionConsistencyChecks: async () => ({ checks: [], criticalCount: 0, warningCount: 0 }),
}))
vi.mock('@/lib/ops/health', () => ({ getOpsHealth: io.health }))
vi.mock('@/app/admin/system-health/actions', () => ({ requeueUncertainEmailAction: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('https://synthetic.example.test', 'fixture-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: readFixture },
  }) }
})

async function readFixture(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : String(input))
  expect(url.origin).toBe('https://synthetic.example.test')
  if (!url.pathname.endsWith('/integration_api_requests')) {
    return init?.method === 'HEAD'
      ? new Response(null, { headers: { 'content-range': '*/0' } })
      : Response.json([])
  }
  expect(init?.method).toBe('HEAD')
  expect(new Headers(init?.headers).get('prefer')).toBe('count=exact')
  const query = url.searchParams
  io.apiReads.push(query)
  const statuses = query.getAll('status_code')
  const lowerStatus = statuses.find((filter) => filter.startsWith('gte.'))
  if (lowerStatus && lowerStatus === io.failedRange) {
    return Response.json({ code: '42501', message: 'Synthetic private counter failure' }, { status: 403 })
  }
  if (lowerStatus && lowerStatus === io.missingCountRange) return new Response(null)

  const companyFilter = query.get('company_id')
  const count = io.apiRequests.filter((row) => {
    if (companyFilter && companyFilter !== `eq.${row.company}`) return false
    for (const filter of statuses) {
      if (filter.startsWith('gte.') && (row.status === null || row.status < Number(filter.slice(4)))) return false
      if (filter.startsWith('lt.') && (row.status === null || row.status >= Number(filter.slice(3)))) return false
      if (filter.startsWith('in.(') && !filter.slice(4, -1).split(',').includes(String(row.status))) return false
    }
    for (const filter of query.getAll('created_at')) {
      if (filter.startsWith('gte.') && Date.parse(row.time) < Date.parse(filter.slice(4))) return false
      if (filter.startsWith('lt.') && Date.parse(row.time) >= Date.parse(filter.slice(3))) return false
    }
    return true
  }).length
  return new Response(null, { headers: { 'content-range': `*/${count}` } })
}

import SystemHealthPage from '@/app/admin/system-health/page'

beforeEach(() => {
  io.platform = true
  io.health.mockReset()
  io.apiRequests = []
  io.apiReads = []
  io.failedRange = null
  io.missingCountRange = null
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(windowEnd))
})

afterEach(() => vi.useRealTimers())

describe('bounded integration API error measurements', () => {
  beforeEach(() => {
    io.platform = false
    io.health.mockResolvedValue({ schemaReady: false, rows: [], checkVersion: null })
    io.apiRequests = [400, 418, 499, 500, 502, 503, 503, 599, 200, 301, 600, null].map((status) => ({
      company, status, time: windowStart,
    }))
    io.apiRequests.push(
      { company, status: 404, time: '2026-11-18T11:59:59.999Z' },
      { company, status: 500, time: windowEnd },
      { company: 'other-company', status: 429, time: windowStart },
      { company: 'other-company', status: 503, time: windowStart },
    )
  })

  async function renderCards() {
    const html = renderToStaticMarkup(await SystemHealthPage())
    const start = html.indexOf('<section')
    return html.slice(start, html.indexOf('</section>', start))
  }

  it('shows separate recent client and server totals within the selected company using one UTC window', async () => {
    const cards = await renderCards()
    expect(cards).toMatch(/Fel i anslutet system<\/div><div[^>]+>3<\/div>/)
    expect(cards).toMatch(/Fel på servern<\/div><div[^>]+>5<\/div>/)
    // Both API error cards use the 24h window; API-138 (cbb22e6c2) bounds the 429 card the same way.
    expect(cards).toContain('Senaste 24 timmarna · HTTP 4xx')
    expect(cards).toContain('Senaste 24 timmarna · HTTP 5xx')
    expect(cards.match(/Senaste 24 timmarna/g)).toHaveLength(3)
    expect(io.apiReads).toHaveLength(2)
    expect(io.apiReads.map((query) => query.getAll('status_code'))).toEqual(expect.arrayContaining([
      ['gte.400', 'lt.500'], ['gte.500', 'lt.600'],
    ]))
    for (const query of io.apiReads) {
      expect(query.get('company_id')).toBe(`eq.${company}`)
      expect(query.getAll('created_at')).toEqual([`gte.${windowStart}`, `lt.${windowEnd}`])
    }
  })

  it('keeps the authorized platform-wide totals within that same UTC window', async () => {
    io.platform = true
    const cards = await renderCards()
    expect(cards).toMatch(/Fel i anslutet system<\/div><div[^>]+>4<\/div>/)
    expect(cards).toMatch(/Fel på servern<\/div><div[^>]+>6<\/div>/)
    expect(io.apiReads.every((query) => !query.has('company_id'))).toBe(true)
  })

  it('shows verified zero values when the scoped window is empty', async () => {
    io.apiRequests = []
    const cards = await renderCards()
    expect(cards).toMatch(/Fel i anslutet system<\/div><div[^>]+>0<\/div>/)
    expect(cards).toMatch(/Fel på servern<\/div><div[^>]+>0<\/div>/)
  })

  it('shows a failed read and an unverified count as unavailable', async () => {
    io.failedRange = 'gte.400'
    io.missingCountRange = 'gte.500'
    const cards = await renderCards()
    expect(cards).toMatch(/Fel i anslutet system<\/div><div[^>]+>Otillgängligt<\/div>/)
    expect(cards).toMatch(/Fel på servern<\/div><div[^>]+>Otillgängligt<\/div>/)
    expect(cards).not.toContain('Synthetic private counter failure')
  })
})
