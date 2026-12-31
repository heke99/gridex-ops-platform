// The white-label page and export share the platform and company selection.
// Keep the ADM-09 membership checks at the simulated session-client boundary.
import { NextRequest } from 'next/server'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PortfolioPage from '@/app/admin/whitelabel/portfolio/page'
import { GET } from '@/app/admin/whitelabel/portfolio/export/route'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  userId: '',
  memberships: {} as Record<string, string[]>,
  platformCompanies: {} as Record<string, string[]>,
  rpc: [] as Array<{ name: string; args: Row; prefer: string | null }>,
  portfolioTotals: {} as Record<string, number | null | undefined>,
  requireRead: vi.fn(),
  leftPlatform: false,
}))

vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageAccess: async (policy: unknown) => {
    io.requireRead(policy)
    return { email: 'portfolio@example.test' }
  },
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => {
    const { createClient } = await import('@supabase/supabase-js')
    return createClient('http://127.0.0.1:1', 'synthetic-portfolio-key', {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: async (input, init) => {
        const request = new Request(input, init)
        const name = new URL(request.url).pathname.split('/').at(-1)!
        const args = await request.json() as Row
        const prefer = request.headers.get('prefer')
        io.rpc.push({ name, args, prefer })
        if (name === 'gridex_list_readable_whitelabel_platforms') {
          return Response.json((io.memberships[io.userId] ?? []).map(id => ({ id, name: id })))
        }
        if (name === 'gridex_whitelabel_portfolio_overview') {
          const platform = String(args.p_white_label_platform_id)
          if (!(io.memberships[io.userId] ?? []).includes(platform)) {
            return Response.json({ code: '42501', message: 'whitelabel_platform_access_denied' }, { status: 403 })
          }
          const rows = (io.platformCompanies[platform] ?? []).map(companyId => ({
            company_id: companyId,
            company_name: companyId === companyA ? 'Solkraft' : 'Vindkraft',
            active_customers: companyId === companyA ? 11 : 23,
            poa_requested: companyId === companyA ? 7 : 1,
            poa_active: companyId === companyA ? 5 : 2,
            metering_requests_total: companyId === companyA ? 3 : 4,
            forecast_12m_kwh: companyId === companyA ? 12000 : 31000,
          }))
          const configuredTotal = io.portfolioTotals[platform]
          const total = configuredTotal === undefined ? rows.length : configuredTotal
          const headers = new Headers()
          if (total !== null) headers.set('content-range', `${rows.length ? `0-${rows.length - 1}` : '*'}/${total}`)
          return Response.json(rows, { headers })
        }
        if (io.leftPlatform && name.startsWith('gridex_customer_portfolio')) return Response.json({ code: '42501', message: 'Not allowed to read portfolio for this company' }, { status: 403 })
        if (name === 'gridex_customer_portfolio_summary') {
          return Response.json([{ month: '2026-11-01', active_customers: 11 }])
        }
        if (name === 'gridex_customer_portfolio_forecast') return Response.json([])
        throw new Error(`Unexpected synthetic RPC ${name}`)
      } },
    })
  },
}))

const platformA = '09000000-0000-4000-8000-0000000000a0'
const platformB = '09000000-0000-4000-8000-0000000000b0'
const companyA = '09000000-0000-4000-8000-00000000000a'
const companyB = '09000000-0000-4000-8000-00000000000b'
const userA = '09000000-0000-4000-8000-0000000000a1'
const userB = '09000000-0000-4000-8000-0000000000b1'

beforeEach(() => {
  io.userId = userA
  io.rpc = []
  io.portfolioTotals = {}
  io.requireRead.mockClear()
  io.memberships = { [userA]: [platformA], [userB]: [platformB] }
  io.platformCompanies = { [platformA]: [companyA], [platformB]: [companyB] }
})

const portfolioPath = 'https://ops.example.test/admin/whitelabel/portfolio/export'

function exportAs(userId: string, platform: string, company?: string) {
  io.userId = userId
  const query = new URLSearchParams({ platform, month: '2026-11' })
  if (company) query.set('company', company)
  return GET(new NextRequest(`${portfolioPath}?${query}`))
}

const portfolioReads = () => io.rpc.filter(call => call.name.startsWith('gridex_customer_portfolio_'))

