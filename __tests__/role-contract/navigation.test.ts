// H203: the admin menu shows each role exactly the contracted items, every item a role sees
// opens for that role, and the menu's requirement equals the page's. Calls the real menu
// (lib/admin/navigation.ts) and permission model; the page outcome per role comes from
// PAGE_PATH_ACCESS, which pages.test.ts proves against the real page guards.
import { describe, expect, it } from 'vitest'
import { getRoleProfilePermissions, hasPermissionRequirement, getAdminPageRequirement } from '@/lib/admin/accessModel'
import {
  canAccessAdminNavigationItem,
  getAdminNavigationGroups,
  type AdminNavigationContext,
  type AdminNavigationItem,
  type AdminNavigationMode,
} from '@/lib/admin/navigation'
import {
  COMPANY_MENU_ACCESS,
  MENU_ITEMS_NO_COMPANY_ROLE_SEES,
  MENU_PAGE_REQUIREMENT_MISMATCHES,
  MENU_VISIBLE_DATABASE_DECIDES,
  PAGE_GUARDS,
  PAGE_PATH_ACCESS,
  PAGES_REACHED_FROM_CASES,
  PLATFORM_ONLY_FLAG_MASKS_PAGE_KEY,
  PLATFORM_ONLY_MENU_PAGE_OPEN_TO_COMPANY_ROLES,
  ROLE_KEYS,
  isPlatformAdminRole,
  rolesIn,
  type RequirementMismatch,
  type RoleKey,
} from './contract'

const VIEWS: readonly AdminNavigationMode[] = ['company_view', 'platform_view']

function context(role: RoleKey, mode?: AdminNavigationMode): AdminNavigationContext {
  return { permissions: getRoleProfilePermissions(role), roles: [role], isPlatformAdmin: isPlatformAdminRole(role), mode }
}

/** Every item of a view: a platform admin holding every role-gated role sees them all. */
function allItems(mode: AdminNavigationMode): AdminNavigationItem[] {
  return getAdminNavigationGroups({
    permissions: [],
    roles: ROLE_KEYS as string[],
    isPlatformAdmin: true,
    mode,
  }).flatMap((group) => group.items)
}

function visibleItems(role: RoleKey, mode?: AdminNavigationMode): AdminNavigationItem[] {
  return getAdminNavigationGroups(context(role, mode)).flatMap((group) => group.items)
}

/** The page outcome for a role, or null where the database decides (/retention). */
function pageAllows(href: string, role: RoleKey): boolean | null {
  const guard = PAGE_GUARDS[href]
  if (!guard) throw new Error(`No page guard recorded in the role contract for menu href ${href}`)
  if (guard.kind === 'database') return null
  return PAGE_PATH_ACCESS[href][role]
}

describe('role contract: menu inventory', () => {
  it('records a page guard for every href in both menus', () => {
    const hrefs = new Set(VIEWS.flatMap((mode) => allItems(mode).map((item) => item.href)))
    expect(PAGES_REACHED_FROM_CASES.filter((href) => hrefs.has(href))).toEqual([])
    expect([...hrefs, ...PAGES_REACHED_FROM_CASES].sort()).toEqual(Object.keys(PAGE_GUARDS).sort())
  })

  it('records a row for every item in the company menu', () => {
    expect(allItems('company_view').map((item) => item.key).sort()).toEqual(Object.keys(COMPANY_MENU_ACCESS).sort())
  })

  it('gives every company role the company view, whatever mode it asks for', () => {
    for (const role of ROLE_KEYS.filter((key) => !isPlatformAdminRole(key))) {
      expect(visibleItems(role, 'platform_view')).toEqual(visibleItems(role, 'company_view'))
    }
  })

  it('shows a platform admin every item of the platform view', () => {
    for (const role of ROLE_KEYS.filter(isPlatformAdminRole)) {
      // Only role-gated items differ: super_admin holds its own role, so all platform items show.
      expect(visibleItems(role, 'platform_view').map((item) => item.key)).toEqual(allItems('platform_view').map((item) => item.key))
    }
  })
})

describe('role contract: company menu per role', () => {
  for (const role of ROLE_KEYS) {
    it(`${role}: sees exactly the contracted company-menu items`, () => {
      const visible = new Set(visibleItems(role, 'company_view').map((item) => item.key))
      const actual = Object.fromEntries(Object.keys(COMPANY_MENU_ACCESS).map((key) => [key, visible.has(key)]))
      const expected = Object.fromEntries(Object.entries(COMPANY_MENU_ACCESS).map(([key, access]) => [key, access[role]]))
      expect(actual).toEqual(expected)
    })
  }

  it('has exactly the known company-menu items that no company role sees', () => {
    const companyRoles = ROLE_KEYS.filter((role) => !isPlatformAdminRole(role))
    const unseen = Object.entries(COMPANY_MENU_ACCESS)
      .filter(([, access]) => companyRoles.every((role) => !access[role]))
      .map(([key]) => key)
      .sort()
    expect(unseen).toEqual(Object.keys(MENU_ITEMS_NO_COMPANY_ROLE_SEES).sort())
  })
})

