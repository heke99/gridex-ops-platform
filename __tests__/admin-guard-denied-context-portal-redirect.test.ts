// scenario: K13
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ user: { id: '' } as Record<string, unknown>, context: {} as Record<string, unknown> }))
vi.mock('react', () => ({ cache: <T>(fn: T) => fn }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('next/navigation', () => ({ redirect: (path: string) => { throw Error(`redirect:${path}`) } }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: io.user }, error: null }) },
    rpc: async () => ({ data: io.context, error: null }),
  }),
}))
vi.mock('@/lib/tenant/scope', () => ({
  listOperationalCompaniesForUser: async () => [],
  getOperationalCompanyScope: async () => ({ companyId: null }),
}))

import { requireAdminAccess, requireAdminActionAccess, requirePlatformAdminActionAccess } from '@/lib/admin/guards'

const USER = '55555555-5555-4555-8555-555555555555'
beforeEach(() => { io.user = { id: USER, email: 'kund@example.invalid' } })

it('explains staff access to a portal customer whose admin context is denied', async () => {
  io.context = { authorized: false, user_id: USER, reason_code: 'no_company_membership' }
  await expect(requireAdminAccess()).rejects.toThrow('redirect:/no-access?konto=personal')
})

it('keeps the inactive identity at login and server actions/APIs throwing', async () => {
  io.context = { authorized: false, user_id: USER, reason_code: 'identity_not_active' }
  await expect(requireAdminAccess()).rejects.toThrow('redirect:/login')
  io.context = { authorized: false, user_id: USER, reason_code: 'no_company_membership' }
  await expect(requirePlatformAdminActionAccess()).rejects.toThrow('Behörighetskontrollen nekades')
  await expect(requireAdminActionAccess(['x'])).rejects.toThrow('Behörighetskontrollen nekades')
})

it('still fails closed on a context for another user', async () => {
  io.context = { authorized: true, user_id: 'someone-else' }
  await expect(requireAdminAccess()).rejects.toThrow('Behörighetskontrollen nekades')
})
