// r4456: NY.42, NY.45
// Handläggarens sida: formuläret för att stänga ett historiktillstånd hos oss, och åtgärden bakom det.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const COMPANY = 'c2200000-0000-4000-8000-000000000001', ACTOR = 'c2200000-0000-4000-8000-000000000002', PERMISSION = 'c2200000-0000-4000-8000-000000000003'
const io = vi.hoisted(() => ({ permissions: [] as string[], row: {} as Record<string, unknown>, closures: [] as Record<string, unknown>[], readFails: false, rpc: vi.fn(), access: vi.fn(), read: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('next/navigation', () => ({ redirect: (path: string) => { throw new Error(`REDIRECT ${decodeURIComponent(path)}`) } }))
vi.mock('@/lib/tenant/scope', () => ({
  listOperationalCompaniesForUser: async () => [{ companyId: COMPANY, status: 'active', companyStatus: 'active' }],
  getOperationalCompanyScope: async () => ({ companyId: COMPANY, memberships: [{ companyId: COMPANY, status: 'active', companyStatus: 'active' }] }),
  requireOperationalCompanyId: async () => COMPANY,
}))
vi.mock('@/lib/admin/guards', async original => ({ ...await original<typeof import('@/lib/admin/guards')>(), requireAdminActionAccess: io.access }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: ACTOR } } }) },
  rpc: async () => ({ data: { authorized: true, user_id: ACTOR, selected_company_id: COMPANY, roles: [], permissions: io.permissions, is_platform_admin: false }, error: null }),
}) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: io.read }))
vi.mock('@/lib/ediel/services/manualPermissionOptions', () => ({ readManualServicePermissionOptions: async () => [] }))
vi.mock('@/lib/ediel/operations/processNextAction', () => ({ readEdielProcessNextActions: async () => new Map() }))
vi.mock('@/lib/onboarding/infoRequests', () => ({
  listCustomersForInfoRequestSelector: async () => [{ id: 'customer', label: 'Testkund', sublabel: null }],
  listCustomerInfoRequests: async () => [], listAuthorizationScopes: async () => [], listMeteringPermissions: async () => [io.row],
  listCustomerInfoRequestResourceOptions: async () => ({ sites: [], meteringPoints: [], gridOwners: [] }),
}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => React.createElement('header') }))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))
import Page from '@/app/admin/customer-info-requests/page'
import { closeHistoryPermissionAction } from '@/app/admin/customer-info-requests/actions'

const BUTTON = 'Stäng tillståndet hos er'
const page = async () => renderToStaticMarkup(await Page())
beforeEach(() => {
  vi.stubGlobal('React', React)
  vi.clearAllMocks()
  io.permissions = ['customers.read', 'customers.write', 'metering.write']
  io.row = { id: PERMISSION, customer_id: 'customer', status: 'active', permission_scope: 'VH' }
  io.closures = []
  io.readFails = false
  io.access.mockResolvedValue({ userId: ACTOR, companyId: COMPANY })
  io.read.mockImplementation(() => ({ in: async () => io.readFails ? { data: null, error: new Error('läsfel') } : { data: io.closures, error: null } }))
})

describe('sidan', () => {
  it('visar formuläret med krav på orsak och säger att det bara gäller hos oss', async () => {
    const html = await page()
    expect(html).toContain(BUTTON)
    expect(html).toMatch(/<textarea[^>]*name="reason"[^>]*required/)
    expect(html).toContain('Tillståndet stängs bara hos er. Inget meddelande skickas och nätföretagets tillstånd avslutas inte.')
    expect(io.read).toHaveBeenCalledWith(COMPANY, 'ediel_history_permission_local_closures', expect.any(String))
  })
  it.each([
    ['tillståndet gäller löpande värden', () => { io.row.permission_scope = 'V' }],
    ['tillståndet är avslutat', () => { io.row.status = 'ended' }],
    ['handläggaren saknar behörighet', () => { io.permissions = ['customers.read', 'customers.write'] }],
    ['stängningarna inte går att läsa', () => { io.readFails = true }],
  ])('visar inget formulär när %s', async (_name, change) => {
    change()
    expect(await page()).not.toContain(BUTTON)
  })
  it('ett stängt tillstånd visar när och varför, utan formulär', async () => {
    io.closures = [{ permission_id: PERMISSION, reason: 'Inget svar.', closed_at: '2026-12-22T09:00:00Z' }]
    const html = await page()
    expect(html).toMatch(/Stängt hos er .*2026.*: Inget svar\. Nätföretagets tillstånd är inte avslutat\./)
    expect(html).not.toContain(BUTTON)
  })
})

describe('åtgärden', () => {
  const submit = (reason: string, permission = PERMISSION) => { const form = new FormData(); form.set('permission_id', permission); form.set('reason', reason); return closeHistoryPermissionAction(form) }
  it('stänger i det egna bolaget och säger att inget har skickats', async () => {
    io.rpc.mockResolvedValue({ data: { status: 'closed_locally', permissionId: PERMISSION, alreadyClosed: false }, error: null })
    await expect(submit(' Inget svar. ')).rejects.toThrow(/REDIRECT .*success=.*bara hos er.*Inget meddelande har skickats/)
    expect(io.access).toHaveBeenCalledWith({ anyOf: ['metering.write'] })
    expect(io.rpc).toHaveBeenCalledWith('ediel_close_history_permission_locally_v1', { p_company_id: COMPANY, p_actor_user_id: ACTOR, p_permission_id: PERMISSION, p_reason: 'Inget svar.' })
  })
  it('utan orsak anropas inte databasen', async () => {
    await expect(submit('  ')).rejects.toThrow(/error=Skriv varför/)
    expect(io.rpc).not.toHaveBeenCalled()
  })
  it('ett nej från databasen visas som ett fel med skälet', async () => {
    io.rpc.mockResolvedValue({ data: { status: 'held', missing: ['history_delivery_end_received'] }, error: null })
    await expect(submit('Inget svar.')).rejects.toThrow(/error=Nätföretagets slutbesked har redan kommit/)
    io.rpc.mockResolvedValue({ data: null, error: new Error('ediel_service_manual_permission_not_owned') })
    await expect(submit('Inget svar.')).rejects.toThrow(/error=Tillståndet kunde inte stängas/)
  })
  it('ett annat valt bolag stoppas före databasen', async () => {
    io.access.mockResolvedValue({ userId: ACTOR, companyId: 'ett-annat' })
    await expect(submit('Inget svar.')).rejects.toThrow('Välj rätt bolag')
    expect(io.rpc).not.toHaveBeenCalled()
  })
})
