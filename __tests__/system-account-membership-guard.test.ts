// Systemkontot för kunddatagallring (20261207500000) får inte höjas, stängas av,
// återaktiveras eller tas bort via appens medlemsflöden, oavsett kanal eller
// plattformsflagga; nekandet sker före varje databasskrivning.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), audit: vi.fn(), getUserById: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: mocks.rpc, from: mocks.from, auth: { admin: { getUserById: mocks.getUserById } } } }))
vi.mock('@/lib/auth/companyInvitationFlow', () => ({ provisionCompanyInvitation: vi.fn() }))
vi.mock('@/lib/tenant/governance', () => ({ logTenantGovernanceEvent: mocks.audit, requireCompanyOperationalForWrites: vi.fn().mockResolvedValue({ name: 'Synthetic' }) }))

import { CUSTOMER_DATA_PURGE_SYSTEM_ACCOUNT_ID, isSystemAccount } from '@/lib/tenant/systemAccounts'
import { changeStaffRole, disableStaff, reactivateStaff } from '@/lib/tenant/staffCommands'
import { assertCompanyRoleChangeAllowed } from '@/lib/tenant/roleChangeGuard'
import { deactivateCompanyUserAccess, grantCompanyUserAccess } from '@/lib/auth/companyUserAccess'
import { getRoleProfilePermissions } from '@/lib/admin/accessModel'

const SYS = '7e5e0000-0000-4000-8000-00000000d0a1'
const companyId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const actorUserId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const admin = { companyId, actorUserId, permissions: getRoleProfilePermissions('company_admin') }
const contexts = [
  { ...admin, channel: 'staff_api' as const, apiClientId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' },
  { ...admin, channel: 'ops' as const },
  { ...admin, channel: 'ops' as const, actorIsPlatformAdmin: true },
]

beforeEach(() => {
  vi.clearAllMocks()
  mocks.rpc.mockResolvedValue({ data: { user_id: SYS, role_key: 'company_admin', membership_role: 'company_admin', status: 'active' }, error: null })
  // Vanliga medlemmar: Auth-kontot finns och är inte märkt som systemkonto.
  mocks.getUserById.mockImplementation(async (id: string) => ({ data: { user: { id, app_metadata: {} } }, error: null }))
  mocks.from.mockImplementation(() => { throw new Error('unexpected database read') })
})

describe('customer data purge system account membership guard', () => {
  it('identifies the system account centrally, case-insensitively', () => {
    expect(CUSTOMER_DATA_PURGE_SYSTEM_ACCOUNT_ID).toBe(SYS)
    expect(isSystemAccount(SYS)).toBe(true)
    expect(isSystemAccount(` ${SYS.toUpperCase()} `)).toBe(true)
    expect(isSystemAccount(actorUserId)).toBe(false)
    expect(isSystemAccount(null)).toBe(false)
  })

  it.each(contexts)('refuses role change, disable and reactivation of the system account (%o)', async context => {
    await expect(changeStaffRole(context, { userId: SYS, roleKey: 'company_admin' })).rejects.toMatchObject({ code: 'staff_system_account_protected', status: 409 })
    await expect(disableStaff(context, { userId: SYS, reason: 'stäng av gallringen' })).rejects.toMatchObject({ code: 'staff_system_account_protected', status: 409 })
    await expect(reactivateStaff(context, { userId: SYS })).rejects.toMatchObject({ code: 'staff_system_account_protected', status: 409 })
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(mocks.audit).not.toHaveBeenCalled()
  })

  it('refuses the OPS role-change preflight for the system account', async () => {
    await expect(assertCompanyRoleChangeAllowed({ companyId, actorUserId, actorIsPlatformAdmin: true, targetUserId: SYS, nextMembershipRole: 'company_admin' }))
      .rejects.toThrow('staff_system_account_protected')
    expect(mocks.from).not.toHaveBeenCalled()
  })

  it('refuses the canonical grant and removal commands for the system account, even for service-side callers', async () => {
    await expect(grantCompanyUserAccess({ companyId, userId: SYS, actorUserId, roleKey: 'company_admin', membershipRole: 'company_admin', email: 'x@example.invalid', source: 'test' }))
      .rejects.toThrow('staff_system_account_protected')
    await expect(deactivateCompanyUserAccess({ companyId, userId: SYS, actorUserId })).rejects.toThrow('staff_system_account_protected')
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('still lets ordinary members be changed', async () => {
    const other = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
    mocks.rpc.mockResolvedValue({ data: { user_id: other, role_key: 'customer_service_agent', membership_role: 'support', status: 'disabled' }, error: null })
    await expect(disableStaff(contexts[0], { userId: other })).resolves.toMatchObject({ user_id: other })
    expect(mocks.rpc).toHaveBeenCalledTimes(1)
  })
})
