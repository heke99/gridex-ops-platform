import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ zones: [] as Row[], requests: [] as Row[], failStatus: '' }))
vi.mock('server-only', () => ({}))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: 'bolag', companyName: 'Prov' }) }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: async () => ({ userId: 'u', email: null, companyId: 'bolag' }),
  requireAdminPageAccess: async () => ({ userId: 'u', email: null, companyId: 'bolag', isPlatformAdmin: false }),
}))
vi.mock('@/lib/analytics/db', () => ({
  listAnalyticsFilterOptions: async () => ({ biddingZones: [], gridOwners: [], meteringMethods: [], statuses: [] }),
  getForecastView: async () => ({ biddingZones: io.zones, gridOwners: [], runId: 'k', sourceCreatedAt: null }),
}))
vi.mock('@/app/admin/ediel/energy-sharing/actions', () => ({ registerEnergySharingCaseAction: 'x', setEnergySharingStartAction: 'x', transitionEnergySharingCaseAction: 'x' }))
vi.mock('@/app/admin/ediel/energy-sharing/PointTests', () => ({ PointTests: () => null }))
vi.mock('@/app/admin/ediel/energy-sharing/PairReview', () => ({ PairReview: () => null }))
vi.mock('@/app/admin/ediel/energy-sharing/ServiceLinks', () => ({ ServiceLinks: () => null }))
vi.mock('@/app/admin/ediel/energy-sharing/PointRegistration', () => ({ PointRegistration: () => null }))
vi.mock('@/app/admin/ediel/energy-sharing/SModeActivationForm', () => ({ SModeActivationForm: () => null }))
vi.mock('@/app/admin/ediel/energy-sharing/SModeInboundList', () => ({ SModeInboundList: () => null }))
vi.mock('@/app/admin/ediel/energy-sharing/SModeRequestList', () => ({
  SModeRequestList: ({ requests, failed }: { requests: Row[]; failed: boolean }) =>
    React.createElement('div', null, `fel:${failed} antal:${requests.length} klara:${requests.filter(row => row.status === 'ready').map(row => row.id).join(',')}`),
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  rpc: async () => ({ data: null, error: null }),
  from(table: string) {
    const filters: Array<(row: Row) => boolean> = []
    let statuses: unknown[] = []
    let order = ''
    let cap = Infinity
    const query = {
      select: () => query, is: () => query,
      eq(column: string, value: unknown) { filters.push(row => row[column] === value); if (column === 'status') statuses = [value]; return query },
      in(column: string, values: unknown[]) { filters.push(row => values.includes(row[column])); if (column === 'status') statuses = values; return query },
      order(column: string) { order = column; return query },
      limit(value: number) { cap = value; return query },
      then(resolve: (value: unknown) => unknown) {
        if (table !== 'ediel_energy_sharing_s_requests') return Promise.resolve({ data: [], error: null }).then(resolve)
        if (statuses.includes(io.failStatus)) return Promise.resolve({ data: null, error: { message: 'läsfel' } }).then(resolve)
        const data = io.requests.filter(row => filters.every(filter => filter(row)))
          .sort((a, b) => String(a[order]).localeCompare(String(b[order]))).slice(0, cap)
        return Promise.resolve({ data, error: null }).then(resolve)
      },
    }
    return query
  },
}) }))

import ForecastPage from '@/app/admin/analytics/forecast/page'
import EnergySharingPage from '@/app/admin/ediel/energy-sharing/page'

const zone = (biddingZoneCode: string, confidenceScore: number, forecastCount: number) => ({
  biddingZoneCode, confidenceScore, forecastCount, forecastKwh: 1, actualKwh: 0, diffPercent: null, missingDataCount: 0,
})
const request = (id: string, status: string, minute: number, company = 'bolag') => ({
  id, status, company_id: company, case_id: 'a', request_points: [], prepared_at: new Date(Date.UTC(2027, 3, 1, 0, minute)).toISOString(),
})
const forecast = async () => renderToStaticMarkup(await ForecastPage({ searchParams: Promise.resolve({ month: '2026-10' }) })).replace(/<[^>]+>/g, ' ')
const sharing = async () => renderToStaticMarkup(await EnergySharingPage({ searchParams: Promise.resolve({}) }))

beforeEach(() => { io.zones = []; io.requests = []; io.failStatus = ''; vi.stubGlobal('React', React) })

describe('PROD-331 snittsäkerhet', () => {
  it('väger varje prognos lika när elområdena har olika många', async () => {
    io.zones = [zone('SE1', 50, 1), zone('SE3', 90, 99)]
    const text = await forecast()
    expect(text).toMatch(/Säkerhet\s+90 %/)
    expect(text).not.toContain('70 %')
  })
  it('ger samma snitt som tidigare när områdena är lika stora', async () => {
    io.zones = [zone('SE1', 50, 4), zone('SE3', 90, 4)]
    expect(await forecast()).toMatch(/Säkerhet\s+70 %/)
  })
})

describe('OPS-169 klara begäranden', () => {
  it('syns fast 250 äldre är spärrade, men inte ett annat bolags', async () => {
    io.requests = [...Array.from({ length: 250 }, (_, index) => request(`h${index}`, 'held', index)), request('klar', 'ready', 900), request('annan', 'ready', 1, 'annat')]
    expect(await sharing()).toContain('fel:false antal:201 klara:klar')
  })
  it('visar båda slagen när de är få', async () => {
    io.requests = [request('h', 'held', 1), request('klar', 'ready', 2)]
    expect(await sharing()).toContain('antal:2 klara:klar')
  })
  it.each(['ready', 'held'])('säger ifrån när läsningen av %s misslyckas', async status => {
    io.failStatus = status
    expect(await sharing()).toContain('fel:true')
  })
})
