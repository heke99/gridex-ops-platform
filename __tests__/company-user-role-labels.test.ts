import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { COMPANY_USER_ROLE_OPTIONS } from '@/lib/tenant/companyUserRoles'

const availability = vi.hoisted(() => ({
  sessionClient: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  retry: vi.fn(),
  maybeSingle: vi.fn(),
}))

const fixture = vi.hoisted(() => ({
  guard: vi.fn(),
  getCompany: vi.fn(),
  actions: { invite: vi.fn(), remove: vi.fn(), role: vi.fn(), reactivate: vi.fn() },
  users: [
    { membershipId: 'membership-A', userId: 'user-A', fullName: 'Syntetiskt namn', email: 'alpha@example.invalid', invitedEmail: null, membershipRole: 'admin', roleKey: 'company_admin', status: 'active', authStatus: 'auth_ok' },
    { membershipId: 'membership-B', userId: 'user-B', fullName: 'Syntetiskt namn', email: 'beta@example.invalid', invitedEmail: null, membershipRole: 'viewer', roleKey: 'finance_readonly', status: 'active', authStatus: 'auth_ok' },
    { membershipId: 'membership-C', userId: 'user-C', fullName: '', email: null, invitedEmail: 'invite@example.invalid', membershipRole: 'viewer', roleKey: 'executive_readonly', status: 'invited', authStatus: 'missing_auth_user' },
    { membershipId: 'membership-D', userId: 'user-D', fullName: '', email: null, invitedEmail: null, membershipRole: 'viewer', roleKey: 'executive_readonly', status: 'active', authStatus: 'auth_ok' },
  ],
}))

vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: availability.sessionClient }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: fixture.guard }))
vi.mock('@/lib/tenant/governance', () => ({
  getCompanyById: fixture.getCompany,
  listCompanyUsersForGovernance: async () => fixture.users,
  normalizeCompanyStatus: () => 'active',
  getCompanyStatusCopy: () => ({ label: 'Aktivt', tone: '' }),
}))
vi.mock('@/lib/auth/externalStaffEnrollmentAdmin', () => ({ externalStaffEnrollmentAdmin: { listClients: async () => [] } }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/components/admin/companies/ExternalStaffEnrollmentForm', () => ({ default: () => createElement('div', null, 'Personalportalens befintliga formulär') }))
vi.mock('@/app/admin/companies/actions', () => ({
  inviteCompanyUserAction: fixture.actions.invite,
  removeUserFromCompanyAction: fixture.actions.remove,
  setCompanyUserRoleAction: fixture.actions.role,
  reactivateCompanyUserAction: fixture.actions.reactivate,
}))

import CompanyUsersPage from '@/app/admin/companies/[id]/users/page'
import CompanyUserInviteForm from '@/components/admin/companies/CompanyUserInviteForm'

function renderInvite(compact = false) {
  return renderToStaticMarkup(createElement(CompanyUserInviteForm, { companyId: 'synthetic-company', compact }))
}

async function renderUsers() {
  return renderToStaticMarkup(await CompanyUsersPage({ params: Promise.resolve({ id: 'synthetic-company' }) }))
}

beforeEach(() => {
  fixture.guard.mockReset().mockResolvedValue({ email: 'admin@example.invalid' })
  fixture.getCompany.mockReset().mockResolvedValue({ id: 'synthetic-company', name: 'Syntetiskt bolag', status: 'active' })
  availability.sessionClient.mockReset().mockResolvedValue({ from: availability.from })
  availability.from.mockReset().mockReturnValue({ select: availability.select })
  availability.select.mockReset().mockReturnValue({ eq: availability.eq })
  availability.eq.mockReset().mockReturnValue({ retry: availability.retry })
  availability.retry.mockReset().mockReturnValue({ maybeSingle: availability.maybeSingle })
  availability.maybeSingle.mockReset().mockResolvedValue({
    data: { id: 'synthetic-company', status: 'active', is_active: true },
    error: null,
  })
  Object.values(fixture.actions).forEach(action => action.mockClear())
})

describe('ordinary OPS invitation availability', () => {
  it.each(['active', 'onboarding'])('keeps the standard invitation form for %s with the active flag', async (status) => {
    availability.maybeSingle.mockResolvedValueOnce({ data: { id: 'synthetic-company', status, is_active: true }, error: null })
    const html = await renderUsers()
    expect(html).toContain('Lägg till')
    expect(html).toContain('name="company_id" value="synthetic-company"')
    expect(html).not.toContain('Nya inbjudningar är blockerade')
    expect(availability.sessionClient).toHaveBeenCalledOnce()
    expect(availability.from).toHaveBeenCalledExactlyOnceWith('companies')
    expect(availability.select).toHaveBeenCalledExactlyOnceWith('id,status,is_active')
    expect(availability.eq).toHaveBeenCalledExactlyOnceWith('id', 'synthetic-company')
    expect(availability.retry).toHaveBeenCalledExactlyOnceWith(false)
    expect(fixture.actions.invite).not.toHaveBeenCalled()
  })

  it.each([
    ['paused', false],
    ['paused', true],
    ['onboarding', false],
    ['suspended', false],
  ])('explains a verified unavailable invitation for %s with active=%s', async (status, active) => {
    availability.maybeSingle.mockResolvedValueOnce({ data: { id: 'synthetic-company', status, is_active: active }, error: null })
    const html = await renderUsers()
    expect(html).not.toContain('Lägg till')
    expect(html).not.toContain('aria-label="E-post för inbjudan"')
    expect(html).toContain('Nya inbjudningar är blockerade medan bolaget inte är i drift.')
    expect(html).toContain('Personalportalens befintliga formulär')
    expect(html).toContain('alpha@example.invalid')
    expect(fixture.actions.invite).not.toHaveBeenCalled()
  })

  it.each([
    { data: null, error: null },
    { data: { id: 'synthetic-company', status: 'active', is_active: null }, error: null },
    { data: null, error: { message: 'Syntetisk databasdetalj' } },
    { data: { id: 'another-company', status: 'active', is_active: true }, error: null },
  ])('shows a retry and keeps the member list when availability cannot be verified', async (result) => {
    availability.maybeSingle.mockResolvedValueOnce(result)
    const html = await renderUsers()
    expect(html).toContain('Bolagets status för inbjudningar kunde inte kontrolleras.')
    expect(html).toContain('href="/admin/companies/synthetic-company/users"')
    expect(html).not.toContain('Syntetisk databasdetalj')
    expect(html).not.toContain('Lägg till')
    expect(html).toContain('alpha@example.invalid')
  })

  it('keeps the existing lists available when the status transport throws', async () => {
    availability.maybeSingle.mockRejectedValueOnce(new Error('Syntetiskt transportfel'))
    const html = await renderUsers()
    expect(html).toContain('Bolagets status för inbjudningar kunde inte kontrolleras.')
    expect(html).not.toContain('Lägg till')
    expect(html).toContain('Personalportalens befintliga formulär')
    expect(html).toContain('alpha@example.invalid')
  })

  it('keeps the authorization check ahead of any invitation availability lookup', async () => {
    const refusal = new Error('Syntetiskt behörighetsavslag')
    fixture.guard.mockRejectedValueOnce(refusal)
    await expect(renderUsers()).rejects.toBe(refusal)
    expect(fixture.getCompany).not.toHaveBeenCalled()
    expect(availability.sessionClient).not.toHaveBeenCalled()
    expect(availability.from).not.toHaveBeenCalled()
  })
})

describe('company invitation and user role control labels', () => {
  it.each([false, true])('names the shared invitation controls in compact=%s mode', (compact) => {
    const html = renderInvite(compact)
    expect(html).toContain('aria-label="E-post för inbjudan"')
    expect(html).toContain('aria-label="Namn för inbjudan"')
    expect(html).toContain('aria-label="Systemroll för inbjudan"')
    expect(html).toContain('name="company_id" value="synthetic-company"')
    expect(fixture.actions.invite).not.toHaveBeenCalled()
  })

  it('names both distinct roles and contact fields in the platform invitation form', async () => {
    const html = await renderUsers()
    expect(html).toContain('aria-label="E-post för inbjudan"')
    expect(html).toContain('aria-label="Namn för inbjudan"')
    expect(html).toContain('aria-label="Roll för inbjudan"')
    // N9: the company role was a second choice that was never saved.
    expect(html).not.toContain('name="membership_role"')
  })

  it('distinguishes per-user role controls even when two users share a display name', async () => {
    const html = await renderUsers()
    for (const email of ['alpha@example.invalid', 'beta@example.invalid']) {
      expect(html).toContain(`aria-label="Roll för ${email}"`)
    }
  })

  it('uses invited email or the stable user identifier when normal contact fields are absent', async () => {
    const html = await renderUsers()
    for (const identity of ['invite@example.invalid', 'user-D']) {
      expect(html).toContain(`aria-label="Roll för ${identity}"`)
    }
  })

  it('offers the owner role only for existing users and says when the company has no owner', async () => {
    const html = await renderUsers()
    const selects = [...html.matchAll(/<select[^>]*aria-label="(Roll för [^"]+)"[^>]*>(.*?)<\/select>/g)]
    expect(selects.find((select) => select[1] === 'Roll för inbjudan')?.[2]).not.toContain('value="owner"')
    expect(selects.find((select) => select[1] === 'Roll för alpha@example.invalid')?.[2]).toContain('<option value="owner">Ägare</option>')
    expect(html).toContain('Bolaget saknar ägare.')
  })

  it('shows an owner as owner whatever the stored system role is', async () => {
    const [first] = fixture.users
    const before = { ...first }
    Object.assign(first, { membershipRole: 'owner', roleKey: 'company_admin' })
    try {
      const html = await renderUsers()
      expect(html).toContain('<option value="owner" selected="">Ägare</option>')
      expect(html).not.toContain('Bolaget saknar ägare.')
    } finally { Object.assign(first, before) }
  })

  it('retains the canonical shared role choices and the existing selected role', () => {
    const html = renderInvite()
    expect([...html.matchAll(/<option value="([^"]+)"/g)].map(match => match[1])).toEqual(COMPANY_USER_ROLE_OPTIONS.map(option => option.value))
    expect(html).toContain('<option value="company_admin" selected=""')
  })

  it('retains the platform guard and never invokes mutations while rendering user forms', async () => {
    await renderUsers()
    expect(fixture.guard).toHaveBeenCalledOnce()
    expect(fixture.getCompany).toHaveBeenCalledWith('synthetic-company')
    for (const action of Object.values(fixture.actions)) expect(action).not.toHaveBeenCalled()
    const refusal = new Error('Syntetiskt behörighetsavslag')
    fixture.guard.mockRejectedValueOnce(refusal)
    fixture.getCompany.mockClear()
    await expect(renderUsers()).rejects.toBe(refusal)
    expect(fixture.getCompany).not.toHaveBeenCalled()
  })
})