describe('role contract: every visible menu item opens', () => {
  for (const role of ROLE_KEYS) {
    const modes: readonly (AdminNavigationMode | undefined)[] = isPlatformAdminRole(role) ? VIEWS : [undefined]
    for (const mode of modes) {
      it(`${role}${mode ? ` (${mode})` : ''}: every visible item's page lets the role in`, () => {
        const closed: string[] = []
        const databaseDecided: string[] = []
        for (const item of visibleItems(role, mode)) {
          const allowed = pageAllows(item.href, role)
          if (allowed === null) databaseDecided.push(item.key)
          else if (!allowed) closed.push(`${item.key} -> ${item.href}`)
        }
        expect(closed).toEqual([])
        for (const key of databaseDecided) {
          expect(MENU_VISIBLE_DATABASE_DECIDES[key], `${key} is database-decided but not listed`).toBeDefined()
        }
      })
    }
  }

  it('lists only database-decided items that really point at /retention', () => {
    const items = allItems('platform_view')
    for (const [key, href] of Object.entries(MENU_VISIBLE_DATABASE_DECIDES)) {
      expect(items.find((item) => item.key === key)?.href).toBe(href)
      expect(PAGE_GUARDS[href]).toEqual({ kind: 'database' })
    }
  })
})

describe('role contract: menu requirement equals page requirement', () => {
  it('differs from the page guard only in the listed, explained cases', () => {
    const found: Record<string, Omit<RequirementMismatch, 'reason'>> = {}
    const platformFlagHidden: Record<string, RoleKey[]> = {}
    for (const mode of VIEWS) {
      for (const item of allItems(mode)) {
        const menuOnly: RoleKey[] = []
        const pageOnly: RoleKey[] = []
        for (const role of ROLE_KEYS) {
          const page = pageAllows(item.href, role)
          if (page === null) continue
          const menu = canAccessAdminNavigationItem(item, context(role, mode))
          if (menu && !page) menuOnly.push(role)
          if (!menu && page && !requiredRoleHides(item, role)) {
            if (item.platformOnly && !isPlatformAdminRole(role)) (platformFlagHidden[item.key] ??= []).push(role)
            else pageOnly.push(role)
          }
        }
        if (menuOnly.length || pageOnly.length) found[`${mode}:${item.key}`] = { menuOnly, pageOnly }
      }
    }
    const expected = Object.fromEntries(
      Object.entries(MENU_PAGE_REQUIREMENT_MISMATCHES).map(([key, { menuOnly, pageOnly }]) => [key, { menuOnly: [...menuOnly], pageOnly: [...pageOnly] }]),
    )
    expect(found).toEqual(expected)

    // platformOnly items whose page opens for company roles: the hidden roles are exactly the
    // company roles that the page contract lets in.
    expect(Object.keys(platformFlagHidden).sort()).toEqual(Object.keys(PLATFORM_ONLY_MENU_PAGE_OPEN_TO_COMPANY_ROLES).sort())
    for (const [key, roles] of Object.entries(platformFlagHidden)) {
      const href = allItems('platform_view').find((item) => item.key === key)?.href ?? ''
      expect(roles, key).toEqual(rolesIn(PAGE_PATH_ACCESS[href]).filter((role) => !isPlatformAdminRole(role)))
    }
  })

  it('hides platform-only items whose page key does not describe the page only by the platformOnly flag', () => {
    const masked: string[] = []
    for (const item of allItems('platform_view')) {
      if (!item.platformOnly) continue
      const ownRequirement = item.requiredPermissions?.length
        ? { anyOf: item.requiredPermissions }
        : item.pageKey
          ? getAdminPageRequirement(item.pageKey)
          : null
      if (!ownRequirement) continue
      const admitsDeniedRole = ROLE_KEYS.some(
        (role) =>
          !isPlatformAdminRole(role) &&
          pageAllows(item.href, role) === false &&
          hasPermissionRequirement(getRoleProfilePermissions(role), ownRequirement),
      )
      if (admitsDeniedRole) masked.push(item.key)
    }
    expect(masked.sort()).toEqual([...PLATFORM_ONLY_FLAG_MASKS_PAGE_KEY].sort())
  })
})

/** Items gated on a role the user does not hold (white-label pages) are hidden by design. */
function requiredRoleHides(item: AdminNavigationItem, role: RoleKey): boolean {
  return Boolean(item.requiredRoles?.length && !item.requiredRoles.includes(role))
}
