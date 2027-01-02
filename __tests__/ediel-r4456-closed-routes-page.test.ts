// r4456: TR.11
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  admin: true, showRegistry: false, failRead: false, failLog: false,
  routes: [] as Record<string, unknown>[], logs: [] as Record<string, unknown>[], filters: [] as unknown[][],
  approve: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`) } }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: async () => { if (!io.admin) throw new Error('page denied'); return { userId: 'admin-1' } }, requirePlatformAdminActionAccess: async () => {
  if (!io.admin) throw new Error('action denied')
  return { userId: 'synthetic-admin' }
} }))
vi.mock('@/lib/ediel/routeProfileProductionReadiness', () => ({ approveRouteProfileForProduction: io.approve }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  const rows = io.showRegistry && table === 'gridex_route_readiness_v'
    ? [{actor_id:'aktör',actor_name:'Provnät',actor_role:'grid_owner',message_family:'PRODAT',
      readiness_status:'critical_missing_route',route_status:'unknown_internal_status',
      match_status:'matched',next_step:'raw_private_step'}]
    : io.showRegistry && table === 'platform_actor_contacts'
      ? [{actor_id:'aktör',contact_type:'switching',email:'kontakt@example.invalid'}]
      : table === 'companies' ? [{ id: 'company-a', name: 'Bolag A' }, { id: 'company-b', name: 'Bolag B' }] : table === 'ediel_route_profiles' ? io.routes : []
  const query: Record<string, unknown> = {
    insert: async (row: Record<string, unknown>) => { io.logs.push(row); return { error: io.failLog ? { code: 'PGRST204' } : null } },
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(io.failRead && table === 'ediel_route_profiles' ? { data: null, error: { code: 'XX000' } } : { data: rows, error: null }).then(resolve),
  }
  for (const name of ['select', 'eq', 'or', 'in', 'order', 'limit']) query[name] = (...args: unknown[]) => { io.filters.push([table, name, ...args]); return query }
  return query
} } }))

import Page from '@/app/admin/ediel/route-readiness/page'
import { approveRouteProfileProductionAction } from '@/app/admin/ediel/route-readiness/actions'

const routeId = '10000000-0000-4000-8000-000000000001'
const route = (id: string, company: string, message: string) => ({
  id, company_id: company, message_family: 'UTILTS', message_code: 'E66', receiver_ediel_id: '91100', updated_at: null,
  metadata: { production_readiness_blockers: [{ code: 'x', message }] },
})
const approve = async () => {
  const form = new FormData(); form.set('routeProfileId', routeId)
  return approveRouteProfileProductionAction(form).then(() => '', (error: Error) => error.message)
}
const page = async () => /<section(?:(?!<\/section>)[^])*Stängda sändningsvägar i drift[^]*?<\/section>/.exec(renderToStaticMarkup(await Page({})))?.[0] ?? null

beforeEach(() => {
  Object.assign(io, { admin: true, showRegistry: false, failRead: false, failLog: false, routes: [], logs: [], filters: [] })
  io.approve.mockReset().mockResolvedValue({ ready: true, blockers: [] })
})

it('shows each closed route with its own company and reason, and a button for that route', async () => {
  io.routes = [route(routeId, 'company-a', 'Orsak A'), route('10000000-0000-4000-8000-000000000002', 'company-b', 'Orsak B')]
  const [first, second] = (await page())!.split('<form').map((part, index, all) => part + (all[index + 1]?.split('</form>')[0] ?? ''))
  expect(first).toContain('Bolag A'); expect(first).toContain('Orsak A'); expect(first).toContain(`value="${routeId}"`)
  expect(first).not.toContain('Bolag B'); expect(second).toContain('Bolag B'); expect(second).toContain('Orsak B')
  expect(second).toContain('value="10000000-0000-4000-8000-000000000002"'); expect(second.slice(second.indexOf('</form>'))).not.toContain(routeId)
  expect(io.filters).toContainEqual(['ediel_route_profiles', 'eq', 'environment', 'production'])
  expect(io.filters).toContainEqual(['ediel_route_profiles', 'or', 'is_enabled.is.null,is_enabled.eq.true'])
  expect(io.filters).toContainEqual(['ediel_route_profiles', 'or', 'is_active.is.null,is_active.eq.true'])
  expect(io.filters).toContainEqual(['ediel_route_profiles', 'or', 'production_mode.eq.disabled,is_production_ready.eq.false'])
})
it('explains how to proceed only for dynamic wizard routes and preserves every blocker', async () => {
  const base = route(routeId, 'company-a', 'Kontrollera applikationsreferensen.')
  const dynamic = {
    ...base, receiver_ediel_id: null,
    metadata: { ...base.metadata, source: 'platform_go_live_route_wizard', receiverResolutionOwner: 'system', manualReceiverAllowed: false },
  }
  io.routes = [dynamic]
  const html = await page()
  expect(html).toContain('Systemet hämtar mottagaren från kundens nätägare')
  expect(html).toContain('Kontrollera applikationsreferensen.')
  expect(html).toContain('Godkänn sändningsvägen')
  io.routes = [{ ...dynamic, receiver_ediel_id: '91100' }, { ...base, id: 'b', receiver_ediel_id: null }]
  expect(await page()).not.toContain('Systemet hämtar mottagaren')
})
it('shows nothing without closed routes, and says so when they cannot be read', async () => {
  expect(await page()).toBeNull()
  io.failRead = true
  expect(await page()).toContain('kunde inte läsas')
})
it('shows the company id when the name is unknown, and that no reason was saved', async () => {
  io.routes = [{ ...route(routeId, 'company-x', ''), metadata: {} }]
  const html = await page()
  expect(html).toContain('Bolag company-x'); expect(html).toContain('Ingen orsak sparad.')
})
it('approves as the platform admin and logs the route', async () => {
  expect(await approve()).toContain('code=route_profile_production_approved')
  expect(io.approve).toHaveBeenCalledWith({ routeProfileId: routeId, actorUserId: 'synthetic-admin' })
  expect(io.logs).toEqual([expect.objectContaining({ action: 'route_profile.production_approved', entity_type: 'ediel_route_profiles', entity_id: routeId, actor_user_id: 'synthetic-admin' })])
})
it('refuses anyone else before anything is read or changed', async () => {
  io.admin = false
  expect(await approve()).toBe('action denied')
  await expect(page()).rejects.toThrow('page denied'); expect(io.filters).toEqual([])
  expect(io.approve).not.toHaveBeenCalled(); expect(io.logs).toEqual([])
})
it('says why a route stays closed, that a save failed, and that the log is missing', async () => {
  io.approve.mockResolvedValueOnce({ ready: false, blockers: [{ code: 'production_send_locked' }] })
  expect(await approve()).toContain('status=error&code=production_send_locked')
  io.approve.mockRejectedValueOnce(new Error('synthetic'))
  expect(await approve()).toContain('status=error&code=route_profile_approval_failed')
  io.failLog = true
  expect(await approve()).toContain('status=error&code=route_profile_approved_without_log')
})

it('visar nästa steg och kontakt på svenska även vid okänt läge', async () => {
  io.showRegistry = true
  const html = renderToStaticMarkup(await Page({}))
  expect(html).toContain('Nödvändig meddelandeväg saknas')
  expect(html).toContain('Lägg till och kontrollera vägen för avtalsärenden')
  expect(html).toContain('Leverantörsbyte: kontakt@example.invalid')
  expect(html).toContain('Läge: Behöver kontrolleras')
  expect(html).not.toMatch(/raw_private_step|unknown_internal_status|Message code|Blocker code|supplier contacts/)
})
