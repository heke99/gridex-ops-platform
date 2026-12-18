import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ROLE_PERMISSION_PROFILES } from '@/lib/admin/accessModel'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'

const identity = vi.hoisted(() => ({ permissions: [] as string[], platform: false }))
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('next/navigation', () => ({
  redirect: (path: string) => { throw new Error(`REDIRECT ${path}`) },
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: actorId } }, error: null }) },
    rpc: async () => ({
      data: { authorized: true, user_id: actorId, selected_company_id: companyId,
        roles: [], permissions: identity.permissions, is_platform_admin: identity.platform },
      error: null,
    }),
  }),
}))
vi.mock('@/lib/tenant/scope', () => ({
  isMissingRelationError: () => false,
  listOperationalCompaniesForUser: async () => [{ companyId, companyStatus: 'active' }],
}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/actionPresentation', () => ({
  canPresentAdminAction: async () => false,
  canPresentOperationalAction: async () => false,
}))
vi.mock('@/app/admin/controltower/actions', () => ({
  createControlTowerCasesAction: vi.fn(), resolveControlTowerQueueItemAction: vi.fn(), runControlTowerPeriodMotorAction: vi.fn(),
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('https://controltower.example.invalid', 'synthetic-fixture', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async (input, init) => {
        const url = new URL(String(input))
        expect(url.origin).toBe('https://controltower.example.invalid')
        expect(init?.method).toMatch(/^(GET|HEAD)$/)
        if (!identity.platform) expect(url.searchParams.get('company_id')).toBe(`eq.${companyId}`)
        if (init?.method === 'HEAD') return new Response(null, { headers: { 'content-range': '*/0' } })
        return Response.json(url.pathname === '/rest/v1/customer_cases' ? [supportCase] : [])
      } },
    }),
  }
})

import ControlTowerPage from '@/app/admin/controltower/page'
const actorId = 'fe04a701-0000-4000-8000-000000000001'
const companyId = 'fe04a701-0000-4000-8000-000000000002'
const supportCase = {
  id: 'fe04a701-0000-4000-8000-000000000003', company_id: companyId,
  customer_id: 'fe04a701-0000-4000-8000-000000000004', title: 'Syntetisk supportfråga',
  status: 'open', priority: 'normal', source: 'tenant_support_web',
  metadata: { support_case: true }, created_at: '2026-11-26T10:00:00Z',
}

it.each([
  { role: 'partner manager', permissions: ROLE_PERMISSION_PROFILES.partner_manager.permissions, expected: false },
  { role: 'finance reader', permissions: ROLE_PERMISSION_PROFILES.finance_readonly.permissions, expected: false },
  { role: 'executive reader', permissions: ROLE_PERMISSION_PROFILES.executive_readonly.permissions, expected: false },
  { role: 'customer service', permissions: ROLE_PERMISSION_PROFILES.customer_service_agent.permissions, expected: true },
  { role: 'communication and cases reader', permissions: ['communication.read', 'cases.read'], expected: true },
  { role: 'platform', permissions: [], expected: true, platform: true },
])('shows both support links only when the $role can open support', async ({ permissions, expected, platform }) => {
  identity.permissions = [...permissions]
  identity.platform = platform ?? false
  const destination = requireAdminPageKeyAccess('support.cases')
  if (expected) await expect(destination).resolves.toMatchObject({ userId: actorId })
  else await expect(destination).rejects.toThrow('REDIRECT /no-access')

  const html = renderToStaticMarkup(await ControlTowerPage({ searchParams: Promise.resolve({}) }))
  expect(html).toContain(supportCase.title)
  expect(html.match(/href="\/admin\/customer-cases"/g) ?? []).toHaveLength(expected ? 2 : 0)
  expect(html.includes('Öppna supportärenden')).toBe(expected)
})
