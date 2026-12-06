// Ändringsförsök mot systemkonton (fast ID eller app_metadata.system_account=true) ska besvaras
// som för ett okänt konto i UI och staff-API, medan vanliga användare fortfarande kan ändras.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const SYS = '7e5e0000-0000-4000-8000-00000000d0a1'
const META_SYS = '22222222-2222-4222-8222-222222222222'
const HUMAN = '11111111-1111-4111-8111-111111111111'
const UNKNOWN = '33333333-3333-4333-8333-333333333333'
const COMPANY = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

const io = vi.hoisted(() => ({
  users: new Map<string, Record<string, unknown>>(),
  deleted: [] as string[],
  platform: vi.fn(),
  resetMail: vi.fn(),
  confirmMail: vi.fn(),
  changeRole: vi.fn(),
  write: vi.fn(),
  member: true,
}))

function chain() {
  const proxy: Record<string, unknown> = new Proxy({}, {
    get(_t, prop: string) {
      if (prop === 'then') return (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
      if (prop === 'maybeSingle' || prop === 'single') return async () => ({ data: { id: 'membership-1' }, error: null })
      return () => proxy
    },
  })
  return proxy
}

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: () => chain(),
    rpc: async () => ({ data: null, error: null }),
    auth: { admin: {
      getUserById: async (id: string) => io.users.has(id)
        ? { data: { user: io.users.get(id) }, error: null }
        : { data: { user: null }, error: { status: 404, code: 'user_not_found', message: 'User not found' } },
      deleteUser: async (id: string) => { io.deleted.push(id); return { error: null } },
      updateUserById: async () => ({ error: null }),
    } },
  },
}))
vi.mock('@/lib/auth/authUserLookup', () => ({
  findAuthUserByNormalizedEmail: async (email: string) => [...io.users.values()].find((u) => u.email === email) ?? null,
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'actor-1' } } }) } }) }))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminActionAccess: async () => ({ userId: 'actor-1' }),
  requireCompanyScopedActionAccess: async () => ({ userId: 'actor-1', permissions: ['users.write'] }),
  isPlatformAdminContext: () => true,
}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/admin/platformUserAccess', () => ({ runCanonicalPlatformAccessCommand: io.platform }))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: async () => undefined }))
vi.mock('@/lib/rbac/resolveRoleId', () => ({ requireRoleIdByKeyOrName: async () => 'role-1' }))
vi.mock('@/lib/supabase/adminHealth', () => ({ assertSupabaseAdminHealth: async () => ({}) }))
vi.mock('@/lib/auth/authEmailFlow', () => ({
  findAuthUserByEmail: async () => null, getBaseAppUrl: () => 'https://example.invalid', recordAuthEmailEvent: async () => undefined,
  sendConfirmationEmailForKnownUser: io.confirmMail, sendPasswordResetEmailForKnownUser: io.resetMail, upsertAuthUserProfile: async () => undefined,
}))
vi.mock('@/lib/tenant/roleChangeGuard', () => ({ assertCompanyRoleChangeAllowed: async () => undefined }))
vi.mock('@/lib/tenant/staffCommands', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/tenant/staffCommands')>()
  return { ...actual, validateStaffRoleAssignment: () => undefined, changeStaffRole: io.changeRole }
})
vi.mock('@/lib/staff-api/http', () => ({ withStaffApi: async (_r: unknown, _o: unknown, handler: (ctx: unknown) => Promise<Response>) => handler({ companyId: COMPANY, actorUserId: 'actor-1', apiClientId: 'client-1', permissions: ['users.write'] }), staffApiJson: (body: unknown, init: number | ResponseInit = 200) => Response.json(body, typeof init === 'number' ? { status: init } : init) }))
vi.mock('@/lib/api/strictRequest', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/strictRequest')>()
  return { ...actual, executeIdempotentPortalWrite: io.write }
})
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: () => ({ eq: () => ({ limit: () => ({ maybeSingle: async () => (io.member ? { data: { user_id: 'x' }, error: null } : { data: null, error: null }) }) }) }) }))

import { deactivateUserAccessAction, deleteUserCompletelyAction, sendAdminConfirmationEmailAction, sendAdminPasswordResetAction, setUserPermissionOverridesAction, setUserRoleAction } from '@/app/admin/users/actions'
import { updateCompanyResponsibleUserAction } from '@/app/admin/company-settings/actions'
import { disableStaffUser } from '@/lib/staff-api/userHandlers'
import { disableStaff } from '@/lib/tenant/staffCommands'

const form = (values: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(values)) f.set(k, v); return f }
const idle = { ok: false, message: '' }

