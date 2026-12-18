// H201: every page lets each role in or sends it away exactly as the role contract says.
// Calls the real permission model and the real page guards (lib/admin/guards.ts,
// lib/auth/requirePermissionServer.ts). Only the request ports are in-memory doubles:
// Supabase auth + canonical tenant context, the selected-company cookie, membership lookup
// and Next's redirect. No database, browser or network.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ADMIN_PAGE_ACCESS,
  ROLE_PERMISSION_PROFILES,
  getAdminPageRequirement,
  getRoleProfilePermissions,
  hasPermissionRequirement,
  type AdminPageKey,
} from '@/lib/admin/accessModel'
import {
  PAGE_GUARDS,
  PAGE_KEY_ACCESS,
  PAGE_PATH_ACCESS,
  ROLE_KEYS,
  isPlatformAdminRole,
  type PageGuard,
  type RoleKey,
} from './contract'

const USER = '00000000-0000-4000-8000-0000000000a1'
const COMPANY = '00000000-0000-4000-8000-0000000000c1'

const io = vi.hoisted(() => ({ role: '' as string, platform: false, permissions: [] as string[] }))

class RedirectSignal extends Error {
  constructor(readonly url: string) {
    super(`redirect:${url}`)
  }
}

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ value: COMPANY }) }),
  headers: async () => new Headers(),
}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new RedirectSignal(url)
  },
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: USER, email: 'role-contract@example.invalid' } }, error: null }) },
    rpc: async (name: string) => {
      if (name !== 'canonical_authenticated_tenant_context') throw new Error(`undeclared RPC ${name}`)
      return {
        data: {
          authorized: true,
          user_id: USER,
          user_email: 'role-contract@example.invalid',
          is_platform_admin: io.platform,
          selected_company_id: COMPANY,
          roles: [io.role],
          permissions: io.permissions,
        },
        error: null,
      }
    },
  }),
}))
vi.mock('@/lib/tenant/scope', () => ({
  listOperationalCompaniesForUser: async () => [
    { companyId: COMPANY, companyName: 'Synthetic', companyStatus: 'active', membershipRole: io.role },
  ],
}))

const guards = await import('@/lib/admin/guards')
const permissionServer = await import('@/lib/auth/requirePermissionServer')

function signInAs(role: RoleKey) {
  io.role = role
  io.platform = isPlatformAdminRole(role)
  io.permissions = getRoleProfilePermissions(role)
}

async function outcome(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run()
    return true
  } catch (error) {
    if (error instanceof RedirectSignal) return false
    throw error
  }
}

function runGuard(guard: PageGuard): Promise<unknown> {
  switch (guard.kind) {
    case 'pageKey':
      return guards.requireAdminPageKeyAccess(guard.pageKey)
    case 'platform':
      return guards.requirePlatformAdminAccess()
    case 'requirement':
      if (guard.via === 'requirePermissionServer') {
        const [permission, ...rest] = guard.requirement.allOf ?? []
        if (!permission || rest.length || guard.requirement.anyOf) throw new Error('requirePermissionServer takes one permission')
        return permissionServer.requirePermissionServer(permission)
      }
      if (guard.via === 'requireAnyPermissionServer') {
        if (!guard.requirement.anyOf || guard.requirement.allOf) throw new Error('requireAnyPermissionServer takes anyOf')
        return permissionServer.requireAnyPermissionServer(guard.requirement.anyOf)
      }
      return guards.requireAdminPageAccess(guard.requirement)
    case 'database':
      throw new Error('database-decided pages are not run through the admin guard')
  }
}

beforeEach(() => {
  io.role = ''
  io.platform = false
  io.permissions = []
})

describe('role contract: inventory', () => {
  it('covers exactly the 16 role profiles in the code', () => {
    expect([...ROLE_KEYS].sort()).toEqual(Object.keys(ROLE_PERMISSION_PROFILES).sort())
    expect(ROLE_KEYS).toHaveLength(16)
  })

  it('covers exactly the page keys in ADMIN_PAGE_ACCESS', () => {
    expect(Object.keys(PAGE_KEY_ACCESS).sort()).toEqual(Object.keys(ADMIN_PAGE_ACCESS).sort())
  })

  it('has a role row for every page guard that the admin guard decides', () => {
    const adminDecided = Object.entries(PAGE_GUARDS)
      .filter(([, guard]) => guard.kind !== 'database')
      .map(([path]) => path)
      .sort()
    expect(Object.keys(PAGE_PATH_ACCESS).sort()).toEqual(adminDecided)
  })
})

describe('role contract: page keys (permission model)', () => {
  for (const pageKey of Object.keys(ADMIN_PAGE_ACCESS) as AdminPageKey[]) {
    it(`${pageKey}: hasPermissionRequirement matches the contract for every role`, () => {
      const actual = Object.fromEntries(
        ROLE_KEYS.map((role) => [role, hasPermissionRequirement(getRoleProfilePermissions(role), getAdminPageRequirement(pageKey))]),
      )
      expect(actual).toEqual(PAGE_KEY_ACCESS[pageKey])
    })
  }
})

describe('role contract: page keys (real requireAdminPageKeyAccess)', () => {
  for (const role of ROLE_KEYS) {
    it(`${role}: requireAdminPageKeyAccess lets in exactly the contracted page keys`, async () => {
      signInAs(role)
      const actual: Record<string, boolean> = {}
      const expected: Record<string, boolean> = {}
      for (const pageKey of Object.keys(ADMIN_PAGE_ACCESS) as AdminPageKey[]) {
        actual[pageKey] = await outcome(() => guards.requireAdminPageKeyAccess(pageKey))
        expected[pageKey] = PAGE_KEY_ACCESS[pageKey][role]
      }
      expect(actual).toEqual(expected)
    })
  }

  it('sends a company role with every permission away from platform.* page keys', async () => {
    io.role = 'company_admin'
    io.platform = false
    io.permissions = [...new Set(Object.values(ROLE_PERMISSION_PROFILES).flatMap((profile) => profile.permissions))]
    for (const pageKey of Object.keys(ADMIN_PAGE_ACCESS) as AdminPageKey[]) {
      const allowed = await outcome(() => guards.requireAdminPageKeyAccess(pageKey))
      expect(allowed, pageKey).toBe(!pageKey.startsWith('platform.'))
    }
  })
})

describe('role contract: page paths (real page guards)', () => {
  for (const role of ROLE_KEYS) {
    it(`${role}: every menu page's guard lets in exactly the contracted pages`, async () => {
      signInAs(role)
      const actual: Record<string, boolean> = {}
      const expected: Record<string, boolean> = {}
      for (const [path, access] of Object.entries(PAGE_PATH_ACCESS)) {
        actual[path] = await outcome(() => runGuard(PAGE_GUARDS[path]))
        expected[path] = access[role]
      }
      expect(actual).toEqual(expected)
    })
  }

  it('denies with the guard redirect, not with an error', async () => {
    signInAs('partner_api_user')
    await expect(guards.requirePlatformAdminAccess()).rejects.toMatchObject({ url: '/admin/company-settings' })
    await expect(guards.requireAdminPageKeyAccess('customers.list')).rejects.toMatchObject({ url: '/admin' })
  })
})
