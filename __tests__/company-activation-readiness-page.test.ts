/// <reference types="vite/client" />
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import CompaniesPage from '@/app/admin/companies/page'
import type { CompanyOperationalStatus } from '@/lib/tenant/governance'

const companyId = '80000000-0000-4000-8000-000000000001'
const activeCompanyId = '80000000-0000-4000-8000-000000000002'
const evaluatedAt = '2026-12-11T12:30:00.123456+00:00'
const companyName = 'Provenergi AB'

const io = vi.hoisted(() => ({
  companyStatus: 'onboarding' as CompanyOperationalStatus,
  assessment: {} as Record<string, unknown>,
  requests: [] as Array<{ client: 'session' | 'service'; method: string; path: string; query: Record<string, string>; body: unknown }>,
  requirePlatformAdmin: vi.fn(),
}))

vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: io.requirePlatformAdmin }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/app/admin/companies/actions', () => ({
  createCompanyAction: vi.fn(),
  deleteTestCompanyAction: vi.fn(),
  requestCompanyDeletionAction: vi.fn(),
  setCompanyOperationalStatusAction: vi.fn(),
}))
const makeClient = vi.hoisted(() => async (client: 'session' | 'service') => {
  const { createClient } = await import('@supabase/supabase-js')
  return createClient('http://127.0.0.1:1', 'synthetic-activation-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input, init) => {
      const request = new Request(input, init)
      const url = new URL(request.url)
      io.requests.push({ client, method: request.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body: request.body ? await request.json() : null })
      if (url.pathname === '/rest/v1/companies') {
        return Response.json([{ id: companyId, name: companyName, status: io.companyStatus }])
      }
      if (url.pathname === '/rest/v1/rpc/gridex_tenant_activation_readiness') {
        return Response.json(io.assessment)
      }
      throw new Error(`Unexpected synthetic activation request ${url.pathname}`)
    } },
  })
})

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: () => makeClient('session'),
}))
vi.mock('@/lib/tenant/governance', () => ({
  getCompanyStatusCopy: (status: string) => ({ label: status, description: '' }),
  listCompanyGovernanceSummaries: async () => [
    { id: companyId, name: companyName, status: 'onboarding', canHardDelete: true, blockedBillingUnderlays: 0, deleteBlockers: [] },
    { id: activeCompanyId, name: 'Driftsatt provbolag', status: 'active', canHardDelete: true, blockedBillingUnderlays: 0, deleteBlockers: [] },
  ],
}))
vi.mock('@/lib/supabase/service', async () => ({ supabaseService: await makeClient('service') }))

type ActivationRoute = { default: (props: { params: Promise<{ companyId: string }> }) => Promise<ReactNode> }
const routes = Object.values(import.meta.glob<ActivationRoute>('../app/admin/platform/companies/*/activation/page.tsx'))

async function openActivation() {
  expect(routes).toHaveLength(1)
  const { default: page } = await routes[0]()
  return renderToStaticMarkup(await page({ params: Promise.resolve({ companyId }) }))
}

const expectedCompanyRead = {
  client: 'session', method: 'GET', path: '/rest/v1/companies', query: { select: 'id,name,status', id: `eq.${companyId}` }, body: null,
}

beforeEach(() => {
  io.companyStatus = 'onboarding'
  io.assessment = {
    tenant_id: companyId,
    status: 'onboarding',
    ready: false,
    evaluated_at: evaluatedAt,
    source: 'canonical_runtime_v2',
    blocking_reasons: [{ code: 'tenant_website_not_ready' }, { code: 'tenant_applications_not_ready' }],
  }
  io.requests = []
  io.requirePlatformAdmin.mockReset().mockResolvedValue({ email: 'operator@example.test' })
})

describe('Company activation assessment', () => {
  it('keeps company profiles and the existing lifecycle action available from the company list', async () => {
    const markup = renderToStaticMarkup(await CompaniesPage({}))

    expect(markup).toContain(companyName)
    expect(markup).toContain(`href="/admin/companies/${companyId}"`)
    expect(markup).toContain('Återaktivera')
  })

  it('links from the normal company list for an eligible company without fetching readiness for every company', async () => {
    const markup = renderToStaticMarkup(await CompaniesPage({}))

    expect(markup).toContain(`/admin/platform/companies/${companyId}/activation`)
    expect(markup).toContain('Kontrollera aktiveringsberedskap')
    expect(markup).not.toContain(`/admin/platform/companies/${activeCompanyId}/activation`)
    expect(io.requests).toEqual([])
  })

  it('shows the canonical blockers and assessment time for the selected company', async () => {
    const markup = await openActivation()

    expect(markup).toContain(companyName)
    expect(markup).toContain('Aktivering är blockerad')
    expect(markup).toContain('Publicerade avtal kan inte visas')
    expect(markup).toContain('ansökningsflöde kan inte ta emot nya avtal')
    expect(markup).toContain(`<time dateTime="${evaluatedAt}">`)
    expect(io.requests).toEqual([
      expectedCompanyRead,
      { client: 'service', method: 'POST', path: '/rest/v1/rpc/gridex_tenant_activation_readiness', query: {}, body: { p_company_id: companyId } },
    ])
  })

  it('shows a reload message if the assessment refers to an outdated company status', async () => {
    io.assessment.status = 'paused'
    const markup = await openActivation()

    expect(markup).toContain('Aktiveringsberedskapen kunde inte verifieras')
    expect(markup).toContain('Ladda om sidan för att försöka igen.')
  })

  it('shows a closed company without loading an activation assessment', async () => {
    io.companyStatus = 'closed'
    const markup = await openActivation()

    expect(markup).toContain('Bolaget är terminalt stängt.')
    expect(io.requests).toEqual([expectedCompanyRead])
  })

  it('requires platform administration before reading company or assessment information', async () => {
    io.requirePlatformAdmin.mockRejectedValueOnce(new Error('Platform access required'))

    await expect(openActivation()).rejects.toThrow('Platform access required')
    expect(io.requests).toEqual([])
  })
})
