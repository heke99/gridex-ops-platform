// Security audit 2026-12-02 (previously owned by #1035/#1043): invitation and
// password reset looked users up by paging auth.admin.listUsers at most
// 20 x 1000. Beyond 20 000 users an existing user was reported as missing, so
// invitations took the new-user path and password reset silently sent nothing.
// Both lookups now resolve the id through the service-role RPC
// gridex_find_auth_user_id_by_email_v1 and read the user via getUserById.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rpc: vi.fn(), listUsers: vi.fn(), getUserById: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { rpc: io.rpc, auth: { admin: { listUsers: io.listUsers, getUserById: io.getUserById } } },
}))

import { findAuthUserByEmail } from '@/lib/auth/authEmailFlow'
import { findAuthUserForTenantPasswordReset } from '@/lib/tenant/passwordResetEmail'

const target = { id: '00000000-0000-4000-8000-000000020500', email: 'late.user@example.invalid' }

function fullPages() {
  // 20 full pages of other users: the old scan stopped here and answered null.
  io.listUsers.mockImplementation(async ({ page }: { page: number }) => ({
    data: { users: Array.from({ length: 1000 }, (_, n) => ({ id: `other-${page}-${n}`, email: `other-${page}-${n}@example.invalid` })) },
    error: null,
  }))
}

beforeEach(() => {
  io.rpc.mockReset().mockResolvedValue({ data: target.id, error: null })
  io.getUserById.mockReset().mockResolvedValue({ data: { user: target }, error: null })
  io.listUsers.mockReset()
  fullPages()
})

describe.each([
  ['invitation lookup', findAuthUserByEmail],
  ['password reset lookup', findAuthUserForTenantPasswordReset],
] as const)('%s', (_name, find) => {
  it('finds a user that is not within the first 20 000 listed users', async () => {
    expect(await find(' Late.User@Example.invalid ')).toMatchObject({ id: target.id, email: target.email })
    expect(io.rpc).toHaveBeenCalledWith('gridex_find_auth_user_id_by_email_v1', { p_email: 'late.user@example.invalid' })
    expect(io.getUserById).toHaveBeenCalledWith(target.id)
    expect(io.listUsers).not.toHaveBeenCalled()
  })

  it('answers null for an unknown address without listing users', async () => {
    io.rpc.mockResolvedValue({ data: null, error: null })
    expect(await find('nobody@example.invalid')).toBeNull()
    expect(io.getUserById).not.toHaveBeenCalled()
    expect(io.listUsers).not.toHaveBeenCalled()
  })

  it('answers null for an empty address without any lookup', async () => {
    expect(await find('   ')).toBeNull()
    expect(io.rpc).not.toHaveBeenCalled()
  })

  it('does not return a user whose stored address differs from the requested one', async () => {
    io.getUserById.mockResolvedValue({ data: { user: { id: target.id, email: 'changed@example.invalid' } }, error: null })
    expect(await find(target.email)).toBeNull()
  })

  it('propagates lookup failures instead of reporting a missing user', async () => {
    io.rpc.mockResolvedValue({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } })
    await expect(find(target.email)).rejects.toMatchObject({ code: '57014' })
    io.rpc.mockResolvedValue({ data: target.id, error: null })
    io.getUserById.mockResolvedValue({ data: { user: null }, error: { status: 500, message: 'auth unavailable' } })
    await expect(find(target.email)).rejects.toMatchObject({ message: 'auth unavailable' })
  })

  it('keeps the bounded list scan only while the lookup function is not yet deployed', async () => {
    io.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } })
    io.listUsers.mockResolvedValue({ data: { users: [{ id: 'listed', email: 'late.user@example.invalid' }] }, error: null })
    expect(await find(target.email)).toMatchObject({ id: 'listed' })
  })
})
