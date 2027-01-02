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
  isStaffUiExcludedIdentity,
  type AdminPageKey,
} from '@/lib/admin/accessModel'
import { canOpenAdminHref } from '@/lib/admin/hrefAccess'
import { canAccessAdminNavigationItem, getAdminNavigationGroups } from '@/lib/admin/navigation'
import {
  PAGE_GUARDS,
  PAGE_KEY_ACCESS,
  PAGE_PATH_ACCESS,
  PLATFORM_MENU_ITEMS_ON_PLATFORM_KEYS,
  PLATFORM_ONLY_PAGE_KEYS_WITHOUT_PREFIX,
  ROLE_KEYS,
  isPlatformAdminRole,
  type PageGuard,
  type RoleKey,
} from './contract'

const USER = '00000000-0000-4000-8000-0000000000a1'
const COMPANY = '00000000-0000-4000-8000-0000000000c1'

const io = vi.hoisted(() => ({ role: '' as string, platform: false, permissions: [] as string[], otherCompanies: [] as string[] }))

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
    ...io.otherCompanies.map((companyId) => ({ companyId, companyName: 'Other', companyStatus: 'active', membershipRole: 'member' })),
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
  io.otherCompanies = []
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
        ROLE_KEYS.map((role) => [
          role,
          // B10/H26: the guard also refuses identities shut out of the staff UI, whatever they hold.
          !isStaffUiExcludedIdentity({ roles: [role] }) &&
            hasPermissionRequirement(getRoleProfilePermissions(role), getAdminPageRequirement(pageKey)),
        ]),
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

  it('sends a company role with every permission away from platform-only page keys', async () => {
    signInWithEveryPermission()
    for (const pageKey of Object.keys(ADMIN_PAGE_ACCESS) as AdminPageKey[]) {
      const allowed = await outcome(() => guards.requireAdminPageKeyAccess(pageKey))
      const platformOnly = pageKey.startsWith('platform.') || PLATFORM_ONLY_PAGE_KEYS_WITHOUT_PREFIX.includes(pageKey)
      expect(allowed, pageKey).toBe(!platformOnly)
    }
  })
})

const EVERY_PERMISSION = [...new Set(Object.values(ROLE_PERMISSION_PROFILES).flatMap((profile) => profile.permissions))]

function signInWithEveryPermission() {
  io.role = 'company_admin'
  io.platform = false
  io.permissions = EVERY_PERMISSION
}

// H39 (F025): Gridex-only menu items are denied by their page key, not only by
// the menu's platformOnly flag.
describe('role contract: Gridex-only menu items rest on platform-only page keys', () => {
  const platformItems = getAdminNavigationGroups({ permissions: [], roles: ROLE_KEYS as string[], isPlatformAdmin: true, mode: 'platform_view' })
    .flatMap((group) => group.items)

  for (const [itemKey, pageKey] of Object.entries(PLATFORM_MENU_ITEMS_ON_PLATFORM_KEYS)) {
    it(`${itemKey}: a company role with every permission is denied, super_admin admitted`, async () => {
      const item = platformItems.find((candidate) => candidate.key === itemKey)
      expect(item, itemKey).toBeDefined()
      if (!item) return
      expect(item.pageKey).toBe(pageKey)
      const unflagged = { ...item, platformOnly: false }

      signInWithEveryPermission()
      expect(await outcome(() => guards.requireAdminPageKeyAccess(pageKey)), 'page key').toBe(false)
      expect(await outcome(() => runGuard(PAGE_GUARDS[item.href])), 'page').toBe(false)
      expect(canAccessAdminNavigationItem(unflagged, { permissions: EVERY_PERMISSION, roles: ['company_admin'], isPlatformAdmin: false }), 'menu without flag').toBe(false)
      expect(canOpenAdminHref({ permissions: EVERY_PERMISSION, isPlatformAdmin: false }, item.href), 'link').toBe(false)

      signInAs('super_admin')
      expect(await outcome(() => guards.requireAdminPageKeyAccess(pageKey)), 'page key').toBe(true)
      expect(await outcome(() => runGuard(PAGE_GUARDS[item.href])), 'page').toBe(true)
      expect(canAccessAdminNavigationItem(unflagged, { permissions: getRoleProfilePermissions('super_admin'), roles: ['super_admin'], isPlatformAdmin: true }), 'menu').toBe(true)
      expect(canOpenAdminHref({ permissions: getRoleProfilePermissions('super_admin'), isPlatformAdmin: true }, item.href), 'link').toBe(true)
    })
  }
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
    // H30: a refused page explains itself on /no-access instead of silently landing on the overview.
    signInAs('customer_service_agent')
    await expect(guards.requirePlatformAdminAccess()).rejects.toMatchObject({ url: '/no-access?konto=plattform' })
    await expect(guards.requireAdminPageKeyAccess('company.settings')).rejects.toMatchObject({ url: '/no-access' })
    await expect(guards.requireAdminPageKeyAccess('pricing.engine')).rejects.toMatchObject({ url: '/no-access' })
  })

  it('B10/H26: a technical integration account is sent to /no-access from every staff page, never to /login', async () => {
    // /login would send a signed-in user straight back to /admin.
    signInAs('partner_api_user')
    await expect(guards.requireAdminAccess()).rejects.toMatchObject({ url: '/no-access' })
    await expect(guards.requireAdminPageKeyAccess('dashboard')).rejects.toMatchObject({ url: '/no-access' })
    await expect(guards.requirePlatformAdminAccess()).rejects.toMatchObject({ url: '/no-access' })
    await expect(guards.requireAdminActionAccess(['partner_exports.read'])).rejects.toThrow('Unauthorized')
  })

  it('B10/H26: a user who also works in another company is not locked out, and can still switch company', async () => {
    // Roles are resolved for the selected company only; shutting this user out would also
    // block the company switcher (it runs requireAdminAccess) and strand them.
    signInAs('partner_api_user')
    io.otherCompanies = ['00000000-0000-4000-8000-0000000000c2']
    await expect(guards.requireAdminAccess()).resolves.toMatchObject({ userId: USER })
  })

  it('B10/H26: with several memberships a technical-only identity still opens no page and runs no action', async () => {
    signInAs('partner_api_user')
    io.otherCompanies = ['00000000-0000-4000-8000-0000000000c2']
    for (const pageKey of Object.keys(ADMIN_PAGE_ACCESS) as AdminPageKey[]) {
      await expect(guards.requireAdminPageKeyAccess(pageKey), pageKey).rejects.toMatchObject({ url: '/no-access' })
    }
    await expect(permissionServer.requirePermissionServer('partner_exports.read')).rejects.toMatchObject({ url: '/no-access' })
    await expect(guards.requireAdminActionAccess(['partner_exports.read'])).rejects.toThrow('Unauthorized')
  })
})
