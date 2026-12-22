import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const ids = vi.hoisted(() => ({
  company: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  otherCompany: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  actor: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  target: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  disabledTarget: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
}))

const state = vi.hoisted(() => ({
  guardCompanyId: null as string | null,
  isPlatformAdmin: false,
  guardRefuses: false,
  permissions: ['users.read', 'users.write'] as string[],
  systemAccount: false,
  disableStaff: vi.fn(),
  reactivateStaff: vi.fn(),
  revalidatePath: vi.fn(),
  pagePermissions: ['users.write'] as string[],
  listUsers: vi.fn(),
}))

vi.mock('next/cache', () => ({ revalidatePath: state.revalidatePath }))
vi.mock('@/lib/admin/guards', () => ({
  isPlatformAdminContext: (context: { isPlatformAdmin?: boolean }) => context.isPlatformAdmin === true,
  requireAdminPageKeyAccess: async () => ({
    userId: ids.actor, email: 'admin@example.invalid', permissions: state.pagePermissions, roles: ['company_admin'],
    isAdmin: true, isPlatformAdmin: false, companyId: ids.company,
  }),
  requireCompanyScopedActionAccess: vi.fn(async (companyId: string, requirement: { anyOf: string[] }) => {
    expect(requirement).toEqual({ anyOf: ['users.write'] })
    // Simulerar vakten: bara bolag där aktören är administratör godtas.
    if (state.guardRefuses || (!state.isPlatformAdmin && companyId !== ids.company)) {
      throw new Error('Du saknar aktiv ändringsbehörighet för valt bolag.')
    }
    return {
      userId: ids.actor, email: 'admin@example.invalid', permissions: state.permissions, roles: ['company_admin'],
      isAdmin: true, isPlatformAdmin: state.isPlatformAdmin, companyId: state.guardCompanyId,
    }
  }),
}))
vi.mock('@/lib/auth/systemAccountGuard', () => ({ isSystemAccountUserId: vi.fn(async () => state.systemAccount) }))
vi.mock('@/lib/tenant/staffCommands', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/tenant/staffCommands')>(),
  disableStaff: state.disableStaff,
  reactivateStaff: state.reactivateStaff,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: vi.fn() }))