describe('ADM-09 white-label portfolio export', () => {
  it('returns 404 to a platform B admin naming its own platform and a company of platform A', async () => {
    const response = await exportAs(userB, platformB, companyA)
    expect(await response.clone().json()).toEqual({ error: 'Bolaget tillhör inte plattformen.' })
    expect(response.status).toBe(404)
    expect(response.headers.get('content-disposition')).toBeNull()
    expect(portfolioReads()).toEqual([])
  })

  it('exports nothing to a platform B admin naming platform A and its company', async () => {
    const response = await exportAs(userB, platformA, companyA)
    expect(response.status).toBe(404)
    expect(response.headers.get('content-disposition')).toBeNull()
    expect(portfolioReads()).toEqual([])
  })

  it('exports the CSV of company A to a platform A admin (positive control)', async () => {
    const response = await exportAs(userA, platformA, companyA)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-disposition')).toContain(`kundportfolj-${companyA}-2026-11.csv`)
    expect(await response.text()).toContain('utfall;2026-11-01;11;')
    expect(portfolioReads().map(call => call.args.p_company_id)).toEqual([companyA, companyA])
    expect(portfolioReads()[0]?.args).toMatchObject({ p_from: '2025-12-01', p_to: '2026-11-01' })
  })
})

describe('White-label portfolio selection and CSV', () => {
  it('PROD-313: visar skapade och giltiga fullmakter i skilda kolumner för vald månad', async () => {
    const html = renderToStaticMarkup(await PortfolioPage({ searchParams: Promise.resolve({ platform: platformA, month: '2026-11' }) }))
    expect(html).toContain('Skapade fullmakter och skickade begäranden i månaden')
    const headings = [...html.matchAll(/<th\b[^>]*>([^<]*)<\/th>/g)].map(match => match[1])
    const cells = [...html.matchAll(/<td\b[^>]*>(.*?)<\/td>/g)].map(match => match[1])
    expect(cells[headings.indexOf('Skapade fullmakter')]).toBe('7')
    expect(cells[headings.indexOf('Giltiga fullmakter')]).toBe('5')
    expect(cells[headings.indexOf('Mätvärdesbegäran')]).toBe('3')
  })

  it('exports the same authorized company rows and totals as the visible overview', async () => {
    io.platformCompanies[platformA] = [companyA, companyB]
    const html = renderToStaticMarkup(await PortfolioPage({ searchParams: Promise.resolve({ platform: platformA, month: '2026-11' }) }))
    const response = await exportAs(userA, platformA)

    expect(html).toContain('Solkraft')
    expect(html).toContain('Vindkraft')
    expect(html).toContain('>34</p>')
    expect(html).toContain('43 MWh')
    expect(html).toContain('Exportera CSV')
    const exportQuery = html.match(/href="\/admin\/whitelabel\/portfolio\/export\?([^"]+)"/)?.[1]
    expect(Object.fromEntries(new URLSearchParams(exportQuery?.replaceAll('&amp;', '&')))).toEqual({ month: '2026-11', platform: platformA })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('content-disposition')).toContain(`kundportfolj-plattform-${platformA}-2026-11.csv`)
    const encodedCsv = new Uint8Array(await response.arrayBuffer())
    expect(Array.from(encodedCsv.subarray(0, 3))).toEqual([239, 187, 191])
    const rows = new TextDecoder().decode(encodedCsv).split('\n').map(line => line.split(';'))
    expect(rows.slice(1).map(row => [row[0], row[2], row[3], row[5], row[15]])).toEqual([
      ['bolag', platformA, companyA, '11', '12000'],
      ['bolag', platformA, companyB, '23', '31000'],
      ['plattform_total', platformA, '', '34', '43000'],
    ])
    expect(io.requireRead.mock.calls).toEqual([[{ anyOf: ['whitelabel.read'] }], [{ anyOf: ['whitelabel.read'] }]])
    expect(portfolioReads()).toEqual([])
  })

  it('PROD-310: explains why details are closed for a company that has left the platform', async () => {
    io.platformCompanies[platformA] = [companyA]
    io.leftPlatform = true
    try {
      const html = renderToStaticMarkup(await PortfolioPage({ searchParams: Promise.resolve({ platform: platformA, company: companyA, month: '2026-11' }) }))
      expect(html).toContain('Solkraft har lämnat plattformen')
      const response = await exportAs(userA, platformA, companyA)
      expect(response.status).toBe(404)
      expect(response.headers.get('content-disposition')).toBeNull()
    } finally { io.leftPlatform = false }
  })

  it('shows an explicit recovery for a saved company that no longer appears in the overview', async () => {
    io.platformCompanies[platformA] = []
    const html = renderToStaticMarkup(await PortfolioPage({ searchParams: Promise.resolve({ platform: platformA, company: companyA, month: '2026-11' }) }))
    const response = await exportAs(userA, platformA, companyA)

    expect(html).toContain('Det valda bolaget är inte tillgängligt på den valda plattformen.')
    expect(html).toContain('Visa alla bolag')
    expect(html).not.toContain('Exportera CSV')
    expect(response.status).toBe(404)
    expect(portfolioReads()).toEqual([])
  })

  it.each([1001, null])('withholds partial overview and CSV when the returned count is %s', async (total) => {
    io.platformCompanies[platformA] = Array.from({ length: 1000 }, (_, index) =>
      `10000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`,
    )
    io.portfolioTotals[platformA] = total

    const html = renderToStaticMarkup(await PortfolioPage({ searchParams: Promise.resolve({ platform: platformA, month: '2026-11' }) }))
    const response = await exportAs(userA, platformA)

    expect(html).toContain('Det gick inte att verifiera hela portföljen.')
    expect(html).not.toContain('Vindkraft')
    expect(html).not.toContain('Exportera CSV')
    expect(response.status).toBe(503)
    expect(response.headers.get('content-disposition')).toBeNull()
    expect(await response.json()).toEqual({ error: 'Det gick inte att verifiera hela portföljen.' })
    const reads = io.rpc.filter(call => call.name === 'gridex_whitelabel_portfolio_overview')
    expect(reads.map(call => call.prefer)).toEqual(['count=exact', 'count=exact'])
    expect(portfolioReads()).toEqual([])
  })

  it('keeps another authorized platform reachable when the default portfolio is partial', async () => {
    io.memberships[userA] = [platformA, platformB]
    io.portfolioTotals[platformA] = 2

    const html = renderToStaticMarkup(await PortfolioPage({ searchParams: Promise.resolve({ month: '2026-11' }) }))
    expect(html).toContain('Det gick inte att verifiera hela portföljen.')
    expect(html).not.toContain('Solkraft')
    expect(html).not.toContain('Exportera CSV')
    expect(html).toContain('Byt plattform')
    expect(html).toContain(`value="${platformB}"`)
    expect(html).toContain('name="month" value="2026-11"')

    const recovered = renderToStaticMarkup(await PortfolioPage({ searchParams: Promise.resolve({ platform: platformB, month: '2026-11' }) }))
    expect(recovered).toContain('Vindkraft')
    expect(recovered).toContain('Exportera CSV')
    const response = await exportAs(userA, platformB)
    expect(response.status).toBe(200)
    expect(await response.text()).toContain(`bolag;2026-11;${platformB};${companyB};Vindkraft;`)
  })

  it.each([1_000, 1_001, 10_000])('exports all %i returned companies when the exact total agrees', async (n) => {
    io.platformCompanies[platformA] = Array.from({ length: n }, (_, index) =>
      `10000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`,
    )
    const response = await exportAs(userA, platformA)

    expect(response.status).toBe(200)
    const rows = (await response.text()).split('\n')
    expect(rows.filter(row => row.startsWith('bolag;'))).toHaveLength(n)
    expect(rows).toHaveLength(n + 2)
    expect(rows.slice(1, -1).map(row => row.split(';')[3]).sort()).toEqual([...io.platformCompanies[platformA]].sort())
    const total = rows.at(-1)?.split(';')
    expect(total?.[5]).toBe(String(n * 23))
    expect(total?.[15]).toBe(String(n * 31_000))
    expect(rows.at(-1)).toContain('plattform_total;2026-11;')
  })

  it('rejects repeated months consistently in the view and export', async () => {
    const month = ['2026-10', '2026-11']
    const html = renderToStaticMarkup(await PortfolioPage({ searchParams: Promise.resolve({ platform: platformA, month }) }))
    const query = new URLSearchParams([['platform', platformA], ...month.map(value => ['month', value])])
    const response = await GET(new NextRequest(`${portfolioPath}?${query}`))

    expect(html).toContain('Månaden måste anges som ÅÅÅÅ-MM.')
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Månaden måste anges som ÅÅÅÅ-MM.' })
    expect(io.rpc).toEqual([])
  })
})
