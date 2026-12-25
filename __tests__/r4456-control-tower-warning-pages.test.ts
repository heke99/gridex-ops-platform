// r4456: 11.5
// Riktiga frågor och serverrendering. Lokala exempel i PGlite ersätter driftdata.
// PostgREST-bryggan räknar hela urvalet före sidindelningen. Behörighetskontrollen ersätts lokalt.
import { PGlite } from '@electric-sql/pglite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { postgrestBridgeFetch } from './helpers/twoTenantNativeSql'

const io = vi.hoisted(() => ({ send: null as unknown as typeof fetch, companyId: '', missingCount: false, unavailable: false, guard: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('https://synthetic.example.test', 'synthetic-key', {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: (...args) => io.send(...args) },
  }) }
})
vi.mock('@/lib/ediel/db', () => ({ listCanonicalAckConflictEvents: async () => [], listCanonicalDuplicateBlockEvents: async () => [] }))
vi.mock('@/lib/ediel/operations/unattributedNotices', () => ({ countUnattributedItems: async () => 0 }))
vi.mock('@/lib/ediel/operations/engineStatus', () => ({ getEdielOperationsEngineStatus: () => ({ checks: [] }) }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: io.guard, requireAdminPageKeyAccess: async () => ({ userId: 'operator' }) }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: async () => ({ companyId: io.companyId, isPlatformAdmin: true }) }))
vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: async () => ({}), listPlatformCompanies: async () => [] }))

import Page from '@/app/admin/ediel/control-tower/page'
import { buildEdielControlTowerOperationsSummary } from '@/lib/ediel/operations/controlTower'

const tenants = ['Alfa', 'Beta', 'Gridex El'].map((name, i) => ({ name, companyId: `61000000-0000-4000-8000-00000000000${i}`, total: [17, 8, 9][i] }))
const [alfa, beta] = tenants
const eventId = (name: string, n: number) => name + '-' + String(n).padStart(2, '0')
const db = new PGlite()

beforeAll(async () => {
  vi.stubGlobal('React', React)
  await db.exec(`create table public.ediel_message_events(id text, company_id uuid, ediel_message_id text,
      event_type text, event_status text, message text, created_at timestamptz);
    create table public.ediel_messages(id text, company_id uuid, status text, environment text,
      message_family text, message_code text, direction text, failure_reason text,
      interchange_reference text, transaction_reference text, created_at timestamptz)`)
  for (const t of tenants) {
    // Samma tider på sidorna, motsatt insättningsordning på händelser och önskad visningsordning.
    for (let n = 1; n <= t.total + 2; n++) {
      const id = eventId(t.name, n)
      const environment = n % 2 ? 'test' : 'production'
      const status = n > t.total ? (n === t.total + 1 ? 'info' : 'success') : n % 3 ? 'warning' : 'error'
      await db.query(`insert into public.ediel_messages(id, company_id, status, environment, failure_reason, created_at)
        values ($1,$2,$3,$4,$5,'2026-01-02')`, ['m-' + id, t.companyId, n <= 10 ? 'failed' : 'received', environment, 'Meddelande ' + id])
      await db.query(`insert into public.ediel_message_events values ($1,$2,$3,'manual_note',$4,$5,$6)`,
        [id, t.companyId, 'm-' + id, status, 'Händelse ' + id + ' ' + environment, n === 1 ? '2026-01-01' : '2026-01-02'])
    }
  }

  const read = postgrestBridgeFetch(() => db)
  io.send = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const events = url.pathname.endsWith('/ediel_message_events')
    const messages = url.pathname.endsWith('/ediel_messages') && url.searchParams.get('status') === 'eq.failed'
    if (!events && !messages) return Response.json([], { headers: { 'content-range': '*/0' } })
    if (events && io.unavailable) return Response.json({ message: 'unavailable' }, { status: 400 })
    const response = await read(url, init)
    if (!response.ok || (events && io.missingCount) || !new Headers(init?.headers).get('prefer')?.includes('count=exact')) return response
    const start = Number(url.searchParams.get('offset') ?? '0')
    url.searchParams.delete('offset')
    url.searchParams.delete('limit')
    url.searchParams.set('select', 'id')
    const total = (await (await read(url)).json()).length
    if (start > 0 && start >= total) return Response.json({ code: 'PGRST103' }, { status: 416 })
    const rows = init?.method === 'HEAD' ? [] : await response.json()
    const range = rows.length > 0 ? start + '-' + (start + rows.length - 1) : '*'
    return Response.json(rows, { headers: { 'content-range': range + '/' + total } })
  }
}, 30_000)

beforeEach(() => {
  Object.assign(io, { companyId: alfa.companyId, missingCount: false, unavailable: false })
  io.guard.mockClear()
})
afterAll(async () => { vi.unstubAllGlobals(); await db.close() })

