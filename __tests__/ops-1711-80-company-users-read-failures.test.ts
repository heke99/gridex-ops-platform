// ops-finding: OPS-1711-80
// A failed member read shows unknown counts, not zero. A failed staff-portal connection read is shown
// separately from a verified empty list and offers a re-read, instead of the "no connection" form state.
import React, { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ users: vi.fn(), clients: vi.fn(), formClients: [] as unknown[][] }))
vi.mock('@/lib/supabase/server', () => {
  const result = { data: { id: 'co-1', status: 'active', is_active: true }, error: null }
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    retry: vi.fn().mockReturnThis(),
    maybeSingle: async () => result,
  }
  return { createSupabaseServerClient: async () => ({ from: () => query }) }
})
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: async () => ({ email: 'admin@example.invalid' }) }))
vi.mock('@/lib/tenant/governance', () => ({
  getCompanyById: async () => ({ id: 'co-1', name: 'Bolaget', status: 'active', org_number: null }),
  listCompanyUsersForGovernance: io.users,
  normalizeCompanyStatus: () => 'active',
  getCompanyStatusCopy: () => ({ label: 'Aktivt', tone: '' }),
}))
vi.mock('@/lib/auth/externalStaffEnrollmentAdmin', () => ({ externalStaffEnrollmentAdmin: { listClients: io.clients } }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/components/admin/companies/ExternalStaffEnrollmentForm', () => ({
  default: ({ clients }: { clients: unknown[] }) => { io.formClients.push(clients); return createElement('span', null, 'enrollment-form') },
}))
vi.mock('@/app/admin/companies/actions', () => ({
  inviteCompanyUserAction: vi.fn(), removeUserFromCompanyAction: vi.fn(), setCompanyUserRoleAction: vi.fn(), reactivateCompanyUserAction: vi.fn(),
}))

import CompanyUsersPage from '@/app/admin/companies/[id]/users/page'

const render = async () => renderToStaticMarkup(await CompanyUsersPage({ params: Promise.resolve({ id: 'co-1' }) }))
const metric = (html: string, label: string) => html.split(label)[1]?.match(/<p[^>]*>([^<]*)<\/p>/)?.[1]

beforeEach(() => {
  vi.stubGlobal('React', React)
  io.users.mockReset().mockResolvedValue([])
  io.clients.mockReset().mockResolvedValue([])
  io.formClients = []
})

describe('OPS-1711-80 company users page read failures', () => {
  it('shows unknown counts when the member list cannot be read', async () => {
    io.users.mockRejectedValue(new Error('db down'))
    const html = await render()
    for (const label of ['Aktiva användare', 'Inaktiva/avkopplade', 'Saknar inloggningskonto']) expect(metric(html, label)).toBe('Okänt')
    expect(html).not.toContain('0 kopplingar till detta bolag')
  })

  it('keeps verified zero counts when the member list is read and empty', async () => {
    const html = await render()
    expect(metric(html, 'Aktiva användare')).toBe('0')
  })

  it('shows a connection read failure separately with a re-read path', async () => {
    io.clients.mockRejectedValue(new Error('auth api down'))
    const html = await render()
    expect(html).toContain('Personalportalens anslutningar kunde inte läsas')
    expect(html).toContain('href="/admin/companies/co-1/users"')
    expect(html).not.toContain('enrollment-form')
  })

  it('passes a verified empty connection list to the form', async () => {
    const html = await render()
    expect(html).toContain('enrollment-form')
    expect(html).not.toContain('Personalportalens anslutningar kunde inte läsas')
  })
})