vi.mock('@/lib/tenant/governance', () => ({
  getCompanyById: async () => ({ id: ids.company, name: 'Syntetiskt bolag', branding: null }),
  listCompanyUsersForGovernance: state.listUsers,
}))
vi.mock('@/lib/tenant/companyProductionStatus', () => ({ getCompanyProductionStatus: vi.fn() }))
vi.mock('@/lib/tenant/companyLegalProfile', () => ({ updateCompanyAndRebuildLegalProfile: vi.fn(), legalProfileMissingFieldDetail: vi.fn() }))
vi.mock('@/lib/contracts/canonical', () => ({ getTenantLegalProfile: async () => null }))
vi.mock('@/components/admin/companies/SourceStatementsSection', () => ({ default: () => null }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/components/admin/companies/CompanyUserInviteForm', () => ({ default: () => null }))
vi.mock('@/lib/tenant/roleChangeGuard', () => ({ assertCompanyRoleChangeAllowed: vi.fn() }))

import { disableCompanyUserAction, reactivateCompanyUserAction } from '@/app/admin/company-settings/actions'
import CompanySettingsPage from '@/app/admin/company-settings/page'
import { StaffCommandError } from '@/lib/tenant/staffCommands'

const initial = { ok: false, message: '' }

function form(values: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}

function disableForm(overrides: Record<string, string> = {}) {
  return form({ company_id: ids.company, user_id: ids.target, reason: 'Har slutat på bolaget', ...overrides })
}

beforeEach(() => {
  state.guardCompanyId = ids.company
  state.isPlatformAdmin = false
  state.guardRefuses = false
  state.permissions = ['users.read', 'users.write']
  state.systemAccount = false
  state.disableStaff.mockReset().mockResolvedValue({ user_id: ids.target, role_key: 'operations_agent', membership_role: 'operations', status: 'disabled' })
  state.reactivateStaff.mockReset().mockResolvedValue({ user_id: ids.target, role_key: 'operations_agent', membership_role: 'operations', status: 'active' })
  state.revalidatePath.mockReset()
})

describe('disableCompanyUserAction', () => {
  it('lets a company administrator disable a user in the own company through the staff command', async () => {
    const result = await disableCompanyUserAction(initial, disableForm())
    expect(result.ok).toBe(true)
    expect(result.message).toContain('avstängd')
    expect(state.disableStaff).toHaveBeenCalledTimes(1)
    expect(state.disableStaff).toHaveBeenCalledWith(
      { companyId: ids.company, actorUserId: ids.actor, permissions: state.permissions, channel: 'ops', actorIsPlatformAdmin: false },
      { userId: ids.target, reason: 'Har slutat på bolaget' },
    )
    expect(state.revalidatePath).toHaveBeenCalledWith('/admin/company-settings')
    expect(state.revalidatePath).toHaveBeenCalledWith(`/admin/companies/${ids.company}/users`)
    expect(state.revalidatePath).toHaveBeenCalledWith('/admin/users')
  })

  it('refuses another company and never calls the staff command', async () => {
    const result = await disableCompanyUserAction(initial, disableForm({ company_id: ids.otherCompany }))
    expect(result).toEqual({ ok: false, message: 'Du har inte behörighet att ändra användare i det här bolaget.' })
    expect(state.disableStaff).not.toHaveBeenCalled()
    expect(state.revalidatePath).not.toHaveBeenCalled()
  })

  it('refuses a form company that differs from the company the permissions were resolved for', async () => {
    state.guardCompanyId = ids.otherCompany
    const result = await disableCompanyUserAction(initial, disableForm())
    expect(result.ok).toBe(false)
    expect(result.message).toBe('Du har inte behörighet att ändra användare i det här bolaget.')
    expect(state.disableStaff).not.toHaveBeenCalled()
  })

  it('does not leak the guard text when the guard refuses', async () => {
    state.guardRefuses = true
    const result = await disableCompanyUserAction(initial, disableForm())
    expect(result.message).toBe('Du har inte behörighet att ändra användare i det här bolaget.')
    expect(state.disableStaff).not.toHaveBeenCalled()
  })

  it('refuses system accounts as a user that is not linked to the company', async () => {
    state.systemAccount = true
    const result = await disableCompanyUserAction(initial, disableForm())
    expect(result).toEqual({ ok: false, message: 'Användaren är inte kopplad till bolaget.' })
    expect(state.disableStaff).not.toHaveBeenCalled()
  })

  it('refuses an invalid user id', async () => {
    const result = await disableCompanyUserAction(initial, disableForm({ user_id: 'not-a-uuid' }))
    expect(result).toEqual({ ok: false, message: 'Användaren är inte kopplad till bolaget.' })
    expect(state.disableStaff).not.toHaveBeenCalled()
  })

  it('requires a reason and limits its length', async () => {
    const missing = await disableCompanyUserAction(initial, disableForm({ reason: '   ' }))
    expect(missing).toEqual({ ok: false, message: 'Skriv varför användaren stängs av.' })
    const tooLong = await disableCompanyUserAction(initial, disableForm({ reason: 'x'.repeat(501) }))
    expect(tooLong.ok).toBe(false)
    expect(tooLong.message).toContain('högst 500 tecken')
    expect(state.disableStaff).not.toHaveBeenCalled()
  })

  it.each([
    [new StaffCommandError('staff_self_disable_forbidden', 409, 'Du kan inte stänga av dig själv.'), 'Du kan inte stänga av dig själv. Be en annan administratör om hjälp.'],
    [new StaffCommandError('staff_last_admin_required', 409, 'Personaländringen nekades.'), 'Bolaget måste ha minst en aktiv administratör. Utse en ny administratör innan du stänger av den här användaren.'],
    [new Error('only_owner_or_platform_admin_can_modify_owner'), 'Bara bolagets ägare kan stänga av eller återaktivera en ägare.'],
  ])('maps a known refusal to plain Swedish text', async (error, message) => {
    state.disableStaff.mockRejectedValueOnce(error)
    const result = await disableCompanyUserAction(initial, disableForm())
    expect(result).toEqual({ ok: false, message })
    expect(state.revalidatePath).not.toHaveBeenCalled()
  })

  it('never returns raw database text', async () => {
    state.disableStaff.mockRejectedValueOnce(new Error('duplicate key value violates unique constraint "company_memberships_pkey"'))
    const result = await disableCompanyUserAction(initial, disableForm())
    expect(result.ok).toBe(false)
    expect(result.message).toBe('Användaren kunde inte stängas av. Försök igen eller kontakta Gridex support.')
    expect(result.message).not.toMatch(/constraint|company_memberships/)
  })
})

describe('reactivateCompanyUserAction', () => {
  it('reactivates a user in the own company without requiring a reason', async () => {
    const result = await reactivateCompanyUserAction(initial, form({ company_id: ids.company, user_id: ids.target }))
    expect(result.ok).toBe(true)
    expect(result.message).toContain('återaktiverad')
    expect(state.reactivateStaff).toHaveBeenCalledWith(
      { companyId: ids.company, actorUserId: ids.actor, permissions: state.permissions, channel: 'ops', actorIsPlatformAdmin: false },
      { userId: ids.target },
    )
    expect(state.revalidatePath).toHaveBeenCalledWith('/admin/company-settings')
  })

  it('refuses another company and system accounts without calling the staff command', async () => {
    expect((await reactivateCompanyUserAction(initial, form({ company_id: ids.otherCompany, user_id: ids.target }))).ok).toBe(false)
    state.systemAccount = true
    expect(await reactivateCompanyUserAction(initial, form({ company_id: ids.company, user_id: ids.target })))
      .toEqual({ ok: false, message: 'Användaren är inte kopplad till bolaget.' })
    expect(state.reactivateStaff).not.toHaveBeenCalled()
  })
})

// ---- Sidan: kontroller för att stänga av och återaktivera ----

async function renderPage() {
  state.listUsers.mockResolvedValue([
    { membershipId: 'm-self', userId: ids.actor, fullName: 'Jag Själv', email: 'admin@example.invalid', invitedEmail: null, membershipRole: 'admin', roleKey: 'company_admin', status: 'active' },
    { membershipId: 'm-active', userId: ids.target, fullName: 'Aktiv Kollega', email: 'aktiv@example.invalid', invitedEmail: null, membershipRole: 'operations', roleKey: 'operations_agent', status: 'active' },
    { membershipId: 'm-disabled', userId: ids.disabledTarget, fullName: 'Avstängd Kollega', email: 'av@example.invalid', invitedEmail: null, membershipRole: 'operations', roleKey: 'operations_agent', status: 'disabled' },
  ])
  return renderToStaticMarkup(await CompanySettingsPage())
}

function panel(html: string, membershipId: string) {
  const start = html.indexOf(`id="company-user-${membershipId}"`)
  expect(start).toBeGreaterThan(-1)
  const end = html.indexOf('id="company-user-', start + 1)
  return html.slice(start, end === -1 ? undefined : end)
}

describe('company settings page user access controls', () => {
  beforeEach(() => {
    state.pagePermissions = ['users.write']
  })

  it('shows status labels and offers disable for an active colleague and reactivate for a disabled one', async () => {
    const html = await renderPage()
    const active = panel(html, 'm-active')
    expect(active).toContain('>Aktiv</span>')
    expect(active).toContain('Stäng av användaren')
    expect(active).toMatch(/<textarea[^>]*name="reason"[^>]*required=""/)
    expect(active).toContain('Bekräfta avstängning')
    expect(active).not.toContain('Återaktivera')

    const disabled = panel(html, 'm-disabled')
    expect(disabled).toContain('>Avstängd</span>')
    expect(disabled).toContain('Återaktivera')
    expect(disabled).not.toContain('Stäng av användaren')
    expect(disabled).toContain(`name="user_id" value="${ids.disabledTarget}"`)
  })

  it('hides the controls for the signed-in user themself', async () => {
    const html = await renderPage()
    const self = panel(html, 'm-self')
    expect(self).toContain('>Aktiv</span>')
    expect(self).not.toContain('Stäng av användaren')
    expect(self).not.toContain('Återaktivera')
  })

  it('hides the controls without permission to manage users', async () => {
    state.pagePermissions = ['users.read', 'tenants.invite']
    const html = await renderPage()
    expect(html).toContain('Avstängd')
    expect(html).not.toContain('Stäng av användaren')
    expect(html).not.toContain('Återaktivera')
  })

  it('uses plain Swedish without technical words in the new controls', async () => {
    const html = await renderPage()
    const visible = html.replace(/<[^>]+>/g, ' ')
    expect(visible).not.toMatch(/\bRPC\b|membership|users\.write|staff_|company_admin/)
  })
})
