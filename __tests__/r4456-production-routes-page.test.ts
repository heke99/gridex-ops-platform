// r4456: TR.11, TR.12
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const COMPANY = '10000000-0000-4000-8000-000000000001'
const io = vi.hoisted(() => ({ admin: true, failLog: false, logs: [] as Record<string, unknown>[], open: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`) }, unstable_rethrow: () => undefined }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => { if (!io.admin) throw new Error('action denied'); return { userId: 'synthetic-admin' } } }))
vi.mock('@/lib/ediel/productionRouteOpening', () => ({ openCompanyProductionRoutes: io.open }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => ({ insert: async (row: Record<string, unknown>) => { io.logs.push(row); return { error: io.failLog ? { code: 'XX000' } : null } } }) } }))

import { openCompanyProductionRoutesAction } from '@/app/admin/ediel/route-readiness/actions'
import { ProductionRoutes } from '@/app/admin/ediel/route-readiness/ProductionRoutes'

const press = async (companyId = COMPANY) => {
  const form = new FormData(); form.set('companyId', companyId)
  return openCompanyProductionRoutesAction(form).then(() => '', (error: Error) => error.message)
}
const REPLIES = { opened: [] as string[], closed: [] as unknown[], remaining: 0, problem: null as string | null }
const outcome = (opened: boolean[], remaining = 0, replies: object = {}) => ({ remaining, testSystem: { opened: [] as string[], problems: [] as string[] }, replies: { ...REPLIES, ...replies }, results: opened.map((value, index) => ({ routeProfileId: `route-${index}`, opened: value, reasons: [] })) })
beforeEach(() => { Object.assign(io, { admin: true, failLog: false, logs: [] }); io.open.mockReset() })

it('tries the chosen company only, logs it and tells the result', async () => {
  io.open.mockResolvedValue(outcome([true, true])); expect(await press()).toContain('status=ok&code=production_routes_opened')
  expect(io.open).toHaveBeenCalledWith({ companyId: COMPANY, actorUserId: 'synthetic-admin' })
  expect(io.logs).toMatchObject([{ entity_type: 'companies', entity_id: COMPANY, actor_user_id: 'synthetic-admin', metadata: { opened: ['route-0', 'route-1'], closed: 0, remaining: 0 } }])
  io.open.mockResolvedValue(outcome([true, false])); expect(await press()).toContain('code=production_routes_some_closed')
  io.open.mockResolvedValue(outcome([true], 3)); expect(await press()).toContain('code=production_routes_remaining')
  io.open.mockResolvedValue(outcome([true], 0, { closed: [{}] })); expect(await press()).toContain('code=production_routes_some_closed')
  io.open.mockResolvedValue(outcome([true], 0, { problem: 'x' })); expect(await press()).toContain('code=production_routes_some_closed')
  io.open.mockResolvedValue(outcome([], 0, { opened: ['reply'], remaining: 2 })); expect(await press()).toContain('code=production_routes_remaining')
  io.open.mockResolvedValue({ ...outcome([true]), testSystem: { opened: ['prov'], problems: ['Hinder.'] } }); expect(await press()).toContain('code=production_routes_some_closed')
  expect(io.logs.at(-1)).toMatchObject({ metadata: { testSystemOpened: ['prov'], testSystemProblems: ['Hinder.'] } }); io.logs.pop()
  expect(io.logs.at(-1)).toMatchObject({ metadata: { repliesOpened: ['reply'], repliesClosed: 0, repliesRemaining: 2 } })
  io.open.mockRejectedValue(new Error('down')); vi.spyOn(console, 'error').mockImplementation(() => undefined); expect(await press()).toContain('code=production_routes_failed')
})
it('needs a platform administrator, a company and a log', async () => {
  io.admin = false; expect(await press()).toBe('action denied'); expect(io.open).not.toHaveBeenCalled()
  io.admin = true; expect(await press('')).toContain('missing_company'); expect(io.open).not.toHaveBeenCalled()
  io.failLog = true; io.open.mockResolvedValue(outcome([true])); expect(await press()).toContain('route_profile_approved_without_log')
})
it('shows each company with its routes, reasons and receivers without a certificate', () => {
  const html = renderToStaticMarkup(createElement(ProductionRoutes, { companies: [
    { companyId: COMPANY, name: 'Bolag A', replies: { open: 3, missing: 4, closed: 5, unclear: ['91109'], problems: ['Hinder.'], reasons: [{ text: 'Skäl', routes: 5 }] }, testSystemMissing: 1, closed: 2, quarantined: 1, reasons: [{ text: 'Orsak', routes: 1 }], withoutCertificate: [{ receiverEdielId: '91101', receiverName: 'Nät', families: ['PRODAT', 'UTILTS'], reason: 'Certifikatet är spärrat.' }] },
    { companyId: 'b', name: 'Bolag B', replies: { open: 0, missing: 0, closed: 0, unclear: [], problems: [], reasons: [] }, testSystemMissing: 0, closed: 0, quarantined: 0, reasons: [], withoutCertificate: [{ receiverEdielId: '91102', receiverName: null, families: ['PRODAT'], reason: 'Saknas.' }] },
  ] }))
  const [first, second] = [html.slice(0, html.indexOf('Bolag B')), html.slice(html.indexOf('Bolag B'))]
  for (const text of ['3 öppna · 5 stängda · 4 saknas', 'Sändningsvägar för kvittenser kan inte skapas: Hinder.', '5 sändningsvägar för kvittenser: Skäl', 'Svar till testsystemet 91100: sändningsväg saknas', 'oklar adress eller tillåter inte automatisk sändning för 91109', 'Bolag A', '2 stängda sändningsvägar', '1 avstängd anslutning för mätvärden', '1 anslutning för mätvärden · Orsak', 'Nät (91101) · avtalsärenden och mätvärden · Certifikatet är spärrat.', `value="${COMPANY}"`]) expect(first).toContain(text)
  expect(second).toContain('91102 · avtalsärenden · Saknas.'); expect(second).not.toContain('<form'); expect(second).not.toContain('91101')
  expect(renderToStaticMarkup(createElement(ProductionRoutes, { companies: [] }))).toBe('')
  expect(renderToStaticMarkup(createElement(ProductionRoutes, { companies: null }))).toContain('kunde inte läsas')
})
