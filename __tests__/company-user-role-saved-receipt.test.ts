import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ change: vi.fn(), context: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/server', () => ({ after: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({
  isPlatformAdminContext: () => true, requireAdminActionAccess: mocks.context, requirePlatformAdminActionAccess: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/tenant/scope', () => ({ listOperationalCompaniesForUser: vi.fn() }))
vi.mock('@/lib/tenant/staffCommands', () => ({ inviteStaff: vi.fn(), changeStaffRole: mocks.change, disableStaff: vi.fn(), reactivateStaff: vi.fn() }))
vi.mock('@/lib/tenant/provisioningWorker', () => ({ processInitialAdminInvite: vi.fn() }))
vi.mock('@/lib/auth/companyInvitationFlow', () => ({ provisionCompanyInvitation: vi.fn() }))
vi.mock('@/lib/tenant/governance', () => ({ getCompanyById: vi.fn(), getCompanyDeleteBlockers: vi.fn(), logTenantGovernanceEvent: vi.fn(), normalizeCompanyStatus: vi.fn() }))
vi.mock('@/lib/email/bootstrap', () => ({ seedDefaultCompanyEmailConfiguration: vi.fn() }))
vi.mock('@/lib/onboarding/companyReadiness', () => ({ seedCompanyOnboardingTasks: vi.fn() }))

import { setCompanyUserRoleAction } from '@/app/admin/companies/actions'

const submit = (roleKey: string) => {
  const data = new FormData()
  data.set('company_id', 'company'); data.set('user_id', 'user'); data.set('role_key', roleKey)
  return setCompanyUserRoleAction({ ok: false, message: '' }, data)
}

beforeEach(() => { vi.clearAllMocks(); mocks.context.mockResolvedValue({ userId: 'platform', permissions: ['users.write'] }) })

describe('N9: the receipt for a changed company role', () => {
  it('names the role that was stored', async () => {
    mocks.change.mockResolvedValue({ user_id: 'user', role_key: 'owner', membership_role: 'owner', status: 'active' })
    expect(await submit('owner')).toEqual({ ok: true, message: 'Användaren har nu rollen Ägare.' })
    expect(mocks.change).toHaveBeenCalledWith(expect.objectContaining({ actorIsPlatformAdmin: true, channel: 'ops' }), { userId: 'user', roleKey: 'owner' })
  })
  it('never says updated when another role was stored', async () => {
    mocks.change.mockResolvedValue({ user_id: 'user', role_key: 'company_admin', membership_role: 'company_admin', status: 'active' })
    expect(await submit('owner')).toEqual({ ok: false, message: 'Rollen sparades inte som du valde. Användaren har rollen Bolagsansvarig.' })
  })
  it('changes nothing when no role was chosen', async () => {
    expect(await submit('')).toMatchObject({ ok: false, message: 'Välj en roll. Ingenting har ändrats.' })
    expect(mocks.change).not.toHaveBeenCalled()
  })
})