const render = async (params: Record<string, string | string[]> = {}) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve(params) }))
const section = (html: string, name = 'varningar') => {
  expect(html).toContain('id="' + name + '"')
  return html.split('id="' + name + '"')[1].split('</section>')[0]
}

for (const t of tenants) {
  it(`${t.name} – samtliga varningar och fel kan bläddras fram exakt en gång, också den äldsta`, async () => {
    const seen: string[] = []
    for (let page = 1; page <= Math.ceil(t.total / 8); page++) {
      const summary = await buildEdielControlTowerOperationsSummary({ companyId: t.companyId, scope: 'tenant', warningPage: page })
      const events = summary.incidents.filter(row => row.description.startsWith('Händelse '))
      expect(events).toHaveLength(Math.min(8, t.total - 8 * (page - 1)))
      expect(summary.warnings).toMatchObject({ page, total: t.total, hasMore: page * 8 < t.total, incomplete: false, items: events })
      seen.push(...events.map(event => event.id))
    }
    expect(seen).toEqual(Array.from({ length: t.total }, (_, n) => eventId(t.name, t.total - n)))
  })
}

it('plattformens totala antal avser händelser, även när meddelandena har misslyckats', async () => {
  const summary = await buildEdielControlTowerOperationsSummary({ companyId: null, scope: 'platform', warningPage: 5 })
  expect(summary.warnings).toMatchObject({ page: 5, total: 34, hasMore: false })
  expect(summary.warnings.items).toHaveLength(2)
})

it('visar antalet och behåller den andra listans sida och rapportstartsidan i länkarna', async () => {
  const first = section(await render())
  expect(first).toContain('aria-label="Sidor för varningar och fel"')
  expect(first).toContain('aria-current="page"')
  expect(io.guard).toHaveBeenCalledOnce()
  expect(first).toContain('Varningar och fel (17)')
  expect(first).toContain('warningPage=2#varningar')
  expect(first).not.toContain('Föregående sida')
  expect(first).not.toContain('Alfa-01')
  expect(first).not.toContain('Beta')
  expect(first).not.toContain('Gridex El')
  const last = await render({ warningPage: '3', failedPage: '2', reportStartPage: '2' })
  const warnings = section(last)
  expect(warnings).toContain('Händelse Alfa-01 test')
  expect(warnings).toContain('/admin/ediel/messages/m-Alfa-01')
  expect(warnings).toContain('Sida 3')
  expect(warnings).not.toContain('Nästa sida')
  for (const param of ['warningPage=2', 'failedPage=2', 'reportStartPage=2']) expect(warnings).toContain(param)
  const failed = section(last, 'misslyckade-meddelanden')
  expect(failed).toContain('Misslyckade meddelanden (10)')
  expect(failed).toContain('Meddelande Alfa-01')
  expect(failed).not.toContain('Nästa sida')
  expect(failed).toContain('warningPage=3')
  expect(failed).toContain('failedPage=1')
})

it('åtta händelser kräver ingen sida till och felaktiga sidnummer använder första sidan', async () => {
  io.companyId = beta.companyId
  for (const warningPage of ['0', 'abc', ['2','3'], '-1', '99999999999', '2']) {
    const warnings = section(await render({ warningPage }))
    expect(warnings).toContain('Varningar och fel (8)')
    expect(warnings).toContain('Händelse Beta-08 production')
    expect(warnings).not.toContain('Nästa sida')
  }
})

it('saknat antal eller fel vid läsning ska synas och aldrig tolkas som noll varningar', async () => {
  for (const flag of ['missingCount', 'unavailable'] as const) {
    io[flag] = true
    const warnings = section(await render())
    expect(warnings).toContain('role="status"')
    expect(warnings).not.toContain('Varningar och fel (0)')
    expect(warnings).not.toContain('Inga händelser hittades')
    io[flag] = false
  }
})

it('saknat bolag ger ingen gemensam kö för en bolagsanvändare', async () => {
  await expect(buildEdielControlTowerOperationsSummary({ companyId: null, scope: 'tenant' })).rejects.toThrow()
})

it('ett verifierat tomt urval visar noll och ger ingen länk till nästa sida', async () => {
  io.companyId = '61000000-0000-4000-8000-000000000099'
  const warnings = section(await render())
  expect(warnings).toContain('Varningar och fel (0)')
  expect(warnings).toContain('Inga händelser hittades')
  expect(warnings).not.toContain('Nästa sida')
})

it('sidnummer ger ingen åtkomst utan plattformsbehörighet', async () => {
  io.guard.mockRejectedValueOnce(new Error('platform_required'))
  await expect(render({ warningPage: '2' })).rejects.toThrow('platform_required')
})