beforeEach(() => {
  io.users = new Map([
    [SYS, { id: SYS, email: 'sys@example.invalid', app_metadata: { system_account: true } }],
    [META_SYS, { id: META_SYS, email: 'robot@example.invalid', app_metadata: { system_account: true } }],
    [HUMAN, { id: HUMAN, email: 'a@example.invalid', app_metadata: {}, user_metadata: {} }],
  ])
  io.deleted = []
  io.member = true
  for (const fn of [io.platform, io.resetMail, io.confirmMail, io.changeRole, io.write]) fn.mockReset()
  io.write.mockImplementation(async (input: { execute: () => Promise<{ statusCode: number; body: unknown }> }) => ({ ...(await input.execute()), replayed: false }))
})

const userActions = {
  setUserRoleAction: (id: string) => setUserRoleAction(idle, form({ user_id: id, role_key: 'support' })),
  setUserPermissionOverridesAction: (id: string) => setUserPermissionOverridesAction(idle, form({ user_id: id })),
  deactivateUserAccessAction: (id: string) => deactivateUserAccessAction(idle, form({ user_id: id })),
  deleteUserCompletelyAction: (id: string) => deleteUserCompletelyAction(idle, form({ user_id: id })),
}

describe('admin/users-åtgärder', () => {
  for (const [name, run] of Object.entries(userActions)) {
    it(`${name}: systemkonton får samma svar som ett okänt id och ändras inte`, async () => {
      const unknown = await run(UNKNOWN)
      expect(unknown).toEqual({ ok: false, message: 'Användaren hittades inte.' })
      for (const id of [SYS, META_SYS]) expect(await run(id)).toEqual(unknown)
      expect(io.platform).not.toHaveBeenCalled()
      expect(io.deleted).toEqual([])
    })

    it(`${name}: en vanlig användare kan fortfarande ändras`, async () => {
      const result = await run(HUMAN)
      expect(result.ok).toBe(true)
      expect(io.platform.mock.calls.length + io.deleted.length).toBe(1)
    })
  }

  it('mejlåtgärder: systemkonton får samma svar som en okänd adress', async () => {
    for (const action of [sendAdminPasswordResetAction, sendAdminConfirmationEmailAction]) {
      for (const email of ['sys@example.invalid', 'robot@example.invalid']) {
        expect(await action(idle, form({ email }))).toEqual({ ok: false, message: 'Den här e-postadressen finns inte som användare i Gridex.' })
      }
    }
    expect(io.resetMail).not.toHaveBeenCalled()
    expect(io.confirmMail).not.toHaveBeenCalled()
    expect((await sendAdminPasswordResetAction(idle, form({ email: 'a@example.invalid' }))).ok).toBe(true)
    expect((await sendAdminConfirmationEmailAction(idle, form({ email: 'a@example.invalid' }))).ok).toBe(true)
  })
})

describe('company-settings: ansvarig användare', () => {
  const run = (id: string) => updateCompanyResponsibleUserAction({ ok: false, message: '' } as never, form({ company_id: COMPANY, user_id: id, email: 'x@example.invalid', role_key: 'company_admin' }))
  it('besvarar systemkonton som en användare som inte är kopplad till bolaget', async () => {
    for (const id of [SYS, META_SYS]) expect(await run(id)).toMatchObject({ ok: false, message: 'Användaren är inte kopplad till bolaget.' })
    expect(io.changeRole).not.toHaveBeenCalled()
  })
  it('en vanlig medlem kan fortfarande ändras', async () => {
    expect(await run(HUMAN)).toMatchObject({ ok: true })
    expect(io.changeRole).toHaveBeenCalledTimes(1)
  })
})

describe('staff-API och personalkommandon', () => {
  const disable = (id: string) => disableStaffUser(new NextRequest(`https://example.invalid/api/v1/staff/users/${id}/disable`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'client-key-one' }, body: '{}' }), { params: Promise.resolve({ id }) })

  it('staff-API svarar 404 för systemkonton precis som för okända användare', async () => {
    for (const id of [SYS, META_SYS]) await expect(disable(id)).rejects.toMatchObject({ code: 'staff_user_not_found', status: 404 })
    expect(io.write).not.toHaveBeenCalled()
  })

  it('staff-API släpper igenom en vanlig medlem till skrivningen', async () => {
    io.write.mockResolvedValue({ statusCode: 200, body: { data: {} }, replayed: false })
    expect((await disable(HUMAN)).status).toBe(200)
    expect(io.write).toHaveBeenCalledTimes(1)
  })

  it('personalkommandot skyddar systemkonton med 409 även via app_metadata', async () => {
    const ctx = { companyId: COMPANY, actorUserId: 'actor-1', permissions: ['users.write'], channel: 'ops' as const }
    for (const id of [SYS, META_SYS]) await expect(disableStaff(ctx, { userId: id })).rejects.toMatchObject({ code: 'staff_system_account_protected', status: 409 })
  })
})
